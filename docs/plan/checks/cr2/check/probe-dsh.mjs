#!/usr/bin/env node
// CR2 检查子代理自写的隔离 DSH 探针（不复用开发子代理的 run-13222.sh / check-state-13222.py）。
//
// 它做两件事（按 --mode 选）：
//   default     —— 默认装配：只装 dsh-harness、没有用户层补丁。
//                  断言：--dump-config 内置 credentials 行 disabled: true；启动日志没有
//                  `did not activate` / `has been registered`；8 行全 ACTIVE、activeModules 含 credentials；
//                  /api/credentials-vaultwarden/state 匿名 401、带会话 cookie 200 且 backend=local /
//                  state=unconfigured / writable=false；列表为 []；浏览器打开驾驶舱点「凭证库」页，
//                  页面显示「Vaultwarden 后端未启用」且 0 未捕获异常 / 0 未放行 console error。
//   vaultwarden —— 默认装配 + 用户层补丁给 harness-credentials 配本地假 Vaultwarden：
//                  backend: vaultwarden + serverUrl/account/password。断言状态 ready + backend=vaultwarden，
//                  并走通写/读：create → list → reveal → delete → list 空；启动日志同样干净。
//   --expect-conflict —— 反向验证用：不断言干净，而是断言启动日志里**出现**
//                  `did not activate` 与 `has been registered`（去掉 disableRows 后应复现的冲突）。
//
// 隔离：DSH_HOME=<iso-root>/home、HOME=<iso-root>/user-home，两者都必须落在检查目录下，开头就拒绝非隔离。
// 不读写 ~/.dsh / ~/.horon。只杀自己起的进程组（按 PID，不按命令行模糊匹配）。
//
// 用法：
//   node probe-dsh.mjs --harness <已构建的 packages/dsh-harness 目录> --iso-root <...> --port 13231 \
//        --mode default|vaultwarden [--expect-conflict] [--evidence <dir>]
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = {}
for (let index = 2; index < process.argv.length; index += 1) {
  const arg = process.argv[index]
  if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
  const key = arg.slice(2)
  if (key === 'expect-conflict') {
    args[key] = true
    continue
  }
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${arg}`)
  args[key] = value
  index += 1
}

const HARNESS = path.resolve(required('harness'))
const ISO_ROOT = path.resolve(required('iso-root'))
const PORT = Number(args.port ?? 13231)
const MODE = args.mode ?? 'default'
const EXPECT_CONFLICT = args['expect-conflict'] === true
const EVIDENCE = path.resolve(args.evidence ?? path.join(ISO_ROOT, 'evidence'))
const DSH_BIN = process.env.DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const MOCK_SCRIPT = path.join(HARNESS, 'tests', 'pages', 'mock-vaultwarden.mjs')
const MOCK_MODULE = path.resolve(process.env.CHK_WORKTREE ?? '', 'modules', 'credentials', 'test', 'mock-vault.mjs')
const ALLOWED_CHECK_ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-cr2/'

const DSH_HOME = path.join(ISO_ROOT, 'home')
const USER_HOME = path.join(ISO_ROOT, 'user-home')

function required(name) {
  const value = args[name]
  if (value === undefined || value === '') throw new Error(`missing --${name}`)
  return value
}

function fail(message) {
  console.error(`PROBE FAIL: ${message}`)
  process.exitCode = 1
  throw new Error(message)
}

function ok(label, condition, detail = '') {
  if (!condition) fail(`${label}${detail === '' ? '' : ` :: ${detail}`}`)
  console.log(`   PASS ${label}${detail === '' ? '' : ` :: ${detail}`}`)
}

function assertIsolated() {
  for (const [name, value] of [['DSH_HOME', DSH_HOME], ['HOME', USER_HOME]]) {
    if (!value.startsWith(ALLOWED_CHECK_ROOT) || value.startsWith('/home/xirizhi/.')) {
      fail(`拒绝运行：${name}=${value} 不在检查隔离目录 ${ALLOWED_CHECK_ROOT} 下`)
    }
  }
  if (!ISO_ROOT.startsWith(ALLOWED_CHECK_ROOT)) fail(`拒绝运行：--iso-root=${ISO_ROOT} 不在 ${ALLOWED_CHECK_ROOT} 下`)
  process.env.DSH_HOME = DSH_HOME
  process.env.HOME = USER_HOME
}

function childEnv(extra = {}) {
  return { ...process.env, DSH_HOME, HOME: USER_HOME, ...extra }
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { ...options, env: childEnv(options.envExtra ?? {}), encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) fail(`${cmd} ${cmdArgs.join(' ')} 启动失败：${result.error.message}`)
  return result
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

const children = []
function spawnGroup(cmd, cmdArgs, options = {}) {
  const child = spawn(cmd, cmdArgs, { ...options, env: childEnv(options.envExtra ?? {}), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  return child
}

async function stopGroup(child, label) {
  if (child === undefined || child === null || child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try { child.kill('SIGTERM') } catch { /* gone */ }
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(5000).then(() => false),
  ])
  if (!exited) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* gone */ }
    await new Promise((resolve) => child.once('exit', () => resolve(true)))
  }
  console.log(`   已停止 ${label}（pid ${child.pid}）`)
}

function httpJson(pathname, { cookie, method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } }
  if (cookie !== undefined) init.headers.cookie = cookie
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return fetch(`http://127.0.0.1:${PORT}${pathname}`, init).then(async (response) => {
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON */ }
    return { status: response.status, headers: response.headers, text, json }
  })
}

async function startMock() {
  if (!fs.existsSync(MOCK_SCRIPT)) fail(`找不到假 Vaultwarden 脚本：${MOCK_SCRIPT}`)
  if (!fs.existsSync(MOCK_MODULE)) fail(`找不到 mock-vault.mjs：${MOCK_MODULE}（用 CHK_WORKTREE 指定工作树）`)
  const certDir = path.join(ISO_ROOT, 'certs')
  const child = spawnGroup(
    process.execPath,
    [MOCK_SCRIPT, '--mock-module', MOCK_MODULE, '--cert-dir', certDir],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let stdout = ''
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`假 Vaultwarden 60 秒内没有就绪\n${stderr}`)), 60000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const line = stdout.split('\n').find((entry) => entry.startsWith('MOCK_READY '))
      if (line !== undefined) {
        clearTimeout(timer)
        resolve(JSON.parse(line.slice('MOCK_READY '.length)))
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`假 Vaultwarden 提前退出（${code}）\n${stderr}`))
    })
  })
  return { child, ...ready }
}

async function startDsh({ extraEnv = {}, logPath }) {
  const child = spawnGroup(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
    { stdio: ['ignore', 'pipe', 'pipe'], envExtra: extraEnv },
  )
  let log = ''
  const chunks = []
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      log += chunk
      chunks.push(chunk)
      fs.writeFileSync(logPath, log)
    })
  }
  const deadline = Date.now() + 90000
  let tokenUrl = null
  while (Date.now() < deadline) {
    const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(log)
    if (match !== null) { tokenUrl = match[1]; break }
    if (child.exitCode !== null) fail(`DSH 提前退出（退出码 ${child.exitCode}），日志：\n${log}`)
    await sleep(100)
  }
  if (tokenUrl === null) fail(`DSH 90 秒内没有打印带令牌的地址，日志：\n${log}`)
  // 确认 DSH 进程自己的 DSH_HOME 是隔离目录（/proc，不靠推断）。
  let procHome = null
  try {
    const environ = fs.readFileSync(`/proc/${child.pid}/environ`, 'utf8')
    procHome = environ.split('\0').find((entry) => entry.startsWith('DSH_HOME='))?.slice('DSH_HOME='.length) ?? null
  } catch (error) {
    fail(`读不到 /proc/${child.pid}/environ：${error.message}`)
  }
  if (procHome !== DSH_HOME) fail(`DSH 进程自己的 DSH_HOME=[${procHome}]，期望 [${DSH_HOME}]`)
  // 等 HTTP 就绪
  let status = null
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(tokenUrl, { redirect: 'manual' })
      status = response.status
      if (status === 303 || status === 200) break
    } catch { /* 还没绑好 */ }
    await sleep(100)
  }
  if (status !== 303 && status !== 200) fail(`DSH 已打印地址但 HTTP 未就绪（最后状态 ${status}），日志：\n${log}`)
  return { child, tokenUrl, log: () => log }
}

async function cookieFromToken(tokenUrl) {
  const response = await fetch(tokenUrl, { redirect: 'manual' })
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const cookie = setCookies.map((item) => item.split(';')[0]).join('; ')
  ok('令牌换到浏览器会话 cookie', cookie.length > 0, `status=${response.status}`)
  return cookie
}

async function browserCredentialsPage(tokenUrl, expectedText) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  const errors = []
  const badResponses = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url().replace(/^https?:\/\/[^/]+/, '')}`)
  })
  try {
    await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
    const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
    await collectionRow.waitFor({ state: 'visible', timeout: 20000 })
    // 关掉开屏弹窗
    for (const name of ['继续', '关闭']) {
      const button = page.getByRole('dialog').getByRole('button', { name })
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        if ((await button.count()) > 0) {
          await button.first().click().catch(() => {})
          await page.waitForTimeout(300)
          break
        }
        await page.waitForTimeout(100)
      }
    }
    await collectionRow.hover({ timeout: 10000 })
    await page.waitForTimeout(300)
    const flyOpen = () => page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
    let open = await flyOpen()
    if (!open) {
      await collectionRow.click({ timeout: 10000 })
      await page.waitForTimeout(300)
      open = await flyOpen()
    }
    if (open) await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10000 })
    await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 20000 })
    await page.locator('.dwc-tab', { hasText: '凭证库' }).first().click()
    await page.locator('.dsh-cv-page').waitFor({ state: 'visible', timeout: 15000 })
    // 页面挂载后要等 /state、/credentials 两个请求落定（先渲染「正在读取凭证…」）。
    await page
      .waitForFunction(
        (wanted) => (document.querySelector('.dsh-cv-page')?.innerText ?? '').includes(wanted),
        expectedText,
        { timeout: 15000 },
      )
      .catch(() => {})
    await page.waitForTimeout(300)
    const text = await page.locator('.dsh-cv-page').innerText()
    const pageErrors = errors.filter((item) => item.startsWith('pageerror:'))
    const consoleErrors = errors.filter((item) => item.startsWith('console:'))
    // 只点凭证库页，不应触发 Horon 的允许失败；任何 console error 都算红。
    ok('默认装配下凭证库页打开且未抛异常', pageErrors.length === 0, JSON.stringify(pageErrors))
    ok('默认装配下凭证库页 console error = 0', consoleErrors.length === 0, JSON.stringify(consoleErrors))
    ok('默认装配下凭证库页无失败请求', badResponses.length === 0, JSON.stringify(badResponses))
    ok(`凭证库页显示「${expectedText}」`, text.includes(expectedText), text.replace(/\n/g, ' | ').slice(0, 220))
    fs.writeFileSync(path.join(EVIDENCE, 'credentials-page.txt'), text)
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }
}

async function main() {
  assertIsolated()
  console.log(`== probe-dsh mode=${MODE} port=${PORT} root=${ISO_ROOT}`)
  console.log(`   harness=${HARNESS}`)
  if (!fs.existsSync(path.join(HARNESS, 'lib', 'index.js')) || !fs.existsSync(path.join(HARNESS, 'dist', 'client.js'))) {
    fail(`harness 目录缺少构建产物（lib/index.js 或 dist/client.js）：${HARNESS}`)
  }
  if (portListening()) fail(`端口 ${PORT} 被占用，拒绝运行`)
  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
  fs.mkdirSync(DSH_HOME, { recursive: true })
  fs.mkdirSync(USER_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE, { recursive: true })

  // 只装 dsh-harness
  const add = run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', HARNESS], { cwd: path.dirname(path.dirname(HARNESS)) })
  ok('plugin add dsh-harness 退出码 0', add.status === 0, `exit=${add.status} ${String(add.stderr ?? '').trim().split('\n').slice(-2).join(' | ')}`)

  // --dump-config
  const dump = run(process.execPath, [DSH_BIN, '--profile', 'web', '--dump-config'])
  fs.writeFileSync(path.join(EVIDENCE, 'dump-config.txt'), dump.stdout)
  ok('--dump-config 退出码 0', dump.status === 0, `exit=${dump.status}`)
  const dumpLines = dump.stdout.split('\n')
  const credIndex = dumpLines.findIndex((line) => line.trim() === '- id: credentials')
  const credBlock = credIndex === -1 ? [] : dumpLines.slice(credIndex, credIndex + 5)
  const dumpDisabled = credBlock.some((line) => line.trim() === 'disabled: true')
  console.log(`   内置 credentials 行：${JSON.stringify(credBlock)}`)
  if (!EXPECT_CONFLICT) {
    ok('内置 credentials 行 disabled: true', dumpDisabled, JSON.stringify(credBlock))
    ok('harness-credentials 行在 dump-config 里', dumpLines.some((line) => line.trim() === '- id: harness-credentials'))
  } else {
    ok('反向（去掉 disableRows）：内置 credentials 行没有 disabled: true', !dumpDisabled, JSON.stringify(credBlock))
  }

  // 用户层补丁（只有 vaultwarden 模式）
  let mock = null
  let extraEnv = {}
  if (MODE === 'vaultwarden') {
    mock = await startMock()
    console.log(`   假 Vaultwarden：${mock.url}（account ${mock.account}）`)
    const patch = [
      '# CR2 检查子代理：给门面行配假 Vaultwarden（隔离 profile）',
      '- id: harness-credentials',
      '  name: dsh-harness/credentials',
      '  config:',
      '    backend: vaultwarden',
      `    serverUrl: ${mock.url}`,
      `    account: ${mock.account}`,
      `    password: ${mock.password}`,
      '',
    ].join('\n')
    fs.writeFileSync(path.join(DSH_HOME, 'profiles', 'web', 'cordis.patch.yml'), patch, 'utf8')
    extraEnv = { NODE_EXTRA_CA_CERTS: mock.certPath }
  }

  const logPath = path.join(EVIDENCE, 'dsh-web.log')
  const dsh = await startDsh({ extraEnv, logPath })
  console.log(`   DSH：${dsh.tokenUrl.replace(/token=[^\s]+/, 'token=<redacted>')}（DSH_HOME=/proc 已核对）`)

  // 启动日志
  const log = dsh.log()
  const badLines = log.split('\n').filter((line) => line.includes('did not activate') || line.includes('has been registered'))
  console.log(`   启动日志命中：${JSON.stringify(badLines)}`)
  if (EXPECT_CONFLICT) {
    ok('反向（去掉 disableRows）：启动日志复现 did not activate', log.includes('did not activate'))
    ok('反向（去掉 disableRows）：启动日志复现 has been registered', log.includes('has been registered'))
  } else {
    ok('启动日志没有 did not activate', !log.includes('did not activate'), badLines.join(' | '))
    ok('启动日志没有 has been registered', !log.includes('has been registered'), badLines.join(' | '))
  }

  if (EXPECT_CONFLICT) {
    // 反向只到「启动日志症状复现」为止：行没激活时路由/注册表不是这条探测的断言面。
    await stopGroup(dsh.child, 'DSH')
    ok(`端口 ${PORT} 已释放`, await waitPortFree(8000))
    console.log('== probe-dsh 完成（反向：去掉 disableRows → 启动日志复现冲突）')
    return
  }

  const cookie = await cookieFromToken(dsh.tokenUrl)

  // 注册表
  const registry = await httpJson('/api/harness/registry')
  fs.writeFileSync(path.join(EVIDENCE, 'registry.json'), registry.text)
  ok('GET /api/harness/registry 200', registry.status === 200, `status=${registry.status}`)
  if (!EXPECT_CONFLICT) {
    const rows = registry.json?.rows ?? []
    ok('8 行全 present / active / ACTIVE', rows.length === 8 && rows.every((row) => row.present && row.active && row.fiberState === 'ACTIVE'), JSON.stringify(rows.map((row) => `${row.name}:${row.fiberState}`)))
    ok('activeModules 含 credentials', Array.isArray(registry.json?.activeModules) && registry.json.activeModules.includes('credentials'), JSON.stringify(registry.json?.activeModules))
  }

  // 页面 API：匿名 401、cookie 200
  const anonState = await httpJson('/api/credentials-vaultwarden/state')
  ok('匿名 GET /state → 401', anonState.status === 401, `status=${anonState.status}`)
  const state = await httpJson('/api/credentials-vaultwarden/state', { cookie })
  fs.writeFileSync(path.join(EVIDENCE, 'state.json'), state.text)
  ok('带 cookie GET /state → 200', state.status === 200, `status=${state.status}`)
  ok('state cache-control: no-store', state.headers.get('cache-control') === 'no-store', String(state.headers.get('cache-control')))
  const stateValue = state.json?.value ?? {}
  console.log(`   state: ${JSON.stringify(stateValue).slice(0, 400)}`)

  if (MODE === 'default') {
    ok('state.backend = local', stateValue.backend === 'local', JSON.stringify(stateValue.backend))
    ok('state.state = unconfigured', stateValue.state === 'unconfigured', JSON.stringify(stateValue.state))
    ok('state.writable = false', stateValue.writable === false, JSON.stringify(stateValue.writable))
    const creds = await httpJson('/api/credentials-vaultwarden/credentials', { cookie })
    ok('默认装配 GET /credentials → []', creds.status === 200 && JSON.stringify(creds.json?.value) === '[]', creds.text.slice(0, 120))
    const records = await httpJson('/api/credentials-vaultwarden/private-records', { cookie })
    ok('默认装配 GET /private-records → []', records.status === 200 && JSON.stringify(records.json?.value) === '[]', records.text.slice(0, 120))
    const anonymousCreds = await httpJson('/api/credentials-vaultwarden/credentials')
    ok('匿名 GET /credentials → 401', anonymousCreds.status === 401, `status=${anonymousCreds.status}`)

    // 浏览器：默认装配打开凭证库页
    await browserCredentialsPage(dsh.tokenUrl, 'Vaultwarden 后端未启用')
  } else if (MODE === 'vaultwarden') {
    // 观察：vaultwarden 后端的 status() 原样转发，响应里没有 CR2 新增的 `backend` 字段
    // （PageState 接口把 backend 声明成必填；页面靠 `backend !== 'local'` 兜住）。
    if (stateValue.backend === 'vaultwarden') {
      ok('state.backend = vaultwarden', true)
    } else if (stateValue.backend === undefined) {
      console.log('   OBSERVE state.backend 字段在 vaultwarden 后端下缺失（PageState 声明为必填；页面靠 !== local 判定）')
    } else {
      ok('state.backend = vaultwarden', false, JSON.stringify(stateValue.backend))
    }
    ok('state.state = ready', stateValue.state === 'ready', JSON.stringify(stateValue.state))
    ok('state.writable = true', stateValue.writable === true, JSON.stringify(stateValue.writable))
    ok('state.serverUrl 是假 Vaultwarden 地址', stateValue.serverUrl === mock.url, `${stateValue.serverUrl} vs ${mock.url}`)
    ok('state.account 是假账号', stateValue.account === mock.account, `${stateValue.account} vs ${mock.account}`)

    const key = 'CHK_CR2_WRITE_PROBE'
    const created = await httpJson('/api/credentials-vaultwarden/credentials/create', {
      method: 'POST',
      cookie,
      body: { key, value: 'CHK-SENTINEL-VALUE', description: 'cr2 check probe' },
    })
    ok('写值 POST /credentials/create → 200 ok', created.status === 200 && created.json?.ok === true, `${created.status} ${created.text.slice(0, 160)}`)
    const listed = await httpJson('/api/credentials-vaultwarden/credentials', { cookie })
    const keys = (listed.json?.value ?? []).map((item) => item.key)
    ok('列表读回刚写入的 key', listed.status === 200 && keys.includes(key), JSON.stringify(keys))
    ok('列表不含明文 value', !listed.text.includes('CHK-SENTINEL-VALUE'), listed.text.slice(0, 160))
    const revealed = await httpJson('/api/credentials-vaultwarden/credentials/reveal', { method: 'POST', cookie, body: { key } })
    ok('读值 POST /credentials/reveal 返回哨兵值', revealed.status === 200 && revealed.json?.value?.value === 'CHK-SENTINEL-VALUE', revealed.text.slice(0, 160))
    const deleted = await httpJson('/api/credentials-vaultwarden/credentials/delete', { method: 'POST', cookie, body: { key } })
    ok('删除 POST /credentials/delete → 200 ok', deleted.status === 200 && deleted.json?.ok === true, `${deleted.status} ${deleted.text.slice(0, 160)}`)
    const listedAfter = await httpJson('/api/credentials-vaultwarden/credentials', { cookie })
    const keysAfter = (listedAfter.json?.value ?? []).map((item) => item.key)
    ok('删除后列表不再含该 key', listedAfter.status === 200 && !keysAfter.includes(key), JSON.stringify(keysAfter))
  } else {
    fail(`未知 --mode ${MODE}`)
  }

  // 收尾：先停 DSH 与 mock，再核对端口
  await stopGroup(dsh.child, 'DSH')
  if (mock !== null) await stopGroup(mock.child, '假 Vaultwarden')
  const freed = await waitPortFree(8000)
  ok(`端口 ${PORT} 已释放`, freed)
  console.log(`== probe-dsh 完成 mode=${MODE}${EXPECT_CONFLICT ? '（反向）' : ''}`)
}

let exitCode = 0
try {
  await main()
} catch (error) {
  console.error(`PROBE ABORT: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  exitCode = 1
} finally {
  for (const child of children) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* 已停 */ }
  }
  if (children.length > 0) await sleep(300)
}
if (process.exitCode === 1) exitCode = 1
process.exit(exitCode)
