#!/usr/bin/env node
// ME2 隔离 DSH 实测：只装 `dsh-harness`（**不装旧 dsh-horon**，同前缀路由/同页面会撞），
// 核对驾驶舱里出现四个 Horon 页面（order 20/22/25/30 与其它页的相对顺序）、四页都能开能点、
// 控制台 0 error / 未捕获异常 0 / ≥400 响应 0、数据目录在隔离 $DSH_HOME、horon 宿主联动可用
// （图谱数据 + read_concept + list_tags 维护动作）。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到 /home/xirizhi/work/tmp/2026-12-23/iso-me2/home，
// 每次起子进程前复核；非隔离直接 REFUSE exit 2。端口 13217（专用）。
// 只用隔离数据目录 /home/xirizhi/work/tmp/2026-12-23/iso-me2/horon-data（root 指向 Python 桩运行时）。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13217
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-me2'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_DATA = path.join(ISO_ROOT, 'horon-data')
const ISO_RUNTIME = path.join(ISO_ROOT, 'runtime-src')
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

// ── 0. 隔离目录与假运行时源码（Python 桩，同 ME1/模块测试的 fixture 形状）──────────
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
fs.cpSync(runtimeSource, ISO_RUNTIME, { recursive: true })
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
const stageDist = fs.readdirSync(path.join(STAGE_HARNESS, 'dist')).filter((name) => name.endsWith('.js')).sort()
note('stage dist', stageDist.join(', '))
for (const chunk of ['client.ConsolePage.js', 'client.GraphPage.js', 'client.SettingsPage.js', 'client.MaintenancePage.js']) {
  check(`stage 产物含 ${chunk}`, stageDist.includes(chunk))
  check(`client.js require.async 引用 ./${chunk}`, fs.readFileSync(path.join(STAGE_HARNESS, 'dist', 'client.js'), 'utf8').includes(`require.async("./${chunk}")`))
}

// ── 2. 只装 dsh-harness ─────────────────────────────────────────────────────
section('2. 只装 dsh-harness（不装旧包 dsh-horon）')
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
const patchPath = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
fs.writeFileSync(patchPath, [
  '# ME2 隔离实测：memory 宿主行配置（隔离数据目录 + Python 桩运行时）',
  '- id: harness-memory',
  '  name: dsh-harness/memory',
  '  config:',
  `    dataDir: ${ISO_DATA}`,
  `    root: ${ISO_RUNTIME}`,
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
check('profile patch 钉在隔离数据目录', fs.readFileSync(patchPath, 'utf8').includes(`dataDir: ${ISO_DATA}`))

// ── 3. 起隔离 DSH（端口 13217）────────────────────────────────────────────────
section('3. 起隔离 DSH（端口 13217）')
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

  section('A. 装配：memory 行 ACTIVE、只装了 dsh-harness')
  const registryRes = await fetch(`http://127.0.0.1:${PORT}/api/harness/registry`, { headers: cookie ? { cookie } : {} })
  const registry = JSON.parse(await registryRes.text())
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry.json'), JSON.stringify(registry, null, 2))
  const row = (registry.rows ?? []).find((item) => item.id === 'harness-memory')
  note('注册表行', JSON.stringify(row))
  check('注册表有行 harness-memory 且 ACTIVE', row?.name === 'dsh-harness/memory' && row?.fiberState === 'ACTIVE' && row?.active === true)
  check('memory 在 activeModules 里', (registry.activeModules ?? []).includes('memory'), JSON.stringify(registry.activeModules))

  section('B. 运行时：status 指向隔离数据目录；prepare 就绪；数据只在 ISO_DATA')
  const statusBefore = await call('/status')
  check('GET /_dsh/status 200 且 local.dataDir 是隔离目录', statusBefore.status === 200 && statusBefore.json?.local?.dataDir === ISO_DATA, String(statusBefore.json?.local?.dataDir))
  const prepare = await call('/prepare', { method: 'POST', body: {} })
  check('POST /_dsh/prepare 200 且 ready=true', prepare.status === 200 && prepare.json?.ready === true, JSON.stringify(prepare.json).slice(0, 160))
  check('horon.db 在隔离数据目录下', prepare.json?.dbFile === path.join(ISO_DATA, 'horon.db'), String(prepare.json?.dbFile))
  check('数据目录里有 .env 与内置 tag 插件（隔离目录播种）',
    fs.existsSync(path.join(ISO_DATA, '.env')) && fs.existsSync(path.join(ISO_DATA, 'tag_plugins', '记忆入库.py')))
  const statusReady = await call('/status')
  check('prepare 后 status.local.ready=true', statusReady.json?.local?.ready === true)

  // graph.py 要求 DB 文件非空；桩 DB 的 HoronDB 忽略内容。
  fs.writeFileSync(path.join(ISO_DATA, 'horon.db'), 'stub-db')
  const graph = await call('/graph')
  check('GET /_dsh/graph 200 且有 nodes/links', graph.status === 200 && Array.isArray(graph.json?.nodes) && graph.json.nodes.length >= 2 && Array.isArray(graph.json?.links), JSON.stringify({ nodes: graph.json?.nodes?.length, links: graph.json?.links?.length }))
  const tagsRun = await call('/maintenance/run', { method: 'POST', body: { command: 'list_tags', args: [] } })
  check('maintenance/run list_tags 200 且 stdout 有 TAG', tagsRun.status === 200 && tagsRun.json?.ok === true && /TAG:/.test(tagsRun.json?.stdout ?? ''), String(tagsRun.json?.stdout ?? '').replace(/\n/g, ' | ').slice(0, 80))

  section('C. 浏览器：驾驶舱四页顺序 + 四页能开能点 + 控制台 0 error / ≥400 响应 0')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  const badResponses = []
  const requests = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${new URL(response.url()).pathname}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  const chunkRequests = () => requests
    .map((url) => new URL(url).pathname)
    .filter((pathname) => /\/plugins\/[^/]*dsh-harness\/client\.[A-Za-z0-9._-]+\.js$/.test(pathname) || /client\.[A-Za-z0-9._-]+\.js$/.test(pathname))

  const dismissDialogs = async () => {
    for (const [name, timeout] of [['继续', 6000], ['关闭', 5000]]) {
      const button = page.getByRole('dialog').getByRole('button', { name })
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        if ((await button.count()) > 0) {
          await button.first().click().catch(() => {})
          await page.waitForTimeout(300)
          break
        }
        await page.waitForTimeout(100)
      }
    }
  }
  await page.goto(`http://127.0.0.1:${PORT}/?token=${encodeURIComponent(token)}`, { waitUntil: 'domcontentloaded' })
  const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
  await collectionRow.waitFor({ state: 'visible', timeout: 20000 })
  await dismissDialogs()
  await collectionRow.hover({ timeout: 10000 })
  await page.waitForTimeout(300)
  const flyOpen = () => page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
  let open = await flyOpen()
  if (!open) {
    await collectionRow.click({ timeout: 10000 })
    await page.waitForTimeout(300)
    open = await flyOpen()
  }
  if (open) {
    await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10000 })
  } else if ((await page.locator('.dwc-root').count()) === 0) {
    await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10000 })
  }
  await page.waitForSelector('.dwc-root', { timeout: 20000 })
  await page.waitForTimeout(1500)

  const tabs = await page.locator('.dwc-tab').allTextContents()
  note('驾驶舱标签页', JSON.stringify(tabs))
  const expectedTabs = ['设计系统', '架构建模', 'Horon 记忆', 'Horon 图谱', 'Horon 配置', 'Horon 维护', '技能', '技能预设', '插件更新']
  check('驾驶舱九个标签顺序正确（Horon 四页 20/22/25/30 夹在架构建模 16 与技能 35 之间）', JSON.stringify(tabs) === JSON.stringify(expectedTabs), JSON.stringify(tabs))
  const chunksBefore = chunkRequests()
  check('首屏只加载设计系统页块（Horon 四块尚未请求）',
    chunksBefore.some((u) => u.includes('client.DesignSystemPage.js')) && !chunksBefore.some((u) => /client\.(ConsolePage|GraphPage|SettingsPage|MaintenancePage)\.js/.test(u)),
    JSON.stringify(chunksBefore))

  // 1) Horon 记忆（K13 选择器 .dshhw-page:has(h3:text-is("Horon 记忆"))）
  await page.locator('.dwc-tab', { hasText: 'Horon 记忆' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("Horon 记忆"))', { timeout: 15000 })
  const memoryChecked = await page.locator('[data-harness-page="memory:dsh-horon"]').count()
  check('「Horon 记忆」页渲染，K13 选择器命中且带页面标记', memoryChecked === 1, `count=${memoryChecked}`)
  const prepareResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/_dsh/prepare') && response.request().method() === 'POST', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:dsh-horon"] button', { hasText: '准备 / 重试运行时' }).click()
  const prepared = await prepareResponse
  check('记忆页点「准备 / 重试运行时」→ POST /_dsh/prepare 200', prepared !== null && prepared.status() === 200, prepared === null ? '未收到响应' : `status=${prepared.status()}`)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:dsh-horon"]')?.innerText.includes('运行时已就绪'), null, { timeout: 20000 }).catch(() => {})
  const memoryText = await page.locator('[data-harness-page="memory:dsh-horon"]').innerText()
  check('记忆页状态条显示「运行时已就绪」', memoryText.includes('运行时已就绪'), memoryText.replace(/\n/g, ' | ').slice(0, 120))
  check('点开记忆页后请求了 client.ConsolePage.js', chunkRequests().some((u) => u.includes('client.ConsolePage.js')))

  // 2) Horon 图谱（K13 选择器 .dshhw-graph-page）：SVG 节点可点、详情可读正文（read_concept 宿主联动）
  await page.locator('.dwc-tab', { hasText: 'Horon 图谱' }).first().click()
  await page.waitForSelector('.dshhw-graph-page', { timeout: 15000 })
  await page.waitForSelector('[data-harness-page="memory:horon-graph"] .dshhw-graph-svg', { timeout: 15000 })
  const nodeCount = await page.locator('[data-harness-page="memory:horon-graph"] g[data-node-id]').count()
  check('图谱页渲染 SVG 且节点来自 /_dsh/graph（≥2）', nodeCount >= 2, `nodes=${nodeCount}`)
  await page.locator('[data-harness-page="memory:horon-graph"] g[data-node-id]').first().click()
  await page.waitForSelector('.dshhw-graph-detail', { timeout: 10000 })
  const detailText = await page.locator('.dshhw-graph-detail').innerText()
  check('点节点打开详情面板', detailText.includes('ID') && detailText.includes('角色'), detailText.replace(/\n/g, ' | ').slice(0, 120))
  const readResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/_dsh/maintenance/run') && response.request().method() === 'POST', { timeout: 15000 }).catch(() => null)
  await page.locator('.dshhw-graph-detail button', { hasText: '读取正文' }).click()
  const readResult = await readResponse
  const readRequest = readResult?.request()?.postDataJSON?.() ?? {}
  check('图谱页「读取正文」→ POST maintenance/run read_concept 200',
    readResult !== null && readResult.status() === 200 && readRequest.command === 'read_concept' && Array.isArray(readRequest.args) && readRequest.args.length === 1,
    readResult === null ? '未收到响应' : JSON.stringify({ command: readRequest.command, args: readRequest.args }))
  await page.waitForFunction(() => document.querySelector('.dshhw-graph-detail')?.innerText.includes('命令完成'), null, { timeout: 10000 }).catch(() => {})
  const graphText = await page.locator('[data-harness-page="memory:horon-graph"]').innerText()
  check('图谱页显示 read_concept 结果（命令完成 + stdout）', graphText.includes('命令完成') && graphText.includes('CONCEPT'), graphText.replace(/\n/g, ' | ').slice(0, 160))
  check('点开图谱页后请求了 client.GraphPage.js', chunkRequests().some((u) => u.includes('client.GraphPage.js')))

  // 3) Horon 配置（K13 选择器 .dshhw-page:has(h3:text-is("Horon 配置"))）
  await page.locator('.dwc-tab', { hasText: 'Horon 配置' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("Horon 配置"))', { timeout: 15000 })
  const configText = await page.locator('[data-harness-page="memory:horon-settings"]').innerText()
  check('配置页渲染（数据目录 / 实际生效 / 模型环境变量）', configText.includes('数据目录') && configText.includes('实际生效') && configText.includes('HORON_EMBEDDING_BASE_URL'), configText.replace(/\n/g, ' | ').slice(0, 140))
  check('配置页数据目录来自隔离 profile（实际生效段有隔离路径）', (await page.locator('[data-harness-page="memory:horon-settings"]').innerText()).includes(ISO_DATA), ISO_DATA)
  await page.locator('[data-harness-page="memory:horon-settings"] button', { hasText: '还原' }).click()
  check('配置页点「还原」不报错', (await page.locator('[data-harness-page="memory:horon-settings"] .dshhw-error').count()) === 0)
  check('点开配置页后请求了 client.SettingsPage.js', chunkRequests().some((u) => u.includes('client.SettingsPage.js')))

  // 4) Horon 维护（K13 选择器 .dshhw-page:has(h3:text-is("Horon 维护"))）：自动 list_tags + 点刷新记历史
  await page.locator('.dwc-tab', { hasText: 'Horon 维护' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("Horon 维护"))', { timeout: 15000 })
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-maintenance"]')?.innerText.includes('TAG: alpha'), null, { timeout: 20000 }).catch(() => {})
  const maintenanceText = await page.locator('[data-harness-page="memory:horon-maintenance"]').innerText()
  check('维护页自动 list_tags 显示 TAG（horon 宿主联动）', maintenanceText.includes('TAG: alpha'), maintenanceText.replace(/\n/g, ' | ').slice(0, 160))
  check('维护页九段都在', ['说明书', '只读维护命令', '节点浏览', '节点内容编辑（update）', '删除节点 / 部分（delete）', 'Tag 管理', '推荐边（place / cut）', '电路属性（set）', '最近维护操作'].every((label) => maintenanceText.includes(label)))
  const refreshResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/_dsh/maintenance/run') && response.request().method() === 'POST' && response.request().postDataJSON?.()?.command === 'list_tags', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:horon-maintenance"] button', { hasText: '刷新 Tag 列表' }).click()
  const refreshed = await refreshResponse
  check('维护页点「刷新 Tag 列表」→ POST maintenance/run list_tags 200', refreshed !== null && refreshed.status() === 200, refreshed === null ? '未收到响应' : `status=${refreshed.status()}`)
  await page.waitForFunction(() => document.querySelectorAll('.dshhw-history-item').length > 0, null, { timeout: 10000 }).catch(() => {})
  const historyText = await page.locator('.dshhw-history').innerText().catch(() => '')
  check('维护页「最近维护操作」记下一条（horon list_tags）', historyText.includes('horon list_tags') && historyText.includes('成功'), historyText.replace(/\n/g, ' | ').slice(0, 120))
  check('点开维护页后请求了 client.MaintenancePage.js', chunkRequests().some((u) => u.includes('client.MaintenancePage.js')))

  // 证据
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'cockpit-maintenance.png'), fullPage: true }).catch(() => {})
  check('浏览器无 console error / 未捕获异常', errors.length === 0, JSON.stringify(errors.slice(0, 5)))
  check('浏览器 ≥400 响应 0 条', badResponses.length === 0, JSON.stringify(badResponses.slice(0, 8)))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-horon.json'),
    `${JSON.stringify({ tabs, expectedTabs, nodeCount, chunks: chunkRequests(), errors, badResponses, memoryText, detailText, graphText, configText, maintenanceText, historyText }, null, 2)}\n`,
  )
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
