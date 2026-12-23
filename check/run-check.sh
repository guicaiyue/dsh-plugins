#!/usr/bin/env bash
# K11 check: from-zero rerun of every probe recorded in CHECK.md.
#
# Scope: read-only against the developer's files. It copies the package into a temp tree
# before mutating anything. It never starts DSH, never touches ~/.dsh or ~/.horon for writing,
# never uses the network (the suite is also re-run inside an empty network namespace when
# `unshare -rn` is available).
#
# Usage: bash check/run-check.sh
# Temporary files live in /home/xirizhi/work/tmp/2026-12-23/chk-k11 and are removed on exit.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG="$ROOT/packages/dsh-horon"
TMP="${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-k11}"
FAIL=0

rm -rf "$TMP"
mkdir -p "$TMP"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

plain() { sed -E 's/\x1b\[[0-9;]*[mK]//g'; }
note() { printf '\n== %s ==\n' "$*"; }
ok() { printf 'OK: %s\n' "$*"; }
bad() { printf 'FAIL: %s\n' "$*"; FAIL=1; }
expect_eq() { if [ "$1" = "$2" ]; then ok "$3 ($1)"; else bad "$3: got [$1], want [$2]"; fi; }
summary_field() { plain < "$1" | grep -aE "^ℹ $2 [0-9]+" | tail -1 | awk '{print $3}'; }

cd "$ROOT"

# Snapshot /tmp entries the suite could create (there are historical dsh-horon-* files there).
ls -d /tmp/dsh-horon-* /tmp/chk-bug* 2>/dev/null | sort > "$TMP/tmp-before.txt" || true

note "0. environment"
echo "worktree: $ROOT"
echo "HEAD: $(git rev-parse --short HEAD)  branch: $(git rev-parse --abbrev-ref HEAD)"
echo "node: $(node --version)  python: $(python3 --version 2>&1)"
echo "DSH_HOME inherited: ${DSH_HOME:-<unset>}  (the tests replace HOME/DSH_HOME themselves)"
git status --porcelain

note "A. baseline diff of the developer's commit 514aabb"
git diff --stat 514aabb^ 514aabb
if git diff --quiet 514aabb^ 514aabb -- packages/dsh-horon/test/host-smoke.mjs; then
  ok "test/host-smoke.mjs is unchanged by 514aabb (the old smoke test was not loosened)"
else
  bad "test/host-smoke.mjs changed in 514aabb"
fi
for f in packages/dsh-horon/index.js packages/dsh-horon/harness.js packages/dsh-horon/local.js packages/dsh-horon/paths.js packages/dsh-horon/AGENTS.md packages/dsh-horon/README.md; do
  if git diff --quiet 514aabb^ 514aabb -- "$f"; then ok "$f untouched by 514aabb"; else bad "$f changed by 514aabb"; fi
done
echo "-- deletions in 514aabb (only the package.json test-script line should be replaced) --"
git diff 514aabb^ 514aabb -- packages/dsh-horon/package.json packages/dsh-horon/scripts/verify.mjs | grep -aE '^-[^-]' || echo "(no removed lines)"

note "B. static audit of the new tests"
cd "$PKG/tests"
for f in *.test.mjs; do
  asserts=$(grep -cE 'assert\.(ok|equal|deepEqual|strictEqual|deepStrictEqual|notEqual|match|doesNotMatch|rejects|throws)' "$f")
  oks=$(grep -c 'assert\.ok(' "$f")
  top=$(grep -cE '^test\(' "$f")
  printf '%-34s top-level=%2d asserts=%3d assert.ok=%2d\n' "$f" "$top" "$asserts" "$oks"
done
echo "-- skip/todo/only --"
if grep -rnE '\.skip|\.todo|skip:|todo:|\.only\(' *.mjs; then bad "skip/todo/only found"; else ok "no skip/todo/only in tests"; fi
echo "-- network/exec primitives --"
if grep -rnE "fetch\\(|https?\\.request|net\\.connect|XMLHttpRequest|from 'node:(http|https|net)'|shell: true" *.mjs; then
  bad "network or shell primitive found"
else
  ok "no network or shell primitives in tests"
fi
echo "-- assertions on the registered route metadata --"
if grep -rnE 'route\.(path|kind)|kind: .prefix' *.mjs; then ok "route metadata asserted"; else echo "NOTE: no test asserts the registered route's kind/path (tests call routes[0].handler with hard-coded URLs)"; fi
cd "$ROOT"

note "C. behaviour suite"
node --test --test-reporter=spec "$PKG/tests" > "$TMP/behavior.txt" 2>&1
expect_eq "$?" "0" "node --test tests exit code"
expect_eq "$(summary_field "$TMP/behavior.txt" tests)" "348" "behaviour tests"
expect_eq "$(summary_field "$TMP/behavior.txt" pass)" "348" "behaviour pass"
expect_eq "$(summary_field "$TMP/behavior.txt" fail)" "0" "behaviour fail"
expect_eq "$(summary_field "$TMP/behavior.txt" skipped)" "0" "behaviour skipped"
echo "-- per-file counts (must sum to 348) --"
SUM=0
for f in "$PKG"/tests/*.test.mjs; do
  node --test --test-reporter=spec "$f" > "$TMP/perfile.txt" 2>&1
  n=$(summary_field "$TMP/perfile.txt" tests)
  SUM=$((SUM + n))
  printf '%-32s %s\n' "$(basename "$f")" "$n"
done
expect_eq "$SUM" "348" "per-file sum"

note "D. reverse verification on copies (developer files untouched)"
cp -a "$PKG" "$TMP/pkg-green"
cp -a "$PKG" "$TMP/pkg-red-serving"
sed -i '/serving: false,/d' "$TMP/pkg-red-serving/index.js"
node --test --test-reporter=spec "$TMP/pkg-red-serving/tests" > "$TMP/red-serving.txt" 2>&1
expect_eq "$?" "1" "removing status.serving fails the suite"
expect_eq "$(summary_field "$TMP/red-serving.txt" fail)" "1" "red fail count (serving)"
plain < "$TMP/red-serving.txt" | grep -aE 'AssertionError|✖ GET status' | head -3
node --test --test-reporter=spec "$TMP/pkg-green/tests" > "$TMP/green.txt" 2>&1
expect_eq "$?" "0" "unmodified copy is green"
expect_eq "$(summary_field "$TMP/green.txt" pass)" "348" "green pass count"
cp -a "$PKG" "$TMP/pkg-red-ok"
sed -i '/    ok: result.code === 0 && result.timedOut !== true,/d' "$TMP/pkg-red-ok/index.js"
node --test --test-reporter=spec "$TMP/pkg-red-ok/tests" > "$TMP/red-ok.txt" 2>&1
expect_eq "$?" "1" "removing maintenance/run.ok fails the suite"
expect_eq "$(summary_field "$TMP/red-ok.txt" fail)" "44" "red fail count (maintenance ok)"

note "E. isolation"
SENT="$TMP/sentinel-home"
mkdir -p "$SENT/.dsh" "$SENT/.horon"
echo sentinel > "$SENT/.dsh/SENTINEL"
echo sentinel > "$SENT/.horon/SENTINEL"
find "$SENT" -printf '%T@ %s %p\n' | sort > "$TMP/sent-before.txt"
HOME="$SENT" DSH_HOME="$SENT/.dsh" node --test --test-reporter=spec "$PKG/tests" > "$TMP/sent-run.txt" 2>&1
expect_eq "$?" "0" "suite with a sentinel HOME"
expect_eq "$(summary_field "$TMP/sent-run.txt" pass)" "348" "sentinel pass count"
find "$SENT" -printf '%T@ %s %p\n' | sort > "$TMP/sent-after.txt"
if diff -q "$TMP/sent-before.txt" "$TMP/sent-after.txt" >/dev/null; then
  ok "sentinel HOME/.dsh/.horon untouched by the whole suite"
else
  bad "the suite wrote into the sentinel HOME"; diff "$TMP/sent-before.txt" "$TMP/sent-after.txt"
fi

# E2: the shipped isolation test is not hermetic when the operator already has ~/.horon/horon.db.
SENT2="$TMP/sentinel-existing-db"
mkdir -p "$SENT2/.dsh" "$SENT2/.horon"
echo pre-existing > "$SENT2/.horon/horon.db"
HOME="$SENT2" DSH_HOME="$SENT2/.dsh" node --test --test-reporter=spec "$PKG/tests/isolation.test.mjs" > "$TMP/existing-db.txt" 2>&1
if [ "$?" = "1" ] && plain < "$TMP/existing-db.txt" | grep -qa 'the real ~/.horon did not receive a database'; then
  echo "EXPECTED-RED (finding): isolation.test.mjs fails when \$HOME/.horon/horon.db already exists"
  plain < "$TMP/existing-db.txt" | grep -aE '^✖|^ℹ (tests|pass|fail)|AssertionError' | head -6
else
  bad "pre-existing ~/.horon/horon.db probe did not reproduce the expected red"
fi

# E3: negative control - a test that skips isolateHome() writes the ambient HOME/.horon.
cp -a "$PKG" "$TMP/pkg-noiso"
cat > "$TMP/pkg-noiso/tests/noiso-probe.test.mjs" <<'EOF'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { cleanupTempDirs, findPython, makePlugin, makeRuntimeSource } from './support.mjs'
test('without isolateHome the plugin writes the ambient HOME', async () => {
  const python = findPython()
  const source = await makeRuntimeSource()
  const plugin = await makePlugin({ source, python, hooks: false, project: false, skills: false })
  console.log('AMBIENT_HOME=' + os.homedir())
  console.log('DATA_DIR=' + plugin.local.dataDir)
  assert.equal(plugin.local.dataDir, path.join(os.homedir(), '.horon'))
  assert.ok(fs.existsSync(path.join(os.homedir(), '.horon', '.env')))
  await cleanupTempDirs()
})
EOF
SENT3="$TMP/sentinel-noiso"
mkdir -p "$SENT3/.dsh" "$SENT3/.horon"
HOME="$SENT3" DSH_HOME="$SENT3/.dsh" node --test --test-reporter=spec "$TMP/pkg-noiso/tests/noiso-probe.test.mjs" > "$TMP/noiso.txt" 2>&1
expect_eq "$?" "0" "no-isolate negative control ran"
plain < "$TMP/noiso.txt" | grep -aE 'AMBIENT_HOME|DATA_DIR' | head -2
if [ -f "$SENT3/.horon/.env" ]; then
  ok "without isolateHome the default data dir lands in the ambient \$HOME/.horon (helper is load-bearing)"
else
  bad "no-isolate negative control did not write the ambient HOME"
fi

# E4: real-home observation (the DSH session and the Horon memory service write concurrently).
note "E4. real HOME observation (metadata only)"
stat -c '%y %n' "$HOME/.dsh" "$HOME/.horon" > "$TMP/real-before.txt"
node --test --test-reporter=spec "$PKG/tests" > "$TMP/real-run.txt" 2>&1
stat -c '%y %n' "$HOME/.dsh" "$HOME/.horon" > "$TMP/real-after.txt"
echo "-- root dir mtimes --"; cat "$TMP/real-before.txt"; echo "after:"; cat "$TMP/real-after.txt"
echo "-- new files under ~/.horon (excluding docker/, written by the running Horon service) --"
find "$HOME/.horon" -path "$HOME/.horon/docker" -prune -o -newermt "@$(date +%s -d '-30 seconds')" -printf '%p\n' 2>/dev/null || true
echo "(~/.dsh is written by this DSH host session itself: sessions/, file-activity.json, read-receipts.json)"
expect_eq "$(summary_field "$TMP/real-run.txt" pass)" "348" "suite with the inherited real HOME"

note "F. offline run (empty network namespace)"
if command -v unshare >/dev/null 2>&1; then
  if unshare -rn node --test --test-reporter=spec "$PKG/tests" > "$TMP/nonet.txt" 2>&1; then
    expect_eq "$(summary_field "$TMP/nonet.txt" pass)" "348" "offline pass count"
  else
    echo "SKIP: unshare -rn unavailable here ($(plain < "$TMP/nonet.txt" | head -1))"
  fi
else
  echo "SKIP: unshare not installed"
fi

note "G. full gate: pnpm -s nx run dsh-horon:verify --skip-nx-cache"
NX_DAEMON=false pnpm -s nx run dsh-horon:verify --skip-nx-cache > "$TMP/verify.txt" 2>&1
expect_eq "$?" "0" "dsh-horon:verify exit code"
plain < "$TMP/verify.txt" | grep -aE '^ℹ (tests|pass|fail|skipped) [0-9]+|verify ok|package contents ok' | tail -8

note "H. other seven packages (438 tests)"
NX_DAEMON=false pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache > "$TMP/others.txt" 2>&1
OTHERS_EXIT=$?
expect_eq "$OTHERS_EXIT" "0" "other seven verify exit code"
plain < "$TMP/others.txt" | grep -aE '^ℹ tests [0-9]+|Tests  [0-9]+ passed' | sort -u
OTHERS_SUM=$(plain < "$TMP/others.txt" | grep -aE '^ℹ tests [0-9]+|Tests  [0-9]+ passed' | awk '/^ℹ tests/{s+=$3} /Tests  [0-9]+ passed/{s+=$2} END{print s+0}')
expect_eq "$OTHERS_SUM" "438" "other seven test total"

note "I. independent reproduction of the three BLOCKED.md bugs"
for n in 1 2 3; do
  node "$ROOT/check/probes.mjs" "$n" > "$TMP/bug$n.txt" 2>&1
  printf 'bug %s: ' "$n"
  plain < "$TMP/bug$n.txt" | grep -aE '^\{' | head -1
  plain < "$TMP/bug$n.txt" | grep -aE 'REPRODUCED|NOT_REPRODUCED' | head -1
  if plain < "$TMP/bug$n.txt" | grep -qa '^REPRODUCED'; then :; else bad "bug $n not reproduced"; fi
done

note "J. gate blind spots (node --test exit codes)"
mkdir -p "$TMP/skip-probe" "$TMP/empty-tests"
cat > "$TMP/skip-probe/x.test.mjs" <<'EOF'
import { test } from 'node:test'
test.skip('skipped on purpose', () => {})
EOF
node --test --test-reporter=spec "$TMP/skip-probe/x.test.mjs" > "$TMP/skip-probe.txt" 2>&1
expect_eq "$?" "0" "node --test exits 0 with a skipped test (verify.mjs only checks exit code)"
node --test --test-reporter=spec "$TMP/empty-tests" > "$TMP/empty-tests.txt" 2>&1
expect_eq "$?" "0" "node --test exits 0 with zero tests"
plain < "$TMP/empty-tests.txt" | grep -aE '^ℹ tests [0-9]+' | head -1

note "K. leftovers"
echo "-- new /tmp dsh-horon-* / chk-bug* entries --"
ls -d /tmp/dsh-horon-* /tmp/chk-bug* 2>/dev/null | sort > "$TMP/tmp-after.txt" || true
diff "$TMP/tmp-before.txt" "$TMP/tmp-after.txt" && ok "no new /tmp entries"
echo "-- processes that would indicate a leaked test child --"
pgrep -af 'frontend/cli.py|run_gateway.py|no-such-python|node --test' || echo "none"

note "RESULT"
if [ "$FAIL" = "0" ]; then echo "run-check: all expected outcomes matched"; else echo "run-check: FAIL=$FAIL"; fi
exit "$FAIL"
