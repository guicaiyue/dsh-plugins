// 行为对拍子进程：对指定实现（old = packages/dsh-context-domains/lib，new = modules/context-domains/src/host）
// 跑同一组 HTTP 请求与落盘操作，把可比较的观测写成 JSON。
// 用法：node probe.mjs old|new <outfile>
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = process.env.CHK_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ct1'
const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const IMPL = process.argv[2]
const OUT = process.argv[3]
if (IMPL !== 'old' && IMPL !== 'new') throw new Error('impl must be old|new')
const ROOT = path.join(CHK_TMP, 'diff')
const HOME = path.join(ROOT, IMPL, 'home')
fs.mkdirSync(ROOT, { recursive: true })
fs.rmSync(path.join(ROOT, IMPL), { recursive: true, force: true })
fs.mkdirSync(HOME, { recursive: true })
process.env.DSH_HOME = HOME

const mods = IMPL === 'old'
  ? {
      http: path.join(REPO, 'packages/dsh-context-domains/lib/http.js'),
      store: path.join(REPO, 'packages/dsh-context-domains/lib/store.js'),
      compaction: path.join(REPO, 'packages/dsh-context-domains/lib/compaction.js'),
    }
  : {
      http: path.join(REPO, 'modules/context-domains/src/host/http/router.ts'),
      store: path.join(REPO, 'modules/context-domains/src/host/store.ts'),
      compaction: path.join(REPO, 'modules/context-domains/src/host/compaction.ts'),
    }
const { registerHttp } = await import(mods.http)
const { createStore } = await import(mods.store)
const { clampBudgetTokens, budgetOf } = await import(mods.compaction)

// ── 种子：老 state.json（v7 + 旧字段 hidden）+ 用户 skill + disabled 目录 ──
const stateFile = path.join(HOME, 'context-domains', 'state.json')
fs.mkdirSync(path.dirname(stateFile), { recursive: true })
const SEED = {
  version: 7,
  compaction: { budgetTokens: 300000, at: 11 },
  disabledSkills: [{ root: 'dsh', name: 'parked-skill', at: 22 }],
  disabledPlugins: [{ provider: 'dsh-horon', entryId: 'include:horon', at: 33, pending: true }],
  providerPlugins: { 'dsh-office': 'include:office' },
  hiddenPresetSkills: ['gamma-preset', 'ghost-skill'],
  skillPresets: [
    { id: 'p1', name: '精简', description: '说明', keep: ['gamma-preset', 'alpha-user'], at: 44 },
    { id: 'p2', name: '旧字段', hidden: ['gamma-preset'], at: 55 },
  ],
  sessionPresets: { s1: 'p1' },
  updatedAt: 66,
}
fs.writeFileSync(stateFile, `${JSON.stringify(SEED, null, 2)}\n`, { mode: 0o600 })

const writeSkill = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content) }
writeSkill(path.join(HOME, 'skills', 'toggle-me', 'SKILL.md'), '# toggle\n')
writeSkill(path.join(HOME, 'skills', 'alpha-user', 'SKILL.md'), '# alpha\n')
writeSkill(path.join(HOME, 'context-domains', 'disabled', 'dsh', 'parked-skill', 'SKILL.md'), '# parked\n')
writeSkill(path.join(HOME, 'context-domains', 'disabled', 'agents', 'orphan-skill', 'SKILL.md'), '# orphan\n')
writeSkill(path.join(HOME, 'preset-skills', 'gamma-preset', 'SKILL.md'), '# gamma\n')

// ── 假服务 ────────────────────────────────────────────────────────────────
const skillDir = path.join(HOME, 'fake-skills')
fs.mkdirSync(skillDir, { recursive: true })
const skillFile = (name) => { const p = path.join(skillDir, name, 'SKILL.md'); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `# ${name}\n`); return p }
const SKILLS = [
  { name: 'alpha-user', description: 'd1', whenToUse: 'w1', source: 'user-dsh', provider: 'filesystem', path: skillFile('alpha-user') },
  { name: 'beta-plugin', description: 'd2', whenToUse: 'w2', source: 'runtime', provider: 'dsh-office', path: '' },
  { name: 'gamma-preset', description: 'd3', whenToUse: 'w3', source: 'custom', provider: 'filesystem', path: skillFile('gamma-preset') },
  { name: 'proj-skill', description: 'd4', whenToUse: '', source: 'project-dsh', provider: 'filesystem', path: skillFile('proj-skill') },
]
const PLUGIN_INFOS = [
  { entryId: 'include:harness-memory', moduleName: 'dsh-harness/memory', enabled: true },
  { entryId: 'include:office', moduleName: '@deepseek-ai/dsh-skill-office', enabled: false },
  { entryId: 'include:horon', moduleName: 'dsh-horon', enabled: true },
]
const services = {
  skills: {
    async snapshot() { return { complete: true, skills: SKILLS } },
    async get(name) { return name === 'beta-plugin' ? { name, content: 'provider-body', invocation: {} } : undefined },
    register() { return () => {} },
  },
  agentPresets: {
    async list() { return [{ id: 'p1' }, { id: 'p2' }] },
    async acquireScope(id) { return { key: `scope-${id}` } },
  },
  pluginManager: {
    async listPlugins() { return PLUGIN_INFOS },
    async setPluginEnabled(entryId, enabled) { return { application: 'applied', changed: true, entryId, enabled } },
  },
  llm: {
    async resolveModelInfo(provider, model) { return { context: { contextWindow: 1000000 }, defaultMaxTokens: 20000 } },
  },
}

const warnings = []
function makeRoute({ connection = {} } = {}) {
  let route
  const effects = []
  const ctx = {
    logger: { info() {}, warn: (...a) => warnings.push(a.map(String).join(' ')), error() {} },
    webServer: { register(value) { route = value; return () => { route.__disposed = true } } },
    effect(factory, label) { const dispose = factory(); effects.push({ label, dispose }); return dispose ?? (() => {}) },
    get(name) { return services[name] },
    connection,
  }
  return { ctx, effects, route: () => route }
}
function makeResponse() {
  return {
    statusCode: 200, headersSent: false, headers: {}, body: '', ended: false,
    writeHead(status, headers) { this.statusCode = status; this.headers = headers ?? {}; this.headersSent = true },
    end(body = '') { this.ended = true; this.body = String(body ?? '') },
  }
}
function makeRequest({ method = 'GET', url = '/context-domains/api/health', body } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  return { method, url, headers: {}, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c } }
}
const fakeBudget = () => ({ refresh() {}, status() { return { budgetTokens: 300000, tokens: 3, stepTokens: 100000, minTokens: 200000, maxTokens: 10000000, engines: 0, targets: [], degraded: [] } } })
const fakeMasker = () => ({ async applyAll() {}, status() { return { agents: 0, masked: 0, degraded: [] } } })

const store = createStore({ file: stateFile, now: () => 424242, logger: { info() {}, warn: (...a) => warnings.push(a.map(String).join(' ')), error() {} } })
await store.load()
const holder = makeRoute({})
const deps = { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: holder.ctx.logger }
registerHttp(holder.ctx, deps)
const route = holder.route()

const results = []
async function call(label, req = {}, peer = { id: 'probe-peer' }) {
  const res = makeResponse()
  await route.handler(makeRequest(req), res, peer)
  let payload
  try { payload = JSON.parse(res.body) } catch { payload = undefined }
  results.push({ label, status: res.statusCode, headers: res.headers, rawBody: res.body, payload, ended: res.ended })
}
const P = '/context-domains/api'
await call('health', { url: `${P}/health` })
await call('catalog', { url: `${P}/catalog?cwd=/tmp/fake-proj` })
await call('presets', { url: `${P}/presets?sessionId=s1` })
await call('compaction tokens=3', { method: 'POST', url: `${P}/compaction`, body: { tokens: 3 } })
await call('compaction budget=1 (clamp)', { method: 'POST', url: `${P}/compaction`, body: { budgetTokens: 1 } })
await call('compaction missing', { method: 'POST', url: `${P}/compaction`, body: {} })
await call('preset save new', { method: 'POST', url: `${P}/presets/save`, body: { name: '新预设', description: '说明', keep: ['gamma-preset', 'alpha-user'] } })
await call('preset save duplicate', { method: 'POST', url: `${P}/presets/save`, body: { name: '新预设', keep: [] } })
await call('preset save bad name', { method: 'POST', url: `${P}/presets/save`, body: { name: 'bad name!' } })
await call('preset delete empty', { method: 'POST', url: `${P}/presets/delete`, body: { id: '' } })
await call('preset delete missing', { method: 'POST', url: `${P}/presets/delete`, body: { id: 'nope' } })
await call('session-preset bad', { method: 'POST', url: `${P}/session-preset`, body: { sessionId: 's1', presetId: 'nope' } })
await call('session-preset ok', { method: 'POST', url: `${P}/session-preset`, body: { sessionId: 's1', presetId: 'p1' } })
await call('preset-skills bad name', { method: 'POST', url: `${P}/preset-skills/toggle`, body: { name: 'Not_Kebab', enabled: false } })
await call('preset-skills hide dsh-doc', { method: 'POST', url: `${P}/preset-skills/toggle`, body: { name: 'dsh-doc', enabled: false } })
await call('skills toggle escape', { method: 'POST', url: `${P}/skills/toggle`, body: { root: 'dsh', name: '../escape', enabled: false } })
await call('skills toggle off', { method: 'POST', url: `${P}/skills/toggle`, body: { root: 'dsh', name: 'toggle-me', enabled: false } })
await call('skills toggle on', { method: 'POST', url: `${P}/skills/toggle`, body: { root: 'dsh', name: 'toggle-me', enabled: true } })
await call('plugins toggle off', { method: 'POST', url: `${P}/plugins/toggle`, body: { provider: 'dsh-horon', entryId: 'include:horon', enabled: false } })
await call('plugins toggle on', { method: 'POST', url: `${P}/plugins/toggle`, body: { provider: 'dsh-horon', entryId: 'include:horon', enabled: true } })
await call('plugins link', { method: 'POST', url: `${P}/plugins/link`, body: { provider: 'dsh-official-plugins', entryId: 'include:office' } })
await call('skill read preset file', { method: 'POST', url: `${P}/skill/read`, body: { name: 'gamma-preset' } })
await call('skill read provider', { method: 'POST', url: `${P}/skill/read`, body: { name: 'beta-plugin' } })
await call('skill read unknown', { method: 'POST', url: `${P}/skill/read`, body: { name: 'ghost-skill' } })
await call('skill read disabled', { method: 'POST', url: `${P}/skill/read`, body: { name: 'parked-skill' } })
await call('skill read missing', { method: 'POST', url: `${P}/skill/read`, body: {} })
await call('unknown route', { url: `${P}/nope` })
await call('bad json', { method: 'POST', url: `${P}/compaction`, body: '{not json' })
await call('oversize body', { method: 'POST', url: `${P}/compaction`, body: 'x'.repeat(600 * 1024) })

// ── 鉴权子探针：不同 connection 形状 / peer ─────────────────────────────
const authCases = []
async function authProbe(label, connection, peer, { lateConnection = null } = {}) {
  const h = makeRoute({ connection })
  const d = { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: h.ctx.logger }
  registerHttp(h.ctx, d)
  if (lateConnection !== null) h.ctx.connection = lateConnection
  const res = makeResponse()
  await h.route().handler(makeRequest({ url: `${P}/health` }), res, peer)
  authCases.push({ label, status: res.statusCode, headers: res.headers, rawBody: res.body, ended: res.ended })
}
const PEER = { id: 'p' }
await authProbe('no creds (no peer, no rejection)', {}, undefined)
await authProbe('peer only', {}, PEER)
await authProbe('0.2 rejection 403', { requestRejection: () => 403 }, undefined)
await authProbe('0.2 rejection 401', { requestRejection: () => 401 }, undefined)
await authProbe('0.2 rejection 429 (arbitrary status)', { requestRejection: () => 429 }, undefined)
await authProbe('0.2 rejection undefined (allow)', { requestRejection: () => undefined }, undefined)
await authProbe('0.2 rejection throws', { requestRejection: () => { throw new Error('boom') } }, undefined)
await authProbe('0.2 rejection 403 + peer present', { requestRejection: () => 403 }, PEER)
await authProbe('rejection wired late (after register)', {}, undefined, { lateConnection: { requestRejection: () => 403 } })
await authProbe('connection undefined', undefined, PEER)
await authProbe('connection undefined no peer', undefined, undefined)

// ── 边角探针：缺字段 skill / 空 provider 的 plugin skill / 不可迭代 body ──
const edge = {}
{
  const h = makeRoute({})
  const edgeServices = {
    ...services,
    skills: {
      async snapshot() { return { complete: true, skills: [{ name: 'minimal', source: 'runtime', provider: 'dsh-office' }] } },
      async get() { return undefined },
      register() { return () => {} },
    },
  }
  const ctx = { ...h.ctx, get: (name) => edgeServices[name] }
  registerHttp(ctx, { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: h.ctx.logger })
  const res = makeResponse()
  await h.route().handler(makeRequest({ url: `${P}/catalog` }), res, PEER)
  edge.catalogMinimalSkill = JSON.parse(res.body)
}
{
  const h = makeRoute({})
  const edgeServices = {
    ...services,
    skills: {
      async snapshot() { return { complete: true, skills: [{ name: 'empty-provider', description: 'x', whenToUse: '', source: 'runtime', provider: '' }] } },
      async get() { return undefined },
      register() { return () => {} },
    },
  }
  const ctx = { ...h.ctx, get: (name) => edgeServices[name] }
  registerHttp(ctx, { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: h.ctx.logger })
  const res = makeResponse()
  await h.route().handler(makeRequest({ url: `${P}/catalog` }), res, PEER)
  edge.catalogEmptyProvider = JSON.parse(res.body)
}
{
  // POST 但请求体不可迭代（没有 Symbol.asyncIterator）
  const h = makeRoute({})
  registerHttp(h.ctx, { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: h.ctx.logger })
  const res = makeResponse()
  const req = { method: 'POST', url: `${P}/compaction`, headers: {} }
  await h.route().handler(req, res, PEER)
  edge.nonIterableBody = { status: res.statusCode, body: res.body }
}
{
  // body 是合法 JSON 但不是对象：null / 数字
  const h = makeRoute({})
  registerHttp(h.ctx, { store, config: {}, budget: fakeBudget(), presetMasker: fakeMasker(), logger: h.ctx.logger })
  for (const [label, text] of [['null', 'null'], ['number', '5'], ['array', '[1,2]']]) {
    const res = makeResponse()
    await h.route().handler(makeRequest({ method: 'POST', url: `${P}/compaction`, body: text }), res, PEER)
    edge[`nonObjectBody:${label}`] = { status: res.statusCode, body: res.body }
  }
}

// ── 直接函数探针（预算函数） ────────────────────────────────────────────
const fnProbes = {
  clamp: [undefined, NaN, 0, 1, 200000, 200001, 250000, 300000, 999999999, Infinity, -5].map((v) => [String(v), clampBudgetTokens(v)]),
  budgetOf: [undefined, {}, { compaction: {} }, { compaction: { budgetTokens: 1 } }, { compaction: { budgetTokens: '300000' } }, { compaction: { budgetTokens: 1234567 } }].map((d) => [JSON.stringify(d), budgetOf(d)]),
}

// ── 落盘快照 ────────────────────────────────────────────────────────────
const stateRaw = fs.readFileSync(stateFile, 'utf8')
const stateStat = fs.statSync(stateFile)
const tree = []
function walk(dir, rel = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name)
    const r = rel === '' ? entry.name : `${rel}/${entry.name}`
    if (entry.isDirectory()) { tree.push(`d ${r}`); walk(full, r) } else {
      const st = fs.statSync(full)
      tree.push(`f ${r} ${st.size} ${(st.mode & 0o777).toString(8)}`)
    }
  }
}
for (const dir of ['context-domains', 'skills']) walk(path.join(HOME, dir), dir)

const out = {
  impl: IMPL, home: HOME, results, authCases, edge, fnProbes,
  effects: holder.effects.map((e) => e.label),
  route: { kind: route?.kind, path: route?.path, auth: route?.auth, hasHandler: typeof route?.handler === 'function' },
  warnings,
  stateRaw, stateMode: (stateStat.mode & 0o777).toString(8), tree,
}
fs.writeFileSync(OUT, JSON.stringify(out, null, 2))
console.log(`probe ${IMPL}: ${results.length} requests, ${authCases.length} auth cases, state ${stateRaw.length} bytes, warnings ${warnings.length}`)
