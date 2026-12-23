#!/usr/bin/env node
// SH4 隔离 DSH 实测（验收 4 + 双来源 + 反向验证 B）：外壳浏览器入口。
//
// 隔离规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录，并在每次起子进程前复核；
// 非隔离目录直接拒绝（继承来的 DSH_HOME=/home/xirizhi/.dsh 会被覆盖并核对）。
//
// 场景（各自独立的隔离 home）：
//   A. 只装 `packages/dsh-harness`：
//      A1 首屏只请求入口 client.js，一个页面块都不请求；
//      A2 点开驾驶舱才请求默认标签（设计系统）的块，点 Memory 才请求 Memory 的块；
//      A3 关掉模块行（用户层补丁 `harness-shell: disabled: true`，不重启）→ 标签消失、
//         它的块不再被请求、Memory 照常；
//      A4 根行关掉（用户层 `dsh-harness: disabled: true`）→ 入口整个不装、界面全消失；
//         再打开（删补丁）→ 恢复且不重复注入（style / 驾驶舱面板 / 左侧面板行各恰好一份），
//         控制台 0 error；顺带记录「不刷新页面时运行中关/开根行」的实测行为。
//   B. 同时装 `dsh-harness` + 旧插件 `packages/dsh-plugin-updater`（双来源，SH5 与后续五阶段前提）：
//      注册表模块页（设计系统 / Memory）与旧插件通过 `cockpit.page` 槽登记的页（插件更新）
//      同时出现在标签栏、都能点开；关掉 `harness-shell` 行后只有模块页消失、旧插件页仍在。
//
// 端口固定 13195；结束前杀掉自己起的 DSH 与浏览器并确认端口释放。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13195
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-sh4'
const ISO_HOMES = {
  harness: path.join(ISO_ROOT, 'home'),
  dual: path.join(ISO_ROOT, 'home-dual'),
}
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const UPDATER_DIR = path.join(REPO, 'packages', 'dsh-plugin-updater')

let ISO_HOME = ISO_HOMES.harness
process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME 不是当前隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}）`)
    process.exit(2)
  }
  if (!ISO_HOME.startsWith(ISO_ROOT)) {
    console.error(`REFUSE ${where}: 隔离目录不在 ${ISO_ROOT} 下（${ISO_HOME}）`)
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

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))
}

async function waitPortFree(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!portListening()) return true
    await sleep(100)
  }
  return !portListening()
}

function runDsh(args, { timeoutMs = 120000 } = {}) {
  requireIsolatedHome(`dsh ${args.join(' ')}`)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

let server = null
function startServer(logFile) {
  requireIsolatedHome('startServer')
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      { cwd: REPO, env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      fs.writeFileSync(logFile, chunks.join(''))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 60000
    const timer = setInterval(() => {
      const text = chunks.join('')
      const match = text.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${text.slice(0, 2000)}`))
      }
    }, 150)
  })
}

async function stopServer() {
  if (server === null) return
  const child = server
  server = null
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    /* 已退出 */
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(5000).then(() => false),
  ])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* 已退出 */
    }
  }
  await waitPortFree(10000)
}

async function httpJson(url) {
  try {
    const response = await fetch(url)
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* 非 JSON */
    }
    return { status: response.status, headers: response.headers, text, json }
  } catch (error) {
    return { status: 0, headers: new Headers(), text: String(error), json: null }
  }
}

async function dismissDialogs(page) {
  for (let index = 0; index < 8; index += 1) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) return
    for (const name of ['继续', '关闭']) {
      const button = dialog.getByRole('button', { name, exact: true })
      if ((await button.count()) > 0) {
        await button.click().catch(() => {})
        await page.waitForTimeout(500)
        break
      }
    }
    if ((await page.locator('[role="dialog"]').count()) > 0) {
      await page.keyboard.press('Escape').catch(() => {})
      await page.waitForTimeout(300)
    }
  }
}

/** 去掉 origin（保留查询串：DSH 的入口是合批 URL `/plugins/??a/client.js,b/client.js&rev=…`）。 */
function pathOf(url) {
  return url.replace(/^https?:\/\/[^/]+/, '')
}

/** 与 dsh-harness 相关的请求（入口合批 URL / 页面块 / 左侧面板状态等）。 */
function harnessRequests(requests) {
  return requests.map(pathOf).filter((pathname) => pathname.includes('dsh-harness'))
}

/** 入口请求：DSH 把多个 client.js 合成一个 `/plugins/??…dsh-harness/client.js…` 请求。 */
function entryRequested(requests) {
  return requests.some((url) => url.includes('dsh-harness/client.js'))
}

/** 页面按需块请求：`/plugins/dsh-harness/client.<名字>.js`（不含不带名字的入口 client.js）。 */
function pageChunks(requests) {
  return requests
    .map(pathOf)
    .filter((pathname) => /\/plugins\/dsh-harness\/client\.[A-Za-z0-9_-]+\.js/.test(pathname))
    .map((pathname) => pathname.replace(/\?.*$/, ''))
}

/** 欢迎提示（onboarding）会在新隔离 home 里挡路：用 SH2/SH3 同样的补丁把它压下去。 */
const WELCOME_PATCH = [
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
  '',
].join('\n')

/**
 * 打开驾驶舱。SH3 的左侧面板默认是集合模式：侧栏行折成一条「集合」行，面板入口在卡片里
 * （`[data-dsh-leftpanel-card] .lp-fly-item[data-id]`）。集合模式关掉时是直接的侧栏行按钮。
 * 两条路都走，返回实际走的那条。
 */
async function openCockpitEntry(page) {
  const direct = page.getByRole('button', { name: '驾驶舱', exact: true })
  if ((await direct.count()) > 0) {
    await direct.first().click()
    return 'direct'
  }
  const collection = page.locator('[data-dsh-leftpanel-collection]').first()
  if ((await collection.count()) > 0) {
    await collection.click().catch(() => {})
    await page.waitForTimeout(800)
    // 已经记住选中项（选过驾驶舱）时，点集合行直接打开它（卡片不开）；否则卡片打开，再点卡片里的条目。
    if ((await page.locator('.dwc-root[data-dsh-cockpit]').count()) > 0) return 'collection-direct'
    const item = page.locator('[data-dsh-leftpanel-card] .lp-fly-item[data-id="cockpit"]').first()
    if ((await item.count()) > 0) {
      await item.click({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(800)
      return 'collection-card'
    }
  }
  return 'none'
}

/** 打开一个干净页面（可带 options 决定是否点驾驶舱）。 */
async function openPage(browser, url, { clickCockpit = true, token }) {
  const page = await browser.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await dismissDialogs(page)
  let via = 'skipped'
  if (clickCockpit) {
    via = await openCockpitEntry(page)
    if (via !== 'none') {
      await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 20000 }).catch(() => {})
      await page.waitForTimeout(1500)
    }
  }
  return { page, errors, requests, via, token }
}

const tabsOf = async (page) => page.locator('.dwc-tab').allTextContents()

async function writeUserPatch(content) {
  const patchFile = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
  fs.mkdirSync(path.dirname(patchFile), { recursive: true })
  if (content === null) fs.rmSync(patchFile, { force: true })
  else fs.writeFileSync(patchFile, content)
}

/** 根行关掉后注册表路由随根行卸载（401 unauthorized）；等它真的没了再开页面，避免抢在重合成前。 */
async function waitRegistryUnavailable(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
    if (last.status === 401 || (last.status === 200 && last.json === null)) return last
    await sleep(300)
  }
  return last
}

async function waitActiveModules(expected, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    await sleep(300)
    const candidate = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
    last = candidate
    if (candidate.status === 200 && JSON.stringify([...candidate.json?.activeModules ?? []].sort()) === JSON.stringify([...expected].sort())) {
      return candidate
    }
  }
  return last
}

/** 装包 → 起隔离 DSH → 交给 scenario 回调 → 收尾。 */
async function withIsolatedDsh(key, { install }, scenario) {
  ISO_HOME = ISO_HOMES[key]
  process.env.DSH_HOME = ISO_HOME
  requireIsolatedHome(`scenario ${key}`)
  fs.rmSync(ISO_HOME, { recursive: true, force: true })
  fs.mkdirSync(ISO_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  note(`隔离 DSH_HOME：${ISO_HOME}`)
  for (const dir of install) {
    const add = runDsh(['plugin', '--profile', 'web', 'add', dir])
    check(`plugin add ${path.basename(dir)} 退出码 0`, add.status === 0, `exit=${add.status}`)
  }
  await writeUserPatch(WELCOME_PATCH)
  // 左侧面板的集合模式默认开（SH3）：会把侧栏面板行折成一条「集合」行。自动化点击集合卡片
  // 在无头浏览器里不稳定（重画 + 悬停卡片），所以这里按 SH3 的宿主文件口径把集合模式关掉：
  // 侧栏行直接可见、可点（用户设置，不是改代码）。
  fs.writeFileSync(
    path.join(ISO_HOME, 'left-panel.json'),
    `${JSON.stringify({ version: 1, hidden: [], collection: { enabled: false, selectedId: null } }, null, 2)}\n`,
  )
  const boot = await startServer(path.join(EVIDENCE_DIR, `boot-${key}.log`))
  const token = new URL(boot.url).searchParams.get('token')
  note(`地址：${boot.url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  await sleep(600)
  let browser = null
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    await scenario({ token, browser })
  } finally {
    if (browser !== null) await browser.close().catch(() => {})
    await stopServer()
    check(`${key}：端口 ${PORT} 已释放`, !portListening(), `listening=${portListening()}`)
  }
}

// ── 场景 A：只装 dsh-harness ─────────────────────────────────────────────────
section('A. 只装 dsh-harness：首屏只引入口 / 页面块按需 / 关行消失 / 根行关再开')
await withIsolatedDsh('harness', { install: [HARNESS_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-harness.json'), registry.text)
  check('GET /api/harness/registry 200，且 no-store', registry.status === 200 && registry.headers.get('cache-control') === 'no-store')
  const manifestPages = (registry.json?.modules ?? []).flatMap((module) =>
    module.pages.map((page) => ({ moduleId: module.id, key: page.key, label: page.label, order: page.order })),
  )
  const designChunk = 'client.DesignSystemPage.js'
  const memoryChunk = 'client.MemoryPage.js'

  // A1 首屏：不点驾驶舱，只请求入口
  const first = await openPage(browser, url, { clickCockpit: false, token })
  const firstHarness = harnessRequests(first.requests)
  note('首屏（未点驾驶舱）dsh-harness 请求', JSON.stringify(firstHarness))
  check('首屏请求了入口 client.js', entryRequested(first.requests), JSON.stringify(firstHarness))
  check('首屏没有任何页面块请求', pageChunks(first.requests).length === 0, JSON.stringify(pageChunks(first.requests)))
  check('首屏控制台 0 error', first.errors.length === 0, JSON.stringify(first.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'first-screen-requests.json'),
    `${JSON.stringify({ harnessRequests: firstHarness, pageChunks: pageChunks(first.requests), errors: first.errors }, null, 2)}\n`,
  )

  // A2 点开驾驶舱 → 只请求默认标签（设计系统）的块；点 Memory 才请求 Memory 的块
  const run = await openPage(browser, url, { clickCockpit: true, token })
  note('打开驾驶舱的路', run.via)
  const tabs = await tabsOf(run.page)
  const expected = [...manifestPages].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)).map((page) => page.label)
  check('驾驶舱存在且标签 = 注册表模块页', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1 && JSON.stringify(tabs) === JSON.stringify(expected), JSON.stringify(tabs))
  check('点开驾驶舱后默认标签（设计系统）的块被请求', pageChunks(run.requests).some((p) => p.endsWith(designChunk)), JSON.stringify(pageChunks(run.requests)))
  check('还没点 Memory，Memory 的块未被请求', !pageChunks(run.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(run.requests)))
  await run.page.waitForSelector('.dsg-root[data-dsh-design-system]', { timeout: 20000 }).catch(() => {})
  check('设计系统页渲染', (await run.page.locator('.dsg-root[data-dsh-design-system]').count()) === 1)

  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(500)
  check('点 Memory 标签后才请求 Memory 的块', pageChunks(run.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(run.requests)))
  check('Memory 页渲染', (await run.page.locator('[data-harness-page="memory"]').count()) === 1)
  check('入口只加载一次（client.js 请求数 1）', run.requests.filter((url) => url.includes('dsh-harness/client.js')).length === 1, JSON.stringify(run.requests.filter((url) => url.includes('dsh-harness/client.js'))))
  check('A 全开：控制台 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-harness-all-on.json'),
    `${JSON.stringify({ tabs, expected, chunks: pageChunks(run.requests), harnessRequests: harnessRequests(run.requests), errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()
  await first.page.close()

  // A3 反向验证 B：用户层补丁关掉 harness-shell 行（不重启）
  await writeUserPatch(`${WELCOME_PATCH}- id: harness-shell\n  disabled: true\n`)
  const registryOff = await waitActiveModules(['memory'])
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-harness-shell-off.json'), registryOff.text ?? '')
  check('关行后 activeModules 只剩 memory（Loader 自己重合成）', JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(['memory']), JSON.stringify(registryOff.json?.activeModules))

  const off = await openPage(browser, url, { clickCockpit: true, token })
  const offTabs = await tabsOf(off.page)
  const offChunks = pageChunks(off.requests)
  note('关 harness-shell 后标签', JSON.stringify(offTabs))
  note('关 harness-shell 后页面块请求', JSON.stringify(offChunks))
  check('关掉 harness-shell 后「设计系统」标签消失', !offTabs.includes('设计系统'), JSON.stringify(offTabs))
  check('关行后「Memory」标签仍在', offTabs.includes('Memory'), JSON.stringify(offTabs))
  check('关行后设计系统的块没有被请求', !offChunks.some((p) => p.endsWith(designChunk)), JSON.stringify(offChunks))
  check('关行后 Memory 的块按需被请求', offChunks.some((p) => p.endsWith(memoryChunk)), JSON.stringify(offChunks))
  check('关行后控制台 0 error', off.errors.length === 0, JSON.stringify(off.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-harness-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, chunks: offChunks, errors: off.errors }, null, 2)}\n`,
  )

  // A4 根行关掉（用户层补丁 dsh-harness: disabled: true）
  await writeUserPatch(`${WELCOME_PATCH}- id: dsh-harness\n  disabled: true\n`)
  // 等 Loader 把根行真的卸掉（注册表路由变 401）；否则页面可能还在用旧的客户端图形。
  const registryRootOff = await waitRegistryUnavailable()
  note('根行关掉后 /api/harness/registry', `status=${registryRootOff.status}`)
  check('根行关掉后注册表路由随根行卸载（401）', registryRootOff.status === 401 || registryRootOff.json === null, `status=${registryRootOff.status}`)
  const rootOff = await openPage(browser, url, { clickCockpit: true, token })
  const rootOffEntries = await rootOff.page.locator('button:has-text("驾驶舱")').count()
  const rootOffChunks = pageChunks(rootOff.requests)
  note('根行关掉后 dsh-harness 请求', JSON.stringify(harnessRequests(rootOff.requests)))
  check('根行关掉后驾驶舱侧栏入口消失（界面全消失）', rootOffEntries === 0, `entryCount=${rootOffEntries}`)
  check('根行关掉后没有任何页面块请求', rootOffChunks.length === 0, JSON.stringify(rootOffChunks))
  // 根行关掉时 client.js 仍在 DSH 的合批预载 URL 里（客户端模块图按包算），但入口**不生效**：
  // 没有驾驶舱 style / 面板 / 左侧面板注入，也没有侧栏入口。验的是「不生效」而不是「不下载」。
  const rootOffDom = await rootOff.page.evaluate(() => ({
    cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
    leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
    cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
    sidebarCockpitRows: [...document.querySelectorAll('nav button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === '驾驶舱').length,
  }))
  note('根行关掉后页面里入口的痕迹', JSON.stringify(rootOffDom))
  check(
    '根行关掉后入口没有生效（无驾驶舱 style / 面板 / 侧栏入口 / 左侧面板注入）',
    rootOffDom.cockpitStyles === 0 && rootOffDom.leftpanelStyles === 0 && rootOffDom.cockpitRoots === 0 && rootOffDom.sidebarCockpitRows === 0,
    JSON.stringify(rootOffDom),
  )
  check('根行关掉后控制台 0 error', rootOff.errors.length === 0, JSON.stringify(rootOff.errors))
  await rootOff.page.close()

  // 再打开（删用户层补丁）→ 恢复、不重复注入
  await writeUserPatch(WELCOME_PATCH)
  await waitActiveModules(['memory', 'shell'])
  const back = await openPage(browser, url, { clickCockpit: true, token })
  const backTabs = await tabsOf(back.page)
  const counts = await back.page.evaluate(() => ({
    cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
    leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
    cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
    harnessStyles: [...document.querySelectorAll('style')].filter((style) => style.getAttribute('data-dsh-harness-cockpit') !== null || style.getAttribute('data-plugin') === 'dsh-leftpanel').length,
    sidebarCockpitRows: [...document.querySelectorAll('nav button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === '驾驶舱').length,
  }))
  note('根行关掉再打开后的注入计数', JSON.stringify(counts))
  check('根行关掉再打开后驾驶舱恢复（标签回来）', JSON.stringify(backTabs) === JSON.stringify(expected), JSON.stringify(backTabs))
  check('再打开后控制台 0 error（无 SyntaxError / 未捕获异常）', back.errors.length === 0, JSON.stringify(back.errors))
  check('驾驶舱 style 恰好 1 个（不重复注入）', counts.cockpitStyles === 1, JSON.stringify(counts))
  check('左侧面板 style 恰好 1 个（不重复注入）', counts.leftpanelStyles === 1, JSON.stringify(counts))
  check('驾驶舱面板恰好 1 个', counts.cockpitRoots === 1, JSON.stringify(counts))
  check('右侧栏入口「驾驶舱」只有 1 条（不重复登记）', counts.sidebarCockpitRows === 1, JSON.stringify(counts))
  check(
    '入口注入的 style 合计 2 个（驾驶舱 1 + 左侧面板 1）',
    counts.harnessStyles === 2,
    JSON.stringify(counts),
  )
  check(
    '左侧面板挂载后与宿主对账（请求了 /api/left-panel/state）',
    back.requests.some((url) => url.includes('/api/left-panel/state')),
    JSON.stringify(back.requests.filter((url) => url.includes('/api/left-panel'))),
  )
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'root-row-reopen.json'), `${JSON.stringify({ tabs: backTabs, counts, errors: back.errors }, null, 2)}\n`)

  // 顺带记录：不刷新页面时运行中关/开根行（M0 V1：页面不自动刷新；客户端是否 live 卸载如实记录）
  await writeUserPatch(`${WELCOME_PATCH}- id: dsh-harness\n  disabled: true\n`)
  await sleep(3000)
  const liveOff = await back.page.locator('.dwc-root[data-dsh-cockpit]').count()
  const liveSidebar = await back.page.getByRole('button', { name: '驾驶舱', exact: true }).count()
  await writeUserPatch(WELCOME_PATCH)
  await sleep(3000)
  const liveBack = await back.page.locator('.dwc-root[data-dsh-cockpit]').count()
  note('运行中关根行（不刷新）观察', `cockpitRoots=${liveOff}, sidebar=${liveSidebar}; 再开后 cockpitRoots=${liveBack}; errors=${back.errors.length}`)
  await back.page.close()
})

// ── 场景 B：dsh-harness + 旧插件 dsh-plugin-updater（双来源）────────────────────
section('B. dsh-harness + 旧插件 dsh-plugin-updater：注册表页与 cockpit.page 槽页并存')
await withIsolatedDsh('dual', { install: [HARNESS_DIR, UPDATER_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-dual.json'), registry.text)
  const registryLabels = (registry.json?.modules ?? []).flatMap((module) => module.pages.map((page) => page.label))
  note('注册表里的模块页面标签', JSON.stringify(registryLabels))
  const designChunk = 'client.DesignSystemPage.js'
  const memoryChunk = 'client.MemoryPage.js'

  const run = await openPage(browser, url, { clickCockpit: true, token })
  const tabs = await tabsOf(run.page)
  note('双来源标签栏', JSON.stringify(tabs))
  check('标签栏同时有模块页（设计系统 / Memory）', tabs.includes('设计系统') && tabs.includes('Memory'), JSON.stringify(tabs))
  check('标签栏同时有旧插件页（插件更新，来自 cockpit.page 槽）', tabs.includes('插件更新'), JSON.stringify(tabs))
  check('标签顺序按 order（设计系统 5 < 插件更新 40 < Memory 91）', JSON.stringify(tabs) === JSON.stringify(['设计系统', '插件更新', 'Memory']), JSON.stringify(tabs))

  // 点旧插件页：能渲染，且点它不产生新的 dsh-harness 页面块请求（默认标签设计系统的块在
  // 驾驶舱打开时就已按需请求，不算这一下）
  const chunksBeforeUpdater = pageChunks(run.requests)
  await run.page.locator('.dwc-tab', { hasText: '插件更新' }).first().click()
  await run.page.waitForSelector('.dsh-pu-cockpit', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(600)
  check('旧插件页（插件更新）能点开并渲染', (await run.page.locator('.dsh-pu-cockpit').count()) === 1)
  const afterUpdater = pageChunks(run.requests)
  check(
    '点开旧插件页没有新增任何 dsh-harness 页面块请求',
    JSON.stringify(afterUpdater) === JSON.stringify(chunksBeforeUpdater) && !afterUpdater.some((p) => p.endsWith(memoryChunk)),
    `before=${JSON.stringify(chunksBeforeUpdater)} after=${JSON.stringify(afterUpdater)}`,
  )

  // 点模块页：按需块照常加载
  await run.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await run.page.waitForSelector('.dsg-root[data-dsh-design-system]', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(500)
  check('设计系统（模块页）能点开并渲染', (await run.page.locator('.dsg-root[data-dsh-design-system]').count()) === 1)
  check('设计系统的块按需请求', pageChunks(run.requests).some((p) => p.endsWith(designChunk)), JSON.stringify(pageChunks(run.requests)))
  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  check('Memory（模块页）能点开并渲染', (await run.page.locator('[data-harness-page="memory"]').count()) === 1)
  check('B 全开：控制台 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'dual-all-on.json'),
    `${JSON.stringify({ tabs, registryLabels, chunks: pageChunks(run.requests), errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()

  // 关掉 harness-shell 行：只有模块页消失，旧插件页仍在
  await writeUserPatch(`${WELCOME_PATCH}- id: harness-shell\n  disabled: true\n`)
  const registryOff = await waitActiveModules(['memory'])
  check('关 harness-shell 后 activeModules 只剩 memory', JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(['memory']), JSON.stringify(registryOff.json?.activeModules))

  const off = await openPage(browser, url, { clickCockpit: true, token })
  const offTabs = await tabsOf(off.page)
  note('关 harness-shell 后双来源标签栏', JSON.stringify(offTabs))
  check('关模块行后只有模块页「设计系统」消失', !offTabs.includes('设计系统') && offTabs.includes('Memory'), JSON.stringify(offTabs))
  check('关模块行后旧插件页「插件更新」仍在', offTabs.includes('插件更新'), JSON.stringify(offTabs))
  check('关模块行后设计系统的块不再被请求', !pageChunks(off.requests).some((p) => p.endsWith(designChunk)), JSON.stringify(pageChunks(off.requests)))
  await off.page.locator('.dwc-tab', { hasText: '插件更新' }).first().click()
  await off.page.waitForSelector('.dsh-pu-cockpit', { timeout: 20000 }).catch(() => {})
  await off.page.waitForTimeout(500)
  check('关模块行后旧插件页仍能点开渲染', (await off.page.locator('.dsh-pu-cockpit').count()) === 1)
  await off.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await off.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  check('关模块行后 Memory 页仍能点开', (await off.page.locator('[data-harness-page="memory"]').count()) === 1)
  check('关模块行后控制台 0 error', off.errors.length === 0, JSON.stringify(off.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'dual-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, chunks: pageChunks(off.requests), errors: off.errors }, null, 2)}\n`,
  )
  await off.page.close()
})

console.log(`\nSH4 isolated: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.log(`FAILURES: ${JSON.stringify(failures)}`)
  process.exit(1)
}
