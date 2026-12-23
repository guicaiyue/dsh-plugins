#!/usr/bin/env node
// SH2 隔离 DSH 实测（验收 5）：驾驶舱来自模块清单。
//
// 隔离规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录，并在每次起子进程前复核；
// 不是隔离目录就拒绝继续（继承来的 DSH_HOME=/home/xirizhi/.dsh 会被这里覆盖并核对）。
//
// 三段场景（各自独立的隔离 home，互不污染）：
//   A. 只装 `packages/dsh-harness`（本轮的正题）：驾驶舱标签栏来自模块清单
//      （shell 的设计系统页 + memory 页）→ 点开都能渲染 → 关掉 shell 行后它的标签消失 → 控制台 0 error。
//   B. 只装旧 `packages/dsh-cockpit`：旧包自己仍然能开（证明确实没被改坏）。
//   C. 两个同时装：记录「同一 sidebar id / 同一 cockpit.page 子插槽两处注册」的真实表现，
//      作为 RESULT/BLOCKED 里的冲突证据（任务书明确要求不要同时装）。
//
// 端口固定 13193；结束前杀掉自己起的 DSH 与浏览器并确认端口已释放。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13193
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-sh2'
const ISO_HOMES = {
  harness: path.join(ISO_ROOT, 'home'),
  cockpit: path.join(ISO_ROOT, 'home-cockpit'),
  both: path.join(ISO_ROOT, 'home-both'),
}
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const COCKPIT_DIR = path.join(REPO, 'packages', 'dsh-cockpit')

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
  const response = await fetch(url)
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, headers: response.headers, text, json }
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

/** 打开页面并点开驾驶舱（按侧栏入口名「驾驶舱」）。 */
async function openCockpit(browser, url, { expectRoot = true } = {}) {
  const page = await browser.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await dismissDialogs(page)
  const entries = page.getByRole('button', { name: '驾驶舱', exact: true })
  const entryCount = await entries.count()
  if (entryCount > 0) await entries.first().click()
  if (expectRoot) {
    await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 20000 })
    await page.waitForTimeout(1200)
  }
  return { page, errors, requests, entryCount }
}

const harnessRequests = (requests) =>
  requests
    .map((url) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
    .filter((pathname) => pathname.includes('/plugins/dsh-harness/'))

/** 装两个包 → 起隔离 DSH → 交给 scenario 回调 → 收尾。 */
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
  const dump = runDsh(['--profile', 'web', '--dump-config'])
  fs.writeFileSync(path.join(EVIDENCE_DIR, `dump-config-${key}.txt`), dump.stdout)
  const rows = dump.stdout
    .split('\n')
    .filter((line) => /^  name: /.test(line))
    .map((line) => line.replace(/^  name: /, '').trim())
  note(`--dump-config 行：${JSON.stringify(rows)}`)
  const boot = await startServer(path.join(EVIDENCE_DIR, `boot-${key}.log`))
  const token = new URL(boot.url).searchParams.get('token')
  note(`地址：${boot.url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  await sleep(600)
  let browser = null
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    await scenario({ token, browser, rows })
  } finally {
    if (browser !== null) await browser.close().catch(() => {})
    await stopServer()
    check(`${key}：端口 ${PORT} 已释放`, !portListening(), `listening=${portListening()}`)
  }
}

// ── 场景 A：只装 dsh-harness ─────────────────────────────────────────────────
section('A. 只装 dsh-harness：驾驶舱标签栏来自模块清单')
await withIsolatedDsh('harness', { install: [HARNESS_DIR] }, async ({ token, browser }) => {
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-harness.json'), registry.text)
  check('GET /api/harness/registry 200，且 no-store', registry.status === 200 && registry.headers.get('cache-control') === 'no-store')
  check(
    'activeModules = memory, shell',
    JSON.stringify(registry.json?.activeModules) === JSON.stringify(['memory', 'shell']),
    JSON.stringify(registry.json?.activeModules),
  )
  const rootRow = (registry.json?.rows ?? []).find((row) => row.moduleId === null)
  check('根行 dsh-harness ACTIVE（浏览器模块装载）', rootRow?.active === true, JSON.stringify(rootRow))

  const manifestPages = (registry.json?.modules ?? []).flatMap((module) =>
    module.pages.map((page) => ({ moduleId: module.id, key: page.key, label: page.label, order: page.order })),
  )
  note(`注册表里的页面（生成的 MODULES）：${JSON.stringify(manifestPages)}`)

  const run = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const tabs = await run.page.locator('.dwc-tab').allTextContents()
  const expected = [...manifestPages].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)).map((page) => page.label)
  note(`驾驶舱标签：${JSON.stringify(tabs)}（期望 ${JSON.stringify(expected)}）`)
  check('驾驶舱存在（旧包没装，驾驶舱来自 dsh-harness）', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1)
  check('标签栏 = 模块清单里的页面（顺序 / 文案一致）', JSON.stringify(tabs) === JSON.stringify(expected), JSON.stringify(tabs))
  check('标签栏包含「设计系统」（shell 模块的页）', tabs.includes('设计系统'), JSON.stringify(tabs))
  check('标签栏包含「Memory」（memory 模块的页）', tabs.includes('Memory'), JSON.stringify(tabs))

  // 点开设计系统页
  await run.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await run.page.waitForSelector('.dsg-root[data-dsh-design-system]', { timeout: 20000 })
  const dsgText = await run.page.locator('.dsg-root[data-dsh-design-system]').innerText()
  check('设计系统页渲染（含四段陈列与主题卡片）', dsgText.includes('设计系统') && dsgText.includes('组件'), dsgText.replace(/\n/g, ' | ').slice(0, 100))
  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 20000 })
  const memoryText = await run.page.locator('[data-harness-page="memory"]').innerText()
  check('Memory 页渲染', memoryText.includes('Memory'), memoryText.replace(/\n/g, ' | ').slice(0, 100))

  const chunks = harnessRequests(run.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  note(`页面块请求：${JSON.stringify(chunks)}`)
  check('页面按需块被请求（设计系统 / Memory 各一个）', chunks.some((u) => u.includes('client.DesignSystemPage.js')) && chunks.some((u) => u.includes('client.MemoryPage.js')), JSON.stringify(chunks))
  check('驾驶舱自己的界面在入口 client.js 里（不是额外块）', chunks.every((u) => !u.includes('cockpit')), JSON.stringify(chunks))
  check('浏览器 0 console error / 0 未捕获异常（全开）', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-harness-all-on.json'),
    `${JSON.stringify({ tabs, expected, dsgText: dsgText.slice(0, 400), memoryText: memoryText.slice(0, 400), chunks, errors: run.errors }, null, 2)}\n`,
  )

  // 反向：用户层关掉 harness-shell 行（不重启）
  const patchFile = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
  fs.writeFileSync(patchFile, '- id: harness-shell\n  disabled: true\n')
  let registryOff = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250)
    const candidate = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
    if (candidate.status === 200 && JSON.stringify(candidate.json?.activeModules) === JSON.stringify(['memory'])) {
      registryOff = candidate
      break
    }
  }
  if (registryOff === null) registryOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-harness-shell-off.json'), registryOff.text)
  check('关行后 activeModules 只剩 memory（Loader 自己重合成）', JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(['memory']), JSON.stringify(registryOff.json?.activeModules))

  const off = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const offTabs = await off.page.locator('.dwc-tab').allTextContents()
  const offChunks = harnessRequests(off.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  note(`关 shell 行后：标签 ${JSON.stringify(offTabs)}；块请求 ${JSON.stringify(offChunks)}`)
  check('关掉 shell 行后「设计系统」标签消失', !offTabs.includes('设计系统'), JSON.stringify(offTabs))
  check('关行后「Memory」标签仍在', offTabs.includes('Memory'), JSON.stringify(offTabs))
  check('关行后设计系统的按需块没被请求', !offChunks.some((u) => u.includes('client.DesignSystemPage.js')), JSON.stringify(offChunks))
  check('关行后浏览器 0 error', off.errors.length === 0, JSON.stringify(off.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-harness-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, chunks: offChunks, errors: off.errors }, null, 2)}\n`,
  )
  await run.page.close()
  await off.page.close()
})

// ── 场景 B：只装旧 dsh-cockpit ───────────────────────────────────────────────
section('B. 只装旧 dsh-cockpit（旧包没被改坏的旁证）')
await withIsolatedDsh('cockpit', { install: [COCKPIT_DIR] }, async ({ token, browser }) => {
  const run = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const tabs = await run.page.locator('.dwc-tab').allTextContents()
  const empty = await run.page.locator('.dwc-empty').count()
  note(`旧驾驶舱：标签 ${JSON.stringify(tabs)}；空状态 ${empty} 个`)
  check('旧驾驶舱能打开（.dwc-root 在）', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1)
  check('没有页面源时装空状态（不白屏）', tabs.length === 0 && empty === 1, JSON.stringify({ tabs, empty }))
  check('旧驾驶舱浏览器 0 error', run.errors.length === 0, JSON.stringify(run.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-cockpit-only.json'),
    `${JSON.stringify({ tabs, empty, errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()
})

// ── 场景 C：两个同时装（记录冲突，不当作验收项） ──────────────────────────────
section('C. dsh-harness + 旧 dsh-cockpit 同时装：记录冲突现象（任务书要求不要同时装）')
await withIsolatedDsh('both', { install: [HARNESS_DIR, COCKPIT_DIR] }, async ({ token, browser }) => {
  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  note(`activeModules：${JSON.stringify(registry.json?.activeModules)}`)
  const run = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const entryCount = run.entryCount
  const roots = await run.page.locator('.dwc-root[data-dsh-cockpit]').count()
  const tabs = await run.page.locator('.dwc-tab').allTextContents()
  note(`「驾驶舱」入口按钮数：${entryCount}；.dwc-root 数：${roots}；标签：${JSON.stringify(tabs)}`)
  note(`浏览器 error：${JSON.stringify(run.errors.slice(0, 6))}`)
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-both.json'),
    `${JSON.stringify({ entryCount, roots, tabs, errors: run.errors }, null, 2)}\n`,
  )
  await run.page.close()
})

// ── 收尾 ───────────────────────────────────────────────────────────────────
section('收尾')
const leftover = spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], {
  encoding: 'utf8',
})
console.log(`   13193 端口空闲：${!portListening()}`)
console.log(`   残留进程（13193）：${leftover.stdout.trim() || '无'}`)
if (portListening()) failures.push('13193 端口未释放')

console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('SH2 隔离 DSH 验证通过')
