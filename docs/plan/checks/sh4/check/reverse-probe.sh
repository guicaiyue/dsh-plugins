#!/usr/bin/env bash
# SH4 检查用反向验证（在 chk-sh4/repo 的副本里改坏 → 测试必须红 → 还原 → 绿）。
#
# 前提：run-check.sh 已把工作树复制到 $REPO（默认 /home/xirizhi/work/tmp/2026-12-23/chk-sh4/repo）。
# 本脚本只改副本里的文件；每段改完用 git checkout 还原并重建 dist。不碰工作树。
set -uo pipefail

REPO="${SH4_CHECK_REPO:-/home/xirizhi/work/tmp/2026-12-23/chk-sh4/repo}"
EVIDENCE="${SH4_CHECK_EVIDENCE:-/home/xirizhi/work/tmp/2026-12-23/chk-sh4/evidence}"
mkdir -p "$EVIDENCE"
cd "$REPO" || exit 9

fail=0
pass=0
gap=0
ok() { pass=$((pass + 1)); echo "PASS $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
note_gap() { gap=$((gap + 1)); echo "GAP  $1"; }

run_entry_test() { # $1 = log name ; 输出退出码
  node --test packages/dsh-harness/test/entry.test.mjs >"$EVIDENCE/$1.log" 2>&1
  echo $?
}
run_bundle_test() {
  node --test tools/harness-manifest/test/bundle.test.mjs >"$EVIDENCE/$1.log" 2>&1
  echo $?
}
rebuild() {
  node tools/harness-manifest/build.mjs >"$EVIDENCE/build.log" 2>&1
  echo $?
}

echo "== 0. 副本基线"
base=$(run_entry_test reverse-baseline)
baseb=$(run_bundle_test reverse-baseline-bundle)
[ "$base" = "0" ] && ok "基线 entry.test 绿（exit=0）" || bad "基线 entry.test 没绿（exit=$base）"
[ "$baseb" = "0" ] && ok "基线 bundle.test 绿（exit=0）" || bad "基线 bundle.test 没绿（exit=$baseb）"

echo
echo "== R1. 只改 dist/client.js（不改源码）：测试必须红 —— 证明 entry.test 真跑产物"
cp packages/dsh-harness/dist/client.js "$EVIDENCE/client-js.backup"
python3 - <<'PY'
p='packages/dsh-harness/dist/client.js'
s=open(p,encoding='utf8').read()
n=s.count('读取模块注册表失败')
s=s.replace('读取模块注册表失败','读取注册表TAMPERED')
open(p,'w',encoding='utf8').write(s)
print('replaced',n)
PY
code=$(run_entry_test reverse-R1-dist-tamper)
if [ "$code" != "0" ] && grep -q "注册表读不到" "$EVIDENCE/reverse-R1-dist-tamper.log"; then
  ok "改 dist 后 entry.test 红，且红的正是「注册表读不到」那条（exit=$code）"
else
  bad "改 dist 后 entry.test 没在预期位置红（exit=$code）"
fi
cp "$EVIDENCE/client-js.backup" packages/dsh-harness/dist/client.js
code=$(run_entry_test reverse-R1-restored)
[ "$code" = "0" ] && ok "还原 dist 后 entry.test 绿（exit=0）" || bad "还原 dist 后仍红（exit=$code）"

echo
echo "== R2. 去掉每页 try/catch（apply.ts）→ 测试必须红"
cp packages/dsh-harness/src/client/entry/apply.ts "$EVIDENCE/apply.ts.backup"
python3 - <<'PY'
p='packages/dsh-harness/src/client/entry/apply.ts'
s=open(p,encoding='utf8').read()
a='          warn(ctx, `登记页面 ${name} 失败：${describe(error)}`)\n          return undefined\n'
assert a in s, 'inner catch not found'
s=s.replace(a,'          throw error\n',1)
b='    } catch (error) {\n      warn(ctx, `登记页面 ${name} 失败：${describe(error)}`)\n    }\n  }\n  return disposers\n'
assert b in s, 'outer catch not found'
s=s.replace(b,'    } catch (error) {\n      throw error\n    }\n  }\n  return disposers\n',1)
open(p,'w',encoding='utf8').write(s)
print('mutated apply.ts')
PY
bc=$(rebuild); [ "$bc" = "0" ] || bad "R2 副本构建失败（exit=$bc）"
code=$(run_entry_test reverse-R2-no-catch)
if [ "$code" != "0" ]; then
  ok "去掉每页 try/catch 后 entry.test 红（exit=$code）"
else
  note_gap "去掉每页 try/catch 后 entry.test 仍绿（exit=$code）—— 开发子代理的测试证明不了「循环不被打断」：抛错页（shell）是 MODULES 里的最后一页，且外层 warn 恰好含 key 文本。独立探测见 vm-probes.mjs（第一页抛错 → 后一页照常登记）"
fi
git checkout -- packages/dsh-harness/src/client/entry/apply.ts
bc=$(rebuild); code=$(run_entry_test reverse-R2-restored)
[ "$code" = "0" ] && ok "还原 apply.ts + 重建后 entry.test 绿（exit=0）" || bad "还原 apply.ts 后仍红（exit=$code）"

echo
echo "== R3. mergePages 改成「模块优先」→ 测试必须红"
cp modules/shell/src/client/cockpit/registry.ts "$EVIDENCE/registry.ts.backup"
python3 - <<'PY'
p='modules/shell/src/client/cockpit/registry.ts'
s=open(p,encoding='utf8').read()
a='mergePages(slotPages, localizePageLabels(registryPages, lookupPageTitle))'
assert a in s, 'mergePages call not found'
s=s.replace(a,'mergePages(localizePageLabels(registryPages, lookupPageTitle), slotPages)',1)
open(p,'w',encoding='utf8').write(s)
print('mutated registry.ts (mergePages precedence swapped)')
PY
bc=$(rebuild); [ "$bc" = "0" ] || bad "R3 副本构建失败（exit=$bc）"
code=$(run_entry_test reverse-R3-module-first)
if [ "$code" != "0" ] && grep -q "同 key 冲突" "$EVIDENCE/reverse-R3-module-first.log"; then
  ok "mergePages 改「模块优先」后 entry.test 红，且红的正是同 key 冲突那条（exit=$code）"
else
  bad "mergePages 改「模块优先」后测试没在预期位置红（exit=$code）"
fi
git checkout -- modules/shell/src/client/cockpit/registry.ts
bc=$(rebuild); code=$(run_entry_test reverse-R3-restored)
[ "$code" = "0" ] && ok "还原 registry.ts + 重建后 entry.test 绿（exit=0）" || bad "还原 registry.ts 后仍红（exit=$code）"

echo
echo "== R4. 页面改成同步 import（tsdown 虚拟模块）→ bundle.test 与 entry.test 必须红"
cp packages/dsh-harness/tsdown.client.config.mjs "$EVIDENCE/tsdown.backup"
python3 - <<'PY'
p='packages/dsh-harness/tsdown.client.config.mjs'
s=open(p,encoding='utf8').read()
old='''      const lines = ['export const pageLoaders = {']
      for (const { dir, manifest } of readModules()) {
        for (const page of manifest.pages ?? []) {
          const abs = path.join(modulesRoot, dir, page.component)
          lines.push(`  ${JSON.stringify(`${manifest.id}:${page.key}`)}: () => import(${JSON.stringify(abs)}),`)
        }
      }
      lines.push('}', '')
      return lines.join('\\n')'''
new='''      const imports = []
      const lines = ['export const pageLoaders = {']
      let index = 0
      for (const { dir, manifest } of readModules()) {
        for (const page of manifest.pages ?? []) {
          const abs = path.join(modulesRoot, dir, page.component)
          imports.push(`import * as page${index} from ${JSON.stringify(abs)}`)
          lines.push(`  ${JSON.stringify(`${manifest.id}:${page.key}`)}: () => Promise.resolve(page${index}),`)
          index += 1
        }
      }
      lines.push('}', '')
      return [...imports, ...lines].join('\\n')'''
assert old in s, 'virtualPages body not found'
s=s.replace(old,new,1)
open(p,'w',encoding='utf8').write(s)
print('mutated tsdown.client.config.mjs (sync imports)')
PY
bc=$(rebuild)
echo "  R4 副本构建 exit=$bc"
if [ "$bc" != "0" ]; then
  ok "同步 import 副本 → 构建本身先红（exit=$bc）：$(tail -2 "$EVIDENCE/build.log" | tr '\n' ' ')"
fi
# 构建虽然红，但 dist 已经写出来：直接跑测试看它们是否也红。
codeb=$(run_bundle_test reverse-R4-bundle-sync)
codee=$(run_entry_test reverse-R4-entry-sync)
[ "$codeb" != "0" ] && grep -q "require.async" "$EVIDENCE/reverse-R4-bundle-sync.log" \
  && ok "同步 import 的 dist → bundle.test 红（exit=$codeb，理由指向 require.async/页面块）" \
  || bad "同步 import 的 dist → bundle.test 未按预期红（exit=$codeb）"
[ "$codee" != "0" ] && ok "同步 import 的 dist → entry.test 红（exit=$codee）" || bad "同步 import 的 dist → entry.test 仍绿（exit=$codee）"
git checkout -- packages/dsh-harness/tsdown.client.config.mjs
bc=$(rebuild); codeb=$(run_bundle_test reverse-R4-bundle-restored); code=$(run_entry_test reverse-R4-entry-restored)
{ [ "$codeb" = "0" ] && [ "$code" = "0" ]; } && ok "还原 tsdown 配置 + 重建后 bundle.test / entry.test 绿" || bad "还原 tsdown 配置后仍有红（bundle=$codeb entry=$code）"

echo
echo "== R5. 入口标签命名空间改成错的名字（labels.ts）→ i18n 那条必须红"
cp packages/dsh-harness/src/client/entry/labels.ts "$EVIDENCE/labels.ts.backup"
python3 - <<'PY'
p='packages/dsh-harness/src/client/entry/labels.ts'
s=open(p,encoding='utf8').read()
a="export const PAGE_TITLES_NAMESPACE = 'dsh-harness:pages'"
assert a in s, 'namespace not found'
s=s.replace(a,"export const PAGE_TITLES_NAMESPACE = 'dsh-harness:pages-WRONG'",1)
open(p,'w',encoding='utf8').write(s)
print('mutated labels.ts namespace')
PY
bc=$(rebuild)
code=$(run_entry_test reverse-R5-labels-namespace)
if [ "$code" != "0" ] && grep -q "页面标签走 locale" "$EVIDENCE/reverse-R5-labels-namespace.log"; then
  ok "标签命名空间改错后 entry.test 红，且红的正是 locale 标签那条（exit=$code）"
else
  bad "标签命名空间改错后测试没在预期位置红（exit=$code）"
fi
git checkout -- packages/dsh-harness/src/client/entry/labels.ts
bc=$(rebuild); code=$(run_entry_test reverse-R5-restored)
[ "$code" = "0" ] && ok "还原 labels.ts + 重建后 entry.test 绿（exit=0）" || bad "还原 labels.ts 后仍红（exit=$code）"

echo
echo "== R6. selectPages 不再按 activeModules 过滤（关行消失失效）→ 测试必须红"
cp packages/dsh-harness/src/client/entry/pages.ts "$EVIDENCE/pages.ts.backup"
python3 - <<'PY'
p='packages/dsh-harness/src/client/entry/pages.ts'
s=open(p,encoding='utf8').read()
a="    if (moduleId === '' || !active.has(moduleId)) continue"
assert a in s, 'active filter not found'
s=s.replace(a,"    if (moduleId === '') continue",1)
open(p,'w',encoding='utf8').write(s)
print('mutated pages.ts (activeModules filter removed)')
PY
bc=$(rebuild)
code=$(run_entry_test reverse-R6-active-ignored)
if [ "$code" != "0" ] && grep -q "关掉模块行" "$EVIDENCE/reverse-R6-active-ignored.log"; then
  ok "关行过滤失效后 entry.test 红，且红的正是关行那条（exit=$code）"
else
  bad "关行过滤失效后测试没在预期位置红（exit=$code）"
fi
git checkout -- packages/dsh-harness/src/client/entry/pages.ts
bc=$(rebuild); code=$(run_entry_test reverse-R6-restored)
[ "$code" = "0" ] && ok "还原 pages.ts + 重建后 entry.test 绿（exit=0）" || bad "还原 pages.ts 后仍红（exit=$code）"

echo
echo "== 收尾：副本回到干净状态并全量跑 package 测试"
git status --porcelain | head -5
code=$(run_entry_test reverse-final-entry)
codeb=$(run_bundle_test reverse-final-bundle)
[ "$code" = "0" ] && [ "$codeb" = "0" ] && ok "副本最终 entry.test / bundle.test 全绿" || bad "副本最终有红（entry=$code bundle=$codeb）"

echo
echo "SH4 reverse probes: $pass PASS / $fail FAIL / $gap GAP"
[ "$fail" = "0" ]
