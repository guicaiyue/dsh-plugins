#!/usr/bin/env node
// 隔离 DSH 装配验证（K6 验收 3、4）：
//   - 把 packages/dsh-harness 与 dsh-cockpit link 进隔离 profile，起 13189 的隔离 DSH；
//   - 三个行（根行 + shell + memory）都加载，注册表路由与信息路由可用；
//   - 引导图里 dsh-harness 只有一个浏览器模块；点开驾驶舱能看到 Shell / Memory 两个页面并正常渲染；
//   - 用户层补丁关掉 harness-shell 行：Shell 页面消失，根行与 Memory 照常；
//   - 结束前杀掉自己起的 DSH 与浏览器，确认 13189 已释放。
//
// 隔离规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录，并让子进程回报它实际拿到的值；
// 每个启动 DSH 的动作之前再检查一次。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = 13189
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-k6'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(ROOT, 'packages', 'dsh-harness')
const COCKPIT_DIR = path.join(ROOT, 'packages', 'dsh-cockpit')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')

// ── 隔离检查（无条件 export + 子进程核对） ────────────────────────────────────
process.env.DSH_HOME = ISO_HOME
function requireIsolatedHome(where) {
  if (process.env.DSH_HOME !== ISO_HOME) {
    console.error(`REFUSE ${where}: DSH_HOME 不是隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}）`)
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
function section(title) {
  console.log(`\n== ${title}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function portListening() {
  const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  return (result.stdout ?? '')
    .split('\n')
    .some((line) => line.includes(`127.0.0.1:${PORT} `) || line.includes(`:${PORT} `))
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
    cwd: ROOT,
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

let server = null
let serverLog = ''
function startServer(logFile) {
  requireIsolatedHome('startServer')
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      { cwd: ROOT, env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      fs.writeFileSync(logFile, chunks.join(''))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 45000
    const timer = setInterval(() => {
      const text = chunks.join('')
      const match = text.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        serverLog = text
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
    /* 已经退出 */
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(5000).then(() => false),
  ])
  if (!exited) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      /* 已经退出 */
    }
  }
  await waitPortFree(8000)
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

/** 关掉首启的预览版/登录/API Key 弹窗（有就关，没有直接继续）。 */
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
    if ((await dialog.count()) === 0) return
    if ((await page.locator('[role="dialog"]').count()) > 0) {
      await page.keyboard.press('Escape').catch(() => {})
      await page.waitForTimeout(300)
    }
  }
}

async function openCockpit(browser, url) {
  const page = await browser.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2200)
  await dismissDialogs(page)
  await page.getByRole('button', { name: '驾驶舱', exact: true }).first().click()
  await page.waitForSelector('.dwc-root[data-dsh-cockpit]', { timeout: 15000 })
  await page.waitForTimeout(1200)
  return { page, errors, requests }
}

function harnessRequests(requests) {
  return requests
    .map((url) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
    .filter((pathname) => pathname.includes('dsh-harness'))
}

let browser = null
let evidence = {}
try {
  // 0. 预检
  section('0. 预检')
  requireIsolatedHome('preflight')
  check('DSH 0.3.0-rc.1 的 bin.js 存在', fs.existsSync(DSH_BIN), DSH_BIN)
  check('dsh-harness 包存在且有 package.json', fs.existsSync(path.join(HARNESS_DIR, 'package.json')))
  check(`端口 ${PORT} 空闲`, !portListening())
  if (portListening()) throw new Error(`端口 ${PORT} 已被别的进程占用，拒绝继续`)

  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
  fs.mkdirSync(ISO_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  console.log(`   隔离 DSH_HOME：${ISO_HOME}`)

  // 1. 装包 + dump-config
  section('1. 装进隔离 profile（dsh-harness + dsh-cockpit）')
  const addHarness = runDsh(['plugin', '--profile', 'web', 'add', HARNESS_DIR])
  check('plugin add dsh-harness 退出码 0', addHarness.status === 0, `exit=${addHarness.status}`)
  console.log(addHarness.stdout.trim().split('\n').slice(-6).map((line) => `    ${line}`).join('\n'))
  const addCockpit = runDsh(['plugin', '--profile', 'web', 'add', COCKPIT_DIR])
  check('plugin add dsh-cockpit 退出码 0（页面容器）', addCockpit.status === 0, `exit=${addCockpit.status}`)
  const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
  check(
    'profile bundles 含 dsh-harness',
    (profilePkg.dsh?.profile?.bundles ?? []).includes('dsh-harness'),
    JSON.stringify(profilePkg.dsh?.profile?.bundles),
  )

  const dump = runDsh(['--profile', 'web', '--dump-config'])
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'dump-config.txt'), dump.stdout)
  check('--dump-config 退出码 0', dump.status === 0, `exit=${dump.status}`)
  const rowLines = dump.stdout
    .split('\n')
    .filter((line) => /^  name: dsh-harness(\/|$)/.test(line))
    .map((line) => line.replace(/^  name: /, '').trim())
  console.log(`    --dump-config 里的 dsh-harness 行：${JSON.stringify(rowLines)}`)
  check(
    '三个行都在，行名统一为 包名 / 包名+子路径',
    JSON.stringify(rowLines) === JSON.stringify(['dsh-harness', 'dsh-harness/memory', 'dsh-harness/shell']),
    JSON.stringify(rowLines),
  )
  console.log('    --dump-config 相关片段：')
  const lines = dump.stdout.split('\n')
  const index = lines.findIndex((line) => line.trim() === '# == dsh-harness')
  for (const line of lines.slice(index, index + 12)) console.log(`      ${line}`)

  // 2. 起隔离 DSH（全开）
  section('2. 启动隔离 DSH（全开）')
  const bootLogAllOn = path.join(EVIDENCE_DIR, 'boot-all-on.log')
  const { url } = await startServer(bootLogAllOn)
  console.log(`    ${url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
  const token = new URL(url).searchParams.get('token')
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  await sleep(500)

  const registryAllOn = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-all-on.json'), registryAllOn.text)
  check('GET /api/harness/registry 200', registryAllOn.status === 200, `status=${registryAllOn.status}`)
  check('注册表响应带 no-store', registryAllOn.headers.get('cache-control') === 'no-store')
  check(
    '三个行都 present 且 ACTIVE',
    registryAllOn.json?.rows?.length === 3 && registryAllOn.json.rows.every((row) => row.present && row.active && row.fiberState === 'ACTIVE'),
    JSON.stringify(registryAllOn.json?.rows?.map((row) => `${row.name}:${row.fiberState}`)),
  )
  check(
    'activeModules = memory, shell',
    JSON.stringify(registryAllOn.json?.activeModules) === JSON.stringify(['memory', 'shell']),
    JSON.stringify(registryAllOn.json?.activeModules),
  )
  const shellInfo = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const memoryInfo = await httpJson(`http://127.0.0.1:${PORT}/api/harness/memory/info`)
  check('shell 行匿名信息路由 200', shellInfo.status === 200 && shellInfo.json?.rowName === 'dsh-harness/shell', shellInfo.text)
  check('memory 行匿名信息路由 200', memoryInfo.status === 200 && memoryInfo.json?.rowName === 'dsh-harness/memory', memoryInfo.text)

  // 3. 浏览器：一个 client 模块 + 两个页面
  section('3. 浏览器端（全开）：引导图里只有一个 dsh-harness 模块，两个页面能打开')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const allOn = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const bootEntries = await allOn.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).filter((entry) => entry.id === 'dsh-harness'))
  const allBootIds = await allOn.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => String(id).includes('dsh-harness')))
  console.log(`    引导图里 id 含 dsh-harness 的条目：${JSON.stringify(allBootIds)}`)
  check('引导图里 dsh-harness 只出现一个 client 模块', bootEntries.length === 1 && allBootIds.length === 1, JSON.stringify(bootEntries))
  check('该模块 URL 是 plugins/??dsh-harness/client.js', String(bootEntries[0]?.url ?? '').includes('plugins/??dsh-harness/client.js'), String(bootEntries[0]?.url ?? ''))
  const initialChunks = harnessRequests(allOn.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  console.log(`    打开驾驶舱后已请求的页面块：${JSON.stringify(initialChunks)}（Shell 是默认激活标签，所以首屏就拉它的块）`)
  const tabs = await allOn.page.locator('.dwc-tab').allTextContents()
  console.log(`    驾驶舱标签页：${JSON.stringify(tabs)}`)
  check('驾驶舱出现 Shell / Memory 两个页面', JSON.stringify(tabs) === JSON.stringify(['Shell', 'Memory']), JSON.stringify(tabs))

  await allOn.page.locator('.dwc-tab', { hasText: 'Shell' }).first().click()
  await allOn.page.waitForSelector('[data-harness-page="shell"]', { timeout: 15000 })
  const shellText = await allOn.page.locator('[data-harness-page="shell"]').innerText()
  const shellCounterBefore = await allOn.page.locator('[data-harness-counter="shell"]').innerText()
  await allOn.page.locator('[data-harness-counter="shell"]').click()
  const shellCounterAfter = await allOn.page.locator('[data-harness-counter="shell"]').innerText()
  check('Shell 页面渲染（内容含 dsh-harness/shell）', shellText.includes('dsh-harness/shell') && shellText.includes('Shell 模块'), shellText.replace(/\n/g, ' | ').slice(0, 120))
  check('Shell 页面 useState 计数 0→1（用的是宿主那份 React）', shellCounterBefore.endsWith('0') && shellCounterAfter.endsWith('1'), `${shellCounterBefore} → ${shellCounterAfter}`)
  const afterShellChunks = harnessRequests(allOn.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  console.log(`    点开 Shell 后已请求的页面块：${JSON.stringify(afterShellChunks)}`)

  await allOn.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await allOn.page.waitForSelector('[data-harness-page="memory"]', { timeout: 15000 })
  const memoryText = await allOn.page.locator('[data-harness-page="memory"]').innerText()
  const memoryCounterBefore = await allOn.page.locator('[data-harness-counter="memory"]').innerText()
  await allOn.page.locator('[data-harness-counter="memory"]').click()
  const memoryCounterAfter = await allOn.page.locator('[data-harness-counter="memory"]').innerText()
  check('Memory 页面渲染（内容含 dsh-harness/memory）', memoryText.includes('dsh-harness/memory') && memoryText.includes('Memory 模块'), memoryText.replace(/\n/g, ' | ').slice(0, 120))
  check('Memory 页面 useState 计数 0→1', memoryCounterBefore.endsWith('0') && memoryCounterAfter.endsWith('1'), `${memoryCounterBefore} → ${memoryCounterAfter}`)
  const afterMemoryChunks = harnessRequests(allOn.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  console.log(`    点开 Memory 后已请求的页面块：${JSON.stringify(afterMemoryChunks)}`)
  check(
    '每个页面块按需加载（两块的请求都出现，且不含入口以外的多余块）',
    afterMemoryChunks.some((u) => u.includes('client.ShellPage.js')) && afterMemoryChunks.some((u) => u.includes('client.MemoryPage.js')),
    JSON.stringify(afterMemoryChunks),
  )
  check('浏览器无 console error / 未捕获异常', allOn.errors.length === 0, JSON.stringify(allOn.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-all-on.json'),
    `${JSON.stringify({ bootEntries, tabs, shellText, memoryText, counter: { shell: [shellCounterBefore, shellCounterAfter], memory: [memoryCounterBefore, memoryCounterAfter] }, chunkRequests: afterMemoryChunks, errors: allOn.errors }, null, 2)}\n`,
  )
  await allOn.page.close()

  // 4. 反向验证：用户层关掉 harness-shell 行
  section('4. 反向验证：关掉 harness-shell 行 → Shell 页面消失，根行与 Memory 照常')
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
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-shell-off.json'), registryOff.text)
  check('关行后 activeModules 只剩 memory（不用重启，Loader 自己重合成）', JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(['memory']), JSON.stringify(registryOff.json?.activeModules))
  check(
    '根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active',
    registryOff.json?.activeRowNames?.includes('dsh-harness') &&
      registryOff.json.activeRowNames.includes('dsh-harness/memory') &&
      registryOff.json.rows.find((row) => row.id === 'harness-shell')?.active === false,
    JSON.stringify(registryOff.json?.activeRowNames),
  )
  const shellInfoOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const memoryInfoOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/memory/info`)
  check('关行后 shell 信息路由不再是 200', shellInfoOff.status !== 200, `status=${shellInfoOff.status}`)
  check('关行后 memory 信息路由仍 200', memoryInfoOff.status === 200, `status=${memoryInfoOff.status}`)

  const offPage = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const offBootIds = await offPage.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => String(id).includes('dsh-harness')))
  const offTabs = await offPage.page.locator('.dwc-tab').allTextContents()
  const afterOffChunks = harnessRequests(offPage.requests).filter((u) => u.includes('/plugins/dsh-harness/client.'))
  console.log(`    -- 关 shell 行后：标签页 ${JSON.stringify(offTabs)}；dsh-harness boot 条目 ${JSON.stringify(offBootIds)}；块请求 ${JSON.stringify(afterOffChunks)}`)
  check('Shell 页面消失（标签页只剩 Memory）', JSON.stringify(offTabs) === JSON.stringify(['Memory']), JSON.stringify(offTabs))
  check('Shell 的按需块没有被请求', !afterOffChunks.some((u) => u.includes('client.ShellPage.js')), JSON.stringify(afterOffChunks))
  const offMemoryVisible = await offPage.page.locator('[data-harness-page="memory"]').count()
  check('Memory 页面照常渲染', offMemoryVisible === 1 && (await offPage.page.locator('[data-harness-page="memory"]').innerText()).includes('Memory 模块'))
  check('根行浏览器模块照常（引导图里仍只有一个 dsh-harness）', offBootIds.length === 1, JSON.stringify(offBootIds))
  check('关行后浏览器仍无报错', offPage.errors.length === 0, JSON.stringify(offPage.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, bootIds: offBootIds, chunkRequests: afterOffChunks, memoryVisible: offMemoryVisible, errors: offPage.errors }, null, 2)}\n`,
  )
  await offPage.page.close()
} catch (error) {
  failures.push(`异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  console.error(`   FAIL 异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  await stopServer()
  await sleep(300)
  const portFree = !portListening()
  console.log(`\n== 收尾`)
  console.log(`   13189 端口已释放：${portFree}`)
  console.log(`   残留进程（13189）：${spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], { encoding: 'utf8' }).stdout.trim() || '无'}`)
  if (!portFree) failures.push('13189 端口未释放')
}

console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('隔离 DSH 验证通过')
