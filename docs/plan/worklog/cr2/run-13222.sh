#!/usr/bin/env bash
# CR2 · 默认装配实测（只装 dsh-harness、无任何用户层补丁）：
#   1. 隔离 DSH_HOME（iso-cr2/home），拒绝非隔离；
#   2. 只装 packages/dsh-harness；
#   3. --dump-config：内置 credentials 行 disabled: true、harness-credentials 行在；
#   4. 起 web（13222）：启动日志无 `did not activate` / `has been registered`；
#      /api/harness/registry：harness-credentials ACTIVE，8 行全 ACTIVE；
#      /api/credentials-vaultwarden/state：默认 local 后端 → { state:'unconfigured', backend:'local', writable:false }；
#   5. 杀干净，端口释放。
set -euo pipefail

ROOT=/home/xirizhi/work/worktrees/dsh-plugins/cr2
ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-cr2
ISO_HOME="$ISO_ROOT/home"
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
PORT=13222

# 无条件钉到隔离目录并拒绝非隔离。
export DSH_HOME="$ISO_HOME"
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/*) ;;
  *) echo "REFUSE: DSH_HOME=$DSH_HOME 不是隔离目录" >&2; exit 2 ;;
esac
[ "$DSH_HOME" != "/home/xirizhi/.dsh" ] || { echo "REFUSE: 不许用 ~/.dsh" >&2; exit 2; }

if ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT "; then echo "REFUSE: 端口 $PORT 被占用" >&2; exit 2; fi

rm -rf "$ISO_ROOT"
mkdir -p "$ISO_HOME" "$ISO_ROOT/evidence"
cd "$ROOT"

echo "== 装 dsh-harness（只装这一个）"
node "$DSH_BIN" plugin --profile web add "$ROOT/packages/dsh-harness" >"$ISO_ROOT/evidence/add.log" 2>&1
tail -2 "$ISO_ROOT/evidence/add.log"

echo "== --dump-config：内置 credentials 行 / harness-credentials 行"
node "$DSH_BIN" --profile web --dump-config >"$ISO_ROOT/evidence/dump-config.txt" 2>&1
python3 - "$ISO_ROOT/evidence/dump-config.txt" <<'PY'
import sys
lines = open(sys.argv[1], encoding='utf-8').read().split('\n')
idx = next((i for i, l in enumerate(lines) if l.strip() == '- id: credentials'), None)
block = [] if idx is None else lines[idx:idx+4]
print('内置 credentials 行：', block)
assert any("name: '@deepseek-ai/dsh-credentials-local'" in l for l in block), '找不到内置 credentials 行'
assert any(l.strip() == 'disabled: true' for l in block), '内置 credentials 行没有 disabled: true'
assert any(l.strip() == '- id: harness-credentials' for l in lines), '找不到 harness-credentials 行'
print('OK: 内置 credentials 行 disabled: true；harness-credentials 行在')
PY

echo "== 起 web（$PORT）"
node "$DSH_BIN" web --no-open --host 127.0.0.1 --port "$PORT" --trusted-host "127.0.0.1:$PORT" \
  >"$ISO_ROOT/evidence/dsh-web.log" 2>&1 &
DSH_PID=$!
cleanup() { kill -TERM -$DSH_PID 2>/dev/null || kill -TERM "$DSH_PID" 2>/dev/null || true; sleep 1; kill -KILL -$DSH_PID 2>/dev/null || true; }
trap cleanup EXIT

URL=""
for i in $(seq 1 450); do
  URL=$(grep -o 'dsh web: http://127\.0\.0\.1:[0-9]*/?token=[A-Za-z0-9_-]*' "$ISO_ROOT/evidence/dsh-web.log" | head -1 | sed 's/^dsh web: //' || true)
  [ -n "$URL" ] && break
  kill -0 "$DSH_PID" 2>/dev/null || { echo "DSH 提前退出"; tail -30 "$ISO_ROOT/evidence/dsh-web.log"; exit 1; }
  sleep 0.2
done
[ -n "$URL" ] || { echo "DSH 45 秒内没打印令牌地址"; tail -30 "$ISO_ROOT/evidence/dsh-web.log"; exit 1; }
echo "ds-web: ${URL%%\?*}?token=<redacted>"

echo "== 启动日志检查"
python3 - "$ISO_ROOT/evidence/dsh-web.log" <<'PY'
import sys
log = open(sys.argv[1], encoding='utf-8').read()
bad = [line for line in log.split('\n') if 'did not activate' in line or 'has been registered' in line]
print('日志行数：', len([l for l in log.split('\n') if l.strip()]))
print('命中 did not activate / has been registered：', bad)
assert not bad, '默认装配启动日志有未激活/重复注册'
print('OK: 启动日志没有 did not activate / has been registered')
PY

echo "== 注册表与门面状态（匿名 GET，与 check-isolated 同法）"
python3 - "$PORT" <<'PY'
import json, sys, urllib.request
port = sys.argv[1]
def get(path):
    req = urllib.request.Request(f'http://127.0.0.1:{port}{path}')
    with urllib.request.urlopen(req) as r:
        return r.status, json.loads(r.read().decode())
status, reg = get('/api/harness/registry')
rows = {row['name']: row for row in reg['rows']}
print('registry 200：', status, '；activeModules：', reg['activeModules'])
assert status == 200
assert reg['activeModules'] == ['archify', 'context-domains', 'credentials', 'distribution', 'memory', 'shell'], reg['activeModules']
assert len(reg['rows']) == 8 and all(r['present'] and r['active'] and r['fiberState'] == 'ACTIVE' for r in reg['rows']), reg['rows']
print('OK: 8 行全 ACTIVE，activeModules 含 credentials')
PY

echo "== 凭证页面 API（默认 local 后端，无用户层补丁）"
# /api/credentials-vaultwarden/* 在 connection.fetch owner 栅栏后：匿名 401，带令牌换到的会话 cookie 才 200。
python3 "$ROOT/docs/plan/worklog/cr2/check-state-13222.py" "$PORT" "$URL"

echo "== 清理"
cleanup
trap - EXIT
for i in $(seq 1 50); do ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT " || break; sleep 0.1; done
if ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT "; then echo "FAIL: 端口 $PORT 仍被占用"; exit 1; fi
echo "OK: 端口 $PORT 已释放"
ls "$ISO_ROOT"
