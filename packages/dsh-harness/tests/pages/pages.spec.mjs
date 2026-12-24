/**
 * K13 · 整包页面测试（Playwright）。
 *
 * 验收命令（在 packages/dsh-harness 下）：
 *   pnpm exec playwright test
 *
 * 这一份 spec 做六件事：
 *   1. beforeAll 用 start-dsh.mjs 起隔离 DSH（DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k13/home，
 *      端口 13187），把现役装配（**只装 `dsh-harness`**；十二个页面全是它的模块页面，旧包已删）
 *      用 `dsh plugin --profile web add` 装进隔离 profile，并给凭证门面行 `harness-credentials`
 *      配本地假 Vaultwarden（`backend: vaultwarden` + 三字段）；
 *   2. 带令牌打开 DSH 页面，从左栏「集合 / 驾驶舱」进驾驶舱；
 *   3. 逐个点开驾驶舱每个标签页，断言：页面根元素出现、控制台没有 error（白名单除外）、
 *      没有未捕获异常、没有失败请求（白名单见 baseline.json 的 allowedFailures）；
 *   4. 记录每个页面从点开到渲染完成的耗时；结束后杀 DSH、关浏览器、删临时目录，
 *      失败时把截图 / trace / DSH 日志留在 iso-k13/artifacts/。
 *   5. 默认装配自洽：只装了 `dsh-harness`、内置 `credentials` 行被 bundle 补丁停用、启动日志没有
 *      未激活/重复注册、`GET /api/harness/registry` 里凭证门面行 `harness-credentials` 是 ACTIVE；
 *   6. 凭证库页（默认装配 + 假 Vaultwarden）：状态徽章是「已连接」，连接设置对话框里有假账号与地址。
 *
 * 首次跑（没有 baseline.json）或 K13_UPDATE_BASELINE=1 时，会先实测一遍把
 * 页面 key、顺序、标签、关键选择器写进 baseline.json；之后每次跑都对比。
 *
 * 注意：没有 playwright.config.* —— 验收命令就是 `pnpm exec playwright test`，
 * 配置（testDir、Chrome 路径、超时）都在本文件里用 test.use / test.setTimeout 指定。
 */
import { chromium } from 'playwright'
import { test, expect } from 'playwright/test'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { COCKPIT_ENTRY, DEFAULT_ALLOWED_FAILURES, PAGE_CATALOG } from './page-catalog.mjs'
import {
  assertIsolatedHome,
  DSH_VERSION,
  ISO_ARTIFACTS,
  ISO_DSH_HOME,
  ISO_ROOT,
  parseOverrides,
  PORT,
  startDshEnvironment,
} from './start-dsh.mjs'

const BASELINE_PATH = fileURLToPath(new URL('./baseline.json', import.meta.url))
const UPDATE_BASELINE = process.env.K13_UPDATE_BASELINE === '1'
const CHROME = process.env.K13_CHROME ?? '/usr/bin/google-chrome-stable'
const VIEWPORT = { width: 1440, height: 900 }
// 驾驶舱把当前页面的 key 存进 localStorage（`dsh-cockpit:active`，对外契约的存储键，SH5 后沿用）。
// 这是运行期 key 的直接来源：点谁它就是谁，登记 key 改了就一定跟着变。
const ACTIVE_KEY_STORAGE = 'dsh-cockpit:active'
// 固定 zh-CN：DSH 的界面语言跟浏览器 navigator.language 走（Playwright 默认 en-US），
// baseline 的标签文案按 zh 录制；语言变了 baseline 对比会红，这是有意的。
const CONTEXT_OPTIONS = { viewport: VIEWPORT, locale: 'zh-CN' }
const LAUNCH_OPTIONS = { executablePath: CHROME, args: ['--no-sandbox'] }

const RUN_STAMP = path.join(ISO_ROOT, 'run.json')
const FAILED_FLAG = path.join(ISO_ROOT, 'failed.flag')

// 脚本开头就把 DSH_HOME 钉到隔离目录（不是继承来的 ~/.dsh），不等 beforeAll。
assertIsolatedHome()

// 一次验收运行（含失败后 Playwright 重启 worker）共用同一个 RUN_ID：
// 主进程在加载测试文件时生成并写进 env，worker 继承它。
// 失败标记与 artifacts 放在隔离目录根下，跨 worker 保留（失败时保留截图/trace）。
const RUN_ID =
  process.env.K13_RUN_ID ?? (process.env.K13_RUN_ID = new Date().toISOString().replace(/[:.]/g, '-'))

test.use({ launchOptions: LAUNCH_OPTIONS })
test.setTimeout(60_000)

function readBaselineFile() {
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  } catch {
    return null
  }
}

const initialBaseline = readBaselineFile()
// 每个页面的测试在模块加载时生成：baseline 存在就用 baseline 的页面，否则用目录（首次跑会写 baseline）。
const TEST_PAGES = (initialBaseline?.cockpit?.pages?.length ? initialBaseline.cockpit.pages : PAGE_CATALOG).map(
  (page) => ({ key: page.key, label: page.label }),
)

const state = {
  env: null,
  baseline: null,
  allowed: DEFAULT_ALLOWED_FAILURES,
  results: new Map(),
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 驾驶舱里标签文字（role=tab 按钮）。 */
async function readTabs(page) {
  const texts = await page.locator(COCKPIT_ENTRY.tab).allTextContents()
  return texts.map((text) => text.trim())
}

/** 驾驶舱当前页面的运行期 key（点了标签之后从 localStorage 读）。 */
async function readActiveKey(page) {
  return page.evaluate((storageKey) => {
    try {
      return localStorage.getItem(storageKey)
    } catch {
      return null
    }
  }, ACTIVE_KEY_STORAGE)
}

/**
 * 点掉 DSH 自带的两层开屏弹窗：预览版说明「继续」、登录提示「关闭」。
 * 用 role=dialog 范围内的按钮，避免和侧栏「关闭右侧边栏」混；只用非 exact 名称
 * （按钮的可访问名可能带空白/图标文字）。
 */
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

/** 带令牌打开页面 → 进驾驶舱 → 等驾驶舱根元素与标签就绪。 */
async function openCockpit(page, tokenUrl) {
  await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
  await page.locator(COCKPIT_ENTRY.collectionRow).waitFor({ state: 'visible', timeout: 20_000 })
  await dismissStartupDialogs(page)

  const row = page.locator(COCKPIT_ENTRY.collectionRow)
  // 浮层是 hover / focus 打开的（leftpanel 的集合入口）。
  await row.hover({ timeout: 10_000 })
  await page.waitForTimeout(300)
  const flyOpen = () => page.evaluate((selector) => document.querySelector(selector)?.hidden === false, COCKPIT_ENTRY.fly)
  let open = await flyOpen()
  if (!open) {
    // 没有选中项时 click 也打开浮层；已有选中项时 click 会直接打开那个面板。
    await row.click({ timeout: 10_000 })
    await page.waitForTimeout(300)
    open = await flyOpen()
  }
  if (open) {
    await page.locator(COCKPIT_ENTRY.flyItem).click({ timeout: 10_000 })
  } else if ((await page.locator(COCKPIT_ENTRY.root).count()) === 0) {
    // 兜底：没有 leftpanel 浮层时点侧栏真实条目。
    await page.locator('[data-plugin="dsh-harness"][data-slot-item]').first().click({ timeout: 10_000 })
  }
  await page.locator(COCKPIT_ENTRY.root).waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator(COCKPIT_ENTRY.tab).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(400)
}

/** 收集一个页面的 console error / 未捕获异常 / 失败请求。 */
function attachRecorders(page) {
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

/** 把记录分成「白名单内」和「不在白名单」两类。 */
function classify(rec, allowed) {
  const whitelisted = []
  const unexpectedFailed = []
  // 失败请求：method + 路径（含 query）+ 状态码 三者都对上才算白名单。
  for (const entry of rec.failedResponses) {
    const hit = allowed.find(
      (rule) => rule.method === entry.method && rule.path === pathOf(entry.url) && rule.status === entry.status,
    )
    if (hit) whitelisted.push(`http ${entry.method} ${entry.status} ${pathOf(entry.url)}`)
    else unexpectedFailed.push(entry)
  }
  // 浏览器给失败请求打的资源类 console error 不带 method，所以按「已放行的失败请求」逐条配发：
  // 同路径同状态码只能抵掉同样多的 console error。多出来的（例如同路径的 POST 404）不允许。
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

/** 等某个页面目录选择器在页面上唯一命中（首次录制 baseline 时用来把标签对上 key）。 */
async function waitForCatalogMatch(page, catalog, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const matched = []
    for (const entry of catalog) {
      if ((await page.locator(entry.selector).count()) > 0) matched.push(entry)
    }
    if (matched.length === 1) return matched[0]
    if (matched.length > 1) throw new Error(`多个页面选择器同时命中：${matched.map((entry) => entry.key).join(', ')}`)
    await sleep(100)
  }
  return null
}

/** 首次录制：实测标签顺序、key、插件包装、选择器，写 baseline.json。 */
async function discoverBaseline(tokenUrl) {
  const browser = await chromium.launch(LAUNCH_OPTIONS)
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, tokenUrl)
    const tabs = await readTabs(page)
    if (tabs.length === 0) throw new Error('驾驶舱一个标签都没有：cockpit.page 没有登记任何页面')
    const pages = []
    for (let index = 0; index < tabs.length; index += 1) {
      await page.locator(COCKPIT_ENTRY.tab).nth(index).click()
      const matched = await waitForCatalogMatch(page, PAGE_CATALOG, 10_000)
      if (matched === null) {
        throw new Error(`页面发现失败：标签「${tabs[index]}」（第 ${index + 1} 个）不匹配任何已知页面选择器`)
      }
      const plugin = await page.locator(COCKPIT_ENTRY.slotWrapper).first().getAttribute('data-plugin')
      pages.push({
        position: index,
        key: matched.key,
        label: tabs[index],
        plugin,
        selector: matched.selector,
        declaredOrder: matched.declaredOrder,
        source: matched.source,
      })
    }
    const baseline = {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      dshVersion: DSH_VERSION,
      dshHome: ISO_DSH_HOME,
      port: PORT,
      cockpit: { entry: COCKPIT_ENTRY, pages },
      allowedFailures: DEFAULT_ALLOWED_FAILURES,
    }
    await writeFile(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8')
    return baseline
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }
}

/** 本轮运行的第一个 worker？（Playwright 在测试失败后会重启 worker 并重跑 beforeAll） */
function isFirstWorkerOfRun() {
  try {
    const stamp = JSON.parse(readFileSync(RUN_STAMP, 'utf8'))
    return stamp.runId !== RUN_ID
  } catch {
    return true
  }
}

/** 找 cwd 最近的 package.json 目录（Playwright 默认 outputDir = <该目录>/test-results）。 */
function nearestPackageJsonDir(start) {
  let dir = path.resolve(start)
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** 清掉 Playwright 默认 outputDir（失败时它会在那里写 error-context.md；证据我们另存 artifacts）。 */
async function cleanPlaywrightDefaultOutputDir() {
  const packageDir = nearestPackageJsonDir(process.cwd())
  if (packageDir === null) return
  const outputDir = path.join(packageDir, 'test-results')
  if (!existsSync(outputDir)) return
  const looksLikePlaywright = readdirSync(outputDir).some(
    (entry) => entry === '.last-run.json' || entry.startsWith('tests-'),
  )
  if (!looksLikePlaywright) return
  await rm(outputDir, { recursive: true, force: true })
  console.log(`[k13] 已清掉 Playwright 默认输出目录：${outputDir}`)
}

const RESULTS_DIR = path.join(ISO_ARTIFACTS, 'results')

/** 每页结果落盘：失败会让 Playwright 重启 worker，汇总测试要能读到前面 worker 的成绩。 */
function persistResult(row) {
  try {
    mkdirSync(RESULTS_DIR, { recursive: true })
    writeFileSync(path.join(RESULTS_DIR, `${row.key}.json`), `${JSON.stringify(row, null, 2)}\n`, 'utf8')
  } catch {
    // 落盘失败不影响该页断言本身；汇总会把它当缺失
  }
}

/** 汇总用：磁盘上的结果 + 本 worker 内存里的结果。 */
function loadResults() {
  const merged = new Map()
  try {
    for (const file of readdirSync(RESULTS_DIR)) {
      if (!file.endsWith('.json')) continue
      try {
        const row = JSON.parse(readFileSync(path.join(RESULTS_DIR, file), 'utf8'))
        if (row && typeof row.key === 'string') merged.set(row.key, row)
      } catch {
        // 坏文件跳过
      }
    }
  } catch {
    // 目录不存在（首轮还没有结果）
  }
  for (const [key, value] of state.results) merged.set(key, value)
  return merged
}

function markFailed(reason) {
  try {
    writeFileSync(FAILED_FLAG, `${reason}\n`, 'utf8')
  } catch {
    // 标记写不了也不该掩盖测试本身的失败
  }
}

test.beforeAll(async () => {
  test.setTimeout(300_000)
  try {
    assertIsolatedHome()
    const firstWorker = isFirstWorkerOfRun()
    if (firstWorker) {
      await rm(FAILED_FLAG, { force: true })
      await rm(ISO_ARTIFACTS, { recursive: true, force: true })
      await mkdir(ISO_ROOT, { recursive: true })
      await writeFile(RUN_STAMP, `${JSON.stringify({ runId: RUN_ID, startedAt: new Date().toISOString() })}\n`, 'utf8')
    }
    const overrides = parseOverrides()
    if (Object.keys(overrides).length > 0) {
      console.log(`[k13] 使用包覆盖（反向验证/调试）：${JSON.stringify(overrides)}`)
    }
    state.env = await startDshEnvironment({ overrides, cleanArtifacts: firstWorker })
    console.log(`[k13] 隔离 DSH 已启动：${state.env.tokenUrl}`)
    // 发布态验收：运行时必须真的准备好（uv + Python 3.12 + 依赖），否则六页 Horon 的请求会退化成
    // 503/404，而白名单已经是 0 条——所以这里先失败，不把「没准备好」记成页面问题。
    if (state.env.runtime === null || state.env.runtime.ready !== true) {
      throw new Error(
        `Horon 本地运行时没有准备好（白名单 0 条，页面需要真数据）：${state.env.runtime?.error ?? 'runtime is null'}`,
      )
    }
    console.log(`[k13] DSH_HOME=${ISO_DSH_HOME}（DSH 进程 /proc environ 已核对）`)
    console.log(`[k13] 已装现役装配：${state.env.installed.map((entry) => entry.packageName).join(', ')}`)

    const existing = readBaselineFile()
    if (existing === null || UPDATE_BASELINE) {
      state.baseline = await discoverBaseline(state.env.tokenUrl)
      console.log(`[k13] baseline 已写入 ${BASELINE_PATH}（${state.baseline.cockpit.pages.length} 个页面）`)
    } else {
      state.baseline = existing
    }
    state.allowed = state.baseline.allowedFailures ?? DEFAULT_ALLOWED_FAILURES
  } catch (error) {
    markFailed(`beforeAll 失败：${error?.message ?? error}`)
    throw error
  }
})

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== 'passed') markFailed(`测试失败：${testInfo.title}（${testInfo.status}）`)
})

test.afterAll(async () => {
  test.setTimeout(90_000)
  const keepArtifacts = existsSync(FAILED_FLAG)
  const result = state.env === null ? { errors: [], portFree: true } : await state.env.stop({ keepArtifacts })
  await cleanPlaywrightDefaultOutputDir()
  if (!keepArtifacts) await rm(RUN_STAMP, { force: true })
  console.log(
    `[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 ${PORT} ${result.portFree ? `空闲（ss -ltnp | grep ${PORT} 为空）` : '仍被占用'}；` +
      (keepArtifacts
        ? `失败，保留 artifacts（截图 / trace / DSH 日志）：${ISO_ARTIFACTS}`
        : '临时目录已删除（home / home-user / stage / certs / artifacts）'),
  )
  if (result.errors.length > 0) throw new Error(`清理失败：${result.errors.join('；')}`)
  if (!result.portFree) throw new Error(`端口 ${PORT} 没有释放`)
})

// ── 1. 目录与 baseline 一致（双源防漂移）────────────────────────────────────
test('页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）', async () => {
  const baselinePages = state.baseline.cockpit.pages.map(({ key, label, plugin, selector }) => ({
    key,
    label,
    plugin,
    selector,
  }))
  const catalogPages = PAGE_CATALOG.map(({ key, label, plugin, selector }) => ({ key, label, plugin, selector }))
  expect.soft(
    catalogPages,
    'page-catalog.mjs 与 baseline.json 的页面目录不一致（key / 顺序 / 标签 / 选择器）：' +
      '两处必须同步；改了页面目录就重录 baseline（K13_UPDATE_BASELINE=1）。',
  ).toEqual(baselinePages)

  const normalizeAllowed = (list) =>
    (list ?? []).map(({ method, path: rulePath, status, why }) => ({ method, path: rulePath, status, why }))
  const baselineAllowed = normalizeAllowed(state.baseline.allowedFailures)
  const catalogAllowed = normalizeAllowed(DEFAULT_ALLOWED_FAILURES)
  expect.soft(
    catalogAllowed,
    'page-catalog.mjs 的 DEFAULT_ALLOWED_FAILURES 与 baseline.json 的 allowedFailures 不一致：' +
      '白名单只能一处为准，两处必须逐条相同（method / 路径 / 状态码 / why）。',
  ).toEqual(baselineAllowed)
})

// ── 2. 驾驶舱标签与 baseline 一致（顺序 / key / 标签）─────────────────────────
test('驾驶舱标签与 baseline 一致（顺序 / key / 标签）', async ({ browser }) => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, state.env.tokenUrl)
    const tabs = await readTabs(page)
    const expectedLabels = state.baseline.cockpit.pages.map((entry) => entry.label)
    const expectedKeys = state.baseline.cockpit.pages.map((entry) => entry.key)

    // 逐个点开标签，从驾驶舱自己的 localStorage 读运行期 key（不是从 baseline 反推）。
    const runtimeKeys = []
    for (let index = 0; index < tabs.length; index += 1) {
      await page.locator(COCKPIT_ENTRY.tab).nth(index).click()
      await page.waitForTimeout(100)
      runtimeKeys.push(await readActiveKey(page))
    }

    const missing = state.baseline.cockpit.pages
      .filter((entry) => !tabs.includes(entry.label))
      .map((entry) => `${entry.label}（${entry.key}）`)
    const extra = tabs.filter((label) => !expectedLabels.includes(label))
    expect(
      tabs,
      `驾驶舱标签与 baseline 不一致。\n` +
        `  期望（顺序）：${JSON.stringify(expectedLabels)}\n` +
        `  实际（顺序）：${JSON.stringify(tabs)}\n` +
        `  缺失页面：${missing.join('、') || '无'}\n` +
        `  多出标签：${extra.join('、') || '无'}\n` +
        '  提示：缺失页面通常是该页面的 client 入口没加载或没有登记到 cockpit.page。',
    ).toEqual(expectedLabels)

    const keyMismatch = expectedKeys.findIndex((key, index) => runtimeKeys[index] !== key)
    const describeKeys = () =>
      expectedKeys
        .map((key, index) => `  [${index}] ${expectedLabels[index]}：baseline=${JSON.stringify(key)} 运行期=${JSON.stringify(runtimeKeys[index] ?? null)}`)
        .join('\n')
    expect(
      runtimeKeys,
      `驾驶舱页面的运行期 key 与 baseline 不一致（cockpit.page 登记 key 被改，或标签与页面串位）。\n` +
        (keyMismatch === -1
          ? ''
          : `  第一个不一致在第 ${keyMismatch + 1} 个页面「${expectedLabels[keyMismatch]}」：` +
            `baseline=${JSON.stringify(expectedKeys[keyMismatch])}，运行期=${JSON.stringify(runtimeKeys[keyMismatch] ?? null)}\n`) +
        `  逐条对照：\n${describeKeys()}`,
    ).toEqual(expectedKeys)
  } finally {
    await context.close().catch(() => {})
  }
})

// ── 3. 每个页面各一条测试：点开 → 根元素出现 → key 对得上 → 控制台/异常/请求干净 ──
for (const pageSpec of TEST_PAGES) {
  test(`页面可打开：${pageSpec.label}（${pageSpec.key}）`, async ({ browser }) => {
    const entry = state.baseline.cockpit.pages.find((candidate) => candidate.key === pageSpec.key)
    if (entry === undefined) throw new Error(`baseline 里没有页面 ${pageSpec.key}`)

    const context = await browser.newContext(CONTEXT_OPTIONS)
    const page = await context.newPage()
    const rec = attachRecorders(page)
    let tracing = false
    let ok = false
    try {
      await context.tracing.start({ screenshots: true, snapshots: true })
      tracing = true

      await openCockpit(page, state.env.tokenUrl)
      const tabs = await readTabs(page)
      const index = tabs.indexOf(entry.label)
      if (index === -1) {
        throw new Error(
          `页面「${entry.label}」（${entry.key}）不在驾驶舱标签里。实际标签：${JSON.stringify(tabs)}。` +
            '该页面的 client 入口可能没加载或没登记到 cockpit.page。',
        )
      }
      // 第一个标签在打开驾驶舱时就渲染了：先切走再切回，才能量到真实挂载耗时。
      if (index === 0 && tabs.length > 1) {
        await page.locator(COCKPIT_ENTRY.tab).nth(1).click()
        await page.waitForTimeout(250)
      }

      const startedAt = performance.now()
      await page.locator(COCKPIT_ENTRY.tab).nth(index).click()
      const activeKey = await readActiveKey(page)
      expect(
        activeKey,
        `页面「${entry.label}」的运行期 key 是 ${JSON.stringify(activeKey)}，` +
          `与 baseline 的 ${JSON.stringify(entry.key)} 不一致（cockpit.page 登记 key 被改了或页面串位）`,
      ).toBe(entry.key)
      await page.locator(entry.selector).first().waitFor({ state: 'visible', timeout: 15_000 })
      const durationMs = Math.round(performance.now() - startedAt)

      const wrapper = page.locator(
        `.dwc-content > [data-plugin="${entry.plugin}"][data-slot="cockpit.page"]`,
      )
      expect(
        await wrapper.count(),
        `页面「${entry.label}」（${entry.key}）的宿主包装 data-plugin=${entry.plugin} 没有出现`,
      ).toBeGreaterThan(0)

      // 给页面挂载后的异步请求（如 horon 的状态探测）一点时间落进记录里。
      await page.waitForTimeout(800)

      const result = classify(rec, state.allowed)
      const detail = `页面「${entry.label}」（${entry.key}）`
      expect(result.pageErrors, `${detail} 有未捕获异常：${JSON.stringify(result.pageErrors)}`).toEqual([])
      // 先报失败请求自身（带 method），再报浏览器为它打的资源类 console error —— 白名单含 method，
      // 同路径不同方法时先看到的是「哪个 method 的请求没被放行」。
      expect(
        result.unexpectedFailed,
        `${detail} 有不在白名单里的失败请求（method + 路径 + 状态码都要对得上）：${JSON.stringify(result.unexpectedFailed)}`,
      ).toEqual([])
      expect(
        result.unexpectedRequestFailures,
        `${detail} 有网络层失败请求：${JSON.stringify(result.unexpectedRequestFailures)}`,
      ).toEqual([])
      expect(
        result.unexpectedConsole,
        `${detail} 有不在白名单里的控制台 error：${JSON.stringify(result.unexpectedConsole)}`,
      ).toEqual([])

      const row = {
        key: entry.key,
        label: entry.label,
        durationMs,
        consoleErrors: result.unexpectedConsole.length,
        pageErrors: result.pageErrors.length,
        failedRequests: result.unexpectedFailed.length,
        whitelisted: result.whitelisted,
      }
      state.results.set(entry.key, row)
      persistResult(row)
      ok = true
      console.log(
        `[k13] 页面「${entry.label}」（${entry.key}）已打开：点开到渲染完成 ${durationMs}ms；` +
          `控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 ${result.whitelisted.length} 条）`,
      )
    } catch (error) {
      markFailed(`页面「${entry.label}」（${entry.key}）检查失败：${error.message}`)
      const safeKey = entry.key.replace(/[^a-zA-Z0-9_-]/g, '_')
      await page
        .screenshot({ path: path.join(ISO_ARTIFACTS, `fail-${safeKey}.png`) })
        .catch(() => {})
      if (tracing) {
        await context.tracing
          .stop({ path: path.join(ISO_ARTIFACTS, `fail-${safeKey}-trace.zip`) })
          .catch(() => {})
        tracing = false
      }
      const dump =
        `\n  已记录：console errors=${JSON.stringify(rec.consoleErrors)}` +
        `\n  page errors=${JSON.stringify(rec.pageErrors)}` +
        `\n  failed responses=${JSON.stringify(rec.failedResponses)}` +
        `\n  request failures=${JSON.stringify(rec.requestFailures)}`
      throw new Error(`页面「${entry.label}」（${entry.key}）检查失败：${error.message}${dump}`, { cause: error })
    } finally {
      if (tracing) await context.tracing.stop().catch(() => {})
      await context.close().catch(() => {})
      if (!ok) markFailed(`页面「${entry.label}」（${entry.key}）没有通过`)
    }
  })
}

// ── 4. 默认装配自洽：只装 dsh-harness，凭证门面行生效、内置 credentials 行被停用 ──
// 环境里有 `harness-credentials` 的 vaultwarden 用户层补丁（`beforeAll` 的 `writeProfileConfig`）；
// 这一条断言的是装配层（bundle patch / 启动日志 / registry），不受补丁影响。无补丁的默认 local
// 装配下凭证库页的端到端（「Vaultwarden 后端未启用」+ state backend local）由
// `tools/harness-manifest/check-isolated.mjs` 覆盖（见本目录 README「与其它脚本的分工」）。
test('默认装配自洽：只装 dsh-harness，凭证门面行 harness-credentials ACTIVE，日志无未激活/重复注册', async () => {
  // 1) 只装装配包：12 个页面（含凭证库）全是 `dsh-harness` 的模块页面，旧插件包一个都不装。
  const installed = state.env.installed.map((entry) => entry.packageName)
  expect(installed, '现役装配只应装 dsh-harness（旧插件包都已删）').toEqual(['dsh-harness'])

  // 2) 内置 credentials 行（@deepseek-ai/dsh-credentials-local）由装配包的 bundle 补丁
  //    （disableRows）在 `- insert:` 之前停用；不关它就会和门面行抢同一个 credentials 服务名。
  const bundlePatch = readFileSync(path.join(state.env.harnessStage, 'cordis.patch.yml'), 'utf8')
  const insertAt = bundlePatch.indexOf('- insert:')
  expect(insertAt, '装配包的 cordis.patch.yml 里找不到 `- insert:` 段').toBeGreaterThan(0)
  expect(
    bundlePatch.slice(0, insertAt),
    '装配包的 bundle 补丁没有在 insert 之前停用内置 credentials 行（disableRows 没生成进 cordis.patch.yml）',
  ).toContain("- id: credentials\n  name: '@deepseek-ai/dsh-credentials-local'\n  disabled: true")

  // 3) 启动日志：没有行「did not activate」（插件行没激活），也没有「has been registered」
  //    （重复注册同名服务——内置 credentials 行若还开着，门面行的 ctx.provide('credentials')
  //    会抛 service "credentials" has been registered，整行激活失败）。
  const log = state.env.dsh.log()
  expect(log, `DSH 启动日志里有未激活的插件行（did not activate）：\n${log}`).not.toContain('did not activate')
  expect(log, `DSH 启动日志里有重复注册的服务（has been registered）：\n${log}`).not.toContain('has been registered')

  // 4) 门面行真的生效：匿名路由 GET /api/harness/registry 里 harness-credentials 行 ACTIVE。
  const response = await fetch(new URL('/api/harness/registry', state.env.tokenUrl))
  expect(response.status, 'GET /api/harness/registry 应返回 200（匿名路由）').toBe(200)
  const registry = await response.json()
  expect(registry.loaderAvailable, '内核读不到 Loader 行状态（loader.entries() 不可用）').toBe(true)
  expect(registry.missingRowNames, '装配里的模块行有缺失（有行没加载进来）').toEqual([])

  const row = registry.rows.find((candidate) => candidate.name === 'dsh-harness/credentials')
  expect(row, `registry.rows 里没有凭证门面行 harness-credentials（实际：${JSON.stringify(registry.rows)}）`).toBeTruthy()
  expect(
    { id: row.id, present: row.present, disabled: row.disabled, fiberState: row.fiberState, active: row.active },
    `凭证门面行 harness-credentials 不是 ACTIVE（fiberState=${row.fiberState}，disabled=${row.disabled}，present=${row.present}）`,
  ).toEqual({ id: 'harness-credentials', present: true, disabled: false, fiberState: 'ACTIVE', active: true })
  expect(registry.activeRowNames, 'activeRowNames 里没有 dsh-harness/credentials').toContain('dsh-harness/credentials')
  expect(registry.activeModules, 'activeModules 里没有 credentials 模块（门面行没生效）').toContain('credentials')
})

// ── 5. 凭证库页（默认装配 + 假 Vaultwarden）：已连接 + 连接设置对话框 ──────────────
test('凭证库页（默认装配 + 假 Vaultwarden）：状态已连接，连接设置显示假账号与地址', async ({ browser }) => {
  const mock = state.env.mock
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, state.env.tokenUrl)
    const tabs = await readTabs(page)
    const index = tabs.indexOf('凭证库')
    expect(index, `驾驶舱里没有「凭证库」标签。实际标签：${JSON.stringify(tabs)}`).toBeGreaterThanOrEqual(0)
    await page.locator(COCKPIT_ENTRY.tab).nth(index).click()
    await page.locator('.dsh-cv-page').waitFor({ state: 'visible', timeout: 15_000 })

    // 状态徽章：页面读 /api/credentials-vaultwarden/state，连上假 Vaultwarden 后是 ready →
    // 文案「已连接」（zh 文案表的 stateReady）。连接中/未配置/降级都不是这条。
    const badge = page.locator('.dsh-cv-page .dsh-cv-head-actions .ds-badge')
    await expect(badge, '凭证库页的状态徽章应显示「已连接」（state: ready）').toContainText('已连接', {
      timeout: 20_000,
    })
    expect(
      await page.locator('.dsh-cv-page .dsh-cv-banner').count(),
      '已连接时不应出现未配置 / 降级 / 连接中横幅',
    ).toBe(0)

    // 假 Vaultwarden 每次都是全新的空库：凭证列表是空状态（不碰列表内容本身）。
    await expect(page.locator('.dsh-cv-page'), '空库时凭证列表应显示空状态「还没有凭证」').toContainText('还没有凭证')

    // 连接设置对话框：假 Vaultwarden 的账号与地址（取运行期 mock 的值，不写死）。
    await page.locator('.dsh-cv-page .dsh-cv-head-actions').getByRole('button', { name: '连接设置', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor({ state: 'visible', timeout: 10_000 })
    await expect(dialog, `连接设置对话框里应有假 Vaultwarden 的账号 ${mock.account}`).toContainText(mock.account)
    await expect(dialog, `连接设置对话框里应有假 Vaultwarden 的地址 ${mock.url}`).toContainText(mock.url)
    await expect(dialog, '连接设置对话框里应显示当前后端是 vaultwarden（显式选择，不是默认的 local）').toContainText(
      'vaultwarden',
    )

    // 关闭对话框（底边「关闭」按钮），对话框消失。
    await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
    await expect(dialog, '点了「关闭」后连接设置对话框应消失').toHaveCount(0)
  } finally {
    await context.close().catch(() => {})
  }
})

// ── 6. 汇总：所有页面都打开过，控制台 0 error，并打出每页耗时 ──────────────────
test('汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）', async () => {
  const pages = state.baseline.cockpit.pages
  const results = loadResults()
  const missing = pages.filter((entry) => !results.has(entry.key)).map((entry) => `${entry.label}（${entry.key}）`)
  expect(missing, `以下页面没有跑出结果（测试失败或未执行）：${missing.join('、')}`).toEqual([])

  const rows = pages.map((entry) => results.get(entry.key))
  const totalConsole = rows.reduce((sum, row) => sum + row.consoleErrors, 0)
  const totalPageErrors = rows.reduce((sum, row) => sum + row.pageErrors, 0)
  const totalFailed = rows.reduce((sum, row) => sum + row.failedRequests, 0)
  const totalWhitelisted = rows.reduce((sum, row) => sum + row.whitelisted.length, 0)

  console.log(`[k13] 驾驶舱 ${pages.length} 个页面全部打开过；每页耗时（点开标签 → 页面根元素可见）：`)
  for (const entry of pages) {
    const row = results.get(entry.key)
    console.log(
      `  - ${entry.label}（${entry.key}）：${row.durationMs} ms；控制台 error ${row.consoleErrors}；` +
        `未捕获异常 ${row.pageErrors}；失败请求 ${row.failedRequests}` +
        (row.whitelisted.length > 0 ? `；白名单命中 ${row.whitelisted.length} 条` : ''),
    )
  }
  console.log(
    `[k13] 合计：控制台 error ${totalConsole}；未捕获异常 ${totalPageErrors}；失败请求 ${totalFailed}（白名单命中 ${totalWhitelisted} 条）`,
  )
  await writeFile(
    path.join(ISO_ARTIFACTS, 'page-timings.json'),
    `${JSON.stringify({ recordedAt: new Date().toISOString(), pages: rows }, null, 2)}\n`,
    'utf8',
  ).catch(() => {})

  expect(totalConsole, '控制台 error 合计应为 0').toBe(0)
  expect(totalPageErrors, '未捕获异常合计应为 0').toBe(0)
  expect(totalFailed, '失败请求合计应为 0').toBe(0)
  for (const entry of pages) {
    expect(results.get(entry.key).durationMs, `${entry.label} 的耗时应是正数`).toBeGreaterThan(0)
  }
})
