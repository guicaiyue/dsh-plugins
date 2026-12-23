// SH1 检查：隔离 DSH 的模块注册表（/api/harness/registry）—— 行在/行关时 activeModules 对不对。
// 用法：node registry-check.mjs on|off
const mode = process.argv[2]
const BASE = 'http://127.0.0.1:13192'
if (mode !== 'on' && mode !== 'off') {
  console.error('usage: node registry-check.mjs on|off')
  process.exit(2)
}
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures += 1
}
const res = await fetch(`${BASE}/api/harness/registry`)
const body = await res.json()
const shellRow = body.rows?.find((r) => r.id === 'harness-shell')
const expectActive = mode === 'on' ? ['memory', 'shell'] : ['memory']
check(`注册表 200（${mode}）`, res.ok, `status=${res.status}`)
check(`activeModules = ${JSON.stringify(expectActive)}`, JSON.stringify(body.activeModules) === JSON.stringify(expectActive), JSON.stringify(body.activeModules))
check(`harness-shell 行 disabled=${mode === 'off'}`, shellRow?.disabled === (mode === 'off'), `disabled=${shellRow?.disabled} active=${shellRow?.active}`)
const info = await fetch(`${BASE}/api/harness/shell/info`)
check(`/api/harness/shell/info ${mode === 'on' ? '已注册（非 401）' : '未注册（401）'}`, mode === 'on' ? info.status !== 401 : info.status === 401, `status=${info.status}`)
console.log(`SUMMARY fail=${failures}`)
process.exit(failures === 0 ? 0 : 1)
