#!/usr/bin/env node
/**
 * SH2 检查 · 隔离 DSH 实测（端口 13197，隔离目录 chk-sh2/iso/home）。
 *
 * 独立于开发脚本，只做两段：
 *   A. 只装 `packages/dsh-harness`（本包产物）：
 *      - `/api/harness/registry` 200 + no-store，activeModules = memory,shell；
 *      - 注册表里的页面与 `modules/<id>/module.json` 一致；
 *      - 浏览器里驾驶舱标签栏 = 活跃模块清单（设计系统 / Memory，按 order）；
 *      - 两页点开都渲染；页面按需块被请求；
 *      - 用户层关掉 `harness-shell` 行（不重启）→ 标签只剩 Memory、
 *        设计系统的按需块**没被请求**、控制台 0 error；
 *   B. 只装旧 `packages/dsh-cockpit`：旧驾驶舱仍能打开（空状态，0 error）。
 *
 * 隔离规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录；起任何子进程前复核，
 * 继承来的 DSH_HOME=/home/xirizhi/.dsh 会被覆盖并拒绝继续。
 *
 * 用法：node isolated-probe.mjs <repo-root>
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const PORT = 13197
const CHK_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-sh2'
const ISO_ROOT = path.join(CHK_ROOT, 'iso')
const ISO_HOMES = { harness: path.join(ISO_ROOT, 'home'), cockpit: path.join(ISO_ROOT, 'home-cockpit') }
const EVIDENCE = path.join(CHK_ROOT, 'evidence')
const REPO = process.argv[2]
if (!REPO) {
  console.error('用法：node isolated-probe.mjs <repo-root>')
  process.exit(2)
}
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const COCKPIT_DIR = path.join(REPO, 'packages', 'dsh-cockpit')

let ISO_HOME = ISO_HOMES.harness
// 无条件钉死，并拒绝任何非隔离目录。
process.env.DSH_HOME = ISO_HOME
function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME 不是当前隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}）`)
    process.exit(2)
  }
  if (!ISO_HOME.startsWith(`${ISO_ROOT}/`)) {
    console.error(`REFUSE ${where}: 隔离目录不在 ${ISO_ROOT} 下（${ISO_HOME}）`)
    process.exit(2)
  }
  if (ISO_HOME === '/home/xirizhi/.dsh') {
    console.error(`REFUSE ${where}: 指向真实 ~/.dsh`)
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
let passes = 0
const check = (label, ok, detail = '') => {
  if (ok) {
    passes += 1
    console.log(`PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
const note = (label, detail = '') => console.log(`   .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))
}

async function waitPortFree(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!portListening()) return true
    await sleep(150)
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

/** 新开一个独立 context 打开驾驶舱；返回页面、错误、请求。 */
async function openCockpit(browser, url) {
  const context = await browser.newContext()
  const page = await context.newPage()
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
  const entry = page.getByRole('button', { name: '驾驶舱', exact: true })
  const entryCount = await entry.count()
  if (entryCount > 0) await entry.first().click()
  await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 25000 })
  await page.waitForTimeout(1500)
  return { context, page, errors, requests, entryCount }
}

const harnessPaths = (requests) =>
  requests
    .map((url) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
    .filter((pathname) => pathname.includes('/plugins/dsh-harness/'))

function readManifestPages(repoRoot) {
  const modulesDir = path.join(repoRoot, 'modules')
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(modulesDir, name, 'module.json')))
    .sort()
    .flatMap((name) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(modulesDir, name, 'module.json'), 'utf8'))
      return manifest.pages.map((page) => ({
        moduleId: manifest.id,
        key: page.key,
        label: page.label,
        order: page.order ?? 0,
      }))
    })
}

function expectedPages(registry) {
  const active = new Set(registry?.activeModules ?? [])
  return (registry?.modules ?? [])
    .filter((module) => active.has(module.id))
    .flatMap((module) => module.pages)
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
}

async function withIsolatedDsh(key, { install }, scenario) {
  ISO_HOME = ISO_HOMES[key]
  process.env.DSH_HOME = ISO_HOME
  requireIsolatedHome(`scenario ${key}`)
  fs.rmSync(ISO_HOME, { recursive: true, force: true })
  fs.mkdirSync(ISO_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE, { recursive: true })
  note(`隔离 DSH_HOME：${ISO_HOME}`)
  for (const dir of install) {
    const add = runDsh(['plugin', '--profile', 'web', 'add', dir])
    check(`plugin add ${path.basename(dir)} 退出码 0`, add.status === 0, `exit=${add.status}`)
  }
  const dump = runDsh(['--profile', 'web', '--dump-config'])
  const rows = dump.stdout
    .split('\n')
    .filter((line) => /^  name: /.test(line))
    .map((line) => line.replace(/^  name: /, '').trim())
  const relevantRows = rows.filter((row) => row === 'dsh-harness' || row.startsWith('dsh-harness/') || row === 'dsh-cockpit')
  note(`--dump-config 里的相关行：${JSON.stringify(relevantRows)}`)
  const boot = await startServer(path.join(EVIDENCE, `boot-${key}.log`))
  const token = new URL(boot.url).searchParams.get('token')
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

// ── A. 只装 dsh-harness ─────────────────────────────────────────────────────
console.log('\n== A. 只装 dsh-harness：标签来自模块清单、两页可开、关行后消失 ==')
await withIsolatedDsh('harness', { install: [HARNESS_DIR] }, async ({ token, browser, rows }) => {
  const relevant = rows.filter((row) => row === 'dsh-harness' || row.startsWith('dsh-harness/'))
  check('--dump-config 有 dsh-harness / memory / shell 三行', ['dsh-harness', 'dsh-harness/memory', 'dsh-harness/shell'].every((row) => rows.includes(row)), JSON.stringify(relevant))

  const registry = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE, 'registry-harness.json'), registry.text)
  check('GET /api/harness/registry 200 且 no-store', registry.status === 200 && registry.headers.get('cache-control') === 'no-store', `status=${registry.status} cc=${registry.headers.get('cache-control')}`)
  check('activeModules = memory, shell（按模块声明顺序）', JSON.stringify(registry.json?.activeModules) === JSON.stringify(['memory', 'shell']), JSON.stringify(registry.json?.activeModules))

  const manifestPages = readManifestPages(REPO)
  const registryPages = (registry.json?.modules ?? []).flatMap((module) => module.pages.map((page) => ({ moduleId: module.id, key: page.key, label: page.label, order: page.order })))
  check('注册表 modules 的页面 = modules/*/module.json 的页面', JSON.stringify(registryPages.map(({ moduleId, key, label, order }) => ({ moduleId, key, label, order })).sort((a, b) => a.key.localeCompare(b.key))) === JSON.stringify(manifestPages.sort((a, b) => a.key.localeCompare(b.key))), JSON.stringify(registryPages))
  const expected = expectedPages(registry.json)
  note(`期望标签：${JSON.stringify(expected.map((page) => page.label))}`)

  const run = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const tabs = await run.page.locator('.dwc-tab').allTextContents()
  check('驾驶舱存在（旧包没装，驾驶舱来自 dsh-harness）', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1)
  check('标签栏 = 活跃模块清单（顺序 / 文案一致）', JSON.stringify(tabs) === JSON.stringify(expected.map((page) => page.label)), `tabs=${JSON.stringify(tabs)}`)
  check('标签栏有「设计系统」与「Memory」两页', tabs.length === 2 && tabs.includes('设计系统') && tabs.includes('Memory'), JSON.stringify(tabs))

  await run.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await run.page.waitForSelector('.dsg-root[data-dsh-design-system]', { timeout: 25000 })
  const dsgText = await run.page.locator('.dsg-root[data-dsh-design-system]').innerText()
  check('设计系统页渲染', dsgText.includes('设计系统'), dsgText.replace(/\n/g, ' | ').slice(0, 80))

  await run.page.waitForSelector('.dwc-content > [data-plugin]', { timeout: 15000 }).catch(() => {})
  await run.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await run.page.waitForSelector('[data-harness-page="memory"]', { timeout: 25000 })
  const memoryText = await run.page.locator('[data-harness-page="memory"]').innerText()
  check('Memory 页渲染', memoryText.includes('Memory'), memoryText.replace(/\n/g, ' | ').slice(0, 80))

  const chunks = harnessPaths(run.requests).filter((pathname) => pathname.includes('/plugins/dsh-harness/client.'))
  note(`页面块请求：${JSON.stringify(chunks)}`)
  check('两个页面块都被请求（按需块）', chunks.some((p) => p.includes('client.DesignSystemPage.js')) && chunks.some((p) => p.includes('client.MemoryPage.js')), JSON.stringify(chunks))
  check('驾驶舱界面不在额外块里（入口 client.js 自带）', chunks.every((p) => !p.includes('cockpit')), JSON.stringify(chunks))
  check('浏览器 0 console error / 0 未捕获异常（全开）', run.errors.length === 0, JSON.stringify(run.errors.slice(0, 5)))

  // 保存全开时快照
  fs.writeFileSync(
    path.join(EVIDENCE, 'page-harness-all-on.json'),
    `${JSON.stringify({ tabs, expected: expected.map((page) => page.label), dsgText: dsgText.slice(0, 200), memoryText: memoryText.slice(0, 200), chunks, errors: run.errors }, null, 2)}\n`,
  )

  // 用户层关掉 harness-shell 行（不重启）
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
  fs.writeFileSync(path.join(EVIDENCE, 'registry-shell-off.json'), registryOff.text)
  check('关 shell 行后 activeModules 只剩 memory', JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(['memory']), JSON.stringify(registryOff.json?.activeModules))
  check('关 shell 行后 modules 里 shell 仍在（只是不活跃）', (registryOff.json?.modules ?? []).some((module) => module.id === 'shell'))
  const offExpected = expectedPages(registryOff.json)

  const off = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const offTabs = await off.page.locator('.dwc-tab').allTextContents()
  const offChunks = harnessPaths(off.requests).filter((pathname) => pathname.includes('/plugins/dsh-harness/client.'))
  note(`关 shell 行后：标签 ${JSON.stringify(offTabs)}；块请求 ${JSON.stringify(offChunks)}`)
  check('关掉 shell 行后「设计系统」标签消失', !offTabs.includes('设计系统'), JSON.stringify(offTabs))
  check('关行后标签 = 剩余活跃模块清单', JSON.stringify(offTabs) === JSON.stringify(offExpected.map((page) => page.label)), `tabs=${JSON.stringify(offTabs)} expected=${JSON.stringify(offExpected.map((page) => page.label))}`)
  check('关行后设计系统的按需块没被请求', !offChunks.some((p) => p.includes('client.DesignSystemPage.js')), JSON.stringify(offChunks))
  check('关行后 Memory 按需块被请求（默认页）', offChunks.some((p) => p.includes('client.MemoryPage.js')), JSON.stringify(offChunks))
  check('关行后浏览器 0 error', off.errors.length === 0, JSON.stringify(off.errors.slice(0, 5)))
  fs.writeFileSync(
    path.join(EVIDENCE, 'page-harness-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, chunks: offChunks, errors: off.errors }, null, 2)}\n`,
  )

  await run.page.close()
  await run.context.close()
  await off.page.close()
  await off.context.close()
})

// ── B. 只装旧 dsh-cockpit ───────────────────────────────────────────────────
console.log('\n== B. 只装旧 dsh-cockpit：旧包仍能打开（没被 SH2 弄坏） ==')
await withIsolatedDsh('cockpit', { install: [COCKPIT_DIR] }, async ({ token, browser, rows }) => {
  const relevant = rows.filter((row) => row === 'dsh-cockpit')
  check('--dump-config 只有旧 dsh-cockpit 相关行', rows.includes('dsh-cockpit') && !rows.includes('dsh-harness'), JSON.stringify(relevant))
  const run = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const tabs = await run.page.locator('.dwc-tab').allTextContents()
  const empty = await run.page.locator('.dwc-empty').count()
  note(`旧驾驶舱：标签 ${JSON.stringify(tabs)}；空状态 ${empty} 个`)
  check('旧驾驶舱能打开（.dwc-root[data-dsh-cockpit] 在）', (await run.page.locator('.dwc-root[data-dsh-cockpit]').count()) === 1)
  check('没有页面源时显示空状态（不白屏）', tabs.length === 0 && empty === 1, JSON.stringify({ tabs, empty }))
  check('旧驾驶舱浏览器 0 error', run.errors.length === 0, JSON.stringify(run.errors.slice(0, 5)))
  fs.writeFileSync(path.join(EVIDENCE, 'page-cockpit-only.json'), `${JSON.stringify({ tabs, empty, errors: run.errors }, null, 2)}\n`)
  await run.page.close()
  await run.context.close()
})

console.log(`\n结果：${passes} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.error(`失败：${failures.join(' | ')}`)
  process.exit(1)
}
