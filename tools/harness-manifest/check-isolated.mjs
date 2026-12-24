#!/usr/bin/env node
// 隔离 DSH 装配验证（K6 验收 3、4；现役装配 = 只装 packages/dsh-harness）：
//   - 把 packages/dsh-harness 这一份装配包 link 进隔离 profile，起隔离 DSH（默认 13189）；
//   - 八个行（根行 + archify / context / credentials / distribution / memory / shell / leftpanel）都加载，
//     注册表路由可用；shell 行匿名信息路由 200；memory 行状态路由 /dsh-horon/_dsh/status 在认证栅栏后
//     （匿名 401，带会话 cookie 200）；期望行从模块清单推导，不写死；
//   - 启动日志干净：不得出现 `did not activate`（有行没激活）或 `has been registered`（同服务名被
//     注册两次——典型是内置 credentials 行没被停用）；内置 `credentials` 行在 --dump-config 里
//     `disabled: true`，凭证门面行 `harness-credentials` ACTIVE（由模块清单 `disableRows` 生成）；
//   - 引导图里 dsh-harness 只有一个浏览器模块；驾驶舱 12 个页面按 order **逐个打开**（设计系统、架构建模、
//     六页 Horon：Horon 记忆 / 图谱 / 配置 / 维护 / 审核 / 解剖、凭证库、技能 / 技能预设、插件更新）：
//     每页断言 `data-harness-page` 标记唯一、K13 页面目录选择器命中、文本含标签、该页按需块请求到、
//     本页新增的未捕获异常 / 意外 ≥400 为 0（H1 起运行时真准备好，允许失败白名单为空）；
//   - 默认装配下点开「凭证库」页：显示正确的「Vaultwarden 后端未启用」口径（不再有旧的 `unconfiguredHint`）、
//     `/api/credentials-vaultwarden/state` 是 `backend: 'local'` / `state: 'unconfigured'` / `writable: false`、
//     匿名 401、0 console error —— 默认 local 后端由本脚本覆盖；带 `backend: vaultwarden` 用户层补丁的
//     凭证库页由 K13（`packages/dsh-harness/tests/pages/`）覆盖；
//   - 用户层补丁关掉 harness-shell 行：设计系统页消失、六页 Horon 与其它模块页照常，根行与 memory 行照常；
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
// 两种安装形态（同一套断言，R1 新增 tarball 模式）：
//   - 默认：`plugin add <仓库里的 packages/dsh-harness 目录>`（源码 link，开发态）；
//   - `HARNESS_CHECK_TARBALL=<tarball>`：`plugin add <tarball>`（发布态 npm 布局；跳过现构建，
//     额外核对安装后的版本 / 模块资产齐全 / `/health.version` / `/api/plugin-updater/state` 的
//     installedVersion。两种形态都写一份最小用户层补丁把 updater 的 apiBase 钉到本地关闭端口
//     （12 页含「插件更新」页，打开即查 Releases；不连真 GitHub）。
//
// 旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三包在 SH5 已删除，`dsh-context-domains` /
// `dsh-archify-projects` / `dsh-plugin-updater` 在 OLD3 删除，`dsh-credentials-vaultwarden` 在 CR2 删除，
// 最后一个旧包 `dsh-horon` 在 ME4 删除：驾驶舱、左侧面板、「设计系统」陈列页在 `modules/shell` + `libs/ui`，
// 凭证宿主与「凭证库」页在 `modules/credentials`，Horon 宿主与六页在 `modules/memory`，都由 `dsh-harness`
// 装配，所以这里只装一个包。
// 期望的行 / 页面 / 标签 / 块名从 `modules/*/module.json`（`loadManifestsStrict`）与 K13 页面目录
// （`packages/dsh-harness/tests/pages/page-catalog.mjs`）推导：清单改了这里自动跟上，不写死任何占位页。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { loadManifestsStrict } from './lib.mjs'
import { listAssetFiles } from './assets.mjs'
import { prepareHoronRuntime, runtimeEnv, seedDatabase } from '../../packages/dsh-harness/tests/pages/horon-runtime.mjs'
import { PAGE_CATALOG } from '../../packages/dsh-harness/tests/pages/page-catalog.mjs'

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
const ISO_USER_HOME = path.join(ISO_ROOT, 'user-home')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(ROOT, 'packages', 'dsh-harness')
/** 发布态 tarball 路径（`HARNESS_CHECK_TARBALL`）；空 = 默认源码目录安装。 */
const TARBALL = (process.env.HARNESS_CHECK_TARBALL ?? '').trim()
const TARBALL_MODE = TARBALL !== ''
const TARBALL_PATH = TARBALL_MODE ? path.resolve(TARBALL) : ''
const HARNESS_VERSION = JSON.parse(fs.readFileSync(path.join(HARNESS_DIR, 'package.json'), 'utf8')).version
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const PROFILE_DIR = path.join(ISO_HOME, 'profiles', 'web')
const PROFILE_PATCH = path.join(PROFILE_DIR, 'cordis.patch.yml')

/** K13 页面目录：页面根元素选择器（驾驶舱里点开标签后必须唯一可见）。 */
const CATALOG = new Map(PAGE_CATALOG.map((page) => [page.key, page.selector]))
/**
 * 排序次键用 `key`（ASCII 标识）而不是 `label`：`label` 随 locale / 文案表变，
 * 同 `order` 的两页（凭证库与 Horon 维护都是 30）在 C.UTF-8 与 zh_CN 下会排出不同次序，
 * 而驾驶舱 `modules/shell/src/client/cockpit/pages.ts` 的 `comparePages` 就是 order → key。
 * 这里与它同口径（N1 检查指出按 label 排序在 C locale 下会假红）。
 */
function compareKey(a, b) {
  if (a === b) return 0
  return a < b ? -1 : 1
}
/** 模块清单（单一真源）：期望的行 / 页面 / 标签 / 块名全部从它推导。 */
const MANIFESTS = loadManifestsStrict(ROOT)
const ALL_PAGES = MANIFESTS.flatMap((module) =>
  module.pages.map((page) => ({
    moduleId: module.id,
    key: page.key,
    label: page.label,
    order: page.order ?? 0,
    chunk: `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`,
    selector: CATALOG.get(page.key) ?? null,
    marker: `${module.id}:${page.key}`,
  })),
).sort((a, b) => a.order - b.order || compareKey(a.key, b.key))
const EXPECTED_TABS = ALL_PAGES.map((page) => page.label)
const EXPECTED_ACTIVE_MODULES = MANIFESTS.map((module) => module.id)
const EXPECTED_ROWS = [
  'dsh-harness',
  ...MANIFESTS.flatMap((module) => module.hostRows.map((row) => `dsh-harness/${row.subpath}`)),
]
const HORON_PAGES = ALL_PAGES.filter((page) => page.moduleId === 'memory')

// ── 隔离检查（无条件 export + 子进程核对） ────────────────────────────────────
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME // /status 会读 ~/.horon/...：HOME 也钉住，绝不碰真实家目录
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
    env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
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
      { cwd: ROOT, env: { ...process.env, ...runtimeEnv(), DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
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
  const badResponses = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('request', (request) => requests.push(request.url()))
  page.on('response', (response) => {
    if (response.status() < 400) return
    badResponses.push({
      status: response.status(),
      path: response.url().replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''),
    }) })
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
  return { page, errors, requests, badResponses }
}

function harnessRequests(requests) {
  return requests
    .map((url) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
    .filter((pathname) => pathname.includes('dsh-harness'))
}

const pageChunkRequests = (requests) =>
  harnessRequests(requests).filter((pathname) => /\/plugins\/dsh-harness\/client\.[A-Za-z0-9_-]+\.js/.test(pathname))

/**
 * 允许失败的请求：**空**（与 K13 的 `DEFAULT_ALLOWED_FAILURES` 同口径）。
 * H1 起运行时源码与手册随包，脚本会真的把运行时准备好，六页 Horon 的请求都该 200；任何 ≥400 响应
 * 或未捕获异常都算失败。
 */
const ALLOWED_FAILURES = []
const isAllowedFailure = () => false
const isAllowedConsoleError = () => false

let browser = null
try {
  // 0. 预检
  section('0. 预检')
  requireIsolatedHome('preflight')
  console.log(`   隔离根：${ISO_ROOT}（端口 ${PORT}）`)
  check('DSH 0.3.0-rc.1 的 bin.js 存在', fs.existsSync(DSH_BIN), DSH_BIN)
  check('dsh-harness 包存在且有 package.json', fs.existsSync(path.join(HARNESS_DIR, 'package.json')))
  if (!TARBALL_MODE) {
    check(
      'Horon 运行时源码已组装（modules/memory/horon-src/frontend/cli.py）',
      fs.existsSync(path.join(ROOT, 'modules', 'memory', 'horon-src', 'frontend', 'cli.py')),
      '干净 checkout 先跑：node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>',
    )
  }
  if (TARBALL_MODE) {
    check(`安装源 tarball 存在：${TARBALL_PATH}`, fs.existsSync(TARBALL_PATH), `HARNESS_CHECK_TARBALL=${TARBALL}`)
    check('tarball 模式跳过现构建（验的就是 tarball 里的产物）', true, `版本 ${HARNESS_VERSION}`)
  }
  check(`端口 ${PORT} 空闲`, !portListening())
  if (portListening()) throw new Error(`端口 ${PORT} 已被别的进程占用，拒绝继续`)
  check('模块清单里 memory 是六页（Horon 记忆 / 图谱 / 配置 / 维护 / 审核 / 解剖）', HORON_PAGES.length === 6 && HORON_PAGES.every((page) => page.chunk !== 'client.MemoryPage.js'), JSON.stringify(HORON_PAGES.map((page) => page.chunk)))
  check('每个模块页面在 K13 页面目录里都有根选择器', ALL_PAGES.every((page) => page.selector !== null), JSON.stringify(ALL_PAGES.filter((page) => page.selector === null).map((page) => page.key)))

  // 0b. 现构建一份 dsh-harness（lib/ 与 dist/ 是 .gitignore 产物）；tarball 模式不现构建。
  if (!TARBALL_MODE) {
    const build = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'harness-manifest', 'build.mjs')], {
      cwd: ROOT,
      env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 32 * 1024 * 1024,
    })
    const buildTail = `${build.stdout ?? ''}${build.stderr ?? ''}`.trim().split('\n').slice(-3).join('\n')
    check('构建 dsh-harness（tools/harness-manifest/build.mjs）退出码 0', build.status === 0, buildTail)
    for (const file of ['lib/index.js', 'dist/client.js']) {
      check(`构建产物存在：packages/dsh-harness/${file}`, fs.existsSync(path.join(HARNESS_DIR, file)))
    }
  }

  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
  fs.mkdirSync(ISO_HOME, { recursive: true })
  fs.mkdirSync(ISO_USER_HOME, { recursive: true })
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  console.log(`   隔离 DSH_HOME：${ISO_HOME}`)

  // 1. 装包 + dump-config
  section('1. 装进隔离 profile（只装 dsh-harness；外壳三旧包 SH5 已删）')
  const installSource = TARBALL_MODE ? TARBALL_PATH : HARNESS_DIR
  const addHarness = runDsh(['plugin', '--profile', 'web', 'add', installSource])
  check(
    TARBALL_MODE ? 'plugin add <tarball> 退出码 0' : 'plugin add dsh-harness 退出码 0',
    addHarness.status === 0,
    `exit=${addHarness.status}`,
  )
  console.log(addHarness.stdout.trim().split('\n').slice(-6).map((line) => `    ${line}`).join('\n'))
  const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
  check(
    'profile bundles 含 dsh-harness',
    (profilePkg.dsh?.profile?.bundles ?? []).includes('dsh-harness'),
    JSON.stringify(profilePkg.dsh?.profile?.bundles),
  )
  if (TARBALL_MODE) {
    const profileDep = String(profilePkg.dependencies?.['dsh-harness'] ?? '')
    check('profile 依赖指向 tarball（不是仓库目录）', profileDep.includes('.tgz'), profileDep)
    const installedDir = path.join(PROFILE_DIR, 'node_modules', 'dsh-harness')
    const installedPkgPath = path.join(installedDir, 'package.json')
    check('tarball 解进 profile 的 node_modules/dsh-harness', fs.existsSync(installedPkgPath), installedDir)
    if (fs.existsSync(installedPkgPath)) {
      const installedPkg = JSON.parse(fs.readFileSync(installedPkgPath, 'utf8'))
      check(
        `安装后的 dsh-harness 版本 = ${HARNESS_VERSION}`,
        installedPkg.version === HARNESS_VERSION,
        `installed=${String(installedPkg.version)}`,
      )
      check('安装包里没有仓库源码树（modules/ 不在 tarball）', !fs.existsSync(path.join(installedDir, 'modules')))
      const assetFiles = listAssetFiles(ROOT)
      const missingAssets = assetFiles
        .map((file) => `lib/modules/${file.moduleId}/assets/${file.rel}`)
        .filter((rel) => !fs.existsSync(path.join(installedDir, ...rel.split('/'))))
      check(
        `安装包内 ${assetFiles.length} 个模块资产齐全`,
        missingAssets.length === 0,
        missingAssets.length === 0 ? '' : JSON.stringify(missingAssets.slice(0, 6)),
      )
    }
  }

  const dump = runDsh(['--profile', 'web', '--dump-config'])
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'dump-config.txt'), dump.stdout)
  check('--dump-config 退出码 0', dump.status === 0, `exit=${dump.status}`)
  const rowLines = dump.stdout
    .split('\n')
    .filter((line) => /^  name: dsh-harness(\/|$)/.test(line))
    .map((line) => line.replace(/^  name: /, '').trim())
  console.log(`    --dump-config 里的 dsh-harness 行：${JSON.stringify(rowLines)}`)
  // 所有行：根行 + 各模块宿主行（顺序与生成的 cordis.patch.yml 一致：模块按目录名排）。
  check(
    `${EXPECTED_ROWS.length} 个行都在，行名统一为 包名 / 包名+子路径`,
    JSON.stringify(rowLines) === JSON.stringify(EXPECTED_ROWS),
    JSON.stringify(rowLines),
  )
  // 内置 credentials 行必须被 bundle 补丁（模块清单 disableRows）停用：否则它和常开门面行抢同一个
  // `credentials` 服务名，DSH 启动时报 `service "credentials" has been registered` 并有一行不激活。
  const dumpLines = dump.stdout.split('\n')
  const credRowIndex = dumpLines.findIndex((line) => line.trim() === '- id: credentials')
  const credRowBlock = credRowIndex === -1 ? [] : dumpLines.slice(credRowIndex, credRowIndex + 5)
  check(
    '内置 credentials 行在 --dump-config 里 disabled: true（模块清单 disableRows 生效）',
    credRowBlock.some((line) => line.trim() === "name: '@deepseek-ai/dsh-credentials-local'") &&
      credRowBlock.some((line) => line.trim() === 'disabled: true'),
    JSON.stringify(credRowBlock),
  )
  console.log('    --dump-config 相关片段：')
  const lines = dump.stdout.split('\n')
  const index = lines.findIndex((line) => line.trim() === '# == dsh-harness')
  for (const line of lines.slice(index, index + 16)) console.log(`      ${line}`)

  // 2. 起隔离 DSH（全开）
  section('2. 启动隔离 DSH（全开）')
  // 第 3 节会把 12 页逐个打开（含「插件更新」页，打开即查 Releases）。把 updater 的 apiBase 钉到本地
  // 一个没人听的端口：不连真 GitHub（隔离规矩）；状态仍从 pluginManager 的 bundle 行报出
  // installedVersion，查询失败只落在 state.errors / 页面提示里。两种安装形态都写这份最小用户层补丁。
  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  fs.writeFileSync(PROFILE_PATCH, '- id: harness-distribution\n  name: dsh-harness/distribution\n  config:\n    apiBase: http://127.0.0.1:9\n')
  const bootLogAllOn = path.join(EVIDENCE_DIR, 'boot-all-on.log')
  const { url } = await startServer(bootLogAllOn)
  console.log(`    ${url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
  const token = new URL(url).searchParams.get('token')
  check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
  await sleep(500)

  // 启动日志干净：默认装配（只装 dsh-harness；唯一用户层补丁是下面把 updater apiBase 钉到本地关闭端口）
  // 不能有行激活失败或服务名重复注册。
  // `does not inject`/`did not activate` 与 `has been registered` 是 CR1 检查在基线上实测到的两条症状。
  const bootLogText = fs.readFileSync(bootLogAllOn, 'utf8')
  check('启动日志没有 did not activate（所有行都激活）', !bootLogText.includes('did not activate'), bootLogText.split('\n').filter((line) => line.includes('did not activate')).join(' | '))
  check(
    '启动日志没有 has been registered（没有同服务名重复注册）',
    !bootLogText.includes('has been registered'),
    bootLogText.split('\n').filter((line) => line.includes('has been registered')).join(' | '),
  )

  const cookieRes = await fetch(url, { redirect: 'manual' })
  const cookie = (typeof cookieRes.headers.getSetCookie === 'function' ? cookieRes.headers.getSetCookie() : [])
    .map((item) => item.split(';')[0])
    .join('; ')
  const authedGet = async (pathname) => {
    const response = await fetch(`http://127.0.0.1:${PORT}${pathname}`, {
      headers: cookie === '' ? {} : { cookie },
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* 非 JSON */
    }
    return { status: response.status, text, json, headers: response.headers }
  }
  check('令牌换到浏览器会话 cookie', cookie.length > 0)

  // ── Horon 真实可用性（H1）：运行时源码随包 → 真的准备（uv + Python 3.12 + 依赖）→ 六页的请求都 200 ──
  const prepared = await prepareHoronRuntime(`http://127.0.0.1:${PORT}`, cookie, {
    log: (line) => console.log(line),
  })
  check(
    'Horon 本地运行时真的准备好（真实 uv + Python 3.12 + requirements.lock.txt）',
    prepared.ready === true,
    prepared.ready ? `${prepared.seconds}s` : String(prepared.error),
  )
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'horon-status.json'), JSON.stringify(prepared.status, null, 2))
  if (prepared.ready) {
    // 全新 profile 没有 horon.db（没有 agent 会话就不会有人建库）：按 `backend.db.create_database`
    // 建一个空库，让图谱 / 会话 / 审核接口拿到真数据而不是「database not found」。
    try {
      seedDatabase(prepared.status, { log: (line) => console.log(line) })
    } catch (error) {
      check('建空 Horon 库（backend.db.create_database）', false, error instanceof Error ? error.message : String(error))
    }
  }
  const horonPage = await authedGet('/dsh-horon/')
  check('GET /dsh-horon/ 404（旧静态控制台已删）', horonPage.status === 404, `status=${horonPage.status}`)
  const horonGraph = await authedGet('/dsh-horon/_dsh/graph')
  check('GET /dsh-horon/_dsh/graph 200（图谱页数据真出）', horonGraph.status === 200, `status=${horonGraph.status} ${horonGraph.text.slice(0, 160)}`)
  const horonManual = await authedGet('/dsh-horon/_dsh/maintenance/manual?name=horon-cli')
  check(
    'GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli 200（手册随包）',
    horonManual.status === 200 && String(horonManual.json?.path ?? '').endsWith('.agents/skills/horon-cli/SKILL.md'),
    `status=${horonManual.status} path=${String(horonManual.json?.path ?? '')}`,
  )
  const horonSessions = await authedGet('/dsh-horon/api/sessions')
  check('GET /dsh-horon/api/sessions 200（解剖页数据真出）', horonSessions.status === 200 && Array.isArray(horonSessions.json), `status=${horonSessions.status} ${horonSessions.text.slice(0, 160)}`)
  const horonReviews = await authedGet('/dsh-horon/api/reviews')
  check('GET /dsh-horon/api/reviews 200（审核页数据真出）', horonReviews.status === 200 && Array.isArray(horonReviews.json), `status=${horonReviews.status} ${horonReviews.text.slice(0, 160)}`)
  if (TARBALL_MODE) {
    const health = await authedGet('/context-domains/api/health')
    check(
      'GET /context-domains/api/health 带会话 cookie 200',
      health.status === 200,
      `status=${health.status}`,
    )
    check(
      `/health.version 报 ${HARNESS_VERSION}`,
      health.json?.value?.version === HARNESS_VERSION,
      JSON.stringify(health.json?.value ?? health.text.slice(0, 160)),
    )
    const updaterState = await authedGet('/api/plugin-updater/state')
    check(
      'GET /api/plugin-updater/state 带会话 cookie 200',
      updaterState.status === 200,
      `status=${updaterState.status}`,
    )
    const stateValue = updaterState.json?.value ?? {}
    const harnessState = (stateValue.packages ?? []).find((item) => item?.name === 'dsh-harness')
    check(
      `updater state 报 installed: true 且 installedVersion = ${HARNESS_VERSION}`,
      harnessState?.installed === true && harnessState?.installedVersion === HARNESS_VERSION,
      JSON.stringify(harnessState ?? null),
    )
    check(
      'updater 受管清单只有 dsh-harness 一条、repo 是 guicaiyue/dsh-plugins',
      (stateValue.packages ?? []).length === 1 && stateValue.repo === 'guicaiyue/dsh-plugins',
      JSON.stringify({ packages: (stateValue.packages ?? []).map((item) => item?.name), repo: stateValue.repo }),
    )
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'updater-state.json'), updaterState.text)
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'health.json'), health.text)
  }
  const registryAllOn = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-all-on.json'), registryAllOn.text)
  check('GET /api/harness/registry 200', registryAllOn.status === 200, `status=${registryAllOn.status}`)
  check('注册表响应带 no-store', registryAllOn.headers.get('cache-control') === 'no-store')
  check(
    `${EXPECTED_ROWS.length} 个行都 present 且 ACTIVE`,
    registryAllOn.json?.rows?.length === EXPECTED_ROWS.length && registryAllOn.json.rows.every((row) => row.present && row.active && row.fiberState === 'ACTIVE'),
    JSON.stringify(registryAllOn.json?.rows?.map((row) => `${row.name}:${row.fiberState}`)),
  )
  check(
    `activeModules = ${EXPECTED_ACTIVE_MODULES.join(', ')}`,
    JSON.stringify(registryAllOn.json?.activeModules) === JSON.stringify(EXPECTED_ACTIVE_MODULES),
    JSON.stringify(registryAllOn.json?.activeModules),
  )
  const shellInfo = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const leftPanel = await httpJson(`http://127.0.0.1:${PORT}/api/left-panel/state`)
  // memory 行在真实 cordis ctx 里走的是 `/dsh-horon/_dsh/*` 鉴权路由（匿名信息路由只留给 K6 的最小夹具）。
  const memoryStatusAnon = await httpJson(`http://127.0.0.1:${PORT}/dsh-horon/_dsh/status`)
  const memoryStatus = await authedGet('/dsh-horon/_dsh/status')
  check('shell 行匿名信息路由 200', shellInfo.status === 200 && shellInfo.json?.rowName === 'dsh-harness/shell', shellInfo.text)
  check(
    'memory 行状态路由在认证栅栏后面（匿名 401）',
    memoryStatusAnon.status === 401,
    `status=${memoryStatusAnon.status}`,
  )
  check(
    'memory 行状态路由带会话 cookie 200（且返回 local 状态）',
    memoryStatus.status === 200 && memoryStatus.json?.local !== undefined,
    memoryStatus.text.slice(0, 120),
  )
  check(
    'leftpanel 行的状态路由在认证栅栏后面（匿名 401）',
    leftPanel.status === 401,
    `status=${leftPanel.status}`,
  )

  // 2b. 诊断面（K5b）：匿名诊断路由只给脱敏摘要（模块名 + 检查项名与 ok），六个模块各登记了真自检，
  //     根行路由与模块路由（/dsh-horon/api/*、/context-domains/api/*）都落本地 span。
  section('2b. 诊断面：匿名 /api/harness/diagnostics 200 且只给脱敏摘要；六模块真自检；span 落 $DSH_HOME/harness-spans/')
  const diag = await httpJson(`http://127.0.0.1:${PORT}/api/harness/diagnostics`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'diagnostics-anon.json'), diag.text)
  const diagValue = diag.json?.value
  const diagModules = diagValue?.selfChecks?.modules ?? []
  const diagIds = diagModules.map((module) => module.id)
  check(
    'GET /api/harness/diagnostics 200（匿名，不带令牌）',
    diag.status === 200 && diag.json?.ok === true,
    `status=${diag.status} ${diag.text.slice(0, 160)}`,
  )
  check(
    '匿名摘要带生成时间与模块计数',
    typeof diagValue?.generatedAt === 'string' && Number.isFinite(Date.parse(diagValue.generatedAt)) && diagValue?.selfChecks?.moduleCount === diagModules.length,
    JSON.stringify({ generatedAt: diagValue?.generatedAt, moduleCount: diagValue?.selfChecks?.moduleCount }),
  )
  check(
    `诊断摘要含 ${EXPECTED_ACTIVE_MODULES.length} 个模块 + 内核/埋点自检`,
    EXPECTED_ACTIVE_MODULES.every((id) => diagIds.includes(id)) && diagIds.includes('kernel') && diagIds.includes('tracing'),
    JSON.stringify(diagIds),
  )
  check(
    '六个模块都是真自检（不是 skipped 占位）',
    EXPECTED_ACTIVE_MODULES.every((id) => {
      const module = diagModules.find((entry) => entry.id === id)
      return (
        module !== undefined &&
        Array.isArray(module.items) &&
        module.items.length > 0 &&
        module.items.every((item) => item.skipped !== true)
      )
    }),
    JSON.stringify(diagModules.map((module) => `${module.id}:${(module.items ?? []).map((item) => item.name).join(',')}`)),
  )
  check(
    '诊断摘要里每个检查项只有 name + ok（无 detail）',
    diagModules.every((module) =>
      (module.items ?? []).every(
        (item) => typeof item.name === 'string' && typeof item.ok === 'boolean' && !('detail' in item),
      ),
    ),
    JSON.stringify(diagModules[0]),
  )
  const diagLeaks = [ISO_HOME, ISO_ROOT, '/home/', 'DSH_HOME', 'node_modules', 'at Object.', 'Error:'].filter((needle) =>
    diag.text.includes(needle),
  )
  check('匿名诊断摘要不含绝对路径 / 环境变量 / 堆栈', diagLeaks.length === 0, JSON.stringify(diagLeaks))
  check(
    '匿名的 tracing / spans 段只给计数与文件名（无 absoluteFile、无 span 记录）',
    diagValue?.tracing !== undefined &&
      !('absoluteFile' in diagValue.tracing) &&
      !('spans' in diagValue.tracing) &&
      !Array.isArray(diagValue?.spans?.spans),
    JSON.stringify(Object.keys(diagValue?.tracing ?? {})),
  )
  // `/context-domains/api/*` 的 span：这里真实调一次 health（link 模式下前面没调过它），
  // 否则「模块路由有没有 span」这条断言在 link 模式里没有调用可依。
  const contextHealth = await authedGet('/context-domains/api/health')
  check(
    'GET /context-domains/api/health 带会话 cookie 200（给模块路由 span 造一次真实调用）',
    contextHealth.status === 200,
    `status=${contextHealth.status} ${contextHealth.text.slice(0, 120)}`,
  )
  // span 文件：导出器按 1s 批量刷盘，轮询到根行两条路由 + 模块路由都落盘为止（最多 15s）
  const SPAN_FILE = path.join(ISO_HOME, 'harness-spans', 'spans.jsonl')
  let spanLines = []
  const spanDeadline = Date.now() + 15000
  while (Date.now() < spanDeadline) {
    if (fs.existsSync(SPAN_FILE)) {
      spanLines = fs
        .readFileSync(SPAN_FILE, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
      const routes = new Set(
        spanLines
          .map((line) => JSON.parse(line))
          .map((span) => span.attributes?.['http.route'])
          .filter((route) => typeof route === 'string'),
      )
      if (
        routes.has('/api/harness/registry') &&
        routes.has('/api/harness/diagnostics') &&
        routes.has('/context-domains/api/*')
      ) {
        break
      }
    }
    await sleep(200)
  }
  const spans = spanLines.map((line) => JSON.parse(line))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'harness-spans.jsonl'), `${spanLines.join('\n')}\n`)
  const spanRoutes = spans.map((span) => span.attributes?.['http.route']).filter((route) => typeof route === 'string')
  check('span 文件在调用后非空（$DSH_HOME/harness-spans/spans.jsonl）', spans.length > 0, `${SPAN_FILE} 共 ${spanLines.length} 行`)
  check(
    '根行两条路由都有 span（/api/harness/registry、/api/harness/diagnostics）',
    spanRoutes.includes('/api/harness/registry') && spanRoutes.includes('/api/harness/diagnostics'),
    JSON.stringify(spanRoutes.slice(0, 12)),
  )
  const registrySpan = spans.find((span) => span.attributes?.['http.route'] === '/api/harness/registry')
  check(
    'registry span 字段正确（method GET / status 200 / source kernel）',
    registrySpan?.attributes?.['http.request.method'] === 'GET' &&
      registrySpan?.attributes?.['http.response.status_code'] === 200 &&
      registrySpan?.source === 'kernel',
    JSON.stringify(registrySpan?.attributes ?? null),
  )
  check('memory 行 /dsh-horon/api/* 有 span', spanRoutes.includes('/dsh-horon/api/*'), JSON.stringify(spanRoutes.slice(0, 20)))
  check(
    'context-domains 行 /context-domains/api/* 有 span',
    spanRoutes.includes('/context-domains/api/*'),
    JSON.stringify(spanRoutes.slice(0, 20)),
  )
  check(
    'span 属性里没有绝对路径（不记环境变量值 / 参数值）',
    spans.every((span) => !JSON.stringify(span.attributes).includes(ISO_HOME)),
    JSON.stringify(spans.find((span) => JSON.stringify(span.attributes).includes(ISO_HOME))?.attributes ?? null),
  )
  // 工具无法从外部触发：这里只验打包产物里注册了它（真实注册与返回由 packages/dsh-harness/test 用假 ctx 证明）
  const installedLib = path.join(PROFILE_DIR, 'node_modules', 'dsh-harness', 'lib', 'index.js')
  check(
    '安装包的根行入口里注册了 harness_diagnostics 工具',
    fs.existsSync(installedLib) && fs.readFileSync(installedLib, 'utf8').includes('harness_diagnostics'),
    installedLib,
  )

  // 3. 浏览器：一个 client 模块 + 驾驶舱 12 页逐个打开（设计系统 / 架构建模 / 六页 Horon / 凭证库 /
  //    技能 / 技能预设 / 插件更新）。每页断言：data-harness-page 标记唯一、K13 页面目录选择器命中、
  //    文本含标签、该页按需块已请求、本页新增的未捕获异常 / 意外 ≥400 为 0（允许失败白名单为空）。
  section(`3. 浏览器端（全开）：引导图里只有一个 dsh-harness 模块，驾驶舱 ${EXPECTED_TABS.length} 页逐个打开`)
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
  check(
    `驾驶舱出现 ${EXPECTED_TABS.length} 个页面且按 order 顺序（${EXPECTED_TABS.join(' / ')}）`,
    JSON.stringify(tabs) === JSON.stringify(EXPECTED_TABS),
    JSON.stringify(tabs),
  )

  // 点标签：按标签名精确匹配（`技能` 不能误点 `技能预设`）。
  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const clickTab = async (label) => {
    await allOn.page.locator('.dwc-tab', { hasText: new RegExp(`^${escapeRegExp(label)}$`) }).first().click()
  }

  let designText = ''
  const horonTexts = {}
  const pageResults = {}
  for (const page of ALL_PAGES) {
    const errorStart = allOn.errors.length
    const badStart = allOn.badResponses.length
    await clickTab(page.label)
    await allOn.page.waitForSelector(`[data-harness-page="${page.marker}"]`, { timeout: 15000 })
    // 给按需块与页面数据请求一点落地时间；允许失败的资源按同一份空白名单放行。
    await allOn.page.waitForTimeout(350)
    const markerCount = await allOn.page.locator(`[data-harness-page="${page.marker}"]`).count()
    const selectorCount = page.selector === null ? 0 : await allOn.page.locator(page.selector).count()
    const text = await allOn.page.locator(`[data-harness-page="${page.marker}"]`).innerText()
    const chunkRequested = pageChunkRequests(allOn.requests).some((url) => url.endsWith(page.chunk))
    const pageErrors = allOn.errors.slice(errorStart).filter((item) => !isAllowedConsoleError(item))
    const pageBadResponses = allOn.badResponses.slice(badStart).filter((item) => !isAllowedFailure(item))
    const pass =
      markerCount === 1 &&
      selectorCount >= 1 &&
      text.includes(page.label) &&
      chunkRequested &&
      pageErrors.length === 0 &&
      pageBadResponses.length === 0
    check(
      `「${page.label}」页打开：标记 ${page.marker} 唯一 / K13 选择器命中 / 文本含标签 / 按需块 ${page.chunk} 请求到 / 本页 0 未捕获异常`,
      pass,
      `marker=${markerCount} selector=${selectorCount} text=${text.includes(page.label)} chunk=${chunkRequested} errors=${JSON.stringify(pageErrors)} bad=${JSON.stringify(pageBadResponses)} :: ${text.replace(/\n/g, ' | ').slice(0, 90)}`,
    )
    pageResults[page.key] = {
      label: page.label,
      marker: page.marker,
      selector: page.selector,
      markerCount,
      selectorCount,
      chunk: page.chunk,
      chunkRequested,
      text: text.replace(/\n/g, ' | ').slice(0, 200),
      errors: pageErrors,
      badResponses: pageBadResponses,
    }
    if (page.key === 'design-system') {
      designText = text
      const designRoot = await allOn.page.locator('.dsh-ds.dsg-root[data-dsh-design-system][data-harness-page="shell:design-system"]').count()
      check('设计系统页渲染（根带 .dsh-ds 作用域 + K13 选择器属性）', designRoot === 1, `count=${designRoot}`)
      check(
        '设计系统页内容来自 libs/ui（含标题与颜色角色）',
        text.includes('设计系统') && text.includes('颜色角色'),
        text.replace(/\n/g, ' | ').slice(0, 120),
      )
    }
    if (page.moduleId === 'memory') horonTexts[page.key] = text.replace(/\n/g, ' | ').slice(0, 160)
    if (page.key === 'credentials-vaultwarden') {
      // 默认装配：凭证后端 local。K13 的凭证库页带 vaultwarden 用户层补丁，这里补上「默认 local」这一半（L5）：
      // 正确口径是「Vaultwarden 后端未启用」（backendOffHint 提 backend 条件），旧的 `unconfiguredHint`
      //（「请先在 profile 中配置 serverUrl、account、password」）不该再出现（L1）。
      const credRootCount = await allOn.page.locator('.dsh-cv-page[data-harness-page="credentials:credentials-vaultwarden"]').count()
      check('默认装配下「凭证库」页渲染（.dsh-cv-page + 页面标记 credentials:credentials-vaultwarden）', credRootCount === 1, `count=${credRootCount}`)
      check(
        '默认装配下凭证库页显示「Vaultwarden 后端未启用」口径，且没有旧的 unconfiguredHint',
        text.includes('Vaultwarden 后端未启用') &&
          text.includes('backend 设为 vaultwarden') &&
          !text.includes('请先在 profile 中配置 serverUrl、account、password。'),
        text.replace(/\n/g, ' | ').slice(0, 220),
      )
    }
  }
  console.log(`    12 页文本摘要：${JSON.stringify(Object.fromEntries(Object.entries(pageResults).map(([key, item]) => [key, item.text.slice(0, 60)])))}`)
  const firstDesign = pageResults['design-system']
  if (firstDesign !== undefined) console.log(`    设计系统页文本：${firstDesign.text.slice(0, 120)}`)

  // 交互（宿主那份 React 的 hooks 真在跑）：配置页点「还原」不报错。
  // 这里不点「准备运行时」/写操作（运行时已由 prepareHoronRuntime 准备好；也不该访问真实 ~/.horon）。
  await clickTab('Horon 配置')
  await allOn.page.waitForSelector('[data-harness-page="memory:horon-settings"]', { timeout: 15000 })
  await allOn.page.waitForFunction(
    () => {
      const root = document.querySelector('[data-harness-page="memory:horon-settings"]')
      if (root === null) return false
      const button = [...root.querySelectorAll('button')].find((item) => (item.textContent ?? '').includes('还原'))
      return button !== undefined && button.disabled === false
    },
    null,
    { timeout: 15000 },
  )
  await allOn.page.locator('[data-harness-page="memory:horon-settings"] button', { hasText: '还原' }).click()
  await allOn.page.waitForTimeout(300)
  const settingsErrors = await allOn.page.locator('[data-harness-page="memory:horon-settings"] .dshhw-error').count()
  check('配置页点「还原」不报错（页面 useState/useEffect 在宿主 React 上工作）', settingsErrors === 0, `errors=${settingsErrors}`)

  const credState = await authedGet('/api/credentials-vaultwarden/state')
  check(
    '凭证页面 /state（带会话 cookie）= { backend: local, state: unconfigured, writable: false } + no-store',
    credState.status === 200 &&
      credState.json?.ok === true &&
      credState.json?.value?.backend === 'local' &&
      credState.json?.value?.state === 'unconfigured' &&
      credState.json?.value?.writable === false &&
      credState.headers?.get?.('cache-control') === 'no-store',
    JSON.stringify({ status: credState.status, backend: credState.json?.value?.backend, state: credState.json?.value?.state, writable: credState.json?.value?.writable }),
  )
  check(
    '匿名读凭证页面 /state 仍被 owner 栅栏挡住（401）',
    (await httpJson(`http://127.0.0.1:${PORT}/api/credentials-vaultwarden/state`)).status === 401,
  )

  const afterHoronChunks = pageChunkRequests(allOn.requests)
  console.log(`    逐个打开 12 页后已请求的页面块：${JSON.stringify(afterHoronChunks)}`)
  const expectedChunks = ALL_PAGES.map((page) => page.chunk)
  check(
    '12 页的按需块都请求到了，没有别的页面块',
    expectedChunks.every((chunk) => afterHoronChunks.some((url) => url.endsWith(chunk))) &&
      afterHoronChunks.every((url) => expectedChunks.some((chunk) => url.endsWith(chunk))),
    JSON.stringify(afterHoronChunks),
  )
  const allowedBad = allOn.badResponses.filter((entry) => isAllowedFailure(entry))
  const unexpectedBad = allOn.badResponses.filter((entry) => !isAllowedFailure(entry))
  const unexpectedErrors = allOn.errors.filter((text) => !isAllowedConsoleError(text))
  check(
    '浏览器无未捕获异常；console error 只有 K13 允许失败的资源加载（graph 503 / manual 404）',
    unexpectedErrors.length === 0 && unexpectedBad.length === 0 && allowedBad.length === ALLOWED_FAILURES.length,
    JSON.stringify({ errors: allOn.errors, badResponses: allOn.badResponses, allowedBad, unexpectedBad }),
  )
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-all-on.json'),
    `${JSON.stringify({ bootEntries, tabs, designText, horonTexts, pages: pageResults, credentialsText: pageResults['credentials-vaultwarden']?.text ?? null, credentialsState: credState.json?.value ?? null, settingsErrors, chunkRequests: afterHoronChunks, errors: allOn.errors, badResponses: allOn.badResponses, allowedBad }, null, 2)}\n`,
  )
  await allOn.page.close()

  // 4. 反向验证：用户层关掉 harness-shell 行 → 设计系统页消失，六页 Horon 与其它模块页照常
  section('4. 反向验证：关掉 harness-shell 行 → 设计系统页消失，六页 Horon 与其它模块页照常')
  fs.writeFileSync(PROFILE_PATCH, '- id: harness-shell\n  disabled: true\n')
  const expectedOffModules = EXPECTED_ACTIVE_MODULES.filter((id) => id !== 'shell')
  let registryOff = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250)
    const candidate = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
    if (candidate.status === 200 && JSON.stringify(candidate.json?.activeModules) === JSON.stringify(expectedOffModules)) {
      registryOff = candidate
      break
    }
  }
  if (registryOff === null) registryOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/registry`)
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-shell-off.json'), registryOff.text)
  check(
    `关行后 activeModules 只剩非 shell 模块（${expectedOffModules.join(', ')}）`,
    JSON.stringify(registryOff.json?.activeModules) === JSON.stringify(expectedOffModules),
    JSON.stringify(registryOff.json?.activeModules),
  )
  check(
    '根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active（左面板行仍 ACTIVE，但模块级开关是第一行）',
    registryOff.json?.activeRowNames?.includes('dsh-harness') &&
      registryOff.json.activeRowNames.includes('dsh-harness/memory') &&
      registryOff.json.rows.find((row) => row.id === 'harness-shell')?.active === false &&
      registryOff.json.rows.find((row) => row.id === 'harness-leftpanel')?.active === true,
    JSON.stringify(registryOff.json?.activeRowNames),
  )
  const shellInfoOff = await httpJson(`http://127.0.0.1:${PORT}/api/harness/shell/info`)
  const memoryStatusOffAnon = await httpJson(`http://127.0.0.1:${PORT}/dsh-horon/_dsh/status`)
  const memoryStatusOff = await authedGet('/dsh-horon/_dsh/status')
  check('关行后 shell 信息路由不再是 200', shellInfoOff.status !== 200, `status=${shellInfoOff.status}`)
  check('关行后 memory 行状态路由仍匿名 401', memoryStatusOffAnon.status === 401, `status=${memoryStatusOffAnon.status}`)
  check('关行后 memory 行状态路由带会话 cookie 仍 200', memoryStatusOff.status === 200, `status=${memoryStatusOff.status}`)

  const expectedOffTabs = ALL_PAGES.filter((page) => page.moduleId !== 'shell').map((page) => page.label)
  const offPage = await openCockpit(browser, `http://127.0.0.1:${PORT}/?token=${token}`)
  const offBootIds = await offPage.page.evaluate(() => (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => String(id).includes('dsh-harness')))
  const offTabs = await offPage.page.locator('.dwc-tab').allTextContents()
  console.log(`    -- 关 shell 行后：标签页 ${JSON.stringify(offTabs)}；dsh-harness boot 条目 ${JSON.stringify(offBootIds)}`)
  check(
    `设计系统页消失（标签页 = ${expectedOffTabs.length} 个非 shell 模块页，含六页 Horon）`,
    JSON.stringify(offTabs) === JSON.stringify(expectedOffTabs),
    JSON.stringify(offTabs),
  )
  await offPage.page.waitForSelector('[data-harness-page="archify:archify-projects"]', { timeout: 15000 }).catch(() => {})
  await offPage.page.locator('.dwc-tab', { hasText: 'Horon 记忆' }).first().click()
  await offPage.page.waitForSelector('[data-harness-page="memory:dsh-horon"]', { timeout: 15000 })
  const offMemoryVisible = await offPage.page.locator('[data-harness-page="memory:dsh-horon"]').count()
  const offMemoryText = await offPage.page.locator('[data-harness-page="memory:dsh-horon"]').innerText()
  const afterOffChunks = pageChunkRequests(offPage.requests)
  console.log(`    关 shell 行后已请求的页面块：${JSON.stringify(afterOffChunks)}`)
  check(
    'Horon 记忆页照常渲染（关 shell 行不影响 memory 模块页面）',
    offMemoryVisible === 1 && offMemoryText.includes('Horon 记忆'),
    offMemoryText.replace(/\n/g, ' | ').slice(0, 100),
  )
  check(
    '关 shell 行后六页 Horon 的块仍按需加载（ConsolePage 请求了）',
    afterOffChunks.some((u) => u.endsWith('client.ConsolePage.js')),
    JSON.stringify(afterOffChunks),
  )
  check('设计系统页的按需块没有被请求', !afterOffChunks.some((u) => u.includes('client.DesignSystemPage.js')), JSON.stringify(afterOffChunks))
  check('根行浏览器模块照常（引导图里仍只有一个 dsh-harness）', offBootIds.length === 1, JSON.stringify(offBootIds))
  check(
    '关行后浏览器无报错、无 ≥400 响应',
    offPage.errors.length === 0 && offPage.badResponses.length === 0,
    JSON.stringify({ errors: offPage.errors, badResponses: offPage.badResponses }),
  )
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'page-shell-off.json'),
    `${JSON.stringify({ tabs: offTabs, bootIds: offBootIds, chunkRequests: afterOffChunks, memoryVisible: offMemoryVisible, memoryText: offMemoryText, errors: offPage.errors, badResponses: offPage.badResponses }, null, 2)}\n`,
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
