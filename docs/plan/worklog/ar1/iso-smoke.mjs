#!/usr/bin/env node
/**
 * AR1 隔离 DSH 实测（只装 dsh-harness，不装旧 dsh-archify-projects）。
 *
 * 坐标（AR1 任务书）：端口 13207，隔离目录 /home/xirizhi/work/tmp/2026-12-23/iso-ar1/home。
 * 脚本开头无条件把 DSH_HOME 钉到隔离目录，并让子进程证明它真的到了子进程；不是隔离目录就拒绝运行。
 *
 * 做四件事：
 *   1. 在隔离目录里构建一份 dsh-harness 副本（不写工作树）；
 *   2. `dsh plugin --profile web add` 只装 dsh-harness；确认 profile bundles 里没有旧 archify；
 *   3. 起 DSH（13207）→ Playwright 打开驾驶舱 → 点「架构建模」→ 断言 .dap-page 出现、
 *      `/dsh-archify-projects/health` 200 且 version=0.2.3、数据目录在隔离 $DSH_HOME 下、
 *      控制台 0 error / 0 未捕获异常 / 0 失败请求；
 *   4. 停 DSH、关浏览器、等 13207 释放、清理隔离目录；失败时日志留在 artifacts。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = path.resolve(HERE, '../../../..')

const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-ar1'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_STAGE = path.join(ISO_ROOT, 'stage')
const ISO_ARTIFACTS = path.join(ISO_ROOT, 'artifacts')
const DSH_BIN = process.env.AR1_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CHROME = process.env.AR1_CHROME ?? '/usr/bin/google-chrome-stable'
const HOST = '127.0.0.1'
const PORT = 13207
const PROFILE = 'web'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (text, lines = 30) => String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n')

/** 无条件钉 DSH_HOME 并让子进程回报（不是隔离目录直接拒绝）。 */
function assertIsolatedHome() {
  process.env.DSH_HOME = ISO_HOME
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
  })
  const seen = probe.stdout ?? ''
  if (seen !== ISO_HOME || path.resolve(seen) !== ISO_HOME) {
    throw new Error(`拒绝运行：子进程拿到的 DSH_HOME=[${seen}]，不是隔离目录 ${ISO_HOME}`)
  }
  if (path.resolve(seen) !== ISO_HOME || seen.startsWith('/home/xirizhi/.dsh')) {
    throw new Error('拒绝运行：DSH_HOME 不是隔离目录')
  }
  return ISO_HOME
}

function portInUse() {
  return new Promise((resolve) => {
    const socket = net.connect({ port: PORT, host: HOST })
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

function run(cmd, args, { cwd, env = process.env, timeout = 300_000, label } = {}) {
  const result = spawnSync(cmd, args, { env, cwd, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw new Error(`${label ?? cmd} 失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(`${label ?? cmd} 退出码 ${result.status}\n--- stdout ---\n${tail(result.stdout)}\n--- stderr ---\n${tail(result.stderr)}`)
  }
  return result
}

function childEnv(extra = {}) {
  return { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME, ...extra }
}

async function prepare() {
  assertIsolatedHome()
  if (await portInUse()) throw new Error(`端口 ${PORT} 已被占用，拒绝运行（ss -ltnp | grep ${PORT}）`)
  if (!existsSync(DSH_BIN)) throw new Error(`找不到 DSH 二进制：${DSH_BIN}`)
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}`)
  await rm(ISO_ROOT, { recursive: true, force: true })
  await mkdir(ISO_HOME, { recursive: true })
  await mkdir(ISO_USER_HOME, { recursive: true })
  await mkdir(ISO_STAGE, { recursive: true })
  await mkdir(ISO_ARTIFACTS, { recursive: true })
}

async function buildHarnessStage() {
  const root = path.join(ISO_STAGE, 'harness-root')
  await mkdir(root, { recursive: true })
  for (const dir of ['modules', 'libs', path.join('tools', 'harness-manifest')]) {
    await cp(path.join(WORKTREE_ROOT, dir), path.join(root, dir), { recursive: true })
  }
  for (const file of ['tsconfig.base.json', 'tsconfig.harness.json']) {
    await cp(path.join(WORKTREE_ROOT, file), path.join(root, file))
  }
  const pkgTarget = path.join(root, 'packages', 'dsh-harness')
  await cp(path.join(WORKTREE_ROOT, 'packages', 'dsh-harness'), pkgTarget, { recursive: true })
  for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) {
    await rm(path.join(pkgTarget, dir), { recursive: true, force: true })
  }
  await symlink(path.join(WORKTREE_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  run(process.execPath, [path.join(root, 'tools', 'harness-manifest', 'build.mjs')], {
    cwd: root,
    env: childEnv(),
    label: '构建 dsh-harness 副本',
  })
  for (const file of ['lib/index.js', 'dist/client.js']) {
    if (!existsSync(path.join(pkgTarget, file))) throw new Error(`测试副本缺少 ${file}：${pkgTarget}`)
  }
  return pkgTarget
}

async function installHarness(pkgDir) {
  run(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', pkgDir], {
    env: childEnv(),
    label: '安装 dsh-harness',
    timeout: 240_000,
  })
  const profileDir = path.join(ISO_HOME, 'profiles', PROFILE)
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile?.dsh?.profile?.bundles ?? []
  if (!bundles.includes('dsh-harness')) throw new Error(`profile bundles 里没有 dsh-harness：${JSON.stringify(bundles)}`)
  if (bundles.includes('dsh-archify-projects')) throw new Error('隔离 profile 里装了旧 dsh-archify-projects（不允许）')
  return { profileDir, bundles }
}

async function startDsh() {
  const logPath = path.join(ISO_ARTIFACTS, 'dsh-web.log')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', HOST, '--port', String(PORT), '--trusted-host', `${HOST}:${PORT}`],
    { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let log = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })

  let url = null
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const match = new RegExp(`dsh web: (http://${HOST.replaceAll('.', '\\.')}:${PORT}/[^\\s]*)`).exec(log)
    if (match !== null) {
      url = match[1]
      break
    }
    if (child.exitCode !== null) {
      await writeFile(logPath, log, 'utf8').catch(() => {})
      throw new Error(`DSH 提前退出（退出码 ${child.exitCode}）：\n${tail(log, 60)}`)
    }
    await sleep(100)
  }
  await writeFile(logPath, log, 'utf8').catch(() => {})
  if (url === null) throw new Error(`DSH 120 秒内没有打印地址：\n${tail(log, 60)}`)

  // 证明 DSH 进程自己拿到的 DSH_HOME 是隔离目录。
  const environ = readFileSync(`/proc/${child.pid}/environ`, 'utf8')
  const procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  if (procHome !== ISO_HOME) throw new Error(`DSH 进程的 DSH_HOME 不是隔离目录：[${procHome}]，期望 [${ISO_HOME}]`)

  for (let i = 0; i < 200; i += 1) {
    try {
      const response = await fetch(url, { redirect: 'manual' })
      if (response.status === 200 || response.status === 303) break
    } catch { /* 端口还没绑好 */ }
    await sleep(100)
  }
  return { child, url, logPath, log: () => log }
}

async function stop(child, label) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* gone */ } }
  for (let i = 0; i < 50; i += 1) {
    if (child.exitCode !== null || child.signalCode !== null) return
    await sleep(100)
  }
  try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
  await sleep(500)
  if (child.exitCode === null && child.signalCode === null) throw new Error(`${label} 没有退出`)
}

async function dismissDialogs(page) {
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

async function openCockpit(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-dsh-leftpanel-collection]').waitFor({ state: 'visible', timeout: 30_000 })
  await dismissDialogs(page)
  const row = page.locator('[data-dsh-leftpanel-collection]')
  await row.hover({ timeout: 10_000 })
  await page.waitForTimeout(300)
  let open = await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
  if (!open) {
    await row.click({ timeout: 10_000 })
    await page.waitForTimeout(300)
    open = await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
  }
  if (open) await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10_000 })
  else await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10_000 })
  await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator('.dwc-tab').first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(400)
}

async function main() {
  await prepare()
  const pkgDir = await buildHarnessStage()
  const { bundles } = await installHarness(pkgDir)
  console.log(`[iso] 已装：${JSON.stringify(bundles)}`)
  let dsh = null
  let browser = null
  const evidence = {}
  try {
    dsh = await startDsh()
    console.log(`[iso] DSH 已起：${dsh.url}`)
    browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    const page = await context.newPage()
    const rec = { consoleErrors: [], pageErrors: [], failedResponses: [], requestFailures: [] }
    page.on('console', (message) => { if (message.type() === 'error') rec.consoleErrors.push(message.text()) })
    page.on('pageerror', (error) => rec.pageErrors.push(error?.message ?? String(error)))
    page.on('response', (response) => {
      if (response.status() >= 400) rec.failedResponses.push(`${response.request().method()} ${response.status()} ${response.url()}`)
    })
    page.on('requestfailed', (request) => rec.requestFailures.push(`${request.url()} ${request.failure()?.errorText ?? ''}`))

    await openCockpit(page, dsh.url)
    const tabs = (await page.locator('.dwc-tab').allTextContents()).map((text) => text.trim())
    console.log(`[iso] 驾驶舱标签：${JSON.stringify(tabs)}`)
    if (!tabs.includes('架构建模')) throw new Error(`驾驶舱里没有「架构建模」标签：${JSON.stringify(tabs)}`)
    await page.locator('.dwc-tab', { hasText: '架构建模' }).click()
    await page.locator('.dap-page').waitFor({ state: 'visible', timeout: 20_000 })
    const pageHeader = await page.locator('.dap-head__title').first().textContent()
    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-archify-projects/health', { credentials: 'same-origin' })
      return { status: response.status, body: await response.json() }
    })
    console.log(`[iso] 页面已打开：${pageHeader}；health=${JSON.stringify(health)}`)
    if (health.status !== 200 || health.body?.ok !== true || health.body?.value?.version !== '0.2.3') {
      throw new Error(`/health 不符：${JSON.stringify(health)}`)
    }
    // 懒加载块的直接证据：页面块只在点开后才请求。
    const chunkRequests = await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => name.includes('client.ArchifyPage')))
    console.log(`[iso] ArchifyPage 按需块请求数：${chunkRequests.length}`)
    if (chunkRequests.length === 0) throw new Error('没有观察到 client.ArchifyPage 按需块请求')
    await page.waitForTimeout(500)

    const dataDir = path.join(ISO_HOME, 'dsh-archify-projects')
    const workspaceDir = path.join(dataDir, 'workspace')
    const dataDirExists = existsSync(dataDir)
    const workspaceExists = existsSync(workspaceDir)
    console.log(`[iso] 数据目录 ${dataDir} exists=${dataDirExists}；workspace exists=${workspaceExists}`)
    if (!dataDirExists || !workspaceExists) throw new Error('隔离 $DSH_HOME 下没有 archify 数据目录/工作区')
    evidence.dataDirListing = existsSync(dataDir) ? readdirSync(dataDir) : []
    evidence.tabs = tabs
    evidence.pageHeader = pageHeader
    evidence.health = health
    evidence.chunkRequests = chunkRequests.length
    evidence.consoleErrors = rec.consoleErrors
    evidence.pageErrors = rec.pageErrors
    evidence.failedResponses = rec.failedResponses
    evidence.requestFailures = rec.requestFailures

    const strict = rec.consoleErrors.length === 0 && rec.pageErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0
    console.log(`[iso] consoleErrors=${rec.consoleErrors.length} pageErrors=${rec.pageErrors.length} failedResponses=${rec.failedResponses.length} requestFailures=${rec.requestFailures.length}`)
    if (!strict) {
      console.log(JSON.stringify({ consoleErrors: rec.consoleErrors, pageErrors: rec.pageErrors, failedResponses: rec.failedResponses, requestFailures: rec.requestFailures }, null, 2))
      throw new Error('浏览器控制台/请求有非白名单错误')
    }
    // 宿主 debug 日志不落到 stdout；路由是否挂上以 /health 200 与页面数据为准（上面已断言）。
    evidence.hostLogTail = tail(dsh.log(), 20)
  } catch (error) {
    await writeFile(path.join(ISO_ARTIFACTS, 'failure.json'), JSON.stringify({ message: error instanceof Error ? error.message : String(error), evidence }, null, 2)).catch(() => {})
    if (dsh) await writeFile(dsh.logPath, dsh.log(), 'utf8').catch(() => {})
    throw error
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (dsh) await stop(dsh.child, 'DSH')
    for (let i = 0; i < 50; i += 1) {
      if (!(await portInUse())) break
      await sleep(100)
    }
    if (await portInUse()) throw new Error(`停止后端口 ${PORT} 仍被占用`)
  }
  if (existsSync(ISO_ARTIFACTS)) {
    await cp(ISO_ARTIFACTS, path.join(HERE, 'evidence'), { recursive: true })
  }
  await writeFile(path.join(HERE, 'evidence', 'iso-smoke.json'), JSON.stringify(evidence, null, 2))
  await rm(ISO_ROOT, { recursive: true, force: true })
  console.log('[iso] 清理完成：DSH 已停止、端口 13207 空闲、隔离目录已删除')
}

await main()
