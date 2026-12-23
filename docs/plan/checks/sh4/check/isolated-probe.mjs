#!/usr/bin/env node
// SH4 检查用隔离 DSH 探测（端口 13202 / /home/xirizhi/work/tmp/2026-12-23/chk-sh4/iso/）。
//
// 检查子代理自己写的，不依赖开发子代理的 isolated-dsh.mjs。场景：
//   A. 只装 dsh-harness：首屏只请求入口（无页面块）、点驾驶舱才请求默认标签的块、
//      点 Memory 才请求 Memory 的块（一页一块，没有额外块）。
//   A4. 根行关掉（运行中不刷新）→ 界面消失；再打开（运行中）→ 实际行为；
//      然后重新加载 → 恢复、不重复注入、0 error。
//   B. dsh-harness + 旧插件 dsh-plugin-updater：双来源（模块页 + 槽页）、关掉
//      harness-shell 只掉模块页。
//   C. dsh-harness + 旧 dsh-design-system（同 key 冲突）：谁赢、有没有报错、
//      后续页面（Memory）是否照常登记。
//
// 隔离规矩：脚本开头无条件把 DSH_HOME 钉在 chk-sh4/iso 下，并拒绝任何非隔离目录；
// 每次起子进程前复核。结束前杀掉自己起的 DSH 并确认端口释放。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const PORT = Number(process.env.SH4_CHECK_PORT ?? 13202)
const TEMP_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-sh4'
const ISO_ROOT = path.join(TEMP_ROOT, 'iso')
const EVIDENCE_DIR = path.join(TEMP_ROOT, 'evidence')
const REPO = process.env.SH4_CHECK_REPO ?? path.join(TEMP_ROOT, 'repo')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const UPDATER_DIR = path.join(REPO, 'packages', 'dsh-plugin-updater')
const DESIGN_SYSTEM_DIR = path.join(REPO, 'packages', 'dsh-design-system')

const ISO_HOMES = {
  harness: path.join(ISO_ROOT, 'home'),
  dual: path.join(ISO_ROOT, 'home-dual'),
  conflict: path.join(ISO_ROOT, 'home-conflict'),
}
let ISO_HOME = ISO_HOMES.harness
process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  const actual = process.env.DSH_HOME ?? ''
  if (actual !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME(${actual || '<未设>'}) 不是当前隔离目录(${ISO_HOME})`)
    process.exit(2)
  }
  if (!ISO_HOME.startsWith(ISO_ROOT + path.sep)) {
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
async function waitPortFree(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!portListening()) return true
    await sleep(100)
  }
  return !portListening()
}

function runDsh(args, { timeoutMs = 180000 } = {}) {
  requireIsolatedHome(`dsh ${args.join(' ')}`)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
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

/** 去掉 origin（保留查询串：入口是合批 URL `/plugins/??a/client.js,b/client.js&rev=…`）。 */
function pathOf(url) {
  return url.replace(/^https?:\/\/[^/]+/, '')
}
function harnessRequests(requests) {
  return requests.map(pathOf).filter((pathname) => pathname.includes('dsh-harness'))
}
function entryRequested(requests) {
  return requests.some((url) => url.includes('dsh-harness/client.js'))
}
/** 页面按需块：`/plugins/dsh-harness/client.<名字>.js`（不含入口 client.js）。 */
function pageChunks(requests) {
  return requests
    .map(pathOf)
    .filter((pathname) => /\/plugins\/dsh-harness\/client\.[A-Za-z0-9_-]+\.js/.test(pathname))
    .map((pathname) => pathname.replace(/\?.*$/, ''))
}

const WELCOME_PATCH = [
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
  '',
].join('\n')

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

async function openPage(browser, url, { clickCockpit = true } = {}) {
  const page = await browser.newPage()
  const errors = []
  const warnings = []
  const requests = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    if (message.type() === 'warning') warnings.push(message.text())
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
  return { page, errors, warnings, requests, via }
}

const tabsOf = async (page) => page.locator('.dwc-tab').allTextContents()

async function writeUserPatch(content) {
  const patchFile = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
  fs.mkdirSync(path.dirname(patchFile), { recursive: true })
  if (content === null) fs.rmSync(patchFile, { force: true })
  else fs.writeFileSync(patchFile, content)
}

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

async function waitActiveModules(expected, timeoutMs = 15000) {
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
    check(`plugin add ${path.basename(dir)} 退出码 0`, add.status === 0, `exit=${add.status}${add.status === 0 ? '' : ` ${(add.stderr || add.stdout).slice(0, 400)}`}`)
  }
  await writeUserPatch(WELCOME_PATCH)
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

// ── 场景 A：只装 dsh-harness ────────────────────────────────────────────────
section('A. 只装 dsh-harness：首屏只入口 / 一页一块 / 根行关掉再开')
await withIsolatedDsh('harness', { install: [HARNESS_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'chk-registry-harness.json'), registry.text)
  check('GET /api/harness/registry 200 no-store', registry.status === 200 && registry.headers.get('cache-control') === 'no-store')
  const manifestPages = (registry.json?.modules ?? []).flatMap((module) =>
    module.pages.map((page) => ({ moduleId: module.id, key: page.key, label: page.label, order: page.order, chunk: `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js` })),
  )
  note('注册表里的模块页面', JSON.stringify(manifestPages))
  const designChunk = manifestPages.find((page) => page.key === 'design-system')?.chunk
  const memoryChunk = manifestPages.find((page) => page.key !== 'design-system')?.chunk
  check('注册表给出两页（design-system / Memory）且块名可推导', typeof designChunk === 'string' && typeof memoryChunk === 'string', JSON.stringify([designChunk, memoryChunk]))

  // A1 首屏（不点驾驶舱）
  const first = await openPage(browser, url, { clickCockpit: false })
  const firstHarness = harnessRequests(first.requests)
  note('首屏（未点驾驶舱）dsh-harness 请求', JSON.stringify(firstHarness))
  note('首屏全部页面块', JSON.stringify(pageChunks(first.requests)))
  check('首屏请求了入口（合批 URL 里含 dsh-harness/client.js）', entryRequested(first.requests), JSON.stringify(firstHarness))
  check('首屏没有任何 dsh-harness 页面块', pageChunks(first.requests).length === 0, JSON.stringify(pageChunks(first.requests)))
  check('首屏控制台 0 error', first.errors.length === 0, JSON.stringify(first.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-first-screen.json'),
    `${JSON.stringify({ harnessRequests: firstHarness, pageChunks: pageChunks(first.requests), errors: first.errors, warnings: first.warnings }, null, 2)}\n`,
  )
  await first.page.close()

  // A2 点开驾驶舱 → 默认标签的块；点 Memory → Memory 的块
  const run = await openPage(browser, url, { clickCockpit: true })
  note('打开驾驶舱的路', run.via)
  const tabs = await tabsOf(run.page)
  const expected = [...manifestPages].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)).map((page) => page.label)
  check('驾驶舱存在且标签 = 注册表模块页', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1 && JSON.stringify(tabs) === JSON.stringify(expected), JSON.stringify(tabs))
  check('点开驾驶舱后默认标签的块被请求', pageChunks(run.requests).some((p) => p.endsWith(designChunk)), JSON.stringify(pageChunks(run.requests)))
  check('还没点 Memory 时 Memory 的块未被请求', !pageChunks(run.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(run.requests)))
  await run.page.waitForSelector('.dsg-root[data-dsh-design-system]', { timeout: 20000 }).catch(() => {})
  check('设计系统页渲染（新页面标记 data-harness-page="shell:design-system"）', (await run.page.locator('[data-harness-page="shell:design-system"]').count()) === 1)
  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(600)
  check('点 Memory 标签后才请求 Memory 的块', pageChunks(run.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(run.requests)))
  check('Memory 页渲染', (await run.page.locator('[data-harness-page="memory"]').count()) === 1)
  const chunksNow = pageChunks(run.requests)
  note('此时已请求的 dsh-harness 页面块', JSON.stringify(chunksNow))
  check('一页一块：恰好两页的块各请求一次，没有多余块', chunksNow.length === 2 && new Set(chunksNow).size === 2, JSON.stringify(chunksNow))
  check('入口只加载一次（client.js 请求数 1）', run.requests.filter((u) => u.includes('dsh-harness/client.js')).length === 1, JSON.stringify(run.requests.filter((u) => u.includes('dsh-harness/client.js'))))
  check('A 全开：控制台 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-page-all-on.json'),
    `${JSON.stringify({ tabs, expected, chunks: chunksNow, warnings: run.warnings, errors: run.errors }, null, 2)}\n`,
  )

  // ── A4 运行中关/开根行（不刷新） ──
  await writeUserPatch(`${WELCOME_PATCH}- id: dsh-harness\n  disabled: true\n`)
  const registryRootOff = await waitRegistryUnavailable()
  note('根行关掉后 /api/harness/registry', `status=${registryRootOff.status}`)
  await run.page.waitForTimeout(3500)
  const liveOff = await run.page.evaluate(() => ({
    cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
    cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
    leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
    sidebarCockpit: [...document.querySelectorAll('nav button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === '驾驶舱').length,
  }))
  note('运行中关根行 3.5s 后', JSON.stringify(liveOff))
  check('运行中关根行 → 驾驶舱界面消失', liveOff.cockpitRoots === 0, JSON.stringify(liveOff))
  await writeUserPatch(WELCOME_PATCH)
  const backRegistry = await waitActiveModules(['memory', 'shell'])
  note('再打开后 activeModules', JSON.stringify(backRegistry.json?.activeModules))
  await run.page.waitForTimeout(6000)
  const liveBack = await run.page.evaluate(() => ({
    cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
    cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
    leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
    sidebarCockpit: [...document.querySelectorAll('nav button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === '驾驶舱').length,
    tabs: [...document.querySelectorAll('.dwc-tab')].map((node) => node.textContent ?? ''),
  }))
  note('运行中再开根行 6s 后（不刷新）', JSON.stringify(liveBack))
  note('运行中关/开根行累计控制台 error', JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-root-toggle-live.json'),
    `${JSON.stringify({ liveOff, liveBack, errors: run.errors, warnings: run.warnings }, null, 2)}\n`,
  )
  check('运行中关/开根行没有控制台 error（含 SyntaxError）', run.errors.length === 0, JSON.stringify(run.errors))
  await run.page.close()

  // 重新加载（新页面）→ 恢复、不重复注入
  const reload = await openPage(browser, url, { clickCockpit: true })
  const reloadTabs = await tabsOf(reload.page)
  const counts = await reload.page.evaluate(() => ({
    cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
    leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
    cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
    sidebarCockpit: [...document.querySelectorAll('nav button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === '驾驶舱').length,
  }))
  note('重新加载后注入计数', JSON.stringify(counts))
  check('重新加载后驾驶舱恢复（标签回来）', JSON.stringify(reloadTabs) === JSON.stringify(expected), JSON.stringify(reloadTabs))
  check('重新加载后 0 error', reload.errors.length === 0, JSON.stringify(reload.errors))
  check('重新加载后驾驶舱/左侧面板 style 各 1 个（不重复注入）', counts.cockpitStyles === 1 && counts.leftpanelStyles === 1, JSON.stringify(counts))
  check('重新加载后驾驶舱面板 1 个、侧栏入口 1 条', counts.cockpitRoots === 1 && counts.sidebarCockpit === 1, JSON.stringify(counts))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-root-reload.json'),
    `${JSON.stringify({ tabs: reloadTabs, counts, errors: reload.errors }, null, 2)}\n`,
  )
  await reload.page.close()
})

// ── 场景 B：dsh-harness + 旧 dsh-plugin-updater（双来源） ─────────────────────
section('B. dsh-harness + 旧 dsh-plugin-updater：双来源 / 关行只掉模块页')
await withIsolatedDsh('dual', { install: [HARNESS_DIR, UPDATER_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  const registryLabels = (registry.json?.modules ?? []).flatMap((module) => module.pages.map((page) => page.label))
  note('注册表里的模块页面标签', JSON.stringify(registryLabels))
  const designChunk = 'client.DesignSystemPage.js'
  const memoryChunk = 'client.MemoryPage.js'

  const run = await openPage(browser, url, { clickCockpit: true })
  const tabs = await tabsOf(run.page)
  note('双来源标签栏', JSON.stringify(tabs))
  check('标签栏同时有模块页（设计系统 / Memory）', tabs.includes('设计系统') && tabs.includes('Memory'), JSON.stringify(tabs))
  check('标签栏同时有旧插件页（插件更新）', tabs.includes('插件更新'), JSON.stringify(tabs))
  check('标签顺序按 order（设计系统 5 < 插件更新 40 < Memory 91）', JSON.stringify(tabs) === JSON.stringify(['设计系统', '插件更新', 'Memory']), JSON.stringify(tabs))
  await run.page.locator('.dwc-tab', { hasText: '插件更新' }).first().click()
  await run.page.waitForSelector('.dsh-pu-cockpit', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(600)
  check('旧插件页（插件更新）能点开并渲染', (await run.page.locator('.dsh-pu-cockpit').count()) === 1)
  await run.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await run.page.waitForSelector('[data-harness-page="shell:design-system"]', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(600)
  check('模块页（设计系统）能点开并渲染（新页面标记）', (await run.page.locator('[data-harness-page="shell:design-system"]').count()) === 1)
  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  await run.page.waitForTimeout(600)
  check('模块页（Memory）能点开并渲染', (await run.page.locator('[data-harness-page="memory"]').count()) === 1)
  check('双来源全开：控制台 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-dual-all-on.json'),
    `${JSON.stringify({ tabs, registryLabels, chunks: pageChunks(run.requests), warnings: run.warnings, errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()

  await writeUserPatch(`${WELCOME_PATCH}- id: harness-shell\n  disabled: true\n`)
  const registryOff = await waitActiveModules(['memory'])
  note('关 harness-shell 后 activeModules', JSON.stringify(registryOff.json?.activeModules))
  const off = await openPage(browser, url, { clickCockpit: true })
  const offTabs = await tabsOf(off.page)
  note('关 harness-shell 后标签栏', JSON.stringify(offTabs))
  check('关 harness-shell 后「设计系统」模块页消失', !offTabs.includes('设计系统'), JSON.stringify(offTabs))
  check('关 harness-shell 后旧插件页「插件更新」仍在', offTabs.includes('插件更新'), JSON.stringify(offTabs))
  check('关 harness-shell 后 Memory 模块页仍在', offTabs.includes('Memory'), JSON.stringify(offTabs))
  check('关 harness-shell 后设计系统的块没有被请求', !pageChunks(off.requests).some((p) => p.endsWith(designChunk)), JSON.stringify(pageChunks(off.requests)))
  await off.page.locator('.dwc-tab', { hasText: '插件更新' }).first().click()
  await off.page.waitForSelector('.dsh-pu-cockpit', { timeout: 20000 }).catch(() => {})
  await off.page.waitForTimeout(500)
  check('关 harness-shell 后旧插件页仍能点开渲染', (await off.page.locator('.dsh-pu-cockpit').count()) === 1)
  // 默认标签是「插件更新」（order 40 < Memory 91），所以 Memory 的块要等点它才请求。
  check('关 harness-shell 后、点 Memory 之前 Memory 的块还没被请求', !pageChunks(off.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(off.requests)))
  await off.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await off.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
  await off.page.waitForTimeout(500)
  check('关 harness-shell 后 Memory 的块按需被请求', pageChunks(off.requests).some((p) => p.endsWith(memoryChunk)), JSON.stringify(pageChunks(off.requests)))
  check('关 harness-shell 后 Memory 页能渲染', (await off.page.locator('[data-harness-page="memory"]').count()) === 1)
  check('关 harness-shell 后控制台 0 error', off.errors.length === 0, JSON.stringify(off.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-dual-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, chunks: pageChunks(off.requests), errors: off.errors }, null, 2)}\n`,
  )
  await off.page.close()
})

// ── 场景 C：dsh-harness + 旧 dsh-design-system（同 key 冲突） ──────────────────
section('C. dsh-harness + 旧 dsh-design-system：同 key 冲突（design-system）')
await withIsolatedDsh('conflict', { install: [HARNESS_DIR, DESIGN_SYSTEM_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  note('注册表 activeModules', JSON.stringify(registry.json?.activeModules))
  const run = await openPage(browser, url, { clickCockpit: true })
  const tabs = await tabsOf(run.page)
  note('同 key 冲突标签栏', JSON.stringify(tabs))
  check('驾驶舱打开且标签栏有 design-system 与 Memory', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1 && tabs.includes('设计系统') && tabs.includes('Memory'), JSON.stringify(tabs))
  note('同 key 场景：控制台 warning', JSON.stringify(run.warnings))
  note('同 key 场景：控制台 error', JSON.stringify(run.errors))
  note('把警告里和 harness / design-system / 插槽有关的行挑出来', JSON.stringify(run.warnings.filter((w) => /harness|design-system|设计系统|slot|插槽|页面/.test(w))))

  // 点 design-system 标签，看渲染的是新页面（data-harness-page）还是旧插件页
  await run.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await run.page.waitForTimeout(2500)
  const rendered = await run.page.evaluate(() => ({
    newPage: document.querySelectorAll('[data-harness-page="shell:design-system"]').length,
    dsRoot: document.querySelectorAll('.dsg-root[data-dsh-design-system]').length,
    dsgOldMarker: document.querySelectorAll('[data-dsh-design-system]').length,
  }))
  note('点 design-system 后页面里的标记', JSON.stringify(rendered))
  check('同 key 冲突：design-system 页渲染了（旧插件页或新页至少一个）', rendered.dsgOldMarker >= 1, JSON.stringify(rendered))

  // Memory 页（后续页面登记）是否照常
  const memoryTab = run.page.locator('.dwc-tab', { hasText: 'Memory' }).first()
  const memoryTabExists = (await memoryTab.count()) > 0
  check('同 key 冲突不中断后续页面登记：Memory 标签存在', memoryTabExists, JSON.stringify(tabs))
  if (memoryTabExists) {
    await memoryTab.click()
    await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 }).catch(() => {})
    await run.page.waitForTimeout(500)
    check('同 key 冲突后 Memory 页能点开并渲染', (await run.page.locator('[data-harness-page="memory"]').count()) === 1)
  }
  const chunks = pageChunks(run.requests)
  note('同 key 场景已请求的 dsh-harness 页面块', JSON.stringify(chunks))
  check('同 key 冲突：控制台 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  check('同 key 冲突：没有「读取模块注册表失败」', !run.warnings.some((w) => w.includes('读取模块注册表失败')), JSON.stringify(run.warnings.filter((w) => w.includes('读取模块注册表失败'))))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'chk-conflict.json'),
    `${JSON.stringify({ tabs, rendered, chunks, warnings: run.warnings, errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()
})

console.log(`\nSH4 check isolated: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.log(`FAILURES: ${JSON.stringify(failures)}`)
  process.exit(1)
}
