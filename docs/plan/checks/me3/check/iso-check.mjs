#!/usr/bin/env node
// ME3 检查轮 · 隔离 DSH 实测（端口 13227，只装 dsh-harness）。
//
// 检查方自写，不复用开发子代理的 isolated-dsh.mjs：自己建 stage、自己写 profile patch、
// 自己起 DSH、自己用 Playwright 走一遍。核对：
//   A. 只装 dsh-harness（profile 依赖无 dsh-horon）；harness-memory 行 ACTIVE、memory 在 activeModules
//   B. 驾驶舱标签顺序（审核 31 / 解剖 32 在 Horon 维护 30 之后、技能 35 之前）
//   C. 两页块按需加载：首屏只 design-system；点审核才 ReviewPage；点解剖才 DissectionPage
//   D. 空库（无 horon.db）降级文案与旧控制台一致；4 条 404 之外的 console error / 未捕获异常 0
//   E. 补 horon.db（桩运行时）后：审核列表/同意/审计、解剖会话/搜索/按 ID/邻居详情/返回
//   F. 数据只落隔离 dataDir；隔离 HOME 下没有 ~/.horon；端口/进程清干净
//
// 规矩：脚本开头无条件把 DSH_HOME / HOME 钉到 /home/xirizhi/work/tmp/2026-12-23/chk-me3/iso 下，
// 每次起子进程前复核；非隔离直接 REFUSE exit 2。
//
// 用法：node iso-check.mjs --wt=<me3 worktree>
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const args = Object.fromEntries(
  process.argv.slice(2).map((item) => {
    const i = item.indexOf('=')
    return i < 0 ? [item.replace(/^--/, ''), '1'] : [item.slice(2, i), item.slice(i + 1)]
  }),
)
const WT = args.wt
if (!WT) {
  console.error('用法：node iso-check.mjs --wt=<me3 worktree>')
  process.exit(2)
}

const PORT = 13227
const ROOT = '/home/xirizhi/work/tmp/2026-12-23/chk-me3'
const ISO_ROOT = path.join(ROOT, 'iso')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const ISO_DATA = path.join(ISO_ROOT, 'horon-data')
const ISO_RUNTIME = path.join(ISO_ROOT, 'runtime-src')
const STAGE = path.join(ISO_ROOT, 'stage', 'harness-root')
const STAGE_HARNESS = path.join(STAGE, 'packages', 'dsh-harness')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const CONSOLE_API = `http://127.0.0.1:${PORT}/dsh-horon/api`

process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME

function refuse(where, message) {
  console.error(`REFUSE ${where}: ${message}`)
  process.exit(2)
}
function requireIsolated(where) {
  if (process.env.DSH_HOME !== ISO_HOME) refuse(where, `DSH_HOME 不是隔离目录（${process.env.DSH_HOME ?? '<未设>'}）`)
  if (process.env.HOME !== ISO_USER_HOME) refuse(where, `HOME 不是隔离目录（${process.env.HOME ?? '<未设>'}）`)
  if (!ISO_HOME.startsWith(ISO_ROOT + path.sep) || !ISO_USER_HOME.startsWith(ISO_ROOT + path.sep)) {
    refuse(where, `隔离目录不在 ${ISO_ROOT} 下（${ISO_HOME} / ${ISO_USER_HOME}）`)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify([process.env.DSH_HOME, process.env.HOME]))'], {
    env: process.env,
    encoding: 'utf8',
  })
  const seen = JSON.parse(probe.stdout ?? '[]')
  if (seen[0] !== ISO_HOME || seen[1] !== ISO_USER_HOME) {
    refuse(where, `子进程拿到的 DSH_HOME/HOME 不是隔离目录（${JSON.stringify(seen)}）`)
  }
}
requireIsolated('startup')

let pass = 0
let fail = 0
const failures = []
function check(label, condition, detail = '') {
  if (condition) {
    pass += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    fail += 1
    failures.push(label)
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
function note(label, detail = '') {
  console.log(`    .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n== ${title}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const run = (cmd, cmdArgs, { env = {}, cwd = ROOT, timeout = 300_000, label = cmd } = {}) => {
  requireIsolated(label)
  const result = spawnSync(cmd, cmdArgs, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw new Error(`${label} 失败：${result.error.message}`)
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trimEnd().split('\n').slice(-30).join('\n')
    throw new Error(`${label} 退出码 ${result.status}\n${tail}`)
  }
  return result
}
const portListening = () =>
  (spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? '').split('\n').some((line) => line.includes(`:${PORT} `))

// ── 0. 隔离目录与桩运行时 ─────────────────────────────────────────────────
section('0. 隔离 home / 桩运行时 / 端口')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
for (const dir of [ISO_HOME, ISO_USER_HOME, ISO_DATA]) fs.mkdirSync(dir, { recursive: true })
if (portListening()) refuse('0', `端口 ${PORT} 已被占用（先 ss -ltnp | grep ${PORT} 看清是谁）`)
const python = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0)
if (python === undefined) throw new Error('需要 python3 才能跑本地运行时桩')
check('隔离 DSH_HOME / HOME 在 chk-me3/iso 下且子进程复核一致', true, `DSH_HOME=${ISO_HOME} HOME=${ISO_USER_HOME}`)
const { makeRuntimeSource } = await import(`file://${path.join(WT, 'modules/memory/test/support.mjs')}`)
const runtimeSource = await makeRuntimeSource()
fs.cpSync(runtimeSource, ISO_RUNTIME, { recursive: true })
check('Python 桩运行时已就位（backend/web_api.py + db.py）', fs.existsSync(path.join(ISO_RUNTIME, 'backend', 'web_api.py')))

// ── 1. 在隔离 stage 构建 dsh-harness（工作树只读）──────────────────────────
section('1. 隔离 stage 构建 dsh-harness（从工作树拷，工作树不写）')
for (const dir of ['modules', 'libs', path.join('tools', 'harness-manifest')]) {
  fs.cpSync(path.join(WT, dir), path.join(STAGE, dir), { recursive: true })
}
for (const file of ['tsconfig.base.json', 'tsconfig.harness.json']) {
  fs.copyFileSync(path.join(WT, file), path.join(STAGE, file))
}
fs.mkdirSync(path.join(STAGE, 'packages'), { recursive: true })
fs.cpSync(path.join(WT, 'packages', 'dsh-harness'), STAGE_HARNESS, { recursive: true })
for (const dir of ['node_modules', 'lib', 'dist', 'test-results']) fs.rmSync(path.join(STAGE_HARNESS, dir), { recursive: true, force: true })
fs.symlinkSync(path.join(WT, 'node_modules'), path.join(STAGE, 'node_modules'), 'dir')
run(process.execPath, [path.join(STAGE, 'tools', 'harness-manifest', 'build.mjs')], {
  cwd: STAGE,
  env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  label: '构建 stage',
})
const stageDist = fs.readdirSync(path.join(STAGE_HARNESS, 'dist')).filter((n) => n.endsWith('.js')).sort()
check('stage 产物含两页块', stageDist.includes('client.ReviewPage.js') && stageDist.includes('client.DissectionPage.js'), stageDist.join(','))
const stageEntry = fs.readFileSync(path.join(STAGE_HARNESS, 'dist', 'client.js'), 'utf8')
check('client.js 对两块都是 require.async', stageEntry.includes('require.async("./client.ReviewPage.js")') && stageEntry.includes('require.async("./client.DissectionPage.js")'))

// ── 2. 只装 dsh-harness + 行配置（隔离 dataDir / 桩 root）──────────────────
section('2. 只装 dsh-harness；harness-memory 行指到隔离数据目录')
fs.mkdirSync(path.join(ISO_HOME, 'profiles', 'web'), { recursive: true })
const patchPath = path.join(ISO_HOME, 'profiles', 'web', 'cordis.patch.yml')
fs.writeFileSync(patchPath, [
  '# ME3 检查轮：memory 宿主行配置（隔离数据目录 + Python 桩运行时）',
  '- id: harness-memory',
  '  name: dsh-harness/memory',
  '  config:',
  `    dataDir: ${ISO_DATA}`,
  `    root: ${ISO_RUNTIME}`,
  `    python: ${python}`,
  '    hooks: true',
  '    skills: true',
  '    project: true',
  '',
].join('\n'))
run(process.execPath, [DSH_BIN, 'plugin', '--profile', 'web', 'add', STAGE_HARNESS], {
  env: { DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  label: 'plugin add dsh-harness',
})
const profile = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
const deps = Object.keys(profile.dependencies ?? {})
check('profile 依赖只有 dsh-harness（没有旧包 dsh-horon）', deps.includes('dsh-harness') && !deps.includes('dsh-horon'), JSON.stringify(deps))
check('profile patch 钉在隔离数据目录', fs.readFileSync(patchPath, 'utf8').includes(`dataDir: ${ISO_DATA}`))
check('horon.db 启动前不存在（空库场景）', !fs.existsSync(path.join(ISO_DATA, 'horon.db')))

// ── 3. 起隔离 DSH ─────────────────────────────────────────────────────────
section('3. 起隔离 DSH（端口 13227）')
const bootLog = []
const server = spawn(
  process.execPath,
  [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
  { cwd: STAGE, env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
)
server.stdout.on('data', (chunk) => bootLog.push(String(chunk)))
server.stderr.on('data', (chunk) => bootLog.push(String(chunk)))
let tokenUrl = null
{
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const match = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(bootLog.join(''))
    if (match) {
      tokenUrl = match[1]
      break
    }
    if (server.exitCode !== null) throw new Error(`DSH 提前退出（${server.exitCode}）\n${bootLog.join('').slice(-2000)}`)
    await sleep(150)
  }
}
check('DSH 打印带令牌的地址', typeof tokenUrl === 'string')
if (tokenUrl === null) {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
  process.exit(1)
}
const token = new URL(tokenUrl).searchParams.get('token') ?? ''
let browser = null
let stopError = null
try {
  const environ = fs.readFileSync(`/proc/${server.pid}/environ`, 'utf8').split('\0')
  const envOf = (name) => environ.find((e) => e.startsWith(`${name}=`))?.slice(name.length + 1) ?? null
  check('DSH 进程自己的 DSH_HOME 是隔离目录', envOf('DSH_HOME') === ISO_HOME, String(envOf('DSH_HOME')))
  check('DSH 进程自己的 HOME 是隔离目录', envOf('HOME') === ISO_USER_HOME, String(envOf('HOME')))
  const cookieRes = await fetch(tokenUrl, { redirect: 'manual' })
  const cookie = (typeof cookieRes.headers.getSetCookie === 'function' ? cookieRes.headers.getSetCookie() : [])
    .map((item) => item.split(';')[0])
    .join('; ')
  check('令牌换到浏览器会话 cookie', cookie.length > 0)

  const call = async (pathname, options = {}) => {
    const response = await fetch(`${CONSOLE_API}${pathname}`, {
      method: options.method ?? 'GET',
      headers: cookie ? { cookie } : {},
    })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: response.status, text, json }
  }

  section('A. 装配：只装 harness；memory 行 ACTIVE')
  const registryRes = await fetch(`http://127.0.0.1:${PORT}/api/harness/registry`, { headers: cookie ? { cookie } : {} })
  const registry = JSON.parse(await registryRes.text())
  const row = (registry.rows ?? []).find((item) => item.id === 'harness-memory')
  check('注册表行 harness-memory 是 ACTIVE', row?.name === 'dsh-harness/memory' && row?.fiberState === 'ACTIVE' && row?.active === true, JSON.stringify(row))
  check('memory 在 activeModules 里', (registry.activeModules ?? []).includes('memory'), JSON.stringify(registry.activeModules))

  section('B. 空库：/dsh-horon/api/* 与旧控制台一致（404 记忆库文件不存在。）')
  const prepare = await fetch(`http://127.0.0.1:${PORT}/dsh-horon/_dsh/prepare`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: '{}',
  })
  check('POST /dsh-horon/_dsh/prepare 200（桩运行时就绪）', prepare.status === 200, `status=${prepare.status}`)
  check('horon.db 仍未创建', !fs.existsSync(path.join(ISO_DATA, 'horon.db')))
  const emptyReviews = await call('/reviews')
  check('空库 GET /api/reviews → 404 detail=记忆库文件不存在。', emptyReviews.status === 404 && emptyReviews.json?.detail === '记忆库文件不存在。', JSON.stringify(emptyReviews.json))
  const emptySessions = await call('/sessions')
  check('空库 GET /api/sessions → 404 detail=记忆库文件不存在。', emptySessions.status === 404 && emptySessions.json?.detail === '记忆库文件不存在。', JSON.stringify(emptySessions.json))
  const badRoute = await call('/nope')
  check('未知旧控制台接口 GET /api/nope → 404 not found', badRoute.status === 404 && badRoute.json?.detail === 'not found', JSON.stringify(badRoute.json))

  section('C. 浏览器：标签顺序 / 按需块 / 空库降级 / 补库后交互 / 控制台干净')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const pageErrors = []
  const consoleErrors = []
  const badResponses = []
  const requests = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    consoleErrors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) {
      const url = new URL(response.url())
      badResponses.push(`${response.status()} ${url.pathname}${url.search}`)
    }
  })
  page.on('request', (request) => requests.push(request.url()))
  const chunkRequests = () =>
    requests.map((url) => new URL(url).pathname).filter((p) => /client\.[A-Za-z0-9._-]+\.js$/.test(p))

  await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
  const collectionRow = page.locator('[data-dsh-leftpanel-collection]')
  await collectionRow.waitFor({ state: 'visible', timeout: 20000 })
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
  await collectionRow.hover({ timeout: 10000 })
  await page.waitForTimeout(300)
  if ((await page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)) !== true) {
    await collectionRow.click({ timeout: 10000 })
    await page.waitForTimeout(300)
  }
  if ((await page.locator('.lp-fly-item[data-id="cockpit"]').count()) > 0) {
    await page.locator('.lp-fly-item[data-id="cockpit"]').first().click({ timeout: 10000 })
  } else {
    await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10000 })
  }
  await page.waitForSelector('.dwc-root', { timeout: 20000 })
  await page.waitForTimeout(1200)

  const tabs = await page.locator('.dwc-tab').allTextContents()
  const expectedTabs = ['设计系统', '架构建模', 'Horon 记忆', 'Horon 图谱', 'Horon 配置', 'Horon 维护', '审核', '解剖', '技能', '技能预设', '插件更新']
  check('只装 dsh-harness 时 11 个标签顺序正确（审核 31 / 解剖 32 在维护 30 后、技能 35 前）', JSON.stringify(tabs) === JSON.stringify(expectedTabs), JSON.stringify(tabs))
  note('12 页基线里的「凭证库」来自旧包 dsh-credentials-vaultwarden（CR2 才进模块）；只装 dsh-harness 时没有这一页', 'K13 装两个包才凑满 12 页')
  check('首屏只加载设计系统块（两页块尚未请求）',
    chunkRequests().some((p) => p.includes('client.DesignSystemPage.js')) && !chunkRequests().some((p) => /client\.(ReviewPage|DissectionPage)\.js/.test(p)),
    JSON.stringify(chunkRequests()))

  const clickTab = async (label) => {
    const tab = page.locator('.dwc-tab').filter({ hasText: new RegExp(`^${label}$`) })
    await tab.first().click()
    await page.waitForTimeout(500)
  }

  await clickTab('审核')
  const reviewRoot = page.locator('.dshhw-page:has(h3:text-is("审核"))')
  await reviewRoot.waitFor({ state: 'visible', timeout: 15000 })
  await reviewRoot.getByText('读取失败：记忆库文件不存在。').waitFor({ timeout: 15000 })
  check('审核页渲染（K13 选择器命中）并显示空库降级「读取失败：记忆库文件不存在。」', true)
  check('点审核页后请求了 client.ReviewPage.js', chunkRequests().some((p) => p.includes('client.ReviewPage.js')))
  check('点审核页时还没请求 client.DissectionPage.js', !chunkRequests().some((p) => p.includes('client.DissectionPage.js')))

  await clickTab('解剖')
  const dissRoot = page.locator('.dshhw-page:has(h3:text-is("解剖"))')
  await dissRoot.waitFor({ state: 'visible', timeout: 15000 })
  await dissRoot.getByText('读取会话列表失败：记忆库文件不存在。').waitFor({ timeout: 15000 })
  const sessionValue = await dissRoot.locator('.dshhw-dissection-filters select').inputValue()
  check('解剖页会话列表失败退回「离线（devonly）」', sessionValue === 'devonly', sessionValue)
  await dissRoot.locator('.dshhw-dissection-filters input[type="search"]').fill('alpha')
  await page.waitForTimeout(450)
  await dissRoot.getByText('搜索失败：记忆库文件不存在。').waitFor({ timeout: 15000 })
  check('空库搜索显示「搜索失败：记忆库文件不存在。」', true)
  await dissRoot.locator('.dshhw-dissection-filters input[type="text"]').fill('1')
  await dissRoot.locator('.dshhw-dissection-filters button').filter({ hasText: '解剖' }).click()
  await dissRoot.getByText('读取失败：记忆库文件不存在。').waitFor({ timeout: 15000 })
  check('空库按 ID 解剖显示「读取失败：记忆库文件不存在。」', true)
  check('点解剖页后请求了 client.DissectionPage.js', chunkRequests().some((p) => p.includes('client.DissectionPage.js')))
  check('空库 4 条 404 都是 /dsh-horon/api/* 的预期响应',
    JSON.stringify(badResponses) === JSON.stringify([
      '404 /dsh-horon/api/reviews',
      '404 /dsh-horon/api/sessions',
      '404 /dsh-horon/api/concepts/search?q=alpha',
      '404 /dsh-horon/api/neighborhood/1?session_id=devonly',
    ]),
    JSON.stringify(badResponses))
  check('未捕获异常 0', pageErrors.length === 0, JSON.stringify(pageErrors))
  check('console error 只有空库 4 条 404 资源日志', consoleErrors.length === 4 && consoleErrors.every((text) => /Failed to load resource/.test(text)), JSON.stringify(consoleErrors))

  // 补一个非空 horon.db（桩 HoronDB 不读内容，只要求文件存在且 size>0）。
  fs.writeFileSync(path.join(ISO_DATA, 'horon.db'), 'stub-db')
  await clickTab('技能')
  await clickTab('审核')
  const reviewAfter = page.locator('.dshhw-page:has(h3:text-is("审核"))')
  await reviewAfter.getByText('待审修改（1）').waitFor({ timeout: 15000 })
  const reviewText = await reviewAfter.innerText()
  check('补库后审核页列出待审快照（#1 / 待审修改（1））', reviewText.includes('#1') && reviewText.includes('待审修改（1）'), reviewText.replace(/\n/g, ' | '))
  await reviewAfter.locator('.dshhw-review-item button').filter({ hasText: '同意' }).click()
  await reviewAfter.locator('.dshhw-review-note--ok').waitFor({ timeout: 15000 })
  check('点「同意」→ 备注「已完成」（桩 approve 无 message）', (await reviewAfter.locator('.dshhw-review-note--ok').innerText()) === '已完成')
  check('同意请求是 POST /dsh-horon/api/reviews/1/approve',
    requests.some((url) => url.includes('/dsh-horon/api/reviews/1/approve')) &&
      badResponses.every((entry) => !entry.includes('reviews/1/approve')))
  await reviewAfter.locator('.dshhw-actions button').filter({ hasText: '审计' }).click()
  await reviewAfter.locator('.dshhw-pre').waitFor({ timeout: 15000 })
  check('点「审计」→ POST /dsh-horon/api/audit 200，report 显示在页面上', (await reviewAfter.locator('.dshhw-pre').innerText()) === 'ok')

  await clickTab('解剖')
  const dissAfter = page.locator('.dshhw-page:has(h3:text-is("解剖"))')
  await dissAfter.locator('.dshhw-dissection-filters select').waitFor({ timeout: 15000 })
  check('补库后会话下拉选中 session-stub', (await dissAfter.locator('.dshhw-dissection-filters select').inputValue()) === 'session-stub')
  await dissAfter.locator('.dshhw-dissection-filters input[type="search"]').fill('alpha')
  await dissAfter.locator('.dshhw-search-item').first().waitFor({ timeout: 15000 })
  check('搜索「alpha」→ 搜索结果出现', (await dissAfter.locator('.dshhw-search-item').count()) >= 1)
  await dissAfter.locator('.dshhw-search-item').first().click()
  await dissAfter.locator('.dshhw-concept-title').waitFor({ timeout: 15000 })
  check('点搜索结果 → 详情标题 #1（桩 focal 无 name）', (await dissAfter.locator('.dshhw-concept-title').innerText()) === '#1')
  check('neighborhood 请求带 session_id=session-stub', requests.some((url) => url.includes('/dsh-horon/api/neighborhood/1?session_id=session-stub')))
  const detailText = await dissAfter.innerText()
  check('详情显示关系占位与体积 0 B', detailText.includes('这个节点还没有电路邻居或阅读路径。') && detailText.includes('0 B'), detailText.replace(/\n/g, ' | '))
  await dissAfter.locator('.dshhw-dissection-filters input[type="text"]').fill('2')
  await dissAfter.locator('.dshhw-dissection-filters button').filter({ hasText: '解剖' }).click()
  await page.waitForTimeout(500)
  check('按 ID 解剖「2」→ 标题 #2', (await dissAfter.locator('.dshhw-concept-title').innerText()) === '#2')
  await dissAfter.locator('.dshhw-concept-head button').filter({ hasText: '← 图谱' }).click()
  await page.waitForTimeout(300)
  check('「← 图谱」回到选择态（提示文案回来）', (await dissAfter.innerText()).includes('搜索并选择概念，或输入概念 ID 后点「解剖」。'))
  check('补库后没有新增 >=400 响应（仍只有空库 4 条 404）', badResponses.length === 4, JSON.stringify(badResponses))
  check('补库后未捕获异常仍为 0', pageErrors.length === 0, JSON.stringify(pageErrors))
  check('补库后 console error 仍只有空库 4 条资源日志', consoleErrors.length === 4, `${consoleErrors.length}`)

  section('F. 数据落点与收尾')
  check('horon.db 落在隔离 dataDir', fs.existsSync(path.join(ISO_DATA, 'horon.db')))
  check('隔离 HOME 下没有 ~/.horon（默认家目录没被写）', !fs.existsSync(path.join(ISO_USER_HOME, '.horon')))
  check('隔离 DSH_HOME 下没有 .horon', !fs.existsSync(path.join(ISO_HOME, '.horon')))
} catch (error) {
  fail += 1
  failures.push('iso-check 异常')
  console.log(`  FAIL iso-check 异常 —— ${error?.message ?? error}`)
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  try { process.kill(-server.pid, 'SIGTERM') } catch { try { server.kill('SIGTERM') } catch {} }
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) await sleep(150)
  if (server.exitCode === null && server.signalCode === null) {
    try { process.kill(-server.pid, 'SIGKILL') } catch {}
    await sleep(500)
  }
  let busy = true
  for (let i = 0; i < 50; i += 1) {
    busy = portListening()
    if (!busy) break
    await sleep(150)
  }
  check(`端口 ${PORT} 已释放（ss -ltn 无 ${PORT}）`, !busy)
  check('DSH 进程已退出', server.exitCode !== null || server.signalCode !== null, `exit=${server.exitCode} signal=${server.signalCode}`)
}

console.log(`\niso-check: ${pass} PASS / ${fail} FAIL`)
if (fail > 0) {
  console.log('FAILED:', JSON.stringify(failures))
  process.exit(1)
}
