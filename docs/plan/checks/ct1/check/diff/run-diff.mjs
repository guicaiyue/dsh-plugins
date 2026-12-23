// 对拍父进程：分别跑 old / new 两份实现，比较观测结果；只有「已逐条解释过的差异」才允许通过。
// 退出码：0 = 差异全部属于 CHECK.md 里列出的已知类别；1 = 有未解释的差异。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const ROOT = path.join(CHK_TMP, 'diff')
fs.mkdirSync(ROOT, { recursive: true })
const outOld = path.join(ROOT, 'old.json')
const outNew = path.join(ROOT, 'new.json')
for (const [impl, out] of [['old', outOld], ['new', outNew]]) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'probe.mjs'), impl, out], { encoding: 'utf8', cwd: HERE })
  process.stdout.write(r.stdout ?? '')
  if (r.stderr) process.stderr.write(r.stderr)
  if (r.status !== 0) { console.error(`probe ${impl} exit=${r.status}`); process.exit(2) }
}
const oldJ = JSON.parse(fs.readFileSync(outOld, 'utf8'))
const newJ = JSON.parse(fs.readFileSync(outNew, 'utf8'))
const sortHeaders = (h) => Object.fromEntries(Object.entries(h ?? {}).sort(([x], [y]) => x.localeCompare(y)))
const norm = (v, home) => JSON.parse(JSON.stringify(v, (k, val) => {
  if (k === 'home') return '<HOME>'
  if (k === 'at' || k === 'updatedAt') return typeof val === 'number' ? '<TS>' : val
  if (k === 'version' && typeof val === 'string') return '<VERSION>'
  if (k === 'headers' && val !== null && typeof val === 'object') return sortHeaders(val)
  if (typeof val === 'string') {
    let s = val.split(home).join('<HOME>')
    s = s.replace(/skill-preset-[a-z0-9]+-[a-z0-9]+/g, '<PRESET_ID>')
    // state.json 原始字节里 handler 写进去的 Date.now() 会差几毫秒：只归一数字，不动结构/顺序
    if (s.includes('"version": 7') && s.includes('"updatedAt"')) s = s.replace(/("(?:at|updatedAt)": )\d+/g, '$1<TS>')
    s = s.replace(/"version":"(?:0\.4\.6|0\.0\.0)"/g, '"version":"<VERSION>"')
    return s
  }
  return val
}))
const a = norm(oldJ, oldJ.home), b = norm(newJ, newJ.home)

const diffs = []
function diff(label, x, y) {
  if (JSON.stringify(x) !== JSON.stringify(y)) diffs.push({ label, old: x, new: y })
}
diff('route 注册对象', a.route, b.route)
diff('effects 标签序列', a.effects, b.effects)
diff('warnings', a.warnings, b.warnings)
diff('state.json 原始字节', a.stateRaw, b.stateRaw)
diff('state.json 权限', a.stateMode, b.stateMode)
diff('落盘目录树', a.tree, b.tree)
diff('预算函数 clampBudgetTokens', a.fnProbes.clamp, b.fnProbes.clamp)
diff('预算函数 budgetOf', a.fnProbes.budgetOf, b.fnProbes.budgetOf)
for (let i = 0; i < a.results.length; i += 1) {
  const x = a.results[i], y = b.results[i]
  diff(`HTTP[${x.label}] status`, x.status, y.status)
  diff(`HTTP[${x.label}] headers`, x.headers, y.headers)
  diff(`HTTP[${x.label}] body`, x.payload !== undefined || y.payload !== undefined ? x.payload : x.rawBody,
    y.payload !== undefined || y.payload !== undefined ? y.payload : y.rawBody)
}
for (let i = 0; i < a.authCases.length; i += 1) {
  const x = a.authCases[i], y = b.authCases[i]
  diff(`AUTH[${x.label}] status`, x.status, y.status)
  diff(`AUTH[${x.label}] headers`, x.headers, y.headers)
  diff(`AUTH[${x.label}] body`, x.rawBody, y.rawBody)
}
for (const key of Object.keys(a.edge)) diff(`EDGE[${key}]`, a.edge[key], b.edge[key])

console.log('\n===== old vs new 差异（按类别判定）=====')
const DENY_TEXT = ['unauthorized', 'forbidden', 'authentication unavailable']
const DENY_HEADERS = [
  { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' },
  { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
]
const EXPECTED_STATUS_DIFFS = {
  'AUTH[0.2 rejection 429 (arbitrary status)] status': [429, 401],
  'AUTH[0.2 rejection 403 + peer present] status': [403, 200],
  'AUTH[rejection wired late (after register)] status': [403, 401],
}
const known = []
const unknown = []
for (const d of diffs) {
  const o = d.old, n = d.new
  let why = null
  if (d.label === 'route 注册对象' && n?.auth === 'required' && o?.auth === undefined && o?.kind === 'prefix' && o?.path === n?.path) {
    why = '新路由对象显式写 auth:"required"（DSH 0.3 webserver 的默认值同样是 required）'
  } else if (d.label === 'warnings') {
    const extra = o.filter((line) => !n.includes(line))
    if (extra.length > 0 && extra.every((line) => /request admission context unavailable|request rejection check failed|req is not async iterable/.test(line))) {
      why = 'kernel 鉴权闸不再为 401/503 逐条打 warn（旧包会）；其余 warn 逐条相同'
    }
  } else if (/^AUTH\[.*\] body$/.test(d.label) && o === '' && DENY_TEXT.includes(n)) {
    why = `鉴权拒绝响应体：旧包空体 → 新闸写 "${n}"（真 DSH 0.3 上由 WebServer 先拒，到不了这里）`
  } else if (/^AUTH\[.*\] headers$/.test(d.label) && JSON.stringify(o) === '{}' && DENY_HEADERS.some((h) => JSON.stringify(h) === JSON.stringify(n))) {
    why = '鉴权拒绝响应头：旧包空体无头 → 新闸 text/plain + no-store'
  } else if (EXPECTED_STATUS_DIFFS[d.label] !== undefined && o === EXPECTED_STATUS_DIFFS[d.label][0] && n === EXPECTED_STATUS_DIFFS[d.label][1]) {
    why = 'requestRejection 语义差异（见 CHECK.md 限定条件）'
  } else if (d.label === 'AUTH[0.2 rejection 403 + peer present] headers' && JSON.stringify(o) === '{}' && n?.auth === undefined && n?.['content-type'] !== undefined) {
    why = 'peer 优先于 requestRejection（旧包 requestRejection 优先）：403+peer 时旧拒绝、新放行，见 CHECK.md L3'
  } else if (d.label === 'AUTH[0.2 rejection 403 + peer present] body' && o === '' && typeof n === 'string' && n.includes('"ok":true')) {
    why = 'peer 优先于 requestRejection（旧包 requestRejection 优先）：403+peer 时旧拒绝、新放行，见 CHECK.md L3'
  } else if (d.label === 'EDGE[catalogMinimalSkill]') {
    const oldItem = o?.value?.skills?.[0], newItem = n?.value?.skills?.[0]
    if (oldItem && newItem && oldItem.name === newItem.name && newItem.description === '' && newItem.whenToUse === '' && newItem.path === '' && !('description' in oldItem)) {
      why = '/catalog 条目：快照缺字段时新实现补空串（旧实现省略 key）；真 DSH 的 skill 都带这些字段'
    }
  } else if (d.label === 'EDGE[catalogEmptyProvider]') {
    const oldGroups = o?.value?.pluginGroups ?? [], newGroups = n?.value?.pluginGroups ?? []
    if (oldGroups[0]?.provider === '' && newGroups[0]?.provider === '未知来源') {
      why = '空字符串 provider 的插件组键：旧 "" → 新 "未知来源"（真 DSH 没有空 provider）'
    }
  } else if (d.label === 'EDGE[nonIterableBody]' && o?.status === 500 && n?.status === 400) {
    why = '假请求没有 asyncIterator：旧 500 → 新按空体 400（node IncomingMessage 总是可迭代，真 HTTP 到不了）'
  }
  if (why !== null) known.push({ label: d.label, why })
  else unknown.push(d)
}
for (const k of known) console.log(`  KNOWN ${k.label} —— ${k.why}`)
for (const d of unknown) {
  const cut = (s) => { const t = JSON.stringify(s); return t.length > 420 ? `${t.slice(0, 420)}…` : t }
  console.log(`  UNKNOWN ${d.label}\n    old: ${cut(d.old)}\n    new: ${cut(d.new)}`)
}
console.log(`\n差异总数 ${diffs.length}；已解释 ${known.length}；未解释 ${unknown.length}`)
fs.writeFileSync(path.join(ROOT, 'diff-report.json'), JSON.stringify({ diffs, known, unknown }, null, 2))
process.exit(unknown.length > 0 ? 1 : 0)
