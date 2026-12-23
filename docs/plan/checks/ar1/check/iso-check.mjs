#!/usr/bin/env node
/**
 * AR1 检查轮 · 隔离 DSH 实测（检查方自写，不复用开发脚本）。
 *
 * 坐标：端口 13209；隔离目录 /home/xirizhi/work/tmp/2026-12-23/chk-ar1/iso/home。
 * 脚本开头无条件把 DSH_HOME 钉到隔离目录，并让子进程回报证明它真的到了子进程；
 * 不是隔离目录就拒绝运行。只装 dsh-harness（不装旧 dsh-archify-projects）。
 *
 * 断言（全都要真跑出来）：
 *   1. profile bundles 只有 base/web/dsh-harness，没有 dsh-archify-projects；
 *   2. DSH 进程 /proc/<pid>/environ 的 DSH_HOME 是隔离目录；
 *   3. 驾驶舱标签含「架构建模」；
 *   4. 点开前 client.ArchifyPage 块请求 0 次，点开后恰好 1 次；.dap-page 可见、页头「架构建模」；
 *   5. /dsh-archify-projects/health 200，name=dsh-archify-projects、version=0.2.3、
 *      workspacePath 在隔离 DSH_HOME 下、presetId=archify-projects、archifySkillPath 指向模块 skills；
 *   6. /api/harness/registry 200，activeModules 含 archify、行 harness-archify active；
 *   7. 隔离 DSH_HOME/dsh-archify-projects/workspace 存在；
 *   8. 控制台 error / 未捕获异常 / 失败响应 / 请求失败 全 0。
 *
 * 用法：node iso-check.mjs --source <构建源目录> [--out <evidence.json>]
 *       source 默认 /home/xirizhi/work/tmp/2026-12-23/chk-ar1/merged（合入后的副本）
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { chromium } from 'playwright'

const TEMP_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-ar1'
const ISO_ROOT = path.join(TEMP_ROOT, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'user-home')
const ISO_STAGE = path.join(ISO_ROOT, 'stage')
const ISO_ARTIFACTS = path.join(ISO_ROOT, 'artifacts')
const DSH_BIN = process.env.AR1_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CHROME = process.env.AR1_CHROME ?? '/usr/bin/google-chrome-stable'
const HOST = '127.0.0.1'
const PORT = 13209
const PROFILE = 'web'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback
}
const SOURCE = path.resolve(arg('source', path.join(TEMP_ROOT, 'merged')))
const OUT = path.resolve(arg('out', path.join(TEMP_ROOT, 'iso-check.json')))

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
  if (path.resolve(seen).startsWith('/home/xirizhi/.dsh')) {
    throw new Error('拒绝运行：DSH_HOME 指向 ~/.dsh')
  }
  return ISO_HOME
}

function portInUse(port = PORT) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST })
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

function childEnv(extra = {}) {
  return { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME, ...extra }
}

function run(cmd, args, { cwd, timeout = 300_000, label } = {}) {
  const result = spawnSync(cmd, args, {
    env: childEnv(),
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw new Error(`${label ?? cmd} 失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `${label ?? cmd} 退出码 ${result.status}\n--- stdout ---\n${tail(result.stdout)}\n--- stderr ---\n${tail(result.stderr)}`,
    )
  }
  return result
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function prepare() {
  assertIsolatedHome()
  if (!existsSync(SOURCE)) throw new Error(`找不到构建源：${SOURCE}（先跑 run-check.sh 的副本准备）`)
  if (await portInUse()) throw new Error(`端口 ${PORT} 已被占用，拒绝运行（先 ss -ltnp | grep ${PORT} 看清是谁）`)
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
    await cp(path.join(SOURCE, dir), path.join(root, dir), { recursive: true })
  }
  for (const file of ['tsconfig.base.json', 'tsconfig.harness.json']) {
    await cp(path.join(SOURCE, file), path.join(root, file))
  }
  const pkgTarget = path.join(root, 'packages', 'dsh-harness')
  await cp(path.join(SOURCE, 'packages', 'dsh-harness'), pkgTarget, { recursive: true })
  for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) {
    await rm(path.join(pkgTarget, dir), { recursive: true, force: true })
  }
  await symlink(path.join(SOURCE, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  run(process.execPath, [path.join(root, 'tools', 'harness-manifest', 'build.mjs')], {
    cwd: root,
    label: '构建 dsh-harness 副本',
  })
  for (const file of ['lib/index.js', 'dist/client.js', 'dist/client.ArchifyPage.js', 'lib/modules/archify/archify.js']) {
    assert(existsSync(path.join(pkgTarget, file)), `测试副本缺少 ${file}：${pkgTarget}`)
  }
  return pkgTarget
}

async function installHarness(pkgDir) {
  run(process.execPath, [DSH_BIN, 'plugin', '--profile', PROFILE, 'add', pkgDir], {
    label: '安装 dsh-harness',
    timeout: 240_000,
  })
  const profileDir = path.join(ISO_HOME, 'profiles', PROFILE)
  const profile = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile?.dsh?.profile?.bundles ?? []
  assert(bundles.includes('dsh-harness'), `profile bundles 里没有 dsh-harness：${JSON.stringify(bundles)}`)
  assert(!bundles.includes('dsh-archify-projects'), `隔离 profile 里装了旧 dsh-archify-projects（不允许）：${JSON.stringify(bundles)}`)
  return bundles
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
  assert(url !== null, `DSH 120 秒内没有打印地址：\n${tail(log, 60)}`)

  const environ = readFileSync(`/proc/${child.pid}/environ`, 'utf8')
  const procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  assert(procHome === ISO_HOME, `DSH 进程的 DSH_HOME 不是隔离目录：[${procHome}]，期望 [${ISO_HOME}]`)

  for (let i = 0; i < 200; i += 1) {
    try {
      const response = await fetch(url, { redirect: 'manual' })
      if (response.status === 200 || response.status === 303) break
    } catch {
      /* 端口还没绑好 */
    }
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

const chunkCount = (page, fragment) =>
  page.evaluate(
    (name) => performance.getEntriesByType('resource').map((entry) => entry.name).filter((entry) => entry.includes(name)).length,
    fragment,
  )

async function main() {
  await prepare()
  const pkgDir = await buildHarnessStage()
  const bundles = await installHarness(pkgDir)
  console.log(`[iso] PASS bundles=${JSON.stringify(bundles)}（无 dsh-archify-projects）`)
  const evidence = { port: PORT, isoHome: ISO_HOME, bundles }
  let dsh = null
  let browser = null
  try {
    dsh = await startDsh()
    console.log(`[iso] PASS DSH 已起于 ${HOST}:${PORT}；/proc/<pid>/environ DSH_HOME=${ISO_HOME}`)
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
    assert(tabs.includes('架构建模'), `驾驶舱里没有「架构建模」标签：${JSON.stringify(tabs)}`)
    console.log(`[iso] PASS 驾驶舱标签=${JSON.stringify(tabs)}`)

    const before = await chunkCount(page, 'client.ArchifyPage')
    assert(before === 0, `点开前就请求了 client.ArchifyPage 块：${before} 次`)
    await page.locator('.dwc-tab', { hasText: '架构建模' }).click()
    await page.locator('.dap-page').waitFor({ state: 'visible', timeout: 20_000 })
    const header = (await page.locator('.dap-head__title').first().textContent())?.trim() ?? ''
    assert(header.includes('架构建模'), `页头不是「架构建模」：${JSON.stringify(header)}`)
    await page.waitForTimeout(500)
    const after = await chunkCount(page, 'client.ArchifyPage')
    assert(after === 1, `client.ArchifyPage 块请求次数不是 1：${after}`)
    const chunkNames = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => /client\.[A-Za-z]+Page\.js/.test(name)),
    )
    console.log(`[iso] PASS 点开前块=0；点开后 client.ArchifyPage=1；页面块请求=${JSON.stringify(chunkNames)}`)

    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-archify-projects/health', { credentials: 'same-origin' })
      return { status: response.status, body: await response.json() }
    })
    assert(health.status === 200, `/health HTTP ${health.status}`)
    const value = health.body?.value ?? {}
    assert(health.body?.ok === true, `/health ok!=true：${JSON.stringify(health.body).slice(0, 200)}`)
    assert(value.name === 'dsh-archify-projects', `/health name=${value.name}`)
    assert(value.version === '0.2.3', `/health version=${value.version}`)
    assert(value.presetId === 'archify-projects', `/health presetId=${value.presetId}`)
    const expectedWorkspace = path.join(ISO_HOME, 'dsh-archify-projects', 'workspace')
    assert(value.workspacePath === expectedWorkspace, `/health workspacePath=${value.workspacePath}，期望 ${expectedWorkspace}`)
    assert(
      typeof value.archifySkillPath === 'string' && value.archifySkillPath.includes(path.join('modules', 'archify', 'skills', 'archify')),
      `/health archifySkillPath=${value.archifySkillPath}`,
    )
    console.log(`[iso] PASS health=200 workspacePath=${value.workspacePath} skillPath=${value.archifySkillPath}`)

    const registry = await page.evaluate(async () => {
      const response = await fetch('/api/harness/registry', { credentials: 'same-origin', cache: 'no-store' })
      return { status: response.status, body: await response.json() }
    })
    assert(registry.status === 200, `/api/harness/registry HTTP ${registry.status}`)
    const active = registry.body?.activeModules ?? []
    assert(active.includes('archify'), `注册表 activeModules 不含 archify：${JSON.stringify(active)}`)
    const row = (registry.body?.rows ?? []).find((item) => item.id === 'harness-archify')
    assert(row !== undefined, '注册表没有 harness-archify 行')
    assert(row.active === true, `harness-archify 行不活跃：${JSON.stringify(row)}`)
    console.log(`[iso] PASS registry activeModules=${JSON.stringify(active)}；harness-archify.active=${row.active}`)

    const dataDir = path.join(ISO_HOME, 'dsh-archify-projects')
    const workspaceDir = path.join(dataDir, 'workspace')
    assert(existsSync(dataDir), `隔离 DSH_HOME 下没有数据目录：${dataDir}`)
    assert(existsSync(workspaceDir), `隔离 DSH_HOME 下没有工作区：${workspaceDir}`)
    console.log(`[iso] PASS 数据目录在隔离 DSH_HOME：${dataDir}（workspace 存在）`)

    const strict = rec.consoleErrors.length === 0 && rec.pageErrors.length === 0 && rec.failedResponses.length === 0 && rec.requestFailures.length === 0
    assert(strict, `控制台/请求有错误：${JSON.stringify(rec)}`)
    console.log('[iso] PASS consoleErrors=0 pageErrors=0 failedResponses=0 requestFailures=0')

    Object.assign(evidence, {
      tabs,
      pageHeader: header,
      chunkBefore: before,
      chunkAfter: after,
      chunkNames,
      health,
      registry: { status: registry.status, activeModules: active, archifyRow: row },
      dataDir,
      consoleErrors: rec.consoleErrors,
      pageErrors: rec.pageErrors,
      failedResponses: rec.failedResponses,
      requestFailures: rec.requestFailures,
      hostLogTail: tail(dsh.log(), 10),
    })
  } catch (error) {
    await writeFile(path.join(ISO_ARTIFACTS, 'failure.json'), JSON.stringify({ message: error instanceof Error ? error.message : String(error), evidence }, null, 2)).catch(() => {})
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
  await writeFile(OUT, JSON.stringify(evidence, null, 2))
  await rm(ISO_ROOT, { recursive: true, force: true })
  console.log(`[iso] PASS 清理完成：DSH 已停止、端口 ${PORT} 空闲、隔离目录已删除；证据 ${OUT}`)
}

await main()
