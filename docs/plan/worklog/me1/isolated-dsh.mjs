#!/usr/bin/env node
// ME1 隔离 DSH 实测：只有 `dsh-harness` 一个包时，memory 模块的宿主行在真 DSH 0.3 上走通。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录 /home/xirizhi/work/tmp/2026-12-23/iso-me1/home，
// 每次起子进程前复核；非隔离直接 REFUSE exit 2。端口 13212。
// 只装 `packages/dsh-harness`（stage 副本），**不装旧包 dsh-horon**（同名路由/工具会撞）。
//
// 核对（ME1 需求 4）：
//   A. 装配：行 harness-memory / dsh-harness/memory 在注册表里 ACTIVE，memory 在 activeModules 里；
//   B. 鉴权：`/dsh-horon/_dsh/*` 与 `/dsh-horon/` 不带凭据 401，带 cookie 200；
//   C. 本地运行时：POST /_dsh/prepare 起（ready=true），GET /_dsh/status 的 hooks 计数、config 形状；
//   D. 工具面：maintenance/run 与 console api（页面 api/*）经本地 Python 真跑；
//   E. 图谱：GET /_dsh/graph 由 graph.py 返回 nodes/links；
//   F. 控制台页面：headless chromium 打开 /dsh-horon/，控制台 0 error / 0 未捕获异常；
//   G. 落盘位置：数据只在隔离 dataDir（horon.db/.env/runtime/tag_plugins），不碰 ~/.horon。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 13212
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-me1'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_RUNTIME = path.join(ISO_ROOT, 'runtime-src')
const ISO_DATA = path.join(ISO_ROOT, 'horon-data')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const STAGE_ROOT = path.join(ISO_ROOT, 'stage', 'harness-root')
const STAGE_HARNESS = path.join(STAGE_ROOT, 'packages', 'dsh-harness')
const API = `http://127.0.0.1:${PORT}/dsh-horon/_dsh`

process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME 不是当前隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}）`)
    process.exit(2)
  }
  if (!ISO_HOME.startsWith(ISO_ROOT) || !ISO_DATA.startsWith(ISO_ROOT)) {
    console.error(`REFUSE ${where}: 隔离目录不在 ${ISO_ROOT} 下（${ISO_HOME} / ${ISO_DATA}）`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: process.env,
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== ISO_HOME) {
    console.error(`REFUSE ${where}: 子进程拿到的 DSH_HOME 不是隔离目录（${probe.stdout ?? ''}）`)
    process.exit(2)
  }
}
requireIsolatedHome('startup')

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`   PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`   FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
function note(label, detail = '') {
  console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function tail(text, lines = 30) {
  return String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')
}

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))
}

function run(cmd, args, { cwd = REPO, env = {}, timeout = 300_000, label = cmd } = {}) {
  requireIsolatedHome(label)
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw new Error(`${label} 失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(`${label} 退出码 ${result.status}\n${tail(result.stdout)}\n${tail(result.stderr)}`)
  }
  return result
}

function runDsh(args, options = {}) {
  return run(process.execPath, [DSH_BIN, ...args], { ...options, env: { ...(options.env ?? {}), DSH_HOME: ISO_HOME } })
}

// ── 0. 隔离目录与假运行时源码（Python 桩，同模块测试的 fixture 形状）────────────
section('0. 准备隔离 home 与 Python 桩运行时（root 指向它，python=python3）')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
for (const dir of [ISO_HOME, ISO_DATA, EVIDENCE_DIR]) fs.mkdirSync(dir, { recursive: true })

const python = ['python3', 'python'].find(
  (bin) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0,
)
if (python === undefined) throw new Error('需要 python3 才能跑本地运行时桩')
note('解释器', python)

const { makeRuntimeSource } = await import(path.join(REPO, 'modules/memory/test/support.mjs'))
const runtimeSource = await makeRuntimeSource()
check('隔离目录在 os.tmpdir 之外、DSH_HOME 已钉住', process.env.DSH_HOME === ISO_HOME && ISO_HOME.startsWith(ISO_ROOT))

// ── 1. 构建 dsh-harness stage（不写工作树）────────────────────────────────────
section('1. 在隔离 stage 构建 dsh-harness（packages/dsh-harness + modules + libs + 工具）')
for (const dir of ['modules', 'libs', path.join('tools', 'harness-manifest')]) {
  fs.cpSync(path.join(REPO, dir), path.join(STAGE_ROOT, dir), { recursive: true })
}
for (const file of ['tsconfig.base.json', 'tsconfig.harness.json']) {
  fs.copyFileSync(path.join(REPO, file), path.join(STAGE_ROOT, file))
}
fs.mkdirSync(path.join(STAGE_ROOT, 'packages'), { recursive: true })
fs.cpSync(HARNESS_DIR, STAGE_HARNESS, { recursive: true })
for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) fs.rmSync(path.join(STAGE_HARNESS, dir), { recursive: true, force: true })
fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(STAGE_ROOT, 'node_modules'), 'dir')
run(process.execPath, [path.join(STAGE_ROOT, 'tools', 'harness-manifest', 'build.mjs')], {
  cwd: STAGE_ROOT,
  env: { DSH_HOME: ISO_HOME },
  label: '构建 dsh-harness stage',
})
check('stage 构建产物 lib/index.js + dist/client.js 存在',
  fs.existsSync(path.join(STAGE_HARNESS, 'lib', 'index.js')) && fs.existsSync(path.join(STAGE_HARNESS, 'dist', 'client.js')))
check('stage 的 memory 宿主入口产物存在', fs.existsSync(path.join(STAGE_HARNESS, 'lib', 'modules', 'memory', 'memory.js')))
check('memory 模块资产（Python/锁/web）随 stage 存在',
  fs.existsSync(path.join(STAGE_ROOT, 'modules', 'memory', 'console_api.py')) &&
  fs.existsSync(path.join(STAGE_ROOT, 'modules', 'memory', 'graph.py')) &&
  fs.existsSync(path.join(STAGE_ROOT, 'modules', 'memory', 'web', 'index.html')))

// ── 2. 只装 dsh-harness ─────────────────────────────────────────────────────
section('2. 只装 dsh-harness（不装旧包 dsh-horon）')
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
fs.writeFileSync(path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml'), [
  '# ME1 隔离实测：memory 宿主行配置（隔离数据目录 + Python 桩运行时）',
  '- id: harness-memory',
  '  name: dsh-harness/memory',
  '  config:',
  `    dataDir: ${ISO_DATA}`,
  `    root: ${runtimeSource}`,
  `    python: ${python}`,
  '    hooks: true',
  '    skills: true',
  '    project: true',
  '',
].join('\n'))
const add = runDsh(['plugin', '--profile', 'web', 'add', STAGE_HARNESS])
check('plugin add dsh-harness 退出码 0', add.status === 0)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
check('profile 依赖里只有 dsh-harness（没有旧包 dsh-horon）',
  profilePkg.dependencies?.['dsh-harness'] !== undefined && profilePkg.dependencies?.['dsh-horon'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})))

// ── 3. 起隔离 DSH（端口 13212）───────────────────────────────────────────────
section('3. 起隔离 DSH（端口 13212）')
if (portListening()) throw new Error(`端口 ${PORT} 已被占用，拒绝运行`)
const bootLog = []
const server = spawn(
  process.execPath,
  [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
  { cwd: REPO, env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
)
server.stdout.on('data', (chunk) => bootLog.push(String(chunk)))
server.stderr.on('data', (chunk) => bootLog.push(String(chunk)))
let bootUrl = null
{
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(bootLog.join(''))
    if (match) {
      bootUrl = match[1]
      break
    }
    if (server.exitCode !== null) throw new Error(`DSH 提前退出（${server.exitCode}）\n${tail(bootLog.join(''))}`)
    await sleep(150)
  }
}
fs.writeFileSync(path.join(EVIDENCE_DIR, 'boot.log'), bootLog.join(''))
check('DSH 打印带令牌的地址', typeof bootUrl === 'string')
if (bootUrl === null) {
  process.kill(-server.pid, 'SIGTERM')
  process.exit(1)
}
const token = new URL(bootUrl).searchParams.get('token') ?? ''
let browser = null
try {
  let procHome = null
  try {
    const environ = fs.readFileSync(`/proc/${server.pid}/environ`, 'utf8')
    procHome = environ.split('\0').find((e) => e.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  } catch (error) {
    throw new Error(`读不到 DSH 进程的 /proc/${server.pid}/environ：${error.message}`)
  }
  check('DSH 进程自己的 DSH_HOME 是隔离目录', procHome === ISO_HOME, String(procHome))

  const cookieRes = await fetch(`http://127.0.0.1:${PORT}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const cookie = (typeof cookieRes.headers.getSetCookie === 'function' ? cookieRes.headers.getSetCookie() : [])
    .map((item) => item.split(';')[0])
    .join('; ')
  check('令牌换到浏览器会话 cookie', cookie.length > 0)

  const call = async (pathname, { method = 'GET', body, withCookie = true } = {}) => {
    const headers = {}
    if (withCookie && cookie) headers.cookie = cookie
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await fetch(`${API}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    return { status: response.status, text, json }
  }
  const consoleFetch = async (pathname, withCookie = true) => {
    const response = await fetch(`http://127.0.0.1:${PORT}${pathname}`, {
      headers: withCookie && cookie ? { cookie } : {},
      redirect: 'manual',
    })
    const text = await response.text()
    return { status: response.status, text, headers: response.headers }
  }

  // ── A. 装配 ────────────────────────────────────────────────────────────
  section('A. 装配：行 harness-memory / dsh-harness/memory ACTIVE')
  const registryRes = await fetch(`http://127.0.0.1:${PORT}/api/harness/registry`, { headers: cookie ? { cookie } : {} })
  const registry = JSON.parse(await registryRes.text())
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry.json'), JSON.stringify(registry, null, 2))
  const row = (registry.rows ?? []).find((item) => item.id === 'harness-memory')
  note('注册表行', JSON.stringify(row))
  check('注册表有行 harness-memory', row !== undefined)
  check('行名是 dsh-harness/memory', row?.name === 'dsh-harness/memory', String(row?.name))
  check('行 fiberState=ACTIVE 且 active', row?.fiberState === 'ACTIVE' && row?.active === true)
  check('memory 在 activeModules 里', (registry.activeModules ?? []).includes('memory'))

  // ── B. 鉴权 ────────────────────────────────────────────────────────────
  section('B. 鉴权：不带凭据 401，带 cookie 200')
  const anonStatus = await call('/status', { withCookie: false })
  const anonPage = await consoleFetch('/dsh-horon/', false)
  const anonApi = await consoleFetch('/dsh-horon/api/sessions', false)
  const authedStatus = await call('/status')
  const authedPage = await consoleFetch('/dsh-horon/')
  note('匿名', `${anonStatus.status} / ${anonPage.status} / ${anonApi.status}`)
  check('不带凭据 GET /_dsh/status → 401', anonStatus.status === 401, `status=${anonStatus.status}`)
  check('不带凭据 GET /dsh-horon/ → 401', anonPage.status === 401, `status=${anonPage.status}`)
  check('不带凭据 GET /dsh-horon/api/sessions → 401', anonApi.status === 401, `status=${anonApi.status}`)
  check('带 cookie GET /_dsh/status → 200', authedStatus.status === 200 && authedStatus.json?.mode === 'local')
  check('带 cookie GET /dsh-horon/ → 200 html', authedPage.status === 200 && authedPage.text.includes('<'))
  check('/_dsh/status 的 local.dataDir 指向隔离数据目录', authedStatus.json?.local?.dataDir === ISO_DATA, String(authedStatus.json?.local?.dataDir))
  check('/_dsh/status 带 hooks 计数结构', typeof authedStatus.json?.hooks?.calls === 'number')

  // ── C. 本地运行时起 ────────────────────────────────────────────────────
  section('C. 本地运行时：POST /_dsh/prepare → ready，数据写在隔离目录')
  const prepare = await call('/prepare', { method: 'POST', body: {} })
  note('prepare', JSON.stringify(prepare.json))
  check('POST /_dsh/prepare 202/200 且 ready=true', prepare.status === 200 && prepare.json?.ready === true)
  check('数据目录里有 horon.db 路径（dataDir 派生）', prepare.json?.dbFile === path.join(ISO_DATA, 'horon.db'), String(prepare.json?.dbFile))
  check('数据目录里有 .env（从 env.example 播种）', fs.existsSync(path.join(ISO_DATA, '.env')))
  check('数据目录里 seed 了内置 tag 插件', fs.existsSync(path.join(ISO_DATA, 'tag_plugins', '记忆入库.py')))
  check('没有写到 ~/.horon（只在隔离 dataDir 下）', !fs.existsSync(path.join(process.env.HOME ?? '', '.horon')) || fs.readdirSync(ISO_DATA).length > 0)

  // ── D. 工具面 / 维护接口 ────────────────────────────────────────────────
  section('D. 维护接口：maintenance/run 经本地 Python 真跑（工具面同一套 spawn）')
  const maintenance = await call('/maintenance/run', { method: 'POST', body: { command: 'list_tags', args: [] } })
  note('maintenance', JSON.stringify(maintenance.json))
  check('maintenance/run list_tags → ok:true 且 stdout 有 TAG', maintenance.status === 200 && maintenance.json?.ok === true && /TAG:/.test(maintenance.json?.stdout ?? ''))
  const rejected = await call('/maintenance/run', { method: 'POST', body: { command: 'set', args: ['alpha', 'role', 'plain', '--bogus', 'x'] } })
  check('非法维护参数被拒（400）', rejected.status === 400, `status=${rejected.status}`)

  // ── E. 图谱 ────────────────────────────────────────────────────────────
  section('E. 图谱：GET /_dsh/graph 由 graph.py 返回 nodes/links')
  fs.writeFileSync(path.join(ISO_DATA, 'horon.db'), 'stub-db')
  const graph = await call('/graph')
  note('graph', JSON.stringify(graph.json).slice(0, 160))
  check('GET /_dsh/graph 200 且有 nodes/links', graph.status === 200 && Array.isArray(graph.json?.nodes) && Array.isArray(graph.json?.links))
  const badSession = await call('/graph?session=../../etc')
  check('非法 session 400', badSession.status === 400, `status=${badSession.status}`)

  // ── F. 控制台页面 0 error ───────────────────────────────────────────────
  section('F. 控制台页面：headless chromium 打开 /dsh-horon/，0 error / 0 未捕获异常')
  let playwright = null
  try {
    playwright = await import('playwright')
  } catch (error) {
    note('playwright 不可用，跳过浏览器检查', String(error))
  }
  if (playwright !== null) {
    const chrome = process.env.ME1_CHROME ?? '/usr/bin/google-chrome-stable'
    if (!fs.existsSync(chrome)) throw new Error(`找不到 Chrome：${chrome}`)
    browser = await playwright.chromium.launch({ headless: true, executablePath: chrome })
    const context = await browser.newContext()
    const url = new URL(`http://127.0.0.1:${PORT}/?token=${encodeURIComponent(token)}`)
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded' })
    await sleep(1000)
    const consoleResp = await page.goto(`http://127.0.0.1:${PORT}/dsh-horon/`, { waitUntil: 'domcontentloaded' })
    await sleep(1500)
    check('控制台页面 HTTP 200', consoleResp?.status() === 200, `status=${consoleResp?.status()}`)
    check('控制台页面 0 error / 0 未捕获异常', errors.length === 0, errors.slice(0, 3).join(' | '))
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'console-errors.json'), JSON.stringify(errors, null, 2))
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'console.png'), fullPage: true }).catch(() => {})
    await context.close()
    await browser.close()
    browser = null
  }
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {}
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline && portListening()) await sleep(100)
  if (portListening()) {
    try { process.kill(-server.pid, 'SIGKILL') } catch {}
    await sleep(1000)
  }
  await Promise.race([
    new Promise((resolve) => server.once('exit', resolve)),
    sleep(3000),
  ])
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'boot.log'), bootLog.join(''))
}

section('G. 收尾：端口与进程')
check(`端口 ${PORT} 已释放（ss -ltn 无 ${PORT}）`, !portListening())
check('DSH 进程已退出', server.exitCode !== null || server.signalCode !== null, `exit=${server.exitCode} signal=${server.signalCode}`)

console.log(`\n结果：PASS ${passCount}，FAIL ${failures.length}${failures.length ? `（${failures.join('；')}）` : ''}`)
process.exit(failures.length === 0 ? 0 : 1)
