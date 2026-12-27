#!/usr/bin/env node
/**
 * R2/R3 发布演练共用的隔离 DSH / HTTP / 浏览器小工具（只给 `tools/release/check-*.mjs` 用）。
 *
 * 三条硬规矩都在这里落地：
 *   1. **隔离**：`assertIsolated()` 要求 DSH_HOME 与 HOME 都在 `/home/xirizhi/work/tmp/` 下，
 *      子进程环境由 `childEnv()` 无条件写死，绝不继承 `~/.dsh`；
 *   2. **不连真网**：所有 HTTP 只打 127.0.0.1（调用方自己起桩），这里不提供任何外网请求；
 *   3. **不留进程**：`stopGroup()` 按进程组 SIGTERM → 5 秒 → SIGKILL，并等端口释放。
 *
 * 这里没有测试断言——断言在各演练脚本里（要逐条打印 PASS/FAIL）。
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { activateCockpitPage } from '../../design/system/lib/browser.mjs'

export const WORKTREE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const DEFAULT_DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
export const DEFAULT_CHROME = '/usr/bin/google-chrome-stable'
export const DEFAULT_ISO_PREFIX = '/home/xirizhi/work/tmp/'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export const tail = (text, lines = 20) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')

/** 隔离目录必须落在 /home/xirizhi/work/tmp/ 下；否则拒绝运行。 */
export function assertIsolated(label, ...dirs) {
  for (const dir of dirs) {
    if (typeof dir !== 'string' || !dir.startsWith(DEFAULT_ISO_PREFIX)) {
      throw new Error(`拒绝运行：${label} 必须在 ${DEFAULT_ISO_PREFIX} 下，实际 [${dir}]`)
    }
    if (path.resolve(dir) !== dir) throw new Error(`拒绝运行：${label} 必须是规范化的绝对路径，实际 [${dir}]`)
  }
}

/** 子进程环境：无条件把 DSH_HOME 与 HOME 钉到隔离目录。 */
export function childEnv({ dshHome, userHome, extra = {} }) {
  assertIsolated('DSH_HOME', dshHome)
  assertIsolated('HOME', userHome)
  return { ...process.env, DSH_HOME: dshHome, HOME: userHome, CI: '1', ...extra }
}

/** 端口是否有人监听。 */
export function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(500, () => finish(false))
  })
}

/** 等端口空出来（最多 timeoutMs）。 */
export async function waitPortFree(port, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await portInUse(port))) return true
    await sleep(100)
  }
  return !(await portInUse(port))
}

/** 异步跑一个子命令并收集输出（不会阻塞事件循环——本地桩服务器要靠它响应）。 */
export function run(cmd, args, { env, cwd, timeout = 240_000, label } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
      reject(new Error(`${label ?? cmd} 超时（${timeout}ms）\n--- stdout（末尾）---\n${tail(out)}\n--- stderr（末尾）---\n${tail(err)}`))
    }, timeout)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`${label ?? cmd} 启动失败：${error.message}`))
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, stdout: out, stderr: err })
    })
  })
}

/** 停一个 detached 子进程的进程组（SIGTERM → 5 秒 → SIGKILL）。 */
export async function stopGroup(child, label) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try { child.kill('SIGTERM') } catch { /* already gone */ }
  }
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 5_000)
    child.once('exit', () => { clearTimeout(timer); resolve(true) })
  })
  if (exited) return true
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    try { child.kill('SIGKILL') } catch { /* already gone */ }
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 3_000)
    child.once('exit', () => { clearTimeout(timer); resolve(true) })
  })
}

/**
 * 起一个隔离 DSH web 进程并等它打印带令牌的地址。
 *
 * 起完核对两件事：DSH 进程自己的 `/proc/<pid>/environ` 里 DSH_HOME 就是隔离目录；
 * 带令牌请求真的能应答（303/200）。
 */
export async function startDsh({ dshBin = DEFAULT_DSH_BIN, port, env, extraEnv = {}, logPath, label = 'DSH', timeoutMs = 90_000 }) {
  if (!existsSync(dshBin)) throw new Error(`找不到 DSH 二进制：${dshBin}`)
  if (!env?.DSH_HOME) throw new Error('startDsh 需要 env.DSH_HOME（隔离目录）')
  const child = spawn(
    process.execPath,
    [dshBin, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--trusted-host', `127.0.0.1:${port}`],
    { env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  const writeLog = async () => { if (logPath) await writeFile(logPath, log, 'utf8').catch(() => {}) }

  let tokenUrl = null
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(log)
    if (match !== null) { tokenUrl = match[1]; break }
    if (child.exitCode !== null) {
      await writeLog()
      throw new Error(`${label} 提前退出（退出码 ${child.exitCode}），日志：\n${tail(log, 40)}`)
    }
    await sleep(150)
  }
  await writeLog()
  if (tokenUrl === null) throw new Error(`${label} ${Math.round(timeoutMs / 1000)} 秒内没有打印带令牌的地址，日志：\n${tail(log, 40)}`)

  let procHome = null
  try {
    const environ = readFileSync(`/proc/${child.pid}/environ`, 'utf8')
    procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  } catch (error) {
    throw new Error(`读不到 ${label} 进程的 /proc/${child.pid}/environ：${error.message}`)
  }
  if (procHome !== env.DSH_HOME) {
    throw new Error(`${label} 进程自己的 DSH_HOME 不是隔离目录：[${procHome}]，期望 [${env.DSH_HOME}]`)
  }

  let status = null
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(tokenUrl, { redirect: 'manual' })
      status = response.status
      if (status === 303 || status === 200) break
    } catch {
      // 端口还没绑好
    }
    await sleep(100)
  }
  if (status !== 303 && status !== 200) {
    await writeLog()
    throw new Error(`${label} 已打印地址但 HTTP 未就绪（最后状态 ${status}），日志：\n${tail(log, 40)}`)
  }

  return {
    child,
    tokenUrl,
    procHome,
    log: () => log,
    async stop() {
      const ok = await stopGroup(child, label)
      await writeLog()
      return ok
    },
  }
}

/** 用令牌换浏览器会话 cookie（`?token=` 303 带 Set-Cookie）。 */
export async function tokenCookie(tokenUrl) {
  const response = await fetch(tokenUrl, { redirect: 'manual' })
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  return setCookies.map((entry) => entry.split(';')[0]).join('; ')
}

/** 带会话 cookie 打一条本机 HTTP；返回 { status, text, json }。 */
export async function httpJson(port, cookie, pathname, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      ...(cookie === '' ? {} : { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON 响应 */ }
  return { status: response.status, text, json, headers: response.headers }
}

/** 起一个本地 HTTP 桩（只绑 127.0.0.1 随机端口）；handler 是 `(req, res, url) => void`。 */
export async function startStub(handler) {
  const { createServer } = await import('node:http')
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    try {
      handler(req, res, url)
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end(`stub error: ${error?.message ?? String(error)}`)
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  return {
    port,
    base: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

// ── 浏览器侧（驾驶舱入口与失败分类，与 K13 的 pages.spec 同一套口径） ──────────────

export const COCKPIT_ENTRY = {
  collectionRow: '[data-dsh-leftpanel-collection]',
  flyItem: '.lp-fly-item[data-id="cockpit"]',
  fly: '.lp-fly',
  root: '.dwc-root',
  tab: '.dwc-tab',
  content: '.dwc-content',
  slotWrapper: '.dwc-content > [data-plugin][data-slot="cockpit.page"]',
}

export const ACTIVE_KEY_STORAGE = 'dsh-cockpit:active'

/**
 * 开一个浏览器。给了 userDataDir 就用持久化上下文（localStorage / cookie 跨重启保留），
 * 否则用一次性上下文。默认用本机 google-chrome-stable（与 K13 一致）。
 */
export async function openBrowser({ chromePath = DEFAULT_CHROME, userDataDir = null, viewport = { width: 1440, height: 900 } } = {}) {
  const { chromium } = await import('playwright')
  const options = { executablePath: chromePath, args: ['--no-sandbox'] }
  if (userDataDir !== null) {
    await mkdir(userDataDir, { recursive: true })
    const context = await chromium.launchPersistentContext(userDataDir, { ...options, viewport, locale: 'zh-CN' })
    const page = context.pages()[0] ?? (await context.newPage())
    return { context, page, close: () => context.close().catch(() => {}) }
  }
  const browser = await chromium.launch(options)
  const context = await browser.newContext({ viewport, locale: 'zh-CN' })
  const page = await context.newPage()
  return { browser, context, page, close: async () => { await context.close().catch(() => {}); await browser.close().catch(() => {}) } }
}

export async function readTabs(page) {
  const texts = await page.locator(COCKPIT_ENTRY.tab).allTextContents()
  return texts.map((text) => text.trim())
}

async function dismissStartupDialogs(page) {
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

/** 带令牌打开页面 → 进驾驶舱 → 等驾驶舱根元素与标签就绪（同 K13 pages.spec）。 */
export async function openCockpit(page, tokenUrl) {
  await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
  await page.locator(COCKPIT_ENTRY.collectionRow).waitFor({ state: 'visible', timeout: 20_000 })
  await dismissStartupDialogs(page)

  const row = page.locator(COCKPIT_ENTRY.collectionRow)
  await row.hover({ timeout: 10_000 })
  await page.waitForTimeout(300)
  const flyOpen = () => page.evaluate((selector) => document.querySelector(selector)?.hidden === false, COCKPIT_ENTRY.fly)
  let open = await flyOpen()
  if (!open) {
    await row.click({ timeout: 10_000 })
    await page.waitForTimeout(300)
    open = await flyOpen()
  }
  if (open) {
    await page.locator(COCKPIT_ENTRY.flyItem).click({ timeout: 10_000 })
  } else if ((await page.locator(COCKPIT_ENTRY.root).count()) === 0) {
    await page.locator('[data-slot-item]').first().click({ timeout: 10_000 })
  }
  await page.locator(COCKPIT_ENTRY.root).waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator(COCKPIT_ENTRY.tab).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(400)
}

/** 收集一个页面的 console error / 未捕获异常 / 失败请求。 */
export function attachRecorders(page) {
  const rec = { consoleErrors: [], pageErrors: [], failedResponses: [], requestFailures: [] }
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    rec.consoleErrors.push({ text: message.text(), url: message.location()?.url ?? '' })
  })
  page.on('pageerror', (error) => {
    rec.pageErrors.push(error?.message ?? String(error))
  })
  page.on('response', (response) => {
    if (response.status() >= 400) {
      rec.failedResponses.push({ url: response.url(), status: response.status(), method: response.request().method() })
    }
  })
  page.on('requestfailed', (request) => {
    rec.requestFailures.push({ url: request.url(), error: request.failure()?.errorText ?? 'requestfailed' })
  })
  return rec
}

function pathOf(url) {
  try {
    const parsed = new URL(url)
    return parsed.pathname + parsed.search
  } catch {
    return url
  }
}

/** 把记录分成「白名单内」和「不在白名单」两类（同 K13 口径：method + 路径含 query + 状态码）。 */
export function classifyFailures(rec, allowed) {
  const whitelisted = []
  const unexpectedFailed = []
  for (const entry of rec.failedResponses) {
    const hit = allowed.find(
      (rule) => rule.method === entry.method && rule.path === pathOf(entry.url) && rule.status === entry.status,
    )
    if (hit) whitelisted.push(`http ${entry.method} ${entry.status} ${pathOf(entry.url)}`)
    else unexpectedFailed.push(entry)
  }
  const budgets = new Map()
  for (const entry of rec.failedResponses) {
    const hit = allowed.find(
      (rule) => rule.method === entry.method && rule.path === pathOf(entry.url) && rule.status === entry.status,
    )
    if (hit) {
      const key = `${entry.status} ${pathOf(entry.url)}`
      budgets.set(key, (budgets.get(key) ?? 0) + 1)
    }
  }
  const unexpectedConsole = []
  for (const entry of rec.consoleErrors) {
    const match = /^Failed to load resource: the server responded with a status of (\d+)/.exec(entry.text)
    const key = match ? `${match[1]} ${pathOf(entry.url)}` : null
    if (key !== null && (budgets.get(key) ?? 0) > 0) {
      budgets.set(key, budgets.get(key) - 1)
      whitelisted.push(`console ${match[1]} ${pathOf(entry.url)}`)
    } else {
      unexpectedConsole.push(entry)
    }
  }
  return {
    whitelisted,
    unexpectedConsole,
    unexpectedFailed,
    unexpectedRequestFailures: rec.requestFailures,
    pageErrors: rec.pageErrors,
  }
}

/**
 * 逐个打开驾驶舱的页面（catalog 里每项有 label / selector / key）。
 * 返回 { tabs, opened: [{key,label,ms,activeKey}], failures: [{key,...classify结果}] }。
 */
export async function walkPages(page, catalog, { allowed = [], timeoutMs = 15_000 } = {}) {
  const rec = attachRecorders(page)
  const tabs = await readTabs(page)
  const opened = []
  const failures = []
  for (const entry of catalog) {
    const started = Date.now()
    await activateCockpitPage(page, entry.key, { timeout: 10_000 })
    await page.locator(entry.selector).first().waitFor({ state: 'visible', timeout: timeoutMs })
    const ms = Date.now() - started
    await page.waitForTimeout(150)
    const activeKey = await page.evaluate((storageKey) => {
      try { return localStorage.getItem(storageKey) } catch { return null }
    }, ACTIVE_KEY_STORAGE)
    opened.push({ key: entry.key, label: entry.label, ms, activeKey })
    const result = classifyFailures(rec, allowed)
    failures.push({ key: entry.key, ...result })
    rec.consoleErrors.length = 0
    rec.pageErrors.length = 0
    rec.failedResponses.length = 0
    rec.requestFailures.length = 0
  }
  return { tabs, opened, failures }
}
