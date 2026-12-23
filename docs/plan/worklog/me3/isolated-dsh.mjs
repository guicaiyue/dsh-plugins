#!/usr/bin/env node
// ME3 隔离 DSH 实测：只装 `dsh-harness`（不装旧 dsh-horon），核对驾驶舱标签出现「审核」「解剖」
// （在 Horon 维护 30 之后、技能 35 之前）、两页能开、走旧控制台 `/dsh-horon/api/*` 路由、
// 空库（无 horon.db）时两页的降级文案与旧控制台一致、补上 horon.db 后两页恢复可用，
// 控制台 0 error（除空库故意的 404 资源日志）/ 未捕获异常 0。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到 /home/xirizhi/work/tmp/2026-12-23/iso-me3/home，
// 每次起子进程前复核；非隔离直接 REFUSE exit 2。端口 13220（专用）。
// 只用隔离数据目录 /home/xirizhi/work/tmp/2026-12-23/iso-me3/horon-data（root 指向 Python 桩运行时）。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13220
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-me3'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_DATA = path.join(ISO_ROOT, 'horon-data')
const ISO_RUNTIME = path.join(ISO_ROOT, 'runtime-src')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const STAGE_ROOT = path.join(ISO_ROOT, 'stage', 'harness-root')
const STAGE_HARNESS = path.join(STAGE_ROOT, 'packages', 'dsh-harness')
const CONSOLE_API = `http://127.0.0.1:${PORT}/dsh-horon/api`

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

// ── 0. 隔离目录与假运行时源码 ───────────────────────────────────────────────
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
for (const chunk of ['client.ReviewPage.js', 'client.DissectionPage.js']) {
  check(`stage 产物含 ${chunk}`, stageDist.includes(chunk))
  check(
    `client.js require.async 引用 ./${chunk}`,
    fs.readFileSync(path.join(STAGE_HARNESS, 'dist', 'client.js'), 'utf8').includes(`require.async("./${chunk}")`),
  )
}

// ── 2. 只装 dsh-harness ─────────────────────────────────────────────────────
section('2. 只装 dsh-harness（不装旧包 dsh-horon）')
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
const patchPath = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
fs.writeFileSync(patchPath, [
  '# ME3 隔离实测：memory 宿主行配置（隔离数据目录 + Python 桩运行时）',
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
check(
  'profile 依赖里只有 dsh-harness（没有旧包 dsh-horon）',
  profilePkg.dependencies?.['dsh-harness'] !== undefined && profilePkg.dependencies?.['dsh-horon'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})),
)
check('profile patch 钉在隔离数据目录', fs.readFileSync(patchPath, 'utf8').includes(`dataDir: ${ISO_DATA}`))

// ── 3. 起隔离 DSH（端口 13220）────────────────────────────────────────────────
section('3. 起隔离 DSH（端口 13220）')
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
    const response = await fetch(`${CONSOLE_API}${pathname}`, {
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

  section('B. 运行时：prepare 就绪；horon.db 不存在时 /dsh-horon/api/* 与旧控制台一致（404 记忆库文件不存在。）')
  const prepare = await fetch(`http://127.0.0.1:${PORT}/dsh-horon/_dsh/prepare`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: '{}',
  })
  check('POST /_dsh/prepare 200', prepare.status === 200, `status=${prepare.status}`)
  check('horon.db 尚未创建（空库场景）', !fs.existsSync(path.join(ISO_DATA, 'horon.db')))
  const emptyReviews = await call('/reviews')
  check(
    '空库 GET /api/reviews → 404 且 detail=记忆库文件不存在。',
    emptyReviews.status === 404 && emptyReviews.json?.detail === '记忆库文件不存在。',
    JSON.stringify({ status: emptyReviews.status, detail: emptyReviews.json?.detail }),
  )
  const emptySessions = await call('/sessions')
  check(
    '空库 GET /api/sessions → 404 且 detail=记忆库文件不存在。',
    emptySessions.status === 404 && emptySessions.json?.detail === '记忆库文件不存在。',
    JSON.stringify({ status: emptySessions.status, detail: emptySessions.json?.detail }),
  )
  const badRoute = await call('/nope')
  check('未知旧控制台接口 GET /api/nope → 404', badRoute.status === 404 && badRoute.json?.detail === 'not found', JSON.stringify(badRoute.json))

  section('C. 浏览器：驾驶舱十一标签顺序 + 空库两页降级 + 补库后审核/解剖交互 + 控制台 0 error / 未捕获异常 0')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const pageErrors = []
  const consoleErrors = []
  const badResponses = []
  const requests = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const location = message.location?.() ?? {}
    consoleErrors.push({ text: message.text(), url: String(location.url ?? '') })
  })
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${new URL(response.url()).pathname}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  const chunkRequests = () => requests
    .map((url) => new URL(url).pathname)
    .filter((pathname) => /client\.[A-Za-z0-9._-]+\.js$/.test(pathname))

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
  const expectedTabs = ['设计系统', '架构建模', 'Horon 记忆', 'Horon 图谱', 'Horon 配置', 'Horon 维护', '审核', '解剖', '技能', '技能预设', '插件更新']
  check('驾驶舱十一个标签顺序正确（审核 31 / 解剖 32 在 Horon 维护 30 之后、技能 35 之前）', JSON.stringify(tabs) === JSON.stringify(expectedTabs), JSON.stringify(tabs))
  check(
    '首屏只加载设计系统页块（审核 / 解剖块尚未请求）',
    chunkRequests().some((u) => u.includes('client.DesignSystemPage.js')) &&
      !chunkRequests().some((u) => /client\.(ReviewPage|DissectionPage)\.js/.test(u)),
    JSON.stringify(chunkRequests()),
  )

  // 1) 空库 · 审核页：GET /api/reviews 404 → 「读取失败：记忆库文件不存在。」
  await page.locator('.dwc-tab', { hasText: '审核' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("审核"))', { timeout: 15000 })
  check('「审核」页渲染，K13 选择器命中', (await page.locator('[data-harness-page="memory:horon-review"]').count()) === 1)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('读取失败：记忆库文件不存在。'), null, { timeout: 20000 }).catch(() => {})
  const emptyReviewText = await page.locator('[data-harness-page="memory:horon-review"]').innerText()
  check('空库时审核页显示「读取失败：记忆库文件不存在。」（与旧控制台一致）', emptyReviewText.includes('读取失败：记忆库文件不存在。'), emptyReviewText.replace(/\n/g, ' | ').slice(0, 120))
  check('点开审核页后请求了 client.ReviewPage.js', chunkRequests().some((u) => u.includes('client.ReviewPage.js')))
  check('点开审核页时还没请求 client.DissectionPage.js', !chunkRequests().some((u) => u.includes('client.DissectionPage.js')))

  // 2) 空库 · 解剖页：sessions / search / neighborhood 全 404 → 与旧控制台一致的三条降级文案
  await page.locator('.dwc-tab', { hasText: '解剖' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("解剖"))', { timeout: 15000 })
  check('「解剖」页渲染，K13 选择器命中', (await page.locator('[data-harness-page="memory:horon-dissection"]').count()) === 1)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"]')?.innerText.includes('读取会话列表失败：记忆库文件不存在。'), null, { timeout: 20000 }).catch(() => {})
  const emptyDissectionText = await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()
  check('空库时会话列表失败退回离线（离线（devonly））', emptyDissectionText.includes('读取会话列表失败：记忆库文件不存在。') && (await page.locator('[data-harness-page="memory:horon-dissection"] select').inputValue()) === 'devonly', emptyDissectionText.replace(/\n/g, ' | ').slice(0, 160))
  await page.locator('[data-harness-page="memory:horon-dissection"] input[type="search"]').fill('alpha')
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"]')?.innerText.includes('搜索失败：记忆库文件不存在。'), null, { timeout: 20000 }).catch(() => {})
  const emptySearchText = await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()
  check('空库时搜索显示「搜索失败：记忆库文件不存在。」', emptySearchText.includes('搜索失败：记忆库文件不存在。'), emptySearchText.replace(/\n/g, ' | ').slice(0, 160))
  await page.locator('[data-harness-page="memory:horon-dissection"] input[type="text"]').fill('1')
  await page.locator('[data-harness-page="memory:horon-dissection"] button', { hasText: /^解剖$/ }).click()
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"]')?.innerText.includes('读取失败：记忆库文件不存在。'), null, { timeout: 20000 }).catch(() => {})
  const emptyNbText = await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()
  check('空库时按 ID 解剖显示「读取失败：记忆库文件不存在。」', emptyNbText.includes('读取失败：记忆库文件不存在。'), emptyNbText.replace(/\n/g, ' | ').slice(0, 160))
  check('点开解剖页后请求了 client.DissectionPage.js', chunkRequests().some((u) => u.includes('client.DissectionPage.js')))
  check('空库的 4 条 404 都是 /dsh-horon/api/* 的预期响应', badResponses.length === 4 && badResponses.every((item) => item.startsWith('404 /dsh-horon/api/')), JSON.stringify(badResponses))

  // 3) 补上 horon.db（桩数据库文件）：两页恢复可用
  fs.writeFileSync(path.join(ISO_DATA, 'horon.db'), 'stub-db')

  await page.locator('.dwc-tab', { hasText: '审核' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("审核"))', { timeout: 15000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-harness-page="memory:horon-review"] .dshhw-review-item').length === 1, null, { timeout: 20000 }).catch(() => {})
  const reviewText = await page.locator('[data-harness-page="memory:horon-review"]').innerText()
  check('补库后审核页列出待审快照（#1）与「待审修改（1）」', reviewText.includes('#1') && reviewText.includes('待审修改（1）'), reviewText.replace(/\n/g, ' | ').slice(0, 160))
  const approveResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/api/reviews/1/approve') && response.request().method() === 'POST', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:horon-review"] button', { hasText: '同意' }).first().click()
  const approved = await approveResponse
  check('点「同意」→ POST /dsh-horon/api/reviews/1/approve 200', approved !== null && approved.status() === 200, approved === null ? '未收到响应' : `status=${approved.status()}`)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('已完成'), null, { timeout: 10000 }).catch(() => {})
  check('同意后卡片备注显示「已完成」', (await page.locator('[data-harness-page="memory:horon-review"]').innerText()).includes('已完成'))
  const auditResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/api/audit') && response.request().method() === 'POST', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:horon-review"] button', { hasText: '审计' }).first().click()
  const audited = await auditResponse
  check('点「审计」→ POST /dsh-horon/api/audit 200', audited !== null && audited.status() === 200, audited === null ? '未收到响应' : `status=${audited.status()}`)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('audit') || document.querySelector('[data-harness-page="memory:horon-review"]')?.innerText.includes('ok'), null, { timeout: 10000 }).catch(() => {})
  const auditText = await page.locator('[data-harness-page="memory:horon-review"]').innerText()
  check('审计结果显示在审核页（report=ok）', auditText.includes('ok') || auditText.includes('audit'), auditText.replace(/\n/g, ' | ').slice(0, 160))

  // 4) 解剖页：sessions / search / neighborhood / 直接 ID / 返回
  await page.locator('.dwc-tab', { hasText: '解剖' }).first().click()
  await page.waitForSelector('.dshhw-page:has(h3:text-is("解剖"))', { timeout: 15000 })
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"] select')?.value === 'session-stub', null, { timeout: 20000 }).catch(() => {})
  const sessionValue = await page.locator('[data-harness-page="memory:horon-dissection"] select').inputValue()
  check('补库后会话下拉选中 session-stub（来自 /api/sessions）', sessionValue === 'session-stub', sessionValue)
  await page.locator('[data-harness-page="memory:horon-dissection"] input[type="search"]').fill('alpha')
  const searchResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/api/concepts/search') && response.request().method() === 'GET', { timeout: 15000 }).catch(() => null)
  const searched = await searchResponse
  check('搜索「alpha」→ GET /dsh-horon/api/concepts/search 200', searched !== null && searched.status() === 200, searched === null ? '未收到响应' : `status=${searched.status()}`)
  await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .dshhw-search-item', { timeout: 10000 })
  const resultText = await page.locator('[data-harness-page="memory:horon-dissection"] .dshhw-search-item').first().innerText()
  check('搜索结果列出概念（#1 兜底名）', resultText.includes('#1'), resultText.replace(/\n/g, ' | ').slice(0, 80))
  const nbResponse = page.waitForResponse((response) => response.url().includes('/dsh-horon/api/neighborhood/1') && response.request().method() === 'GET', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:horon-dissection"] .dshhw-search-item').first().click()
  const neighborhood = await nbResponse
  const nbUrl = neighborhood === null ? '' : neighborhood.url()
  check('点搜索结果 → GET /dsh-horon/api/neighborhood/1?session_id=session-stub 200', neighborhood !== null && neighborhood.status() === 200 && nbUrl.includes('session_id=session-stub'), neighborhood === null ? '未收到响应' : `status=${neighborhood.status()} ${nbUrl}`)
  await page.waitForSelector('[data-harness-page="memory:horon-dissection"] .dshhw-concept-title', { timeout: 10000 })
  const dissectionText = await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()
  check('解剖详情渲染（#1 / 关系 / 无邻居占位 / 体积）', dissectionText.includes('#1') && dissectionText.includes('关系') && dissectionText.includes('这个节点还没有电路邻居或阅读路径。') && dissectionText.includes('体积'), dissectionText.replace(/\n/g, ' | ').slice(0, 180))
  await page.locator('[data-harness-page="memory:horon-dissection"] input[type="text"]').fill('2')
  const nb2Response = page.waitForResponse((response) => response.url().includes('/dsh-horon/api/neighborhood/2') && response.request().method() === 'GET', { timeout: 15000 }).catch(() => null)
  await page.locator('[data-harness-page="memory:horon-dissection"] button', { hasText: /^解剖$/ }).click()
  const nb2 = await nb2Response
  check('按 ID 解剖「2」→ GET /dsh-horon/api/neighborhood/2 200', nb2 !== null && nb2.status() === 200, nb2 === null ? '未收到响应' : `status=${nb2.status()}`)
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"] .dshhw-concept-title')?.innerText.includes('#2'), null, { timeout: 10000 }).catch(() => {})
  check('按 ID 解剖后标题切到 #2', (await page.locator('[data-harness-page="memory:horon-dissection"] .dshhw-concept-title').innerText()).includes('#2'))
  await page.locator('[data-harness-page="memory:horon-dissection"] button', { hasText: '← 图谱' }).click()
  await page.waitForFunction(() => document.querySelector('[data-harness-page="memory:horon-dissection"]')?.innerText.includes('搜索并选择概念，或输入概念 ID 后点「解剖」。'), null, { timeout: 10000 }).catch(() => {})
  check('点「← 图谱」回到选择态（提示文案回来）', (await page.locator('[data-harness-page="memory:horon-dissection"]').innerText()).includes('搜索并选择概念，或输入概念 ID 后点「解剖」。'))

  // 证据
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'cockpit-dissection.png'), fullPage: true }).catch(() => {})
  const unexpectedConsole = consoleErrors.filter((item) => !(item.url.includes('/dsh-horon/api/') && item.text.includes('404')))
  check('浏览器无未捕获异常', pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 5)))
  check('浏览器无 console error（空库的 4 条 404 资源日志除外）', unexpectedConsole.length === 0, JSON.stringify(unexpectedConsole.slice(0, 5)))
  check('补库后 ≥400 响应没有新增（仍只有空库 4 条 404）', badResponses.length === 4, JSON.stringify(badResponses))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-review-dissection.json'),
    `${JSON.stringify({ tabs, expectedTabs, chunks: chunkRequests(), pageErrors, consoleErrors, badResponses, emptyReviewText, emptyDissectionText, emptySearchText, emptyNbText, reviewText, auditText, dissectionText }, null, 2)}\n`,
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
