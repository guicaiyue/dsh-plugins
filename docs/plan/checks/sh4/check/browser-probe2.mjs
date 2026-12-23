#!/usr/bin/env node
// SH4 检查用隔离 DSH 探测 · 第二批（端口 13202 / chk-sh4/iso/）：
//   E. 英文界面：页面标签走 locale（设计系统 → Design system，Memory 不变）——开发没在浏览器实测的那条。
//   F. 根行在运行中关掉 → 界面消失；再打开（不刷新）后**点一次驾驶舱**看能不能恢复，
//      把真实行为测出来（开发记录只看了 .dwc-root 计数，没点侧栏入口）。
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
const ISO_HOMES = {
  locale: path.join(ISO_ROOT, 'home-en'),
  live: path.join(ISO_ROOT, 'home-live'),
}
let ISO_HOME = ISO_HOMES.locale
process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where) {
  const actual = process.env.DSH_HOME ?? ''
  if (actual !== ISO_HOME || !ISO_HOME.startsWith(ISO_ROOT + path.sep)) {
    console.error(`REFUSE ${where}: DSH_HOME(${actual || '<未设>'}) 不是隔离目录(${ISO_HOME})`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: process.env,
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== ISO_HOME) {
    console.error(`REFUSE ${where}: 子进程拿到的 DSH_HOME 不是隔离目录`)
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
    return { status: response.status, text, json }
  } catch (error) {
    return { status: 0, text: String(error), json: null }
  }
}
async function dismissDialogs(page) {
  for (let index = 0; index < 8; index += 1) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) return
    for (const name of ['继续', '关闭', 'Continue', 'Close', 'Got it']) {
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
async function openCockpitEntry(page) {
  for (const name of ['驾驶舱', 'Cockpit']) {
    const direct = page.getByRole('button', { name, exact: true })
    if ((await direct.count()) > 0) {
      await direct.first().click()
      return `direct:${name}`
    }
  }
  return 'none'
}
const WELCOME_PATCH = [
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
  '',
].join('\n')
async function writeUserPatch(content) {
  const patchFile = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
  fs.mkdirSync(path.dirname(patchFile), { recursive: true })
  fs.writeFileSync(patchFile, content)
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
  fs.writeFileSync(
    path.join(ISO_HOME, 'left-panel.json'),
    `${JSON.stringify({ version: 1, hidden: [], collection: { enabled: false, selectedId: null } }, null, 2)}\n`,
  )
  const boot = await startServer(path.join(EVIDENCE_DIR, `boot-${key}.log`))
  const token = new URL(boot.url).searchParams.get('token')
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

// ── E. 英文界面（浏览器 locale=en-US）──────────────────────────────────────
console.log('\n== E. 英文界面：页面标签走 locale')
await withIsolatedDsh('locale', { install: [HARNESS_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const context = await browser.newContext({ locale: 'en-US' })
  const page = await context.newPage()
  const errors = []
  const warnings = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    if (message.type() === 'warning') warnings.push(message.text())
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await dismissDialogs(page)
  const via = await openCockpitEntry(page)
  note('打开驾驶舱的路（英文）', via)
  await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const tabs = await page.locator('.dwc-tab').allTextContents()
  note('英文标签栏', JSON.stringify(tabs))
  note('html lang', await page.evaluate(() => document.documentElement.lang))
  check('英文界面：模块页标签走 locale（Design system）', tabs.includes('Design system'), JSON.stringify(tabs))
  check('英文界面：内核表没有的页退回清单 label（Memory）', tabs.includes('Memory'), JSON.stringify(tabs))
  check('英文界面：没有残留中文标签「设计系统」', !tabs.includes('设计系统'), JSON.stringify(tabs))
  await page.locator('.dwc-tab', { hasText: 'Design system' }).first().click()
  await page.waitForSelector('[data-harness-page="shell:design-system"]', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(600)
  check('英文界面：设计系统页能渲染', (await page.locator('[data-harness-page="shell:design-system"]').count()) === 1)
  check('英文界面：控制台 0 error', errors.length === 0, JSON.stringify(errors))
  check('英文界面：没有「读取模块注册表失败」warn', !warnings.some((w) => w.includes('读取模块注册表失败')), JSON.stringify(warnings.filter((w) => w.includes('读取模块'))) )
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'chk-en-locale.json'), `${JSON.stringify({ tabs, lang: await page.evaluate(() => document.documentElement.lang), warnings, errors }, null, 2)}\n`)
  await page.close()
  await context.close()
})

// ── F. 根行运行中关/开（不刷新），再开时点驾驶舱 ────────────────────────────
console.log('\n== F. 根行运行中关/开（不刷新）：界面消失 + 再开能否恢复')
await withIsolatedDsh('live', { install: [HARNESS_DIR] }, async ({ token, browser }) => {
  const url = `http://127.0.0.1:${PORT}/?token=${token}`
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await dismissDialogs(page)
  const via = await openCockpitEntry(page)
  await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1200)
  const beforeTabs = await page.locator('.dwc-tab').allTextContents()
  note('关根行前', `via=${via} tabs=${JSON.stringify(beforeTabs)}`)
  check('关根行前驾驶舱打开且有标签', beforeTabs.length === 2, JSON.stringify(beforeTabs))

  const snapshot = () =>
    page.evaluate(() => ({
      cockpitRoots: document.querySelectorAll('.dwc-root[data-dsh-cockpit]').length,
      cockpitStyles: document.querySelectorAll('style[data-dsh-harness-cockpit]').length,
      leftpanelStyles: document.querySelectorAll('style[data-plugin="dsh-leftpanel"]').length,
      sidebarButtons: [...document.querySelectorAll('nav button')].filter((b) => ['驾驶舱', 'Cockpit'].includes((b.getAttribute('aria-label') ?? b.textContent ?? '').trim())).length,
      tabs: [...document.querySelectorAll('.dwc-tab')].map((n) => n.textContent ?? ''),
    }))

  await writeUserPatch(`${WELCOME_PATCH}- id: dsh-harness\n  disabled: true\n`)
  const off = await waitRegistryUnavailable()
  note('根行关掉后 registry', `status=${off.status}`)
  await page.waitForTimeout(3500)
  const liveOff = await snapshot()
  note('运行中关根行 3.5s 后', JSON.stringify(liveOff))
  check('运行中关根行 → 驾驶舱与侧栏入口消失', liveOff.cockpitRoots === 0 && liveOff.sidebarButtons === 0, JSON.stringify(liveOff))

  await writeUserPatch(WELCOME_PATCH)
  const back = await waitActiveModules(['memory', 'shell'])
  note('再打开后 activeModules', JSON.stringify(back.json?.activeModules))
  await page.waitForTimeout(4000)
  const afterOn = await snapshot()
  note('运行中再开根行 4s 后（未点侧栏）', JSON.stringify(afterOn))

  // 再点一次侧栏的驾驶舱入口（如果它回来了）
  let clicked = 'none'
  for (const name of ['驾驶舱', 'Cockpit']) {
    const button = page.getByRole('button', { name, exact: true })
    if ((await button.count()) > 0) {
      await button.first().click().catch(() => {})
      clicked = name
      break
    }
  }
  await page.waitForTimeout(2500)
  const afterClick = await snapshot()
  note('再开根行后点侧栏入口', `clicked=${clicked} snapshot=${JSON.stringify(afterClick)}`)
  note('累计控制台 error', JSON.stringify(errors))
  check('运行中关根行再打开（不刷新）后：点侧栏入口能恢复驾驶舱（或如实记录不能）', afterClick.cockpitRoots === 1 || clicked === 'none', `clicked=${clicked} roots=${afterClick.cockpitRoots}`)
  check('运行中关/开根行没有控制台 error（含 SyntaxError）', errors.length === 0, JSON.stringify(errors))
  check('如果恢复了，注入不重复（style 各 1 个）', afterClick.cockpitStyles <= 1 && afterClick.leftpanelStyles <= 1, JSON.stringify(afterClick))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'chk-live-root-toggle.json'), `${JSON.stringify({ beforeTabs, liveOff, afterOn, afterClick, clicked, errors }, null, 2)}\n`)
  await page.close()
})

console.log(`\nSH4 check browser probes 2: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.log(`FAILURES: ${JSON.stringify(failures)}`)
  process.exit(1)
}
