// 实机验证：自定义 Preset 原地反复编辑（稳定注册 ID、单份配置、空白会话自动切新、已发首轮会话保持）。
// 在装了本仓 dsh-harness 的 DSH 实例上运行，会创建并最后删除一个 inplace-check 测试 Preset。
// 用法：node inplace-update.mjs <baseUrl> <cookie 文件>
//   curl -c /tmp/jar -L "<web 登录链接>" >/dev/null 先取到登录 cookie
import fs from 'node:fs'

const BASE = (process.argv[2] ?? 'http://127.0.0.1:3080').replace(/\/$/, '')
const jar = process.argv[3] ?? '/tmp/dsh.cookies'
const cookieLine = fs.readFileSync(jar, 'utf8').split('\n').find((line) => line.includes('dsh-auth-'))
const cols = cookieLine.split('\t')
const COOKIE = `${cols[5]}=${cols[6]}`

const HEADERS = {
  cookie: COOKIE,
  origin: BASE,
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
}

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`)
  if (!ok) failures += 1
}

async function api(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: HEADERS,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { throw new Error(`${path}: HTTP ${res.status} non-JSON ${text.slice(0, 200)}`) }
  if (!res.ok || data.ok !== true) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 400)}`)
  return data.value
}

async function rpc(method, args) {
  const res = await fetch(`${BASE}/api/${method}`, {
    method: 'POST', headers: HEADERS,
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
  })
  const data = await res.json()
  if (data.type !== 'server-response' || data.result?.ok !== true) throw new Error(`RPC ${method} failed: ${JSON.stringify(data).slice(0, 400)}`)
  return data.result.value
}

const definition = (overrides = {}) => ({
  id: 'inplace-check', name: '原地更新验证', description: '临时验证 Preset 原地更新',
  usage: ['primary'], persona: { prefix: '简短回答。', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read'], skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
})

let revision = 0
async function save(changes) {
  const result = await api('/context-domains/api/agents/save', { definition: definition(changes), expectedRevision: revision })
  revision = result.revision
  return result
}

const toolsOf = async (sessionId) => {
  const info = await api(`/context-domains/api/agents/inspect?sessionId=${sessionId}`)
  return { tools: info.tools ?? [], info }
}

const customIds = async () => {
  const list = await rpc('agentPresets/list', {})
  return list.presets.map((p) => p.id).filter((id) => id.startsWith('hc-inplace-check'))
}

const launch = async (version) => {
  const result = await api('/context-domains/api/agents/launch', {
    id: 'inplace-check', version, requestId: crypto.randomUUID(), cwd: '/workspace',
  })
  return result.sessionId
}

const started = (sessionId) => toolsOf(sessionId).then(({ info }) => info.idle === false || info.step !== undefined)

async function waitStarted(sessionId, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await started(sessionId)) return true
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return false
}

// ---------- 1. 创建  v1 ----------
const first = await save({})
check('v1 保存：注册 ID 是稳定 hc-inplace-check', first.presetId === 'hc-inplace-check', `version=${first.version} presetId=${first.presetId}`)
check('选择器里只有 hc-inplace-check，没有 hc-inplace-check-v1', JSON.stringify(await customIds()) === JSON.stringify(['hc-inplace-check']), JSON.stringify(await customIds()))
const blank = await launch(first.version)
const v1Tools = await toolsOf(blank)
check('空白会话用 v1 工具集（read，无 grep）', v1Tools.tools.includes('read') && !v1Tools.tools.includes('grep'), JSON.stringify(v1Tools.tools))

// ---------- 2. 改配置 → 保存 v2（空白会话应自动切新） ----------
const second = await save({ tools: ['read', 'grep'] })
check('v2 保存：仍是同一个稳定 ID', second.presetId === 'hc-inplace-check', `version=${second.version} presetId=${second.presetId}`)
check('v2 保存返回 rebound≥1', typeof second.rebound === 'number' && second.rebound >= 1, `rebound=${second.rebound}`)
check('选择器里仍只有 hc-inplace-check', JSON.stringify(await customIds()) === JSON.stringify(['hc-inplace-check']), JSON.stringify(await customIds()))
const blankV2 = await toolsOf(blank)
check('空白会话自动切到 v2 工具集（含 grep）', blankV2.tools.includes('grep'), JSON.stringify(blankV2.tools))
const detailV2 = await api('/context-domains/api/agents/detail?id=inplace-check')
check('只有当前配置', !('versions' in detailV2) && detailV2.definition.tools.includes('grep') && detailV2.activeVersion === second.version)

// ---------- 3. 再建会话并发送首轮，然后保存 v3 ----------
const running = await launch(second.version)
const sent = await rpc('session/prompt', { request: { requestId: crypto.randomUUID(), sessionId: running, mode: 'queue', content: [{ type: 'text', text: '回复 OK' }] } })
check('已发首轮的会话 prompt 被接受', sent?.accepted === true, JSON.stringify(sent))
const isStarted = await waitStarted(running)
check('会话确实已开始首轮', isStarted)
const v2ToolsOnRunning = (await toolsOf(running)).tools

const third = await save({ tools: ['glob'] })
check('v3 保存：仍是同一个稳定 ID', third.presetId === 'hc-inplace-check', `version=${third.version} presetId=${third.presetId}`)
check('v3 保存返回 rebound≥1（只切空白会话）', typeof third.rebound === 'number' && third.rebound >= 1, `rebound=${third.rebound}`)
check('选择器里仍只有 hc-inplace-check（无 v2/v3）', JSON.stringify(await customIds()) === JSON.stringify(['hc-inplace-check']), JSON.stringify(await customIds()))
const blankV3 = await toolsOf(blank)
check('空白会话切到 v3 工具集（含 glob）', blankV3.tools.includes('glob'), JSON.stringify(blankV3.tools))
const runningAfter = (await toolsOf(running)).tools
check('已发首轮会话保持 v2 工具集（read+grep，未被 v3 覆盖）',
  runningAfter.includes('read') && runningAfter.includes('grep') && !runningAfter.includes('glob'),
  `before=${JSON.stringify(v2ToolsOnRunning)} after=${JSON.stringify(runningAfter)}`)

// ---------- 4. 工作区默认列表与详情 ----------
const workspaces = await api('/context-domains/api/agents/workspaces')
const option = workspaces.presets.find((p) => p.presetId === 'hc-inplace-check')
check('工作区默认列表里自定义项是 hc-inplace-check 且 ready', option?.group === 'custom' && option?.ready === true, JSON.stringify(option))
const detailV3 = await api('/context-domains/api/agents/detail?id=inplace-check')
check('第三次编辑仍只有当前配置', !('draft' in detailV3) && !('versions' in detailV3) && detailV3.activeVersion === third.version)
await api('/context-domains/api/agents/delete', { id: 'inplace-check', expectedRevision: revision })
check('删除后宿主不再注册', !(await customIds()).includes('hc-inplace-check'))
check('删除后列表不再显示', !(await api('/context-domains/api/agents/list')).some(row => row.id === 'inplace-check'))
console.log(`\nRESULT: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
