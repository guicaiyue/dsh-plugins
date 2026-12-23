#!/usr/bin/env node
// CT2 隔离 DSH 实测：环境调控的两个驾驶舱页面 + 两处会话插槽在真 DSH 0.3 上走通。
//
// 规矩：脚本开头无条件把 DSH_HOME 钉到隔离目录（`/home/xirizhi/work/tmp/2026-12-23/iso-ct2/home`），
// 每次起子进程前复核（继承来的 DSH_HOME=/home/xirizhi/.dsh 会被覆盖并核对），非隔离直接拒绝。
// 端口 13211；两轮：
//   1. 只装 `packages/dsh-harness`（**不装**旧包 dsh-context-domains —— 同 key 冲突时槽里的旧登记优先，
//      装了旧包就看不出新模块的页面了）：驾驶舱出现「技能」（order 35）与「技能预设」（order 36），
//      两页可开，页面宿主包装的 data-plugin 是 dsh-harness（= 模块自己的按需块）；
//      关键交互走通：压缩阈值 ±、用户 skill 目录搬运（关/开，落盘 state.json）、阅读弹层、
//      预设新建/编辑/删除；控制台 0 error、0 失败请求。
//   2. 装 `dsh-harness` + 旧包 `packages/dsh-context-domains`（K13 的现役装配口径）：旧包页面仍正常
//      （槽优先，宿主包装 data-plugin 是 dsh-context-domains），证明 CT2 没把旧包改坏。
//      这一轮在隔离 profile 的用户层补丁里关掉 `harness-context` 行 —— 它的路由前缀
//      `/context-domains/api` 与旧包撞车（Dsh 启动直接 fatal: duplicate prefix route），
//      K13 当前也卡在同一处（见 BLOCKED.md）；关行是用户层配置，不改代码与模块清单。
//
// 用户级 skill 的根 `~/.agents/skills` 走 `os.homedir()`：起 DSH 时把 HOME 也指到隔离目录
// （ISO_ROOT/user-home），这样「关 = 搬进 disabled、开 = 搬回」只动隔离 home 里的文件，
// 不碰真人的 ~/.agents/skills（也顺带让用户级 skill 列表是确定的：只有 demo-skill 一条）。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const PORT = 13211
const ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-ct2'
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_OLD_HOME = path.join(ISO_ROOT, 'home-old')
const ISO_USER_HOME = path.join(ISO_ROOT, 'user-home')
const EVIDENCE_DIR = path.join(ISO_ROOT, 'evidence')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const OLD_PACKAGE_DIR = path.join(REPO, 'packages', 'dsh-context-domains')
const API = `http://127.0.0.1:${PORT}/context-domains/api`

// 无条件 export：继承来的 DSH_HOME（主工作区 / ~/.dsh）不许留在这个脚本的任何子进程里。
process.env.DSH_HOME = ISO_HOME

function requireIsolatedHome(where, home) {
  if (process.env.DSH_HOME !== home || !home.startsWith(`${ISO_ROOT}/`)) {
    console.error(`REFUSE ${where}: DSH_HOME 不是隔离目录（实际 ${process.env.DSH_HOME ?? '<未设>'}，期望 ${home}）`)
    process.exit(2)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  })
  if ((probe.stdout ?? '') !== home) {
    console.error(`REFUSE ${where}: 子进程拿到的 DSH_HOME 不是隔离目录（${probe.stdout ?? ''}）`)
    process.exit(2)
  }
}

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

let server = null

function runDsh(home, args, { timeoutMs = 120000 } = {}) {
  // 每一轮先把进程自己的 DSH_HOME 钉到这一轮的隔离目录，再复核（子进程也显式带 home）。
  process.env.DSH_HOME = home
  requireIsolatedHome(`dsh ${args.join(' ')}`, home)
  const result = spawnSync(process.execPath, [DSH_BIN, ...args], {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: home, HOME: ISO_USER_HOME },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function startServer(home, logFile) {
  process.env.DSH_HOME = home
  requireIsolatedHome('startServer', home)
  return new Promise((resolve, reject) => {
    const chunks = []
    const child = spawn(
      process.execPath,
      [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
      { cwd: REPO, env: { ...process.env, DSH_HOME: home, HOME: ISO_USER_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    server = child
    const onData = (chunk) => {
      chunks.push(String(chunk))
      fs.writeFileSync(logFile, chunks.join(''))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    const deadline = Date.now() + 90000
    const timer = setInterval(() => {
      const text = chunks.join('')
      const match = text.match(/dsh web: (http:\/\/\S+)/)
      if (match) {
        clearInterval(timer)
        resolve({ child, url: match[1] })
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error(`DSH 启动超时；日志：\n${text.slice(0, 3000)}`))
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
  const deadline = Date.now() + 10000
  while (Date.now() < deadline && portListening()) await sleep(100)
}

async function mintCookie(base, token) {
  const res = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return cookies.map((item) => item.split(';')[0]).join('; ')
}

async function api(pathname, { method = 'GET', body, cookie } = {}) {
  const headers = {}
  if (cookie !== undefined && cookie !== '') headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${API}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, json, text }
}

const WELCOME_PATCH = [
  '- id: ui-settings-general',
  '  name: "@deepseek-ai/dsh-client-ui-settings-general"',
  '  config:',
  '    welcomeNoticeVersion: 2026-09-28.1',
  '',
].join('\n')

/* ------------------------------------------------------------------ 浏览器侧 */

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

/** 带令牌打开页面 → 进驾驶舱（左栏「集合」浮层里的 cockpit 条目）→ 等标签就绪。 */
async function openCockpit(page, tokenUrl) {
  await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-dsh-leftpanel-collection]').waitFor({ state: 'visible', timeout: 20_000 })
  await dismissStartupDialogs(page)
  const row = page.locator('[data-dsh-leftpanel-collection]')
  await row.hover({ timeout: 10_000 })
  await page.waitForTimeout(300)
  const flyOpen = () => page.evaluate(() => document.querySelector('.lp-fly')?.hidden === false)
  let open = await flyOpen()
  if (!open) {
    await row.click({ timeout: 10_000 })
    await page.waitForTimeout(300)
    open = await flyOpen()
  }
  if (open) await page.locator('.lp-fly-item[data-id="cockpit"]').click({ timeout: 10_000 })
  await page.locator('.dwc-root').waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator('.dwc-tab').first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(400)
}

function attachRecorders(page) {
  const rec = { consoleErrors: [], pageErrors: [], failedResponses: [], requestFailures: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') rec.consoleErrors.push({ text: message.text(), url: message.location()?.url ?? '' })
  })
  page.on('pageerror', (error) => rec.pageErrors.push(error?.message ?? String(error)))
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

async function tabLabels(page) {
  return page.locator('.dwc-tab').allTextContents()
}

async function waitFor(checkFn, { timeoutMs = 15000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await checkFn()) return true
    if (Date.now() > deadline) return false
    await sleep(intervalMs)
  }
}

/* ---------------------------------------------------------------------- 主流程 */

section('0. 准备隔离 home（两个：只装 harness / 装 harness + 旧包）')
fs.rmSync(ISO_ROOT, { recursive: true, force: true })
const OLD_PATCH = `${WELCOME_PATCH}# 第二轮：harness-context 与旧包都注册 /context-domains/api，DSH 启动会 fatal；
# 在隔离 profile 的用户层关掉它（用户层配置，不改代码 / 模块清单）。
- id: harness-context
  disabled: true

`
for (const [home, patch] of [
  [ISO_HOME, WELCOME_PATCH],
  [ISO_OLD_HOME, OLD_PATCH],
]) {
  fs.mkdirSync(path.join(home, 'profiles', 'web'), { recursive: true })
  fs.writeFileSync(path.join(home, 'profiles', 'web', 'cordis.patch.yml'), patch)
}
fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
// 老数据：v7 state.json（旧字段 hidden 读作 keep）+ 用户级 skill 目录（搬进/搬出 disabled）
fs.mkdirSync(path.join(ISO_HOME, 'context-domains'), { recursive: true })
const stateFile = path.join(ISO_HOME, 'context-domains', 'state.json')
fs.writeFileSync(
  stateFile,
  `${JSON.stringify(
    {
      version: 7,
      compaction: { budgetTokens: 400000, at: 1 },
      disabledSkills: [],
      disabledPlugins: [],
      providerPlugins: {},
      hiddenPresetSkills: [],
      skillPresets: [{ id: 'p-old', name: '老预设', hidden: ['demo-skill'], at: 2 }],
      sessionPresets: {},
      updatedAt: 1,
    },
    null,
    2,
  )}\n`,
)
fs.mkdirSync(path.join(ISO_USER_HOME, '.agents', 'skills', 'demo-skill'), { recursive: true })
fs.writeFileSync(
  path.join(ISO_USER_HOME, '.agents', 'skills', 'demo-skill', 'SKILL.md'),
  '---\nname: demo-skill\ndescription: 实测用的技能（隔离 DSH）\nwhen: 实测用\n---\n\n# demo-skill\n\n- 实测要点\n',
)
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const DEMO_SKILL_DIR = path.join(ISO_USER_HOME, '.agents', 'skills', 'demo-skill')
check(
  '隔离 home 就位（state.json v7 + 隔离 ~/.agents/skills/demo-skill）',
  fs.existsSync(stateFile) && fs.existsSync(DEMO_SKILL_DIR),
)

section('1. 第一轮：只装 packages/dsh-harness（不装旧包 dsh-context-domains）')
const add = runDsh(ISO_HOME, ['plugin', '--profile', 'web', 'add', HARNESS_DIR])
check('plugin add packages/dsh-harness 退出码 0', add.status === 0, `exit=${add.status} ${(add.stderr ?? '').slice(0, 200)}`)
const profilePkg = JSON.parse(fs.readFileSync(path.join(ISO_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
fs.writeFileSync(path.join(EVIDENCE_DIR, 'profile-package-harness-only.json'), `${JSON.stringify(profilePkg, null, 2)}\n`)
check(
  'profile 依赖里只有 dsh-harness，没有旧包 dsh-context-domains',
  profilePkg.dependencies?.['dsh-harness'] !== undefined && profilePkg.dependencies?.['dsh-context-domains'] === undefined,
  JSON.stringify(Object.keys(profilePkg.dependencies ?? {})),
)

section(`2. 起隔离 DSH（第一轮，端口 ${PORT}）`)
const boot = await startServer(ISO_HOME, path.join(EVIDENCE_DIR, 'boot-harness-only.log'))
const token = new URL(boot.url).searchParams.get('token')
note(`地址：${boot.url.replace(/token=[^\s]+/, 'token=<redacted>')}`)
check('DSH 打印带令牌的地址', typeof token === 'string' && token.length > 0)
await sleep(800)

let browser = null
try {
  const base = `http://127.0.0.1:${PORT}`
  const cookie = await mintCookie(base, token)
  check('令牌换到会话 cookie', cookie.length > 0)

  const registryRaw = await fetch(`${base}/api/harness/registry`)
  const registry = JSON.parse(await registryRaw.text())
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'registry-harness-only.json'), JSON.stringify(registry, null, 2))
  const module = (registry.modules ?? []).find((item) => item.id === 'context-domains')
  check('注册表有模块 context-domains', module !== undefined)
  check('模块在 activeModules 里', (registry.activeModules ?? []).includes('context-domains'))
  check(
    '模块清单带两个页面（key / 标签 / order 冻结）',
    JSON.stringify((module?.pages ?? []).map((page) => [page.key, page.label, page.order])) ===
      JSON.stringify([
        ['context-domains', '技能', 35],
        ['context-domains-presets', '技能预设', 36],
      ]),
    JSON.stringify(module?.pages ?? []),
  )
  const catalogBefore = await api('/catalog', { cookie })
  check('GET /catalog 200 且认出老预设（hidden 读作 keep）', catalogBefore.status === 200 && catalogBefore.json?.value?.skillPresets?.[0]?.keep?.[0] === 'demo-skill')
  check('预算来自老 state.json（400000）', catalogBefore.json?.value?.compaction?.budgetTokens === 400000)
  note('skillsAvailable / discoverComplete', `${String(catalogBefore.json?.value?.skillsAvailable)} / ${String(catalogBefore.json?.value?.discoverComplete)}`)
  // skill 服务与压缩预算在 DSH 起来后过一小会儿才挂上：等 demo-skill 出现在目录里再开页面
  const skillsReady = await waitFor(
    async () => {
      const now = await api('/catalog', { cookie })
      return (now.json?.value?.skills ?? []).some((skill) => skill.name === 'demo-skill')
    },
    { timeoutMs: 20000 },
  )
  check('目录里出现用户级 demo-skill（skillsAvailable 后）', skillsReady)

  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  await openCockpit(page, boot.url)

  const tabs = await tabLabels(page)
  note('驾驶舱标签', JSON.stringify(tabs))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'tabs-harness-only.json'), `${JSON.stringify(tabs, null, 2)}\n`)
  check('驾驶舱有「技能」标签', tabs.includes('技能'))
  check('驾驶舱有「技能预设」标签', tabs.includes('技能预设'))
  check('「技能」排在「技能预设」前面（order 35 < 36）', tabs.indexOf('技能') >= 0 && tabs.indexOf('技能') < tabs.indexOf('技能预设'))

  // ── 技能页 ────────────────────────────────────────────────────────────────
  section('3. 技能页：开、渲染、阈值计数、目录搬运、阅读')
  await page.locator('.dwc-tab', { hasText: '技能' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(.cdx-list)').waitFor({ state: 'visible', timeout: 15_000 })
  const wrapperPlugin = await page.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin').catch(() => null)
  check('页面宿主包装的 data-plugin 是 dsh-harness（模块自己的按需块，不是旧包）', wrapperPlugin === 'dsh-harness', String(wrapperPlugin))
  const sub = await page.locator('.cdx-page .cdx-sub').first().innerText()
  note('副标题', sub.replace(/\s+/g, ' ').slice(0, 120))
  check('副标题有用户/插件/预设计数', /用户 \d+ · 插件 \d+ · 预设 \d+/.test(sub))
  // 页面首屏可能早于 skill 服务/预算就绪：点一下窗口 focus 让它按自己的规矩重拉目录（旧包同行为）
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const hasRow = await waitFor(async () => (await page.locator('.cdx-row[title="demo-skill"]').count()) > 0, { timeoutMs: 15000 })
  check('用户级列表里有 demo-skill', hasRow)
  const hasCounter = await waitFor(async () => (await page.locator('.cdx-page .cdx-counter').count()) === 1, { timeoutMs: 15000 })
  check('压缩阈值计数器在页头', hasCounter)
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'skills-page.png') })

  // 阈值 +1：4 → 5（×10 万）
  await page.locator('.cdx-counter button[aria-label="上调压缩阈值"]').click()
  const counterUp = await waitFor(async () => {
    const value = await api('/health', { cookie })
    return value.json?.value?.compaction?.budgetTokens === 500000
  })
  check('点「上调压缩阈值」→ 预算写成 500000（state.json 落盘）', counterUp && readState().compaction?.budgetTokens === 500000, String(readState().compaction?.budgetTokens))
  check('页面计数器显示 5×10万', (await page.locator('.cdx-counter-val').innerText()).replace(/\s+/g, '').startsWith('5'))
  // 阈值 -1：回到 4
  await page.locator('.cdx-counter button[aria-label="下调压缩阈值"]').click()
  check('点「下调压缩阈值」→ 回到 400000', await waitFor(async () => readState().compaction?.budgetTokens === 400000))

  // 用户级目录搬运：关 → 目录进 disabled、state 记录；开 → 搬回
  await page.locator('.cdx-row[title="demo-skill"] button[role="switch"]').first().click()
  const movedOut = await waitFor(async () => (readState().disabledSkills ?? []).some((row) => row.name === 'demo-skill'))
  check('关掉用户级 demo-skill → state.disabledSkills 记录它', movedOut)
  // 用户级 skill 的根是 `~/.agents/skills`（root=agents），搬走的目标是 disabled/agents/<name>（格式冻结）
  const disabledDir = path.join(ISO_HOME, 'context-domains', 'disabled', 'agents', 'demo-skill')
  const dirMoved = await waitFor(() => fs.existsSync(disabledDir) && !fs.existsSync(DEMO_SKILL_DIR), { timeoutMs: 5000 })
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'after-off-state.json'), `${JSON.stringify(readState(), null, 2)}\n`)
  check('关掉后目录搬进 disabled/agents/demo-skill（原位置不再有）', dirMoved)
  check('关掉后页面显示「已关闭」', await waitFor(async () => (await page.locator('.cdx-row[data-off="true"][title="demo-skill"]').count()) === 1))
  await page.locator('.cdx-row[data-off="true"][title="demo-skill"] button[role="switch"]').first().click()
  const movedBack = await waitFor(async () => !(readState().disabledSkills ?? []).some((row) => row.name === 'demo-skill'))
  check('再打开 → state 清掉它、目录搬回', movedBack && fs.existsSync(DEMO_SKILL_DIR))
  check('搬回后 disabled 目录清空', !fs.existsSync(path.join(ISO_HOME, 'context-domains', 'disabled', 'agents', 'demo-skill')))

  // 阅读弹层
  await page.locator('.cdx-row[title="demo-skill"] button[title^="阅读"]').first().click()
  await page.locator('.cdx-modal-read').waitFor({ state: 'visible', timeout: 10_000 })
  const readerReady = await waitFor(
    async () => (await page.locator('.cdx-modal-read').innerText()).includes('实测要点'),
    { timeoutMs: 10_000 },
  )
  const readerText = await page.locator('.cdx-modal-read').innerText()
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'reader-modal.txt'), `${readerText}\n`)
  check('阅读弹层打开且渲染 SKILL.md 正文（读到 disabled 目录也算，源码没动）', readerReady, readerText.replace(/\s+/g, ' ').slice(0, 120))
  check('弹层有「原文 / 关闭」按钮', (await page.locator('.cdx-modal-read button', { hasText: '关闭' }).count()) >= 1)
  await page.locator('.cdx-modal-read button', { hasText: '关闭' }).first().click()
  check('弹层关闭', await waitFor(async () => (await page.locator('.cdx-modal-read').count()) === 0))

  // ── 技能预设页 ───────────────────────────────────────────────────────────
  section('4. 技能预设页：开、新建、编辑、删除')
  await page.locator('.dwc-tab', { hasText: '技能预设' }).first().click()
  await page.locator('.dwc-content .cdx-page:has(button:has-text("新建预设"))').waitFor({ state: 'visible', timeout: 15_000 })
  const oldPresetReady = await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: '老预设' }).count()) === 1, { timeoutMs: 15000 })
  check('预设页认出老预设「老预设」（老 state.json 里的 hidden 读作 keep）', oldPresetReady)
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'presets-page.png') })

  await page.locator('button', { hasText: '新建预设' }).first().click()
  await page.locator('.cdx-panel').waitFor({ state: 'visible', timeout: 10_000 })
  await page.locator('.cdx-panel input[placeholder^="例如"]').fill('e2e 预设')
  await page.locator('.cdx-panel input[placeholder^="这个预设"]').fill('实测用')
  const firstCheck = page.locator('.cdx-panel .cdx-check-row').first()
  await firstCheck.click()
  check('勾选后计数跟上（已选 1 条）', (await page.locator('.cdx-panel .ds-field__label').nth(2).innerText()).includes('已选 1 条'))
  await page.locator('.cdx-panel button', { hasText: '保存' }).first().click()
  await page.locator('.cdx-preset-item', { hasText: 'e2e 预设' }).waitFor({ state: 'visible', timeout: 10_000 })
  check('新建预设出现在列表里', (await page.locator('.cdx-preset-item', { hasText: 'e2e 预设' }).count()) === 1)
  check('新预设写进 state.json', (readState().skillPresets ?? []).some((preset) => preset.name === 'e2e 预设'))

  // 编辑：预填名称
  await page.locator('.cdx-preset-item', { hasText: 'e2e 预设' }).locator('button', { hasText: '编辑' }).click()
  await page.locator('.cdx-panel').waitFor({ state: 'visible', timeout: 10_000 })
  const prefilled = await page.locator('.cdx-panel input[placeholder^="例如"]').inputValue()
  check('点「编辑」预填名称', prefilled === 'e2e 预设', prefilled)
  await page.locator('.cdx-panel button', { hasText: '取消' }).first().click()
  check('取消后卡片收起', await waitFor(async () => (await page.locator('.cdx-panel').count()) === 0))

  // 删除（window.confirm 点确定）
  page.once('dialog', (dialog) => void dialog.accept())
  await page.locator('.cdx-preset-item', { hasText: 'e2e 预设' }).locator('button', { hasText: '删除' }).click()
  check('删除后列表里没有 e2e 预设', await waitFor(async () => (await page.locator('.cdx-preset-item', { hasText: 'e2e 预设' }).count()) === 0))
  check('删除后 state.json 里也没有', !(readState().skillPresets ?? []).some((preset) => preset.name === 'e2e 预设'))
  check('老预设还在（没误删）', (await page.locator('.cdx-preset-item', { hasText: '老预设' }).count()) === 1)

  section('5. 控制台与网络：0 error、0 失败请求')
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'browser-harness-only.json'), `${JSON.stringify(rec, null, 2)}\n`)
  check('没有未捕获异常', rec.pageErrors.length === 0, JSON.stringify(rec.pageErrors.slice(0, 3)))
  check('没有 console error', rec.consoleErrors.length === 0, JSON.stringify(rec.consoleErrors.slice(0, 3)))
  check('没有 ≥400 的响应', rec.failedResponses.length === 0, JSON.stringify(rec.failedResponses.slice(0, 3)))
  check('没有 requestfailed', rec.requestFailures.length === 0, JSON.stringify(rec.requestFailures.slice(0, 3)))
} catch (error) {
  failures.push(`第一轮异常：${String(error?.message ?? error)}`)
  console.log(`\n!! 第一轮异常：${String(error?.stack ?? error)}`)
} finally {
  if (browser !== null) await browser.close().catch(() => {})
  await stopServer()
}

section(`6. 收尾（第一轮）：端口 ${PORT}`)
check(`端口 ${PORT} 已释放`, !portListening())
note('ss -ltnp', JSON.stringify((spawnSync('bash', ['-c', `ss -ltnp | grep :${PORT} || true`], { encoding: 'utf8' }).stdout ?? '').trim()))

/* ------------------------------------------------- 第二轮：装旧包（K13 装配口径） */
let browser2 = null
try {
  section('7. 第二轮：dsh-harness + 旧包 packages/dsh-context-domains（旧页面不能被改坏）')
  const addHarness = runDsh(ISO_OLD_HOME, ['plugin', '--profile', 'web', 'add', HARNESS_DIR])
  const addOld = runDsh(ISO_OLD_HOME, ['plugin', '--profile', 'web', 'add', OLD_PACKAGE_DIR])
  check('plugin add dsh-harness 退出码 0', addHarness.status === 0, `exit=${addHarness.status}`)
  check('plugin add dsh-context-domains 退出码 0', addOld.status === 0, `exit=${addOld.status} ${(addOld.stderr ?? '').slice(0, 200)}`)
  const profileOld = JSON.parse(fs.readFileSync(path.join(ISO_OLD_HOME, 'profiles', 'web', 'package.json'), 'utf8'))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'profile-package-with-old.json'), `${JSON.stringify(profileOld, null, 2)}\n`)
  check(
    'profile 同时有 dsh-harness 与旧包',
    profileOld.dependencies?.['dsh-harness'] !== undefined && profileOld.dependencies?.['dsh-context-domains'] !== undefined,
    JSON.stringify(Object.keys(profileOld.dependencies ?? {})),
  )

  await sleep(300)
  const bootOld = await startServer(ISO_OLD_HOME, path.join(EVIDENCE_DIR, 'boot-with-old.log'))
  const tokenOld = new URL(bootOld.url).searchParams.get('token')
  await sleep(800)
  browser2 = await chromium.launch({ channel: 'chrome', headless: true })
  const contextOld = await browser2.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
  const pageOld = await contextOld.newPage()
  const recOld = attachRecorders(pageOld)
  await openCockpit(pageOld, bootOld.url)

  const tabsOld = await tabLabels(pageOld)
  note('驾驶舱标签（装旧包）', JSON.stringify(tabsOld))
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'tabs-with-old.json'), `${JSON.stringify(tabsOld, null, 2)}\n`)
  check('旧装配下驾驶舱仍有「技能」标签', tabsOld.includes('技能'))
  check('旧装配下驾驶舱仍有「技能预设」标签', tabsOld.includes('技能预设'))
  check('旧装配下两个标签只出现一次（同 key 槽优先，模块页被跳过）',
    tabsOld.filter((label) => label === '技能').length <= 1 && tabsOld.filter((label) => label === '技能预设').length <= 1)

  await pageOld.locator('.dwc-tab', { hasText: '技能' }).first().click()
  await pageOld.locator('.dwc-content .cdx-page:has(.cdx-list)').waitFor({ state: 'visible', timeout: 15_000 })
  const pluginOld = await pageOld.locator('.dwc-content > [data-plugin][data-slot="cockpit.page"]').getAttribute('data-plugin').catch(() => null)
  check('旧装配下技能页由旧包渲染（data-plugin=dsh-context-domains）', pluginOld === 'dsh-context-domains', String(pluginOld))
  await pageOld.locator('.dwc-tab', { hasText: '技能预设' }).first().click()
  await pageOld.locator('.dwc-content .cdx-page:has(button:has-text("新建预设"))').waitFor({ state: 'visible', timeout: 15_000 })
  check('旧装配下预设页可开（「新建预设」在）', (await pageOld.locator('button', { hasText: '新建预设' }).count()) >= 1)
  await pageOld.screenshot({ path: path.join(EVIDENCE_DIR, 'presets-page-with-old.png') })

  fs.writeFileSync(path.join(EVIDENCE_DIR, 'browser-with-old.json'), `${JSON.stringify(recOld, null, 2)}\n`)
  // 两套都装时，旧包的 client 与 harness 的 context-domains 模块会注册同一对插槽 id
  // （context-domains.skill-preset / skill-dock）：DSH 的 slots 服务对「同 id 再注册」抛错，
  // 页面层面表现为一条未捕获异常。这是「同时装旧包 + 合包」的已知现象（K13 的装配口径也会遇到），
  // 不是旧包被改坏 —— 这里只允许这两条，其它异常一律算失败。
  const knownSlotConflicts = recOld.pageErrors.filter((message) => /already has an entry with id "(context-domains\.skill-(preset|dock))"/.test(message))
  const otherPageErrors = recOld.pageErrors.filter((message) => !knownSlotConflicts.includes(message))
  note('旧装配下槽 id 冲突的已知异常条数', String(knownSlotConflicts.length))
  check('旧装配下没有别的未捕获异常（只允许两套都装导致的槽 id 冲突）', otherPageErrors.length === 0, JSON.stringify(otherPageErrors.slice(0, 3)))
  check('旧装配下没有 console error', recOld.consoleErrors.length === 0, JSON.stringify(recOld.consoleErrors.slice(0, 3)))
  check('旧装配下没有 ≥400 的响应', recOld.failedResponses.length === 0, JSON.stringify(recOld.failedResponses.slice(0, 3)))
} catch (error) {
  failures.push(`第二轮异常：${String(error?.message ?? error)}`)
  console.log(`\n!! 第二轮异常：${String(error?.stack ?? error)}`)
} finally {
  if (browser2 !== null) await browser2.close().catch(() => {})
  await stopServer()
}

section(`8. 收尾（第二轮）：端口 ${PORT}`)
check(`端口 ${PORT} 已释放`, !portListening())
note('ss -ltnp', JSON.stringify((spawnSync('bash', ['-c', `ss -ltnp | grep :${PORT} || true`], { encoding: 'utf8' }).stdout ?? '').trim()))

console.log(`\n== 结果：${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  for (const item of failures) console.log(`   FAIL ${item}`)
  process.exit(1)
}
