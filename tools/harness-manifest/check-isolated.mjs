#!/usr/bin/env node
// 隔离 DSH 装配验证（K6 验收 3、4；SH5 起外壳的现役装配 = 只装 packages/dsh-harness）：
//   - 把 packages/dsh-harness 这一份装配包 link 进隔离 profile，起隔离 DSH（默认 13189）；
//   - 四个行（根行 + memory + shell + leftpanel）都加载，注册表路由与三条信息/状态路由可用；
//   - 引导图里 dsh-harness 只有一个浏览器模块；驾驶舱默认两个页面（设计系统 / Memory）并能渲染；
//   - 用户层补丁关掉 harness-shell 行：设计系统页消失（标签页只剩 Memory），根行与 Memory 照常；
//   - 结束前杀掉自己起的 DSH 与浏览器，确认端口已释放。
//
// 隔离规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录，并让子进程回报它实际拿到的值；
// 每个启动 DSH 的动作之前再检查一次。隔离根必须在 /home/xirizhi/work/tmp/ 下（拒绝 ~/.dsh）。
// 坐标可用环境变量覆盖：HARNESS_CHECK_PORT（默认 13189）、HARNESS_CHECK_ISO_ROOT
// （默认 /home/xirizhi/work/tmp/2026-12-23/iso-k6）。
//
// 页面/产物：需要 packages/dsh-harness 的 lib/ 与 dist/（.gitignore 的构建产物，checkout 里没有）。
// 脚本在预检里先跑 `node tools/harness-manifest/build.mjs` 现构建一份（只写 .gitignore 的 lib/dist，
// 不动已跟踪文件），再装。
//
// 旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三包在 SH5 已删除：驾驶舱、左侧面板、
// 「设计系统」陈列页现在都在 `modules/shell` + `libs/ui` 里，由 `dsh-harness` 装配，所以这里只装一个包。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = (() => {
  const raw = process.env.HARNESS_CHECK_PORT
  if (raw === undefined || raw.trim() === '') return 13189
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    console.error(`REFUSE: HARNESS_CHECK_PORT 必须是 1..65535 的整数，实际 [${raw}]`)
    process.exit(2)
  }
  return value
})()
const ISO_ROOT = path.resolve(process.env.HARNESS_CHECK_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-k6')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(ROOT, 'packages', 'dsh-harness')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')

// ── 隔离检查（无条件 export + 子进程核对） ────────────────────────────────────
process.env.DSH_HOME = ISO_HOME
if (!ISO_ROOT.startsWith('/home/xirizhi/work/tmp/')) {
  console.error(`REFUSE: 隔离根必须在 /home/xirizhi/work/tmp/ 下（拒绝落到 ~/.dsh 或别处）：${ISO_ROOT}`)
  process.exit(2)
}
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

/**
 * 点掉 DSH 自带的两层开屏弹窗：预览版说明「继续」、登录提示「关闭」。
 * 与 K13 的 `dismissStartupDialogs` 同法：在 role=dialog 范围内按非 exact 名称找按钮
 * （按钮的可访问名可能带空白/图标文字；用 exact 匹配会关不掉弹窗，遮罩会挡住侧栏点击）。
 */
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

/**
 * 带令牌打开页面 → 进驾驶舱（现役实现：左侧面板的「集合」行 + 浮层里的 cockpit 条目，
 * 与 K13 页面测试同一套选择器；浮层打不开时退回侧栏条目 `[data-plugin="dsh-harness"]`）。
 */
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
  const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
  await collectionRow.waitFor({ state: 'visible', timeout: 20000 })
  await dismissDialogs(page)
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
  await page.waitForTimeout(1200)
  return { page, errors, requests }
}

function harnessRequests(requests) {
  return requests
    .map((url) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
    .filter((pathname) => pathname.includes('dsh-harness'))
}

const pageChunkRequests = (requests) =>
  harnessRequests(requests).filter((pathname) => /\/plugins\/dsh-harness\/client\.[A-Za-z0-9_-]+\.js/.test(pathname))

let browser = null
try {
  // 0. 预检
  section('0. 预检')
  requireIsolatedHome('preflight')
  console.log(`   隔离根：${ISO_ROOT}（端口 ${PORT}）`)
  check('DSH 0.3.0-rc.1 的 bin.js 存在', fs.existsSync(DSH_BIN), DSH_BIN)
  check('dsh-harness 包存在且有 package.json', fs.existsSync(path.join(HARNESS_DIR, 'package.json')))
  check(`端口 ${PORT} 空闲`, !portListening())
  if (portListening()) throw new Error(`端口 ${PORT} 已被别的进程占用，拒绝继续`)

  // 0b. 现构建一份 dsh-harness（lib/ 与 dist/ 是 .gitignore 产物）
  const build = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'harness-manifest', 'build.mjs')], {
    cwd: ROOT,
    env: { ...process.env, DSH_HOME: ISO_HOME },
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  })
  const buildTail = `${build.stdout ?? ''}${build.stderr ?? ''}`.trim().split('\n').slice(-3).join('\n')
  check('构建 dsh-harness（tools/harness-manifest/build.mjs）退出码 0', build.status === 0, buildTail)
  for (const file of ['lib/index.js', 'dist/client.js']) {
    check(`构建产物存在：packages/dsh-harness/${file}`, fs.existsSync(path.join(HARNESS_DIR, file)))
  }

  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
  fs.mkdirSync(ISO_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  console.log(`   隔离 DSH_HOME：${ISO_HOME}`)

  // 1. 装包 + dump-config
  section('1. 装进隔离 profile（只装 dsh-harness；外壳三旧包 SH5 已删）')
  const addHarness = runDsh(['plugin', '--profile', 'web', 'add', HARNESS_DIR])
  check('plugin add dsh-harness 退出码 0', addHarness.status === 0, `exit=${addHarness.status}`)
  console.log(addHarness.stdout.trim().split('\n').slice(-6).map((line) => `    ${line}`).join('\n'))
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
  // 四个行：根行 + memory + shell + leftpanel（左侧面板 SH3 起是 shell 模块的第二行）。
  check(
    '四个行都在，行名统一为 包名 / 包名+子路径',
    JSON.stringify(rowLines) ===
      JSON.stringify(['dsh-harness', 'dsh-harness/memory', 'dsh-harness/shell', 'dsh-harness/leftpanel']),
    JSON.stringify(rowLines),
  )
  console.log('    --dump-config 相关片段：')
  const lines = dump.stdout.split('\n')
  const index = lines.findIndex((line) => line.trim() === '# == dsh-harness')
  for (const line of lines.slice(index, index + 16)) console.log(`      ${line}`)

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
    '四个行都 present 且 ACTIVE',
    registryAllOn.json?.rows?.length === 4 && registryAllOn.json.rows.every((row) => row.present && row.active && row.fiberState === 'ACTIVE'),
    JSON.stringify(registryAllOn.json?.rows?.map((row) => `${row.name}:${row.fiberState}`)),
  )
  check(
    'activeModules = memory, shell',
    JSON.stringify(registryAllOn.json?.activeModules) === JSON.stringify(['memory', 'shell']),
    JSON.stringify(registryAllOn.json?.activeModules),
  )
  const shellInfo = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const memoryInfo = await httpJson(`http://127.0.0.1:${PORT}/api/harness/memory/info`)
  const leftPanel = await httpJson(`http://127.0.0.1:${PORT}/api/left-panel/state`)
  check('shell 行匿名信息路由 200', shellInfo.status === 200 && shellInfo.json?.rowName === 'dsh-harness/shell', shellInfo.text)
  check('memory 行匿名信息路由 200', memoryInfo.status === 200 && memoryInfo.json?.rowName === 'dsh-harness/memory', memoryInfo.text)
  check(
    'leftpanel 行的状态路由在认证栅栏后面（匿名 401）',
    leftPanel.status === 401,
    `status=${leftPanel.status}`,
  )

  // 3. 浏览器：一个 client 模块 + 两个页面（设计系统 / Memory）
  section('3. 浏览器端（全开）：引导图里只有一个 dsh-harness 模块，驾驶舱两个页面能打开')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const allOn = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const bootEntries = await allOn.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).filter((entry) => entry.id === 'dsh-harness'))
  const allBootIds = await allOn.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => String(id).includes('dsh-harness')))
  console.log(`    引导图里 id 含 dsh-harness 的条目：${JSON.stringify(allBootIds)}`)
  check('引导图里 dsh-harness 只出现一个 client 模块', bootEntries.length === 1 && allBootIds.length === 1, JSON.stringify(bootEntries))
  check('该模块 URL 是 plugins/??dsh-harness/client.js', String(bootEntries[0]?.url ?? '').includes('plugins/??dsh-harness/client.js'), String(bootEntries[0]?.url ?? ''))
  const initialChunks = pageChunkRequests(allOn.requests)
  console.log(`    打开驾驶舱后已请求的页面块：${JSON.stringify(initialChunks)}`)
  const tabs = await allOn.page.locator('.dwc-tab').allTextContents()
  console.log(`    驾驶舱标签页：${JSON.stringify(tabs)}`)
  check('驾驶舱出现 设计系统 / Memory 两个页面', JSON.stringify(tabs) === JSON.stringify(['设计系统', 'Memory']), JSON.stringify(tabs))

  await allOn.page.locator('.dwc-tab', { hasText: '设计系统' }).first().click()
  await allOn.page.waitForSelector('[data-harness-page="shell:design-system"]', { timeout: 15000 })
  const designText = await allOn.page.locator('[data-harness-page="shell:design-system"]').innerText()
  const designRoot = await allOn.page.locator('.dsh-ds.dsg-root[data-dsh-design-system][data-harness-page="shell:design-system"]').count()
  check('设计系统页渲染（根带 .dsh-ds 作用域 + K13 选择器属性）', designRoot === 1, `count=${designRoot}`)
  check(
    '设计系统页内容来自 libs/ui（含标题与颜色角色）',
    designText.includes('设计系统') && designText.includes('颜色角色'),
    designText.replace(/\n/g, ' | ').slice(0, 120),
  )
  const afterDesignChunks = pageChunkRequests(allOn.requests)
  console.log(`    点开设计系统后已请求的页面块：${JSON.stringify(afterDesignChunks)}`)

  await allOn.page.locator('.dwc-tab', { hasText: 'Memory' }).first().click()
  await allOn.page.waitForSelector('[data-harness-page="memory"]', { timeout: 15000 })
  const memoryText = await allOn.page.locator('[data-harness-page="memory"]').innerText()
  const memoryCounterBefore = await allOn.page.locator('[data-harness-counter="memory"]').innerText()
  await allOn.page.locator('[data-harness-counter="memory"]').click()
  const memoryCounterAfter = await allOn.page.locator('[data-harness-counter="memory"]').innerText()
  check('Memory 页面渲染（内容含 dsh-harness/memory）', memoryText.includes('dsh-harness/memory') && memoryText.includes('Memory 模块'), memoryText.replace(/\n/g, ' | ').slice(0, 120))
  check('Memory 页面 useState 计数 0→1（用的是宿主那份 React）', memoryCounterBefore.endsWith('0') && memoryCounterAfter.endsWith('1'), `${memoryCounterBefore} → ${memoryCounterAfter}`)
  const afterMemoryChunks = pageChunkRequests(allOn.requests)
  console.log(`    点开 Memory 后已请求的页面块：${JSON.stringify(afterMemoryChunks)}`)
  check(
    '每个页面块按需加载（两个页面的块都请求了，没有别的块）',
    afterMemoryChunks.some((u) => u.includes('client.DesignSystemPage.js')) &&
      afterMemoryChunks.some((u) => u.includes('client.MemoryPage.js')) &&
      afterMemoryChunks.every((u) => u.includes('client.DesignSystemPage.js') || u.includes('client.MemoryPage.js')),
    JSON.stringify(afterMemoryChunks),
  )
  check('浏览器无 console error / 未捕获异常', allOn.errors.length === 0, JSON.stringify(allOn.errors))
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-all-on.json'),
    `${JSON.stringify({ bootEntries, tabs, designText, memoryText, counter: { memory: [memoryCounterBefore, memoryCounterAfter] }, chunkRequests: afterMemoryChunks, errors: allOn.errors }, null, 2)}\n`,
  )
  await allOn.page.close()

  // 4. 反向验证：用户层关掉 harness-shell 行
  section('4. 反向验证：关掉 harness-shell 行 → 设计系统页消失，根行与 Memory 照常')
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
    '根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active（左面板行仍 ACTIVE，但模块级开关是第一行）',
    registryOff.json?.activeRowNames?.includes('dsh-harness') &&
      registryOff.json.activeRowNames.includes('dsh-harness/memory') &&
      registryOff.json.rows.find((row) => row.id === 'harness-shell')?.active === false &&
      registryOff.json.rows.find((row) => row.id === 'harness-leftpanel')?.active === true,
    JSON.stringify(registryOff.json?.activeRowNames),
  )
  const shellInfoOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const memoryInfoOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/memory/info`)
  check('关行后 shell 信息路由不再是 200', shellInfoOff.status !== 200, `status=${shellInfoOff.status}`)
  check('关行后 memory 信息路由仍 200', memoryInfoOff.status === 200, `status=${memoryInfoOff.status}`)

  const offPage = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const offBootIds = await offPage.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => String(id).includes('dsh-harness')))
  const offTabs = await offPage.page.locator('.dwc-tab').allTextContents()
  const afterOffChunks = pageChunkRequests(offPage.requests)
  console.log(`    -- 关 shell 行后：标签页 ${JSON.stringify(offTabs)}；dsh-harness boot 条目 ${JSON.stringify(offBootIds)}；块请求 ${JSON.stringify(afterOffChunks)}`)
  check('设计系统页消失（标签页只剩 Memory）', JSON.stringify(offTabs) === JSON.stringify(['Memory']), JSON.stringify(offTabs))
  check('设计系统页的按需块没有被请求', !afterOffChunks.some((u) => u.includes('client.DesignSystemPage.js')), JSON.stringify(afterOffChunks))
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
  console.log(`   ${PORT} 端口已释放：${portFree}`)
  console.log(`   残留进程（${PORT}）：${spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], { encoding: 'utf8' }).stdout.trim() || '无'}`)
  if (!portFree) failures.push(`${PORT} 端口未释放`)
}

console.log(`\n结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('隔离 DSH 验证通过')
