#!/usr/bin/env node
// 发布态真实行为验收（H1 的核心）：把**打好的 tarball**装进全新隔离 DSH，真的准备 Horon 运行时
// （真实 uv + Python 3.12 + `requirements.lock.txt`），然后用真实数据把「装完就能用」逐条验一遍。
//
// 验什么：
//   1. tarball 安装：`dsh plugin --profile web add <tgz>` 之后 profile 依赖是 tarball、bundles 启用；
//   2. 运行时：`POST /dsh-horon/_dsh/prepare` + 轮询 `_dsh/status` 到 `local.ready`（默认 15 分钟上限）；
//   3. `horon` 工具（装好的包里的 `apply`，真 spawn 本地 Python）：`login` / `create_concept` /
//      `read_concept` / `list_tags` / `set … when_to_read`（造出待审快照）；
//   4. skill provider：`horon-cli` + `horon-project`（正文可读，`horon-cli` 是改写后的手册）；
//   5. HTTP：`/dsh-horon/_dsh/{status,graph,maintenance/manual}`、`/dsh-horon/api/{sessions,reviews,
//      concepts/search,concepts/<id>,neighborhood/<id>}`、`POST /dsh-horon/api/{audit,reviews/<id>/
//      approve,reviews/<id>/rollback}` 全 200 且数据正确；**`/dsh-horon/` 404**（旧静态控制台已删）；
//   6. K13：`K13_PACKAGE_SOURCE=<tgz>` 跑 17 条页面测试（12 页，白名单 0 条）。
//
// 坐标（都可覆盖）：端口 13264（K13 用 13265）；隔离根 /home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime。
// 隔离：`DSH_HOME` 与 `HOME` 都钉到隔离目录（脚本自己钉，并核对子进程真的拿到）；不碰 `~/.dsh` /
// `~/.horon`。跑完停进程、清隔离目录（失败时把证据留在 build/release/runtime-evidence/）。
//
// 用法：
//   node tools/release/check-runtime.mjs [--tgz <tarball>] [--port 13264] [--skip-pack] [--skip-k13] [--keep-iso]
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { authenticate, prepareHoronRuntime, runtimeEnv, seedDatabase } from '../../packages/dsh-harness/tests/pages/horon-runtime.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// 隔离根可用环境变量覆盖（并行检查时各用各的目录，避免互删）；默认仍在 /home/xirizhi/work/tmp 下。
const DEFAULT_ISO_ROOT =
  process.env.RUNTIME_DRILL_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime'
const K13_ISO_ROOT =
  process.env.RUNTIME_DRILL_K13_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-h1/k13'
const DSH_BIN = process.env.K13_DSH_BIN ?? path.join(process.env.HOME ?? '', 'work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js')

function parseArgs(argv) {
  const args = { tgz: null, port: 13264, k13Port: 13265, skipPack: false, skipK13: false, keepIso: false }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = () => {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) fail(`${flag} 需要一个值`)
      i += 1
      return next
    }
    if (flag === '--tgz') args.tgz = path.resolve(value())
    else if (flag === '--port') args.port = Number(value())
    else if (flag === '--k13-port') args.k13Port = Number(value())
    else if (flag === '--skip-pack') args.skipPack = true
    else if (flag === '--skip-k13') args.skipK13 = true
    else if (flag === '--keep-iso') args.keepIso = true
    else if (flag === '--help' || flag === '-h') {
      console.log('用法：node tools/release/check-runtime.mjs [--tgz <tarball>] [--port 13264] [--skip-pack] [--skip-k13] [--keep-iso]')
      process.exit(0)
    } else fail(`unknown argument ${flag}`)
  }
  return args
}

function fail(message) {
  console.error(`check-runtime failed: ${message}`)
  process.exit(1)
}

const args = parseArgs(process.argv.slice(2))
if (![13264, 13265, 13266, 13267].includes(args.port)) fail(`端口必须在 13264–13267（实际 ${args.port}）`)
if (![13264, 13265, 13266, 13267].includes(args.k13Port)) fail(`K13 端口必须在 13264–13267（实际 ${args.k13Port}）`)
if (args.port === args.k13Port) fail('两个端口不能相同')
if (!/^\/home\/xirizhi\/work\/tmp\//.test(DEFAULT_ISO_ROOT)) fail(`隔离根必须在 /home/xirizhi/work/tmp/ 下（实际 ${DEFAULT_ISO_ROOT}）`)
if (!fs.existsSync(DSH_BIN)) fail(`找不到 DSH：${DSH_BIN}`)

const ISO_ROOT = DEFAULT_ISO_ROOT
const DSH_HOME = path.join(ISO_ROOT, 'home')
const USER_HOME = path.join(ISO_ROOT, 'home-user')
const EVIDENCE = path.join(ISO_ROOT, 'evidence')
process.env.DSH_HOME = DSH_HOME
process.env.HOME = USER_HOME
const childEnv = () => ({ ...process.env, ...runtimeEnv(), DSH_HOME, HOME: USER_HOME })

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function portFree(port) {
  const listing = spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? ''
  return !listing.split('\n').some((line) => line.includes(`:${port} `))
}

let server = null
let serverLog = ''

async function startDsh(port) {
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--trusted-host', `127.0.0.1:${port}`],
      { cwd: ROOT, env: childEnv(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      serverLog = chunks.join('')
      fs.writeFileSync(path.join(EVIDENCE, 'dsh.log'), serverLog)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 60_000
    const timer = setInterval(() => {
      const match = /dsh web: (http:\/\/\S+)/.exec(serverLog)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${serverLog.slice(0, 2000)}`))
      }
    }, 150)
  })
}

async function stopDsh() {
  if (server === null) return
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {
    server.kill('SIGTERM')
  }
  for (let i = 0; i < 60; i += 1) {
    if (portFree(args.port)) break
    await sleep(100)
  }
  server = null
}

function run(label, command, commandArgs, { env = childEnv(), cwd = ROOT, timeout = 900_000 } = {}) {
  console.log(`== ${label}`)
  const result = spawnSync(command, commandArgs, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  return result
}

async function httpJson(base, cookie, pathname, { method = 'GET', body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, text, json }
}

// ── 0. 清场 ────────────────────────────────────────────────────────────────
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
fs.mkdirSync(DSH_HOME, { recursive: true })
fs.mkdirSync(USER_HOME, { recursive: true })
fs.mkdirSync(EVIDENCE, { recursive: true })

// ── 1. tarball ────────────────────────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8'))
let tgz = args.tgz ?? path.join(ROOT, 'build/release', `dsh-harness-${pkg.version}.tgz`)
if (args.tgz === null && !args.skipPack) {
  const pack = run('release:pack', process.execPath, [path.join(ROOT, 'tools/release/pack.mjs')])
  if (pack.status !== 0) fail(`release:pack 退出码 ${String(pack.status)}`)
}
if (!fs.existsSync(tgz)) fail(`找不到 tarball ${tgz}（先跑 pnpm -s release:pack 或 --tgz）`)
console.log(`== 安装源 tarball：${tgz}`)
console.log(`== 隔离：DSH_HOME=${DSH_HOME} HOME=${USER_HOME} 端口=${args.port}`)

let exitCode = 0
try {
  // ── 2. 装进隔离 profile ───────────────────────────────────────────────────
  const install = run('安装 tarball 进隔离 profile（dsh plugin add）', process.execPath, [
    DSH_BIN,
    'plugin',
    '--profile',
    'web',
    'add',
    tgz,
  ])
  check('dsh plugin add <tgz> 退出码 0', install.status === 0, `status=${String(install.status)}`)
  const profileDir = path.join(DSH_HOME, 'profiles', 'web')
  const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  check('profile 依赖是这次装的 tarball', typeof profile.dependencies?.['dsh-harness'] === 'string' && /\.tgz$/.test(profile.dependencies['dsh-harness']), String(profile.dependencies?.['dsh-harness']))
  check('profile bundles 启用了 dsh-harness', (profile?.dsh?.profile?.bundles ?? []).includes('dsh-harness'), JSON.stringify(profile?.dsh?.profile?.bundles))
  const installedDir = path.join(profileDir, 'node_modules', 'dsh-harness')
  for (const rel of [
    'lib/modules/memory/assets/horon-src/frontend/cli.py',
    'lib/modules/memory/assets/horon-src/run_gateway.py',
    'lib/modules/memory/assets/horon-src/requirements.lock.txt',
    'lib/modules/memory/assets/horon-src/.agents/skills/horon-cli/SKILL.md',
    'lib/modules/memory/assets/skills/horon-cli/SKILL.md',
  ]) {
    check(`装好的包里有 ${rel}`, fs.existsSync(path.join(installedDir, ...rel.split('/'))))
  }
  // 不连真 GitHub：把 distribution 的 apiBase 钉到本地关闭端口（只影响「插件更新」页）。
  fs.writeFileSync(
    path.join(profileDir, 'cordis.patch.yml'),
    '- id: harness-distribution\n  name: dsh-harness/distribution\n  config:\n    apiBase: http://127.0.0.1:9\n',
  )

  // ── 3. 起 DSH + 换 cookie ─────────────────────────────────────────────────
  const { url } = await startDsh(args.port)
  const base = `http://127.0.0.1:${args.port}`
  const token = new URL(url).searchParams.get('token')
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  const cookie = await authenticate(url)
  await sleep(500)
  const statusAnon = await fetch(`${base}/dsh-horon/_dsh/status`)
  check('memory 状态路由在认证栅栏后（匿名 401）', statusAnon.status === 401, `status=${statusAnon.status}`)

  // ── 4. 真实运行时 ────────────────────────────────────────────────────────
  const prepared = await prepareHoronRuntime(base, cookie, { log: (line) => console.log(line) })
  fs.writeFileSync(path.join(EVIDENCE, 'horon-status.json'), JSON.stringify(prepared.status, null, 2))
  check('Horon 本地运行时准备好（真实 uv + Python 3.12 + requirements.lock.txt）', prepared.ready, prepared.ready ? `${prepared.seconds}s` : String(prepared.error))
  if (!prepared.ready) throw new Error(`运行时没准备好：${prepared.error ?? 'unknown'}`)
  const localStatus = prepared.status.local ?? {}
  check('运行时用的是随包源码（horon-src 复制到 runtime/local/src）', String(localStatus.sourceDir).includes('horon-src'), String(localStatus.sourceDir))
  const pyVersion = spawnSync(String(localStatus.python), ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], {
    encoding: 'utf8',
  })
  check(
    'venv 里的 Python 是 3.12（真实解释器自报版本）',
    pyVersion.status === 0 && (pyVersion.stdout ?? '').trim() === '3.12',
    `${String(localStatus.python)} → ${(pyVersion.stdout ?? '').trim()}${(pyVersion.stderr ?? '').trim() ? ` err=${(pyVersion.stderr ?? '').trim().slice(-200)}` : ''}`,
  )
  const seeded = seedDatabase(prepared.status, { log: (line) => console.log(line) })
  check('建空 Horon 库（backend.db.create_database）', fs.existsSync(String(localStatus.dbFile)), seeded.detail)

  // ── 5. 装好的包里的工具 + skill provider（真 spawn 本地 Python） ─────────────
  const driverFile = path.join(ISO_ROOT, 'tool-driver.mjs')
  const driverOut = path.join(ISO_ROOT, 'tool-driver.json')
  fs.writeFileSync(
    driverFile,
    `import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkgDir = process.argv[2]
const memory = await import(pathToFileURL(path.join(pkgDir, 'lib/modules/memory/memory.js')).href)
const tools = new Map()
const providers = []
const handlers = new Map()
const ctx = {
  logger: { warn: () => {}, info: () => {}, error: () => {} },
  tools: { register: (def) => tools.set(def.name, def) },
  systemPrompt: { section: () => {} },
  skills: { registerProvider: (make) => providers.push(make()) },
  webServer: { register: () => {} },
  connection: {},
  effect: (run) => { const stop = run(); return () => stop?.() },
  inject: (_deps, run) => run(ctx),
  get: () => undefined,
  on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
  fiber: { entry: { options: { id: 'harness-memory' } } },
}
memory.apply(ctx, { skills: true, project: true, hooks: false })

const skills = []
for (const provider of providers) {
  const listed = await provider.list({})
  for (const candidate of listed) {
    const got = await provider.get(candidate, { cwd: process.cwd() })
    skills.push({ name: candidate.name, provider: candidate.provider, locator: candidate.locator, contentChars: String(got.content ?? '').length, head: String(got.content ?? '').slice(0, 120) })
  }
}
const tool = tools.get('horon')
if (tool === undefined) throw new Error('the packaged module did not register the horon tool')
const results = []
for (const args of JSON.parse(process.argv[3])) {
  const out = await tool.execute({ args }, { agent: { id: 'check-runtime', session: { header: { cwd: process.cwd() } } } })
  results.push({ args, out: String(out).slice(0, 600) })
}
fs.writeFileSync(process.argv[4], JSON.stringify({ skills, results }))
`,
  )
  const driver = run(
    '驱动装好的包里的 horon 工具 / skill provider',
    process.execPath,
    [
      driverFile,
      installedDir,
      JSON.stringify([
        ['login'],
        ['create_concept', 'check-runtime 验收节点', '--when-to-read', '当要核对发布态 Horon 运行时是否可用时', '--content', '发布态验收：这条节点由 tools/release/check-runtime.mjs 通过装好的包创建。'],
        ['set', 'check-runtime 验收节点', 'when_to_read', '当要核对发布态 Horon 运行时是否可用时（已改）'],
        ['list_tags'],
        ['read_concept', 'check-runtime 验收节点'],
      ]),
      driverOut,
    ],
    { env: childEnv(), timeout: 600_000 },
  )
  check('装好的包能驱动 horon 工具（login/create_concept/set/list_tags/read_concept）', driver.status === 0, (driver.stderr ?? '').trim().slice(-400))
  let driven = { skills: [], results: [] }
  try {
    driven = JSON.parse(fs.readFileSync(driverOut, 'utf8'))
    check('工具驱动输出是 JSON（技能 + 工具结果）', Array.isArray(driven.results) && driven.results.length === 5)
  } catch (error) {
    check('工具驱动输出是 JSON（技能 + 工具结果）', false, error instanceof Error ? error.message : String(error))
  }
  fs.writeFileSync(path.join(EVIDENCE, 'tool-driver.json'), JSON.stringify(driven, null, 2))
  const skillNames = driven.skills.map((skill) => skill.name)
  check('技能列表含 horon-cli 与 horon-project', JSON.stringify(skillNames) === JSON.stringify(['horon-cli', 'horon-project']), JSON.stringify(skillNames))
  const cli = driven.skills.find((skill) => skill.name === 'horon-cli')
  check('horon-cli 正文是改写后的手册（有正文，且不带上游「每次新会话先 login」原文）', (cli?.contentChars ?? 0) > 2000 && !String(cli?.head ?? '').includes('每次新会话（包括上下文压缩之后）'), `chars=${String(cli?.contentChars)} head=${String(cli?.head ?? '').slice(0, 60)}`)
  const byCmd = new Map(driven.results.map((row) => [row.args[0], row.out]))
  check('horon login 有输出（不是错误文本）', /boot|记忆|Horon|概念|节点/i.test(String(byCmd.get('login') ?? '')) && !/error|Traceback/i.test(String(byCmd.get('login') ?? '')), String(byCmd.get('login') ?? '').slice(0, 160))
  check('horon create_concept 成功（回显节点名）', String(byCmd.get('create_concept') ?? '').includes('check-runtime 验收节点'), String(byCmd.get('create_concept') ?? '').slice(0, 160))
  // 注意：本机没有 OpenRouter 凭证时，写操作会跟一条 `Post-commit hook failed: … 401`（embedding），
  // 那是环境噪音，成功与否看 cli 的 `Success.` 前缀。
  check('horon set when_to_read 成功（cli 回 Success）', String(byCmd.get('set') ?? '').startsWith('Success.'), String(byCmd.get('set') ?? '').slice(0, 160))
  check('horon list_tags 有 Tag 清单', /记忆入库|boot|Tag/i.test(String(byCmd.get('list_tags') ?? '')), String(byCmd.get('list_tags') ?? '').slice(0, 160))
  check('horon read_concept 读回正文', String(byCmd.get('read_concept') ?? '').includes('发布态验收'), String(byCmd.get('read_concept') ?? '').slice(0, 160))

  // ── 6. HTTP 真实行为 ─────────────────────────────────────────────────────
  const status = await httpJson(base, cookie, '/dsh-horon/_dsh/status')
  check('GET /dsh-horon/_dsh/status 200 且 local.ready', status.status === 200 && status.json?.local?.ready === true, `status=${status.status} ready=${String(status.json?.local?.ready)}`)
  const root404 = await httpJson(base, cookie, '/dsh-horon/')
  check('GET /dsh-horon/ 404（旧静态控制台已删）', root404.status === 404, `status=${root404.status}`)
  const graph = await httpJson(base, cookie, '/dsh-horon/_dsh/graph')
  const nodes = graph.json?.nodes ?? []
  check(
    'GET /dsh-horon/_dsh/graph 200 且含刚建的节点',
    graph.status === 200 && nodes.some((node) => String(node.name ?? '').includes('check-runtime 验收节点')),
    `status=${graph.status} nodes=${nodes.length}`,
  )
  const manual = await httpJson(base, cookie, '/dsh-horon/_dsh/maintenance/manual?name=horon-cli')
  check('GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli 200（手册随包）', manual.status === 200 && String(manual.json?.content ?? '').length > 2000 && String(manual.json?.path ?? '').endsWith(path.join('.agents', 'skills', 'horon-cli', 'SKILL.md')), `status=${manual.status} chars=${String(manual.json?.content ?? '').length}`)
  for (const [pathname, why] of [
    ['/dsh-horon/api/sessions', '解剖页会话列表'],
    ['/dsh-horon/api/reviews', '审核页待审列表'],
  ]) {
    const res = await httpJson(base, cookie, pathname)
    check(`GET ${pathname} 200 且是数组（${why}）`, res.status === 200 && Array.isArray(res.json), `status=${res.status} ${res.text.slice(0, 160)}`)
  }
  const search = await httpJson(base, cookie, `/dsh-horon/api/concepts/search?q=${encodeURIComponent('check-runtime')}`)
  const hits = Array.isArray(search.json) ? search.json : []
  check('GET /dsh-horon/api/concepts/search 200 且搜到刚建的节点', search.status === 200 && hits.length >= 1, `status=${search.status} hits=${hits.length}`)
  const conceptId = Number(hits[0]?.id ?? 0)
  const concept = conceptId > 0 ? await httpJson(base, cookie, `/dsh-horon/api/concepts/${conceptId}`) : { status: 0, text: 'no id' }
  check('GET /dsh-horon/api/concepts/<id> 200', concept.status === 200, `status=${concept.status} id=${conceptId}`)
  const neighborhood = conceptId > 0 ? await httpJson(base, cookie, `/dsh-horon/api/neighborhood/${conceptId}`) : { status: 0, text: 'no id' }
  check('GET /dsh-horon/api/neighborhood/<id> 200（解剖页邻居）', neighborhood.status === 200, `status=${neighborhood.status}`)
  const audit = await httpJson(base, cookie, '/dsh-horon/api/audit', { method: 'POST', body: {} })
  check('POST /dsh-horon/api/audit 200', audit.status === 200, `status=${audit.status} ${audit.text.slice(0, 160)}`)
  const reviews = await httpJson(base, cookie, '/dsh-horon/api/reviews')
  const items = Array.isArray(reviews.json) ? reviews.json : []
  const mine = items.find((item) => String(item?.concept_name ?? '').includes('check-runtime 验收节点'))
  const reviewId = Number(mine?.concept_id ?? 0)
  check(
    '审核列表里出现刚改过的节点（set when_to_read 生成了快照）',
    reviewId > 0,
    `reviewId=${reviewId} items=${items.length} names=${JSON.stringify(items.map((item) => item?.concept_name))}`,
  )
  if (reviewId > 0) {
    const approve = await httpJson(base, cookie, `/dsh-horon/api/reviews/${reviewId}/approve`, { method: 'POST', body: {} })
    check('POST /dsh-horon/api/reviews/<id>/approve 200', approve.status === 200, `status=${approve.status}`)
    // 再造一条快照，验回退。
    const again = run(
      '再改一次节点（造一条可回退的快照）',
      process.execPath,
      [
        driverFile,
        installedDir,
        JSON.stringify([['set', 'check-runtime 验收节点', 'when_to_read', '当要核对发布态 Horon 运行时是否可用时（回退用）']]),
        driverOut,
      ],
      { env: childEnv(), timeout: 300_000 },
    )
    check('第二次 set 退出码 0', again.status === 0, (again.stderr ?? '').trim().slice(-300))
    const reviews2 = await httpJson(base, cookie, '/dsh-horon/api/reviews')
    const items2 = Array.isArray(reviews2.json) ? reviews2.json : []
    const mine2 = items2.find((item) => String(item?.concept_name ?? '').includes('check-runtime 验收节点'))
    const review2 = Number(mine2?.concept_id ?? 0)
    const rollback =
      review2 > 0
        ? await httpJson(base, cookie, `/dsh-horon/api/reviews/${review2}/rollback`, { method: 'POST', body: {} })
        : { status: 0, text: `no pending snapshot: ${JSON.stringify(items2.map((item) => item?.concept_name))}` }
    check('POST /dsh-horon/api/reviews/<id>/rollback 200', rollback.status === 200, `status=${rollback.status} review2=${review2}`)
    const afterRollback = await httpJson(base, cookie, `/dsh-horon/api/concepts/${conceptId}`)
    const whenToRead = String(afterRollback.json?.when_to_read ?? afterRollback.json?.concept?.when_to_read ?? '')
    check(
      '回退后数据回到已批准的版本（when_to_read 是「（已改）」那次）',
      afterRollback.status === 200 && whenToRead.includes('（已改）'),
      `status=${afterRollback.status} when_to_read=${whenToRead.slice(0, 80)}`,
    )
  }

  await stopDsh()
  check(`端口 ${args.port} 已释放`, portFree(args.port))

  // ── 7. K13：发布态整包页面测试（白名单 0 条） ─────────────────────────────
  if (!args.skipK13) {
    const k13 = run(
      'K13 发布态页面测试（K13_PACKAGE_SOURCE=<tgz>）',
      path.join(ROOT, 'node_modules', '.bin', 'playwright'),
      ['test'],
      {
        cwd: path.join(ROOT, 'packages/dsh-harness'),
        env: {
          ...childEnv(),
          K13_PACKAGE_SOURCE: tgz,
          K13_PORT: String(args.k13Port),
          K13_ISO_ROOT,
          K13_CHROME: process.env.K13_CHROME ?? '/usr/bin/google-chrome-stable',
        },
        timeout: 1_800_000,
      },
    )
    const summary = /(\d+) passed/.exec(k13.stdout ?? '')
    check('K13 发布态 17 条全过（12 页，白名单 0 条）', k13.status === 0 && summary !== null && Number(summary[1]) === 17, summary === null ? '没解析到 N passed' : `${summary[1]} passed`)
    check(`K13 端口 ${args.k13Port} 已释放`, portFree(args.k13Port))
  }
} catch (error) {
  console.error(`check-runtime 异常：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  exitCode = 1
} finally {
  await stopDsh().catch(() => {})
  if (failures.length > 0) exitCode = 1
  const keep = path.join(ROOT, 'build/release/runtime-evidence')
  if (fs.existsSync(EVIDENCE)) {
    fs.rmSync(keep, { recursive: true, force: true })
    fs.mkdirSync(keep, { recursive: true })
    fs.cpSync(EVIDENCE, keep, { recursive: true })
    console.log(`   证据留档：${keep}`)
  }
  if (!args.keepIso) {
    fs.rmSync(ISO_ROOT, { recursive: true, force: true })
    console.log(`   隔离目录已清理：${ISO_ROOT}（${fs.existsSync(ISO_ROOT) ? '仍存在！' : '已删除'}）`)
  }
  console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
  for (const failure of failures) console.error(`  - ${failure}`)
  if (exitCode === 0) console.log('发布态 Horon 运行时验收通过')
  process.exit(exitCode)
}
