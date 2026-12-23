#!/usr/bin/env bash
# K5 检查侧探测：check-no-global-tracer 门禁真会红吗？哪些「等价写法」抓不到？
set -u
K5=/home/xirizhi/work/worktrees/dsh-plugins/k5
GUARD="$K5/libs/kernel/scripts/check-no-global-tracer.mjs"
BASE=/home/xirizhi/work/tmp/2026-12-23/chk-k5/guard
rm -rf "$BASE"
mkdir -p "$BASE"

# run_case <名字> <相对文件> <red|green> <文件内容>
run_case() {
  local name="$1" file="$2" expect="$3" content="$4"
  local root="$BASE/$name"
  mkdir -p "$(dirname "$root/$file")"
  printf '%s\n' "$content" > "$root/$file"
  local out rc verdict='OK'
  out=$(node "$GUARD" --root "$root" 2>&1); rc=$?
  if [ "$expect" = 'red' ] && [ "$rc" -ne 1 ]; then verdict='!!! 没红（漏检）'; fi
  if [ "$expect" = 'green' ] && [ "$rc" -ne 0 ]; then verdict='!!! 误报'; fi
  printf '%-28s expect=%-5s exit=%s  %s\n' "$name" "$expect" "$rc" "$verdict"
  printf '%s\n' "$out" | sed 's/^/    /' | head -5
}

echo '===== 门禁：预期要红的三种写法 ====='
run_case setglobal bad.ts red "import { trace } from '@opentelemetry/api'
const p = {}
trace.setGlobalTracerProvider(p)"
run_case provider-register bad.ts red "const provider = {}
provider.register()"
run_case register-global bad.ts red "const p = {}
registerGlobal('trace', p)"
run_case mjs-register-global bad.mjs red "registerGlobal('trace', p)"

echo
echo '===== 门禁：注释里提到禁词（应仍绿）====='
run_case comment-only bad.ts green "// 不许 trace.setGlobalTracerProvider(p) 也不许 provider.register()
/* registerGlobal('trace', p) */
export const ok = true"

echo
echo '===== 门禁：等价但抓不到的写法（漏检 = 绿）====='
run_case alias-provider-register bad.ts green "const provider = {}
const p = provider
p.register()"
run_case multiline-provider-register bad.ts green "const provider = {}
provider
  .register()"
run_case diag-setlogger bad.ts green "import { diag } from '@opentelemetry/api'
diag.setLogger({ warn() {}, error() {}, info() {}, debug() {}, verbose() {} })"
run_case global-context-manager bad.ts green "import { context } from '@opentelemetry/api'
context.setGlobalContextManager({ enable() {}, disable() {} })"
run_case string-literal bad.ts red "export const msg = 'setGlobalTracerProvider'"

echo
echo '===== 本仓库默认扫描 ====='
node "$GUARD"; echo "exit=$?"
echo '===== 用法错误 ====='
node "$GUARD" --root /definitely/not/a/dir >/dev/null 2>&1; echo "--root 不存在 exit=$?"
