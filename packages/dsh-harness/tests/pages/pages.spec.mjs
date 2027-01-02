/**
 * K13 · 整包页面测试（Playwright）。
 *
 * 验收命令（在 packages/dsh-harness 下）：
 *   pnpm exec playwright test
 *
 * 这一份 spec 做十件事：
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
 *   7. 设计系统 72 组合矩阵（3 设计 × 2 明暗 × 12 页；页面清单从 module.json 派生，不硬编码）：
 *      每页断言页面根 `.dsh-ds`、`html[data-ds-design]`、`body[data-ds-dark-theme]`、角色/阶梯 token
 *      （20 + 24 项）、宿主 `--dsw-*` token（纯色/长度逐项比，`color-mix` 跳过并记数）、代表元素
 *      `.ds-*` 的 kit 期望样式（命中即按 recipe 硬断言）、每页默认状态必须出现的代表元素下限
 *      （`PAGE_ELEMENT_REQUIREMENTS`，缺了硬失败）、设计系统页「按需示例」探针（示例区只渲染当前
 *      选中的契约，所以 card / list-item / switch 要真去点：检索并选中契约后再验，见
 *      `DESIGN_SYSTEM_ON_DEMAND`）、控制台/异常/失败请求 0；
 *   8. 行为场景：系统明暗切换（prefers-color-scheme）、冷启动直达业务页、离开设计页样式不消失、
 *      跨窗口同步（storage 事件只采用不写回）、弹窗内切主题、窄面板 390px、键盘（设计页主题卡片
 *      Tab/Enter/Space + 凭证库连接设置弹窗 Tab 循环 / Esc 关闭 / 焦点恢复）、第三方 `--dsw-*`
 *      覆盖共存、设计资料服务 503 时设计库错误态/重试/不残留旧 iframe 且主题与业务页不受影响；
 *   9. 首屏网络：设计页首屏不请求资料库接口（含 `/list`）、不加载其他页面块；
 *      冷启动直达业务页不加载设计页块与其他页面块；请求清单写 artifacts/first-screen.json；
 *  10. 整包禁用/启用、卸载、缺 theme 服务降级由 `modules/shell/test/shell.theme.test.mjs` 单测覆盖；
 *      K13 隔离实例不重启 DSH，所以这里不重复（矩阵/行为场景跑的是隔离实例的现役构建）。
 *
 * 证据落盘：矩阵/行为/首屏结果先写 `iso-k13/artifacts/{matrix.json,behavior.json,first-screen.json}`，
 * afterAll 在清理临时目录前导出到 `docs/plan/design-system/evidence/constraints/k13/`（通过时
 * artifacts 按既有约定删除，证据仍保留在 evidence 目录）。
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
import { copyFile, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { COCKPIT_ENTRY, DEFAULT_ALLOWED_FAILURES, HORON_OVERVIEW, PAGE_CATALOG, PRESET_OVERVIEW, isPresetSubpage, isTopLevelPage } from './page-catalog.mjs'
import {
  CLEAN_ELEMENT_FILTER,
  DESIGN_SYSTEM_ON_DEMAND,
  MATRIX_MODES,
  PAGE_MARKER_ATTR,
  REPRESENTATIVE_PROBES,
  elementExpectations,
  matrixDesigns,
  matrixPageChunk,
  matrixPages,
  matrixPendingMigration,
  matrixTokenCheck,
  pageElementRequirements,
} from './matrix-targets.mjs'
import {
  assertIsolatedHome,
  dshVersion,
  ISO_ARTIFACTS,
  ISO_DSH_HOME,
  ISO_ROOT,
  parseOverrides,
  PORT,
  startDshEnvironment,
  WORKTREE_ROOT,
} from './start-dsh.mjs'

// boundaries 禁止 packages 静态 import tools；动态 URL 复用 tools/design/system 的
// browser / design-data 单一真源（不抄第二份数值表；browser.mjs 的 loadPlaywright 是同款先例）。
const SYSTEM_LIB = path.join(WORKTREE_ROOT, 'tools/design/system/lib')
const {
  DESIGN_BASE_STYLE_ATTR,
  DESIGN_STORAGE_KEY,
  colorsEqual,
  lengthsEqual,
  valuesEqual,
} = await import(pathToFileURL(path.join(SYSTEM_LIB, 'browser.mjs')).href)
const { expectedDesign } = await import(pathToFileURL(path.join(SYSTEM_LIB, 'design-data.mjs')).href)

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
// 设计偏好键（`libs/ui/src/store.ts` 的冻结对外键；矩阵用 addInitScript 在页面脚本前写入，
// 等价于用户上次选了该设计；不直接改 html 属性伪造）。
const DESIGN_KEY_STORAGE = DESIGN_STORAGE_KEY
// 设计系统页自己的页面级样式节点属性（入口常驻基础样式用 `data-dsh-design-base`，两者不冲突）。
const DESIGN_PAGE_STYLE_ATTR = 'data-dsh-design-system-page'
// K13 证据目录：artifacts 通过时会被清掉，所以 afterAll 在清理前把汇总 JSON 导出到这里。
const EVIDENCE_DIR = process.env.K13_EVIDENCE_DIR ?? path.join(WORKTREE_ROOT, 'docs/plan/design-system/evidence/constraints/k13')
const MATRIX_DIR = path.join(ISO_ARTIFACTS, 'matrix')
const AGENT_EVIDENCE = ['agent-live-edit.png', 'agent-editor-narrow.png']
// 矩阵/行为场景在模块加载时从 module.json 派生页面与设计清单（不硬编码 12 页 / 3 设计）。
const MATRIX_PAGES = matrixPages()
const MATRIX_DESIGNS = matrixDesigns()
const MATRIX_PAGE_CHUNKS = MATRIX_PAGES.map((page) => ({
  key: page.key,
  marker: page.marker,
  chunk: matrixPageChunk(page),
}))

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
const TEST_PAGES = (!UPDATE_BASELINE && initialBaseline?.cockpit?.pages?.length ? initialBaseline.cockpit.pages : PAGE_CATALOG).map(
  (page) => ({ key: page.key, label: page.label }),
)

const state = {
  env: null,
  baseline: null,
  allowed: DEFAULT_ALLOWED_FAILURES,
  results: new Map(),
}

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

/**
 * 带令牌打开页面 → 进驾驶舱 → 等驾驶舱根元素与标签就绪。
 * options.activeKey：在打开驾驶舱前预置 `dsh-cockpit:active`（冷启动直达某页用；与用户上次停留的
 * 标签等价，不伪造页面根）。
 */
async function openCockpit(page, tokenUrl, options = {}) {
  await page.goto(tokenUrl, { waitUntil: 'domcontentloaded' })
  const collectionRow = page.locator(COCKPIT_ENTRY.collectionRow)
  await collectionRow.waitFor({ state: 'visible', timeout: 20_000 })
  await dismissStartupDialogs(page)
  if (typeof options.activeKey === 'string' && options.activeKey !== '') {
    await page.evaluate(
      ({ key, value }) => {
        try {
          localStorage.setItem(key, value)
        } catch {
          // 存储不可用时保持默认首屏；该场景会按实际挂载页失败并给出提示。
        }
      },
      { key: ACTIVE_KEY_STORAGE, value: options.activeKey },
    )
  }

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

// ── 矩阵 / 行为场景 / 首屏网络共用的小工具 ──────────────────────────────────────

function readJsonArtifact(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonArtifact(file, value) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** 行为 / 首屏场景按 key 合并落盘（失败重启 worker 后仍保留前面场景的记录）。 */
function mergeScenario(fileName, key, record) {
  const file = path.join(ISO_ARTIFACTS, fileName)
  const current = readJsonArtifact(file, { scenarios: {} })
  current.scenarios = { ...(current.scenarios ?? {}), [key]: { recordedAt: new Date().toISOString(), ...record } }
  current.recordedAt = new Date().toISOString()
  writeJsonArtifact(file, current)
}

const mergeBehavior = (key, record) => mergeScenario('behavior.json', key, record)
const mergeFirstScreen = (key, record) => mergeScenario('first-screen.json', key, record)

/** 新建带设计偏好 / 明暗 / 视口的上下文（设计偏好用 addInitScript 在页面脚本前写存储键）。 */
async function newThemedContext(browser, { design, mode = 'light', viewport = VIEWPORT } = {}) {
  const context = await browser.newContext({ ...CONTEXT_OPTIONS, viewport, colorScheme: mode })
  if (design !== undefined) {
    await context.addInitScript(
      ({ key, value }) => {
        try {
          localStorage.setItem(key, value)
        } catch {
          // 存储不可用：页面会退回默认设计，矩阵断言会按实际值报错。
        }
      },
      { key: DESIGN_KEY_STORAGE, value: design },
    )
  }
  return context
}

/** 精确点驾驶舱某个标签（按完整标签文字匹配，避免「技能」误点「技能预设」）。 */
async function clickCockpitTab(page, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const tab = page
    .locator(COCKPIT_ENTRY.tab)
    .filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) })
    .first()
  await tab.click({ timeout: 10_000 })
  await page.waitForTimeout(120)
}

/**
 * 会话观测页一进来就自动弹共享 Dialog「选择会话」（portal 到 body，不在页面根作用域内）。
 * 这里核对弹窗的唯一标题、共享 portal 作用域，以及弹窗里的原生 Select / 筛选 Input / 按钮都可见；
 * 随后按 Esc 收起，避免遮罩挡住逐页迭代的标签点击。页面根只保留工具栏与五个分区 Button，
 * 由 `PAGE_ELEMENT_REQUIREMENTS['session-observe']` 断言；选择/筛选/切换行为由模块测试与隔离冒烟覆盖。
 */
async function dismissSessionPicker(page) {
  const dialog = page.getByRole('dialog', { name: '选择会话', exact: true })
  await expect(dialog, '进入会话观测页应自动弹出共享 Dialog「选择会话」').toBeVisible({ timeout: 10_000 })
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(
    await dialog.evaluate((element) => element.closest('[data-ds-portal]')?.classList.contains('dsh-ds') === true),
    '「选择会话」应渲染在共享 Dialog 的 portal 作用域（.dsh-ds[data-ds-portal]）里',
  ).toBe(true)
  await expect(dialog.getByRole('combobox', { name: '会话', exact: true })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '筛选会话', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '刷新列表', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '查看会话', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog, '「选择会话」弹窗应按 Esc 关闭').toHaveCount(0, { timeout: 5_000 })
}

async function openCatalogPage(page, entry) {
  const target = PAGE_CATALOG.find((candidate) => candidate.key === entry.key)
  if (target === undefined) throw new Error(`页面目录缺少 ${entry.key}`)
  if (target.module === HORON_OVERVIEW.module) {
    const workspace = page.locator(HORON_OVERVIEW.selector)
    if (!(await workspace.isVisible())) await clickCockpitTab(page, HORON_OVERVIEW.label)
    await expect(workspace).toBeVisible({ timeout: 15_000 })
    const selector = `[data-horon-view="${target.key}"]`
    const navigation = workspace.locator(selector)
    if (await navigation.isVisible()) {
      await navigation.click({ timeout: 10_000 })
    } else {
      await workspace.locator('[data-horon-menu]').click({ timeout: 10_000 })
      await page.getByRole('dialog').locator(selector).click({ timeout: 10_000 })
    }
  } else if (isPresetSubpage(target)) {
    await clickCockpitTab(page, PRESET_OVERVIEW.label)
    if (target.key === 'context-domains-presets') {
      await page.locator(PRESET_OVERVIEW.selector).evaluate((element, key) =>
        element.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', { bubbles: true, detail: key })), target.key)
    } else {
      await page.locator(`[data-profile-view="${target.key}"]`).click({ timeout: 10_000 })
    }
  } else {
    await clickCockpitTab(page, target.label)
  }
  const root = page.locator(target.selector)
  await expect(root).toBeVisible({ timeout: 20_000 })
  await expect(root).toHaveCount(1)
  if (target.key === 'session-observe') await dismissSessionPicker(page)
}

/** 读主题状态：页面根（按 marker 定位，不依赖页面内部类名）的 token + 宿主 body token + 样式节点。 */
async function readThemeState(page, marker) {
  return page.evaluate(
    ({ markerAttr, markerValue, baseAttr, pageAttr }) => {
      const root = markerValue
        ? document.querySelector(`[${markerAttr}="${markerValue}"]`)
        : document.querySelector('.dsh-ds')
      const rootStyle = root === null ? null : getComputedStyle(root)
      const bodyStyle = getComputedStyle(document.body)
      return {
        design: document.documentElement.getAttribute('data-ds-design'),
        themeSource: document.documentElement.getAttribute('data-ds-theme-source'),
        bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
        baseStyle: document.querySelector(`style[${baseAttr}]`) !== null,
        pageStyle: document.querySelector(`style[${pageAttr}]`) !== null,
        rootFound: root !== null,
        rootClasses: root === null ? [] : Array.from(root.classList),
        rootBg: rootStyle?.getPropertyValue('--bg').trim() ?? '',
        rootText: rootStyle?.getPropertyValue('--text').trim() ?? '',
        rootAccent: rootStyle?.getPropertyValue('--accent').trim() ?? '',
        rootFontXs: rootStyle?.getPropertyValue('--fs-xs').trim() ?? '',
        rootRadiusSm: rootStyle?.getPropertyValue('--r-sm').trim() ?? '',
        rootCtlMd: rootStyle?.getPropertyValue('--ctl-md').trim() ?? '',
        hostBase: bodyStyle.getPropertyValue('--dsw-alias-bg-base').trim(),
        hostBrand: bodyStyle.getPropertyValue('--dsw-alias-brand-primary').trim(),
        hostRadiusPanel: bodyStyle.getPropertyValue('--dsw-radius-panel').trim(),
      }
    },
    {
      markerAttr: PAGE_MARKER_ATTR,
      markerValue: marker ?? null,
      baseAttr: DESIGN_BASE_STYLE_ATTR,
      pageAttr: DESIGN_PAGE_STYLE_ATTR,
    },
  )
}

/** 等主题真的落到 DOM：html 设计 id、body 明暗属性、宿主 `--dsw-alias-bg-base` 都对上。 */
async function waitForThemeApplied(page, { design, mode, expectedHostBase, timeout = 10_000 }) {
  await page
    .waitForFunction(
      ({ designId, dark, hostBase }) => {
        if (document.documentElement.getAttribute('data-ds-design') !== designId) return false
        if (document.body.hasAttribute('data-ds-dark-theme') !== dark) return false
        const value = getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim().toLowerCase()
        return value === hostBase.toLowerCase()
      },
      { designId: design, dark: mode === 'dark', hostBase: expectedHostBase },
      { timeout, polling: 100 },
    )
    .catch(() => {
      // 超时不在这里抛：调用方随后读实际值并给出带 design/mode/page 的失败信息。
    })
}

/** 矩阵单页快照：页面根 token、宿主 token、html/body 标记、代表元素计算样式。 */
async function readMatrixSnapshot(page, { marker, rootVars, hostVars, probes }) {
  return page.evaluate(
    ({ markerAttr, markerValue, rootVarNames, hostVarNames, probeList, cleanSuffix }) => {
      const root = document.querySelector(`[${markerAttr}="${markerValue}"]`)
      if (root === null) return { rootFound: false }
      const rootStyle = getComputedStyle(root)
      const rootValues = {}
      for (const name of rootVarNames) rootValues[name] = rootStyle.getPropertyValue(name).trim()
      const bodyStyle = getComputedStyle(document.body)
      const hostValues = {}
      for (const name of hostVarNames) hostValues[name] = bodyStyle.getPropertyValue(name).trim()
      const elements = []
      for (const probe of probeList) {
        // 只取属于「页面根这一层设计作用域」的元素：设计陈列页里有嵌套的
        // `.dsh-ds[data-ds-design="stone"]` 展示块，不能拿别的设计的展示元素当本页代表元素。
        const candidates = Array.from(root.querySelectorAll(probe.selector)).filter(
          (node) => node.closest('.dsh-ds') === root,
        )
        const any = candidates[0] ?? null
        const cleanAll = candidates.filter((node) => node.matches(cleanSuffix))
        const clean = cleanAll[0] ?? null
        if (clean === null) {
          elements.push({
            name: probe.name,
            selector: probe.selector,
            found: false,
            count: 0,
            matching: candidates.length,
            statefulMatch: any !== null,
          })
          continue
        }
        const style = getComputedStyle(clean)
        elements.push({
          name: probe.name,
          selector: probe.selector,
          found: true,
          count: cleanAll.length,
          matching: candidates.length,
          statefulMatch: any !== null && any !== clean,
          tag: clean.tagName.toLowerCase(),
          className: typeof clean.className === 'string' ? clean.className : '',
          classes: Array.from(clean.classList),
          text: (clean.textContent ?? '').trim().slice(0, 40),
          computed: {
            color: style.color,
            backgroundColor: style.backgroundColor,
            fontSize: style.fontSize,
            height: style.height,
            minHeight: style.minHeight,
            borderRadius: style.borderRadius,
            fontWeight: style.fontWeight,
            paddingLeft: style.paddingLeft,
            paddingRight: style.paddingRight,
          },
        })
      }
      return {
        rootFound: true,
        rootClasses: Array.from(root.classList),
        rootValues,
        hostValues,
        htmlDesign: document.documentElement.getAttribute('data-ds-design'),
        htmlThemeSource: document.documentElement.getAttribute('data-ds-theme-source'),
        bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
        elements,
      }
    },
    {
      markerAttr: PAGE_MARKER_ATTR,
      markerValue: marker,
      rootVarNames: rootVars,
      hostVarNames: hostVars,
      probeList: probes.map(({ name, selector }) => ({ name, selector })),
      cleanSuffix: CLEAN_ELEMENT_FILTER,
    },
  )
}

/**
 * 设计系统页「按需示例」探针（`DESIGN_SYSTEM_ON_DEMAND`）。
 *
 * 该页的组件示例只渲染**当前选中的契约**（默认 `button`），所以 `card` / `list-item` / `switch`
 * 这类代表元素不在默认态 DOM 里。这里不放宽断言，而是真的按用户路径点一遍：
 *   切「组件与规范」→ 在组件目录里检索契约名 → 点中该行 → 等详情与示例换成它 →
 *   用与静态探针**完全相同**的 `readMatrixSnapshot` + `elementExpectations` 口径量真实元素
 *   （存在性 / 可见性 / recipe 槽位），断言强度与原「示例墙」时期一致。
 *
 * 结束后清空检索并切回「主题」标签，把页面恢复成默认态，避免影响后续页面与探针。
 * 返回 `{ records, failures }`：`failures` 与静态检查同形状，由调用方并进当次组合的失败清单。
 */
async function probeOnDemandElements(page, { design, marker }) {
  const records = []
  const failures = []
  await page.getByRole('tab', { name: '组件与规范' }).first().click({ timeout: 10_000 })
  const search = page.getByLabel('搜索组件')
  await expect(search, '组件与规范里的组件检索框应可见').toBeVisible({ timeout: 10_000 })
  for (const item of DESIGN_SYSTEM_ON_DEMAND) {
    const probe = REPRESENTATIVE_PROBES.find((candidate) => candidate.name === item.probe)
    if (probe === undefined) {
      failures.push({
        check: 'on-demand-element',
        prop: item.probe,
        expected: 'REPRESENTATIVE_PROBES 里有该探针',
        actual: '未登记',
      })
      continue
    }
    await search.fill(item.contract)
    const row = page.locator(
      `[data-component-list] [data-component-item][data-component-name="${item.contract}"]`,
    )
    await expect(row, `组件目录里检索「${item.contract}」后应只剩该项`).toHaveCount(1, { timeout: 10_000 })
    await row.click({ timeout: 10_000 })
    await expect(
      page.locator(`[data-contract-detail][data-component-name="${item.contract}"]`),
      `选中「${item.contract}」后详情应换成它`,
    ).toBeVisible({ timeout: 10_000 })
    const demo = page.locator(`[${PAGE_MARKER_ATTR}="${marker}"] [data-demo]`).first()
    await expect(demo, `「${item.contract}」的示例区应渲染`).toBeVisible({ timeout: 10_000 })
    const rendered = page.locator(`[${PAGE_MARKER_ATTR}="${marker}"] [data-demo] ${probe.selector}`)
    const visible = (await rendered.count()) > 0 ? await rendered.first().isVisible() : false
    await page.waitForTimeout(120)
    const snapshot = await readMatrixSnapshot(page, { marker, rootVars: [], hostVars: [], probes: [probe] })
    const element = snapshot.elements?.[0] ?? null
    const matching = element?.matching ?? 0
    const record = {
      contract: item.contract,
      name: item.probe,
      selector: element?.selector ?? probe.selector,
      expectedMin: item.min,
      matching,
      clean: element?.count ?? 0,
      found: element?.found === true,
      visible,
      pass: matching >= item.min && visible,
      checked: [],
      skipped: [],
      expectation: null,
    }
    if (!record.pass) {
      failures.push({
        check: 'on-demand-element',
        prop: item.probe,
        expected: `>= ${String(item.min)} 且可见（选中「${item.contract}」后）`,
        actual: `${String(matching)} 个匹配 / visible=${String(visible)}`,
      })
      records.push(record)
      continue
    }
    // 命中后走与静态探针相同的 recipe 口径（期望值仍从 ui-spec.json + designs/*.json 现算）。
    const { expectation, checks, skipped } = elementExpectations(design, item.probe, element.classes)
    for (const spec of checks) {
      const actual = element.computed[spec.prop]
      const ok = valuesEqual(spec.kind, spec.expected, actual)
      record.checked.push({ ...spec, actual, pass: ok })
      if (!ok) {
        failures.push({
          check: `on-demand:${item.probe}`,
          prop: spec.prop,
          expected: spec.expected,
          actual,
        })
      }
    }
    record.expectation = expectation
    record.skipped = skipped
    records.push(record)
    await search.fill('')
  }
  await search.fill('')
  // 回到默认态：主题标签 + 未筛选的组件目录，后续页面/探针不受这次交互影响。
  await page.getByRole('tab', { name: '主题' }).first().click({ timeout: 10_000 }).catch(() => {})
  return { records, failures }
}

function persistMatrixPart(design, mode, combos) {
  writeJsonArtifact(path.join(MATRIX_DIR, `${design}-${mode}.json`), {
    design,
    mode,
    recordedAt: new Date().toISOString(),
    combos,
  })
}

/** 颜色 / 长度断言（带期望值与实际值）。 */
function expectColor(label, expected, actual) {
  expect(colorsEqual(expected, actual), `${label}：期望 ${expected}，实际 ${JSON.stringify(actual)}`).toBe(true)
}

function expectLength(label, expected, actual) {
  expect(lengthsEqual(expected, actual), `${label}：期望 ${expected}，实际 ${JSON.stringify(actual)}`).toBe(true)
}

/** 统一检查未捕获异常 / 失败请求 / 网络层失败 / 控制台 error（可传入场景内局部忽略器，不改白名单）。 */
function expectCleanRecording(rec, label, ignore = {}) {
  const result = classify(rec, state.allowed)
  const ignoreFailed = ignore.failed ?? (() => false)
  const ignoreConsole = ignore.console ?? (() => false)
  const unexpectedFailed = result.unexpectedFailed.filter((entry) => !ignoreFailed(entry))
  const unexpectedConsole = result.unexpectedConsole.filter((entry) => !ignoreConsole(entry))
  const unexpectedRequestFailures = result.unexpectedRequestFailures.filter((entry) => !ignoreFailed(entry))
  expect(result.pageErrors, `${label} 有未捕获异常：${JSON.stringify(result.pageErrors)}`).toEqual([])
  expect(
    unexpectedFailed,
    `${label} 有不在白名单里的失败请求（method + 路径 + 状态码都要对得上）：${JSON.stringify(unexpectedFailed)}`,
  ).toEqual([])
  expect(
    unexpectedRequestFailures,
    `${label} 有网络层失败请求：${JSON.stringify(unexpectedRequestFailures)}`,
  ).toEqual([])
  expect(
    unexpectedConsole,
    `${label} 有不在白名单里的控制台 error：${JSON.stringify(unexpectedConsole)}`,
  ).toEqual([])
  return { ...result, unexpectedFailed, unexpectedConsole, unexpectedRequestFailures }
}

/** 登录凭据不写入首屏网络证据。 */
function publicRequestUrl(request) {
  const url = new URL(request.url())
  url.searchParams.delete('token')
  return url.href
}

function analyzeFirstScreenRequests(urls, { activePageKey }) {
  const clientChunks = []
  const designLibrary = []
  const detailRequests = []
  for (const url of urls) {
    let parsed = null
    try {
      parsed = new URL(url)
    } catch {
      continue
    }
    const name = path.basename(parsed.pathname)
    if (/^client(\.[A-Za-z0-9_-]+)?\.js$/.test(name) && !clientChunks.includes(name)) clientChunks.push(name)
    if (parsed.pathname.includes('/api/harness/design-library')) {
      designLibrary.push(`${parsed.pathname}${parsed.search}`)
      if (/\/api\/harness\/design-library\/(preview|get)(\/|$)/.test(parsed.pathname)) {
        detailRequests.push(`${parsed.pathname}${parsed.search}`)
      }
    }
  }
  const pageChunks = MATRIX_PAGE_CHUNKS.map((entry) => entry.chunk).filter((chunk) => chunk !== null)
  const ownChunk = MATRIX_PAGE_CHUNKS.find((entry) => entry.key === activePageKey)?.chunk ?? null
  const otherPageChunks = pageChunks.filter((chunk) => chunk !== ownChunk)
  const loadedOtherPageChunks = clientChunks.filter((chunk) => otherPageChunks.includes(chunk))
  const missingOwnChunk = ownChunk !== null && !clientChunks.includes(ownChunk)
  return {
    totalRequests: urls.length,
    clientChunks,
    ownChunk,
    missingOwnChunk,
    pageChunks,
    loadedOtherPageChunks,
    designLibrary,
    detailRequests,
    sharedClientChunks: clientChunks.filter((chunk) => !pageChunks.includes(chunk)),
  }
}

/** 清理临时目录前，把汇总证据复制到仓库证据目录（通过时 artifacts 会被 stop() 删除）。 */
async function exportEvidenceArtifacts() {
  await mkdir(EVIDENCE_DIR, { recursive: true })
  const copied = []
  for (const name of ['matrix.json', 'behavior.json', 'first-screen.json', 'page-timings.json', ...AGENT_EVIDENCE]) {
    const source = path.join(ISO_ARTIFACTS, name)
    if (!existsSync(source)) continue
    await copyFile(source, path.join(EVIDENCE_DIR, name))
    copied.push(name)
  }
  if (existsSync(MATRIX_DIR)) {
    await cp(MATRIX_DIR, path.join(EVIDENCE_DIR, 'matrix'), { recursive: true })
    copied.push('matrix/')
  }
  console.log(`[k13] 证据已导出到 ${EVIDENCE_DIR}：${copied.join('、') || '（没有可导出的文件）'}`)
}

/** 首次录制：实测标签顺序、key、插件包装、选择器，写 baseline.json。 */
async function discoverBaseline(tokenUrl) {
  const browser = await chromium.launch(LAUNCH_OPTIONS)
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, tokenUrl)
    const tabs = await readTabs(page)
    const topPages = PAGE_CATALOG.filter(isTopLevelPage)
    expect(tabs).toEqual(topPages.map((entry) => entry.label))
    const pages = []
    for (const [position, entry] of PAGE_CATALOG.entries()) {
      await openCatalogPage(page, entry)
      expect(await readActiveKey(page)).toBe(entry.key)
      const plugin = await page.locator(COCKPIT_ENTRY.slotWrapper).first().getAttribute('data-plugin')
      pages.push({ ...entry, position, plugin })
    }
    const baseline = {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      dshVersion: dshVersion(),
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
    console.log(`[k13] 隔离 DSH 已启动：${new URL(state.env.tokenUrl).origin}`)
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
  try {
    // 通过时 artifacts 会被 stop() 按既有约定删除；先导出矩阵/行为/首屏证据到仓库证据目录。
    await exportEvidenceArtifacts()
  } catch (error) {
    console.log(`[k13] 证据导出失败（不影响清理）：${error?.message ?? error}`)
  }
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
test('页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 模块 / 选择器 / 白名单）', async () => {
  const baselinePages = state.baseline.cockpit.pages.map(({ key, label, plugin, selector, module }) => ({
    key,
    label,
    plugin,
    selector,
    module,
  }))
  const catalogPages = PAGE_CATALOG.map(({ key, label, plugin, selector, module }) => ({
    key,
    label,
    plugin,
    selector,
    module,
  }))
  expect.soft(
    catalogPages,
    'page-catalog.mjs 与 baseline.json 的页面目录不一致（key / 顺序 / 标签 / 模块 / 选择器）：' +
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

test('通知中心：测试提醒、单条已读、静默规则与报表共用记录', async ({ browser }) => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'notification-center' })
    const root = page.locator('[data-harness-page="shell:notification-center"]')
    const send = root.getByRole('button', { name: '发送测试通知' })
    const toasts = page.locator('.hn-toast')
    await expect(root.getByText('暂无通知')).toBeVisible()
    await send.click()
    await send.click()
    await expect(toasts).toHaveCount(2)
    await toasts.filter({ hasText: '#1' }).click()
    await expect(toasts).toHaveCount(1)
    await expect(toasts).toContainText('#2')
    await root.getByText('定制规则').click()
    await root.getByRole('switch').click()
    await expect(toasts).toHaveCount(0, { timeout: 5000 })
    await send.click()
    await expect(toasts).toHaveCount(0)
    await root.getByText('报表表盘').click()
    await expect(root.locator('.hn-metrics strong')).toHaveText(['3', '2', '2'])
    await root.getByText('近 14 天').click()
    await expect(root.locator('.hn-col')).toHaveCount(14)
    await root.getByText('通知记录').click()
    await root.getByText('全部已读').click()
    await expect(root.getByText('未读 0')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('设计系统脚本首次请求中断后自动恢复', async ({ browser }) => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    let requests = 0
    await page.route('**/client.DesignSystemPage.js*', (route) =>
      ++requests === 1 ? route.abort('connectionreset') : route.continue(),
    )
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'design-system' })
    await expect(page.locator('[data-dsh-design-system]')).toBeVisible()
    expect(requests).toBe(2)
  } finally {
    await context.close()
  }
})

// ── 2. 驾驶舱标签与 baseline 一致（顺序 / key / 标签）─────────────────────────
test('驾驶舱标签与 baseline 一致（顺序 / key / 标签）', async ({ browser }) => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  try {
    await openCockpit(page, state.env.tokenUrl)
    const tabs = await readTabs(page)
    const topPages = state.baseline.cockpit.pages.filter(isTopLevelPage)
    const expectedLabels = topPages.map((entry) => entry.label)
    const expectedKeys = topPages.map((entry) => entry.key)

    // 逐个点开标签，从驾驶舱自己的 localStorage 读运行期 key（不是从 baseline 反推）。
    const runtimeKeys = []
    for (let index = 0; index < tabs.length; index += 1) {
      await page.locator(COCKPIT_ENTRY.tab).nth(index).click()
      await page.waitForTimeout(100)
      runtimeKeys.push(await readActiveKey(page))
    }

    const missing = topPages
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
      // 第一个标签在打开驾驶舱时就渲染了：先切走再切回，才能量到真实挂载耗时。
      if (tabs[0] === entry.label && tabs.length > 1) {
        await page.locator(COCKPIT_ENTRY.tab).nth(1).click()
        await page.waitForTimeout(250)
      }
      const startedAt = performance.now()
      await openCatalogPage(page, entry)
      expect(await readActiveKey(page), `页面「${entry.label}」的运行期 key`).toBe(entry.key)
      if (isPresetSubpage(entry)) {
        await expect(page.locator('.dwc-tab[aria-selected="true"]')).toHaveText(PRESET_OVERVIEW.label)
        await expect(page.locator(entry.selector).locator(`[data-profile-view="${PRESET_OVERVIEW.key}"]`)).toBeVisible()
      }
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
      if (entry.module === HORON_OVERVIEW.module) {
        const root = page.locator(entry.selector)
        const ready = pageElementRequirements(entry).ready.join(', ')
        if (ready) await expect(root.locator(ready).first()).toBeVisible({ timeout: 10_000 })
        const workspace = page.locator(HORON_OVERVIEW.selector)
        await expect(workspace.locator('.dshhw-workspace-status.ds-badge--ok')).toBeVisible()
        await expect(workspace.locator('[data-horon-view][aria-current="page"]')).toHaveAttribute('data-horon-view', entry.key)
        if (entry.key === 'horon-settings') await expect(root.locator('.ds-settings-row:visible')).toHaveCount(2)
        expect(await workspace.locator('.ds-btn--primary:visible').count(), `${entry.label}的可见主按钮`).toBeLessThanOrEqual(1)
        if (entry.key === 'horon-maintenance') {
          await expect(root.locator('.dshhw-pre')).toHaveCount(0)
          await expect(root.getByRole('tab', { name: '节点浏览', exact: true })).toHaveAttribute('aria-selected', 'true')
          await root.getByRole('tab', { name: '说明书', exact: true }).click()
          await expect(root.locator('.dshhw-pre')).toBeVisible({ timeout: 10_000 })
        }
      }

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

test('GitNexus 索引：首页检测真实宿主，重新检测不触发安装', async ({ browser }) => {
  const entry = PAGE_CATALOG.find((candidate) => candidate.key === 'gitnexus-watch')
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  const endpoint = '/api/harness/gitnexus-watch/environment'
  const methods = []
  page.on('request', request => {
    if (request.url().endsWith(endpoint)) methods.push(request.method())
  })
  try {
    await openCockpit(page, state.env.tokenUrl)
    const root = page.locator(entry.selector)
    const result = page.waitForResponse(response => response.url().endsWith(endpoint))
    await openCatalogPage(page, entry)
    const { ok, value } = await (await result).json()
    expect(ok).toBe(true)
    await expect(root.getByRole('tab', { name: '首页' })).toHaveAttribute('aria-selected', 'true')
    const install = root.locator('[data-gnw-action="install"]')
    if (value.installed) {
      await expect(root.getByText(value.path, { exact: true })).toBeVisible()
      await expect(root).toContainText(value.version)
      await expect(install).toHaveCount(0)
      expect(Array.isArray(value.skills)).toBe(true)
      expect(Array.isArray(value.tools)).toBe(true)
      for (const name of [...value.skills, ...value.tools]) await expect(root).toContainText(name)
      await expect(root).toContainText('analyze . --index-only')
      console.log(`GitNexus ${value.version}: ${value.tools.length} MCP tools, ${value.skills.length} skills`)
    } else {
      await expect(root).toContainText(value.detail)
      if (value.canInstall) await expect(install).toBeEnabled()
    }
    const refreshed = page.waitForResponse(response => response.url().endsWith(endpoint))
    await root.getByRole('button', { name: '重新检测' }).click()
    expect((await refreshed).ok()).toBe(true)
    await expect(root.getByRole('button', { name: '重新检测' })).toBeEnabled()
    expect(methods).toEqual(['GET', 'GET'])
    if (process.env.K13_EVIDENCE_DIR) {
      await root.screenshot({ path: path.join(EVIDENCE_DIR, 'gitnexus-home.png'), animations: 'disabled' })
    }
  } finally {
    await context.close()
  }
})

test('GitNexus 索引：缺少 CLI 时显式安装，安装完成后显示检测结果', async ({ browser }) => {
  const entry = PAGE_CATALOG.find((candidate) => candidate.key === 'gitnexus-watch')
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  const methods = []
  try {
    // 只模拟当前页面的检测和安装，整包测试不联网下载依赖。
    await context.route('**/api/harness/gitnexus-watch/environment', async route => {
      const req = route.request()
      methods.push(req.method())
      if (req.method() === 'POST') {
        expect(req.postDataJSON()).toEqual({})
        // 让安装中状态持续一拍，浏览器才能看到进度弹窗而不是直接跳到成功态。
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      const value = req.method() === 'GET'
        ? { installed: false, installing: false, canInstall: true, detail: '未检测到可用的 GitNexus。' }
        : { installed: true, installing: false, source: 'managed', path: '/fixture/bin/gitnexus', version: '1.6.12',
            tools: ['query'], skills: ['gitnexus-guide'],
            registry: { url: 'https://registry.npmmirror.com', label: '淘宝镜像' } }
      await route.fulfill({ json: { ok: true, value } })
    })
    await openCockpit(page, state.env.tokenUrl)
    await openCatalogPage(page, entry)
    const root = page.locator(entry.selector)
    const button = root.getByRole('button', { name: '一键安装 GitNexus' })
    await expect(button).toBeEnabled()
    expect(methods).toEqual(['GET'])
    if (process.env.K13_EVIDENCE_DIR) {
      await root.screenshot({ path: path.join(EVIDENCE_DIR, 'gitnexus-missing-fixture.png'), animations: 'disabled' })
    }
    await button.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('正在安装 GitNexus')
    await expect(dialog.getByRole('progressbar')).toBeVisible()
    await expect(dialog).toContainText('准备安装环境')
    await expect(dialog).toContainText('下载并安装 GitNexus')
    await expect(dialog).toContainText('校验并接入')
    await expect(root).toContainText('宿主私有安装')
    await expect(root).toContainText('gitnexus-guide')
    await expect(button).toHaveCount(0)
    await expect(dialog).toContainText('GitNexus 安装完成')
    await expect(dialog).toContainText('MCP 工具 1 项')
    await expect(dialog).toContainText('GitNexus 技能 1 项')
    await expect(dialog).toContainText('下载源：淘宝镜像')
    if (process.env.K13_EVIDENCE_DIR) {
      await dialog.screenshot({ path: path.join(EVIDENCE_DIR, 'gitnexus-install-dialog.png'), animations: 'disabled' })
    }
    await dialog.getByRole('button', { name: '完成' }).click()
    await expect(dialog).toHaveCount(0)
    expect(methods).toEqual(['GET', 'POST'])
  } finally {
    await context.close()
  }
})

test('GitNexus 索引：逐仓启停并按服务端结果更新开关', async ({ browser }) => {
  const entry = PAGE_CATALOG.find((candidate) => candidate.key === 'gitnexus-watch')
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  const changes = []
  const path = '/fixture/indexed-repo'
  let enabled = false
  let firstDisable = true
  try {
    // 只替换当前浏览器的 API 数据，不启动任何真实仓库监听。
    await context.route('**/api/harness/gitnexus-watch', async (route) => {
      const request = route.request()
      if (request.method() === 'PUT') {
        const change = request.postDataJSON()
        changes.push(change)
        if (!change.enabled && firstDisable) {
          firstDisable = false
          await route.fulfill({
            status: 500,
            json: { ok: false, error: { code: 'persist-failed', message: '隔离测试：无法保存设置' } },
          })
          return
        }
        enabled = change.enabled
      }
      await route.fulfill({
        json: { ok: true, value: { repositories: [{ name: 'indexed-repo', path, enabled, status: enabled ? 'watching' : 'stopped' }] } },
      })
    })
    await openCockpit(page, state.env.tokenUrl)
    await openCatalogPage(page, entry)
    const root = page.locator(entry.selector)
    await expect(root.getByRole('tab', { name: '首页', exact: true })).toHaveAttribute('aria-selected', 'true')
    await root.getByRole('tab', { name: '文件变更监听' }).click()
    await expect(root.getByText(path, { exact: true })).toBeVisible()
    const toggle = root.getByRole('switch')
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(root.getByText(/隔离测试：无法保存设置/)).toBeVisible()
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    expect(changes).toEqual([{ path, enabled: true }, { path, enabled: false }, { path, enabled: false }])
  } finally {
    await context.close()
  }
})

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

// ── 7. 设计系统 72 组合矩阵：3 设计 × 2 明暗 × 12 页（页面清单从 module.json 派生）─────────────
//
// 每个组合断言：
//   - 页面根 `[data-harness-page="<moduleId>:<key>"]` 存在且 class 含 `.dsh-ds`；
//   - `html[data-ds-design]` = 设计 id、`html[data-ds-theme-source]` = system（明暗来自媒体偏好）、
//     `body[data-ds-dark-theme]` 与模式一致；
//   - 页面根 20 个角色 token + 24 个阶梯 token 与 `expectedDesign(design, mode)` 逐项比（颜色按
//     rgb 归一化、长度按 px 容差 0.5）；宿主 `--dsw-*` 113 项里可比的逐项比，`color-mix(...)` 跳过
//     并记数（浏览器规整成 rgb，无法与设计表达式直接比较；`transparent` 按字面比）；
//   - 代表元素 `.ds-*`：命中就按 stage 0 的 `expectedComponent(design, component, size)`（`ui-spec.json`
//     的 slots + `designs/*.json` 的 recipes）逐项比 recipe 槽位（height / borderRadius / fontSize /
//     paddingX，颜色不在这里比）。**阶段 4 已全部迁移**（`PENDING_MIGRATION` 清空），所以 12 页的
//     命中元素全是硬断言，没有「只记缺口」的待迁移分支；
//   - 每页代表元素下限（`PAGE_ELEMENT_REQUIREMENTS`）：默认状态必须出现的探针按最少命中数硬断言，
//     缺了即 `required-element` 失败；先等该页的 `ready` 选择器（任一命中）再量，避免把加载态当缺口。
//     命中数按匹配元素总数计（含 disabled/状态类：如空库下解剖页「解剖」按钮是 disabled）；
//     recipe 样式断言仍只对 clean 元素生效；
//   - 设计系统页「按需示例」探针（`DESIGN_SYSTEM_ON_DEMAND`）：该页默认停在「主题」标签，组件示例只
//     渲染当前选中的契约（默认 `button`），所以 card / list-item / switch 不在默认态 DOM 里。矩阵在该页
//     真的按用户路径点一遍（切「组件与规范」→ 组件目录检索契约 → 选中 → 等示例换过去），再用与静态
//     探针完全相同的 `readMatrixSnapshot` + `elementExpectations` 口径断言存在性、可见性与 recipe；
//     结束切回「主题」恢复默认态，不影响后续页面；
//   - 该页切换窗口内没有未捕获异常 / 不在白名单的失败请求 / 网络层失败 / 控制台 error。

function makeMatrixTest(design, mode) {
  test(`设计矩阵：${design} × ${mode} × ${MATRIX_PAGES.length} 页（token / 代表元素 / 无错误）`, async ({ browser }) => {
    test.setTimeout(180_000)
    const tokenCheck = matrixTokenCheck(design, mode)
    const rootVars = tokenCheck.root.map((entry) => entry.name)
    const hostVars = tokenCheck.host.map((entry) => entry.name)
    const expectedHostBase = tokenCheck.expected.host['--dsw-alias-bg-base']
    const context = await newThemedContext(browser, { design, mode })
    const page = await context.newPage()
    const rec = attachRecorders(page)
    const combos = []
    const failures = []
    let elementHits = 0
    let elementMisses = 0
    let pendingElementGaps = 0
    let requiredMisses = 0
    try {
      await openCockpit(page, state.env.tokenUrl)
      await waitForThemeApplied(page, { design, mode, expectedHostBase })
      for (const pageInfo of MATRIX_PAGES) {
        const pendingMigration = matrixPendingMigration(pageInfo)
        const requirements = pageElementRequirements(pageInfo)
        const before = {
          consoleErrors: rec.consoleErrors.length,
          pageErrors: rec.pageErrors.length,
          failedResponses: rec.failedResponses.length,
          requestFailures: rec.requestFailures.length,
        }
        await openCatalogPage(page, pageInfo)
        // 等数据到达（各 ready 选择器任一可见就继续）：K13 空库 / 空项目页会先渲染空态或骨架，
        // 不等就可能把「还没回来」记成缺代表元素。等不到也继续，随后 required 会点名缺什么。
        const readySelector = (requirements.ready ?? [])
          .map((selector) => `[${PAGE_MARKER_ATTR}="${pageInfo.marker}"] ${selector}`)
          .join(', ')
        if (readySelector !== '') {
          await page.locator(readySelector).first().waitFor({ state: 'visible', timeout: 8_000 }).catch(() => {})
        }
        await page.mouse.move(2, 2)
        await page.waitForTimeout(450)
        const snapshot = await readMatrixSnapshot(page, {
          marker: pageInfo.marker,
          rootVars,
          hostVars,
          probes: REPRESENTATIVE_PROBES,
        })
        const slice = {
          consoleErrors: rec.consoleErrors.slice(before.consoleErrors),
          pageErrors: rec.pageErrors.slice(before.pageErrors),
          failedResponses: rec.failedResponses.slice(before.failedResponses),
          requestFailures: rec.requestFailures.slice(before.requestFailures),
        }
        let classified = classify(slice, state.allowed)
        const comboFailures = []
        const pendingMigrationGaps = []
        const fail = (check, prop, expected, actual) =>
          comboFailures.push({ page: pageInfo.key, check, prop, expected, actual })
        const elementRecords = []
        const requiredElements = []
        let onDemandElements = []
        if (!snapshot.rootFound) {
          fail('page-root', 'root', 'present', 'missing')
        } else {
          if (!snapshot.rootClasses.includes('dsh-ds')) {
            fail('page-root', 'class', '.dsh-ds', snapshot.rootClasses.join(' '))
          }
          if (snapshot.htmlDesign !== design) fail('html', 'data-ds-design', design, snapshot.htmlDesign)
          if (snapshot.htmlThemeSource !== 'system') {
            fail('html', 'data-ds-theme-source', 'system', snapshot.htmlThemeSource)
          }
          if (snapshot.bodyDark !== (mode === 'dark')) {
            fail('body', 'data-ds-dark-theme', mode === 'dark', snapshot.bodyDark)
          }
          for (const entry of tokenCheck.root) {
            const actual = snapshot.rootValues[entry.name] ?? ''
            if (!valuesEqual(entry.kind, entry.expected, actual)) {
              fail('root-token', entry.name, entry.expected, actual)
            }
          }
          for (const entry of tokenCheck.host) {
            if (entry.kind === 'skip') continue
            const actual = snapshot.hostValues[entry.name] ?? ''
            if (!valuesEqual(entry.kind, entry.expected, actual)) {
              fail('host-token', entry.name, entry.expected, actual)
            }
          }
          for (const element of snapshot.elements) {
            if (!element.found) {
              elementMisses += 1
              elementRecords.push({
                name: element.name,
                selector: element.selector,
                found: false,
                count: 0,
                matching: element.matching ?? 0,
                statefulMatch: element.statefulMatch,
              })
              continue
            }
            elementHits += 1
            const { expectation, checks: expectedChecks, skipped } = elementExpectations(
              design,
              element.name,
              element.classes,
            )
            const checked = []
            for (const spec of expectedChecks) {
              const actual = element.computed[spec.prop]
              const pass = valuesEqual(spec.kind, spec.expected, actual)
              checked.push({ ...spec, actual, pass })
              if (!pass) {
                const entry = {
                  page: pageInfo.key,
                  check: `element:${element.name}`,
                  prop: spec.prop,
                  expected: spec.expected,
                  actual,
                }
                if (pendingMigration === null) {
                  fail(entry.check, entry.prop, entry.expected, entry.actual)
                } else {
                  pendingElementGaps += 1
                  pendingMigrationGaps.push({
                    ...entry,
                    reason: pendingMigration.reason,
                    source: spec.source,
                  })
                }
              }
            }
            elementRecords.push({
              name: element.name,
              selector: element.selector,
              found: true,
              count: element.count,
              matching: element.matching,
              statefulMatch: element.statefulMatch,
              tag: element.tag,
              className: element.className,
              classes: element.classes,
              text: element.text,
              checked,
              skipped,
              pendingMigration: pendingMigration === null ? null : pendingMigration.reason,
              expectation,
            })
          }
          // 每页默认状态必须出现的代表元素（最少命中数）：缺了直接硬失败，并点名页 + 探针。
          // 「命中」按匹配元素总数算（`matching`，含 disabled/状态类元素——控件被禁用不等于页面没渲染
          // 该组件，例如 iso-k13 空库下的解剖页「解剖」按钮因输入为空而 disabled）。recipe 断言仍只对
          // clean 元素生效（`count`），状态类元素不参与样式比对。
          for (const [name, min] of Object.entries(requirements.required ?? {})) {
            const element = snapshot.elements.find((entry) => entry.name === name)
            const matching = element?.matching ?? 0
            const pass = matching >= min
            requiredElements.push({
              name,
              expectedMin: min,
              matching,
              clean: element?.count ?? 0,
              pass,
            })
            if (!pass) {
              requiredMisses += 1
              fail('required-element', name, `>= ${String(min)}`, matching)
            }
          }
          // 设计系统页：示例按需渲染，card / list-item / switch 要真的选中对应契约后再验（不放宽断言）。
          // 交互发生在同一个测量窗口里，所以事后重新取一次窗口切片，把交互期间的异常/失败请求也算进来。
          if (pageInfo.key === 'design-system') {
            const onDemand = await probeOnDemandElements(page, { design, marker: pageInfo.marker })
            onDemandElements = onDemand.records
            for (const record of onDemand.records) {
              if (record.pass) elementHits += 1
              else elementMisses += 1
            }
            for (const entry of onDemand.failures) {
              fail(entry.check, entry.prop, entry.expected, entry.actual)
              if (entry.check === 'on-demand-element') requiredMisses += 1
            }
            const sliceAfter = {
              consoleErrors: rec.consoleErrors.slice(before.consoleErrors),
              pageErrors: rec.pageErrors.slice(before.pageErrors),
              failedResponses: rec.failedResponses.slice(before.failedResponses),
              requestFailures: rec.requestFailures.slice(before.requestFailures),
            }
            classified = classify(sliceAfter, state.allowed)
          }
          if (classified.pageErrors.length > 0) fail('errors', 'pageErrors', [], classified.pageErrors)
          if (classified.unexpectedFailed.length > 0) {
            fail('errors', 'failedResponses', [], classified.unexpectedFailed)
          }
          if (classified.unexpectedRequestFailures.length > 0) {
            fail('errors', 'requestFailures', [], classified.unexpectedRequestFailures)
          }
          if (classified.unexpectedConsole.length > 0) {
            fail('errors', 'consoleErrors', [], classified.unexpectedConsole)
          }
        }
        combos.push({
          design,
          mode,
          page: { key: pageInfo.key, label: pageInfo.label, marker: pageInfo.marker, module: pageInfo.moduleId },
          pass: comboFailures.length === 0,
          pendingMigration: pendingMigration === null ? null : { reason: pendingMigration.reason },
          pendingMigrationGaps,
          requirements: {
            ready: requirements.ready ?? [],
            required: requirements.required ?? {},
            requiredElements,
            onDemand: onDemandElements,
          },
          rootClasses: snapshot.rootClasses ?? [],
          rootValues: snapshot.rootValues ?? {},
          hostValues: snapshot.hostValues ?? {},
          html: {
            design: snapshot.htmlDesign ?? null,
            themeSource: snapshot.htmlThemeSource ?? null,
            bodyDark: snapshot.bodyDark ?? null,
          },
          elements: elementRecords,
          skipped: {
            hostColorMix: tokenCheck.host.filter((entry) => entry.kind === 'skip').map((entry) => entry.name),
            note: 'color-mix(...) 被浏览器规整成 rgb(...)，不与设计表达式逐项比；transparent 按字面比',
          },
          errors: {
            console: classified.unexpectedConsole,
            page: classified.pageErrors,
            failed: classified.unexpectedFailed,
            requestFailures: classified.unexpectedRequestFailures,
            whitelisted: classified.whitelisted,
          },
          failures: comboFailures,
        })
        if (comboFailures.length > 0) failures.push(...comboFailures)
        // 每页落盘一次：即使后面的页断言失败 / worker 重启，前面的组合也在证据里。
        persistMatrixPart(design, mode, combos)
      }
      const passed = combos.filter((combo) => combo.pass).length
      const noRepresentative = [
        ...new Set(
          combos
            .filter((combo) => combo.elements.every((element) => element.found !== true))
            .map((combo) => combo.page.key),
        ),
      ]
      console.log(
        `[k13][matrix] ${design} × ${mode}：${passed}/${combos.length} 页通过；代表元素命中 ${elementHits} 次 / 缺失 ${elementMisses} 次；` +
          `必需代表元素缺失 ${requiredMisses} 条（硬失败）/ 待迁移豁免缺口 ${pendingElementGaps} 条（清单已空，应为 0）；` +
          `完全无代表元素的页：${noRepresentative.join('、') || '无'}`,
      )
      if (failures.length > 0) {
        const lines = failures
          .slice(0, 40)
          .map(
            (entry) =>
              `  [${entry.page}] ${entry.check} ${entry.prop}：期望 ${JSON.stringify(entry.expected)}，实际 ${JSON.stringify(entry.actual)}`,
          )
        throw new Error(
          `设计矩阵 ${design} × ${mode} 有 ${failures.length} 条断言失败：\n${lines.join('\n')}` +
            (failures.length > 40
              ? `\n  ...其余 ${failures.length - 40} 条见 artifacts/matrix/${design}-${mode}.json`
              : ''),
        )
      }
      expect(combos.length, '每个设计 × 明暗都应覆盖全部页面').toBe(MATRIX_PAGES.length)
    } finally {
      await context.close().catch(() => {})
    }
  })
}

for (const design of MATRIX_DESIGNS) {
  for (const mode of MATRIX_MODES) {
    makeMatrixTest(design, mode)
  }
}

test('矩阵汇总：所有设计、明暗及页面组合通过，并列出代表元素缺口', async () => {
  test.setTimeout(60_000)
  const expectedCombos = MATRIX_DESIGNS.length * MATRIX_MODES.length * MATRIX_PAGES.length
  const parts = []
  if (existsSync(MATRIX_DIR)) {
    for (const file of readdirSync(MATRIX_DIR)) {
      if (!file.endsWith('.json')) continue
      const part = readJsonArtifact(path.join(MATRIX_DIR, file))
      if (part !== null) parts.push(part)
    }
  }
  const combos = parts.flatMap((part) => part.combos ?? [])
  const seen = new Set(combos.map((combo) => `${combo.design}|${combo.mode}|${combo.page.key}`))
  const missing = []
  for (const design of MATRIX_DESIGNS) {
    for (const mode of MATRIX_MODES) {
      for (const pageInfo of MATRIX_PAGES) {
        const id = `${design}|${mode}|${pageInfo.key}`
        if (!seen.has(id)) missing.push(id)
      }
    }
  }
  console.log(`[k13][matrix] 已记录 ${seen.size}/${expectedCombos} 个组合（${parts.length} 个分片）`)
  expect(
    missing,
    `矩阵缺少以下组合（测试失败或未执行）：${missing.join('、') || '无'}`,
  ).toEqual([])
  const failed = combos.filter((combo) => combo.pass !== true).map((combo) => `${combo.design}/${combo.mode}/${combo.page.key}`)
  expect(failed, `矩阵有未通过的组合：${failed.join('、') || '无'}`).toEqual([])

  const gaps = {}
  for (const pageInfo of MATRIX_PAGES) {
    const probes = {}
    for (const probe of REPRESENTATIVE_PROBES) {
      const hits = combos
        .filter((combo) => combo.page.key === pageInfo.key)
        .map((combo) => combo.elements.find((element) => element.name === probe.name))
      probes[probe.name] = { hit: hits.filter((element) => element?.found === true).length, total: hits.length }
    }
    gaps[pageInfo.key] = {
      label: pageInfo.label,
      marker: pageInfo.marker,
      module: pageInfo.moduleId,
      probes,
    }
  }
  const noRepresentative = Object.entries(gaps)
    .filter(([, gap]) => Object.values(gap.probes).every((probe) => probe.hit === 0))
    .map(([key]) => key)
  const partial = Object.entries(gaps)
    .filter(([, gap]) => {
      const hits = Object.values(gap.probes)
      return hits.some((probe) => probe.hit > 0) && hits.some((probe) => probe.hit === 0)
    })
    .map(([key]) => key)
  const skippedHost = matrixTokenCheck(MATRIX_DESIGNS[0], MATRIX_MODES[0]).host.filter((entry) => entry.kind === 'skip')
  const pendingGaps = combos.flatMap((combo) => (combo.pendingMigrationGaps ?? []).map((gap) => ({
    design: combo.design,
    mode: combo.mode,
    ...gap,
  })))
  const pendingPages = MATRIX_PAGES.map((pageInfo) => ({ pageInfo, entry: matrixPendingMigration(pageInfo) }))
    .filter(({ entry }) => entry !== null)
    .map(({ pageInfo, entry }) => ({
      key: pageInfo.key,
      label: pageInfo.label,
      marker: pageInfo.marker,
      module: pageInfo.moduleId,
      reason: entry.reason,
    }))
  // 每页代表元素下限（PAGE_ELEMENT_REQUIREMENTS）：汇总成证据，并把「缺必需代表元素」的组合列出来。
  const requirementsPages = MATRIX_PAGES.map((pageInfo) => {
    const requirement = pageElementRequirements(pageInfo)
    const pageCombos = combos.filter((combo) => combo.page.key === pageInfo.key)
    const missing = pageCombos.flatMap((combo) =>
      (combo.requirements?.requiredElements ?? [])
        .filter((entry) => entry.pass !== true)
        .map((entry) => ({
          design: combo.design,
          mode: combo.mode,
          name: entry.name,
          expectedMin: entry.expectedMin,
          matching: entry.matching,
          clean: entry.clean,
        })),
    )
    return {
      key: pageInfo.key,
      label: pageInfo.label,
      marker: pageInfo.marker,
      module: pageInfo.moduleId,
      required: requirement.required ?? {},
      ready: requirement.ready ?? [],
      missingCount: missing.length,
      missing: missing.slice(0, 24),
    }
  })
  const requirementMisses = requirementsPages.reduce((sum, entry) => sum + entry.missingCount, 0)
  // 按需示例探针（设计系统页 card / list-item / switch）：矩阵在真实页面上检索并选中契约后量到的元素。
  const onDemandRecords = combos.flatMap((combo) =>
    (combo.requirements?.onDemand ?? []).map((entry) => ({ design: combo.design, mode: combo.mode, ...entry })),
  )
  const onDemandMisses = onDemandRecords.filter((entry) => entry.pass !== true)
  console.log(
    `[k13][matrix] 代表元素缺口：完全无代表元素的页：${noRepresentative.join('、') || '无'}；` +
      `部分命中的页：${partial.join('、') || '无'}；` +
      `必需代表元素缺失 ${requirementMisses} 条（硬失败）/ 按需示例探针 ${onDemandRecords.length} 条里失败 ${onDemandMisses.length} 条 / ` +
      `待迁移豁免页 ${pendingPages.length} 个（清单已空，应为 0）`,
  )
  expect(pendingPages, '阶段 4 已全部迁移：PENDING_MIGRATION 应为空，不应有页享受「只记缺口」豁免').toEqual([])
  expect(pendingGaps, 'PENDING_MIGRATION 为空时不应有 pendingMigrationGaps').toEqual([])
  expect(requirementMisses, '每页默认状态必须出现的代表元素（PAGE_ELEMENT_REQUIREMENTS）不应有缺失').toBe(0)
  expect(
    onDemandMisses,
    '设计系统页按需示例探针（检索并选中契约后的 card / list-item / switch）不应缺失或样式不符',
  ).toEqual([])
  const aggregate = {
    recordedAt: new Date().toISOString(),
    designs: MATRIX_DESIGNS,
    modes: MATRIX_MODES,
    pages: MATRIX_PAGES.map((pageInfo) => ({
      key: pageInfo.key,
      label: pageInfo.label,
      marker: pageInfo.marker,
      module: pageInfo.moduleId,
      chunk: matrixPageChunk(pageInfo),
      pendingMigration: matrixPendingMigration(pageInfo),
    })),
    expectedCombos,
    recordedCombos: seen.size,
    onDemand: {
      page: 'design-system',
      requirements: DESIGN_SYSTEM_ON_DEMAND,
      recorded: onDemandRecords.length,
      misses: onDemandMisses.slice(0, 24),
    },
    passedCombos: combos.filter((combo) => combo.pass === true).length,
    skippedHostTokens: {
      reason: 'color-mix(...) 被浏览器规整成 rgb(...)，无法与设计表达式逐项比；只跳过、不比较',
      count: skippedHost.length,
      names: skippedHost.map((entry) => entry.name),
    },
    representativeElementGaps: {
      note:
        '阶段 4 已全部迁移（PENDING_MIGRATION 空）：命中代表元素即按 recipe 硬断言，未命中只记缺口；' +
        '每页必需代表元素下限（PAGE_ELEMENT_REQUIREMENTS）缺失即硬失败；' +
        '根 .dsh-ds / html 设计 / body 明暗 / 根与宿主 token / 无错误是硬断言',
      noRepresentativeElements: noRepresentative,
      partial,
      detail: gaps,
    },
    pendingMigration: {
      note: '阶段 4 已全部迁移：PENDING_MIGRATION 清空，12 页的组件级代表元素命中即硬断言（本字段应为空）',
      pages: pendingPages,
      gaps: pendingGaps,
      gapCount: pendingGaps.length,
    },
    requiredElements: {
      note:
        '每页默认状态必须出现的代表元素（探针名 → 最少命中数）。只在 K13 隔离实例默认渲染状态可判定的元素写进 required；' +
        '空库/空项目页的数据驱动元素（审核卡片、图谱详情、解剖邻居、预设行徽标）由迁移证据 evidence/migrate-*/result.json 覆盖。' +
        '命中数 = 匹配元素总数（matching，含 disabled/状态类：空库下解剖页「解剖」按钮就处于 disabled）；' +
        'recipe 样式断言只对 clean 元素生效（clean 计数另记）',
      misses: requirementMisses,
      pages: requirementsPages,
    },
    combos,
  }
  writeJsonArtifact(path.join(ISO_ARTIFACTS, 'matrix.json'), aggregate)
  console.log(
    `[k13][matrix] ${combos.filter((combo) => combo.pass === true).length}/${expectedCombos} 组合通过；` +
      `已写 ${path.join(ISO_ARTIFACTS, 'matrix.json')}`,
  )
})

// ── 8. 行为场景 ────────────────────────────────────────────────────────────────────────
//
// 共同前提：不直接写 html/body 属性伪造主题；设计偏好用 localStorage 键（与用户选过等价）、
// 明暗用 Playwright 的 colorScheme / emulateMedia（等价于系统偏好变化）。

test('行为：系统明暗切换（prefers-color-scheme light→dark→light）→ 页面与宿主 token 跟随', async ({ browser }) => {
  test.setTimeout(90_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const dark = expectedDesign(design, 'dark')
  const marker = 'distribution:plugin-updater'
  const context = await newThemedContext(browser, { design, mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  try {
    await openCockpit(page, state.env.tokenUrl)
    await clickCockpitTab(page, '插件更新')
    await page.locator(`[${PAGE_MARKER_ATTR}="${marker}"]`).first().waitFor({ state: 'visible', timeout: 15_000 })
    await page.waitForTimeout(300)
    const initial = await readThemeState(page, marker)
    expect(initial.design, '启动后 html[data-ds-design] 应是存储里的 paper').toBe(design)
    expect(initial.bodyDark, '浅色媒体偏好下 body 不应有 data-ds-dark-theme').toBe(false)
    expect(initial.themeSource, '宿主默认偏好是 system，明暗由 prefers-color-scheme 解析').toBe('system')
    expect(initial.baseStyle, '入口常驻基础样式 <style data-dsh-design-base> 应存在').toBe(true)
    expectColor('浅色页面根 --bg', light.roles.bg, initial.rootBg)
    expectColor('浅色页面根 --text', light.roles.text, initial.rootText)
    expectColor('浅色宿主 --dsw-alias-bg-base', light.host['--dsw-alias-bg-base'], initial.hostBase)

    await page.emulateMedia({ colorScheme: 'dark' })
    await waitForThemeApplied(page, { design, mode: 'dark', expectedHostBase: dark.host['--dsw-alias-bg-base'] })
    const afterDark = await readThemeState(page, marker)
    expect(afterDark.bodyDark, '系统切到暗色后 body 应有 data-ds-dark-theme').toBe(true)
    expect(afterDark.themeSource, '系统切暗色后主题来源仍是 system').toBe('system')
    expectColor('暗色页面根 --bg', dark.roles.bg, afterDark.rootBg)
    expectColor('暗色页面根 --text', dark.roles.text, afterDark.rootText)
    expectColor('暗色页面根 --accent', dark.roles.accent, afterDark.rootAccent)
    expectColor('暗色宿主 --dsw-alias-bg-base', dark.host['--dsw-alias-bg-base'], afterDark.hostBase)
    expectLength('暗色宿主 --dsw-radius-panel', dark.host['--dsw-radius-panel'], afterDark.hostRadiusPanel)
    await expect(page.locator(`[${PAGE_MARKER_ATTR}="${marker}"]`), '切暗色后业务页根仍应可见').toBeVisible()

    await page.emulateMedia({ colorScheme: 'light' })
    await waitForThemeApplied(page, { design, mode: 'light', expectedHostBase: light.host['--dsw-alias-bg-base'] })
    const afterLight = await readThemeState(page, marker)
    expect(afterLight.bodyDark, '系统切回浅色后 data-ds-dark-theme 应移除').toBe(false)
    expectColor('切回浅色页面根 --bg', light.roles.bg, afterLight.rootBg)
    expectColor('切回浅色宿主 --dsw-alias-bg-base', light.host['--dsw-alias-bg-base'], afterLight.hostBase)
    const preview = classify(rec, state.allowed)
    mergeBehavior('system-color-scheme', {
      design,
      marker,
      sequence: ['light', 'dark', 'light'],
      tokens: {
        light: { bg: initial.rootBg, text: initial.rootText, hostBase: initial.hostBase },
        dark: { bg: afterDark.rootBg, text: afterDark.rootText, hostBase: afterDark.hostBase },
        backLight: { bg: afterLight.rootBg, hostBase: afterLight.hostBase },
      },
      whitelisted: preview.whitelisted,
    })
    expectCleanRecording(rec, '系统明暗切换场景')
    console.log(
      `[k13][behavior] 系统明暗切换：${design} light→dark→light，页面根 --bg ${initial.rootBg} → ${afterDark.rootBg} → ${afterLight.rootBg}；` +
        `宿主 --dsw-alias-bg-base ${initial.hostBase} → ${afterDark.hostBase} → ${afterLight.hostBase}`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：冷启动直达业务页（预置设计偏好与当前标签，不经设计页也拿到设计）', async ({ browser }) => {
  test.setTimeout(90_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const marker = 'distribution:plugin-updater'
  const context = await newThemedContext(browser, { design, mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  await page.addInitScript(() => {
    const seen = new Set()
    window.__k13SeenMarkers = seen
    const scan = (node) => {
      if (node === null || node === undefined || node.nodeType !== 1) return
      if (node.matches?.('[data-harness-page]')) seen.add(node.getAttribute('data-harness-page'))
      for (const el of node.querySelectorAll?.('[data-harness-page]') ?? []) seen.add(el.getAttribute('data-harness-page'))
    }
    const start = () => {
      scan(document.documentElement)
      new MutationObserver((mutations) => {
        for (const mutation of mutations) for (const node of mutation.addedNodes) scan(node)
      }).observe(document.documentElement, { childList: true, subtree: true })
    }
    if (document.documentElement) start()
    else document.addEventListener('DOMContentLoaded', start, { once: true })
  })
  try {
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'plugin-updater' })
    await page.locator(`[${PAGE_MARKER_ATTR}="${marker}"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(500)
    const now = await readThemeState(page, marker)
    const seenMarkers = await page.evaluate(() => Array.from(window.__k13SeenMarkers ?? []))
    const expectedTokens = {
      bg: light.roles.bg,
      text: light.roles.text,
      accent: light.roles.accent,
      fsXs: light.scales['--fs-xs'],
      rSm: light.scales['--r-sm'],
      ctlMd: light.scales['--ctl-md'],
      hostBase: light.host['--dsw-alias-bg-base'],
      hostBrand: light.host['--dsw-alias-brand-primary'],
    }
    mergeBehavior('cold-start-business-page', {
      design,
      activeKey: 'plugin-updater',
      marker,
      seenMarkers,
      designPageMounted: seenMarkers.includes('shell:design-system'),
      observed: {
        design: now.design,
        rootFound: now.rootFound,
        rootClasses: now.rootClasses,
        baseStyle: now.baseStyle,
        pageStyle: now.pageStyle,
        bg: now.rootBg,
        text: now.rootText,
        accent: now.rootAccent,
        fsXs: now.rootFontXs,
        rSm: now.rootRadiusSm,
        ctlMd: now.rootCtlMd,
        hostBase: now.hostBase,
        hostBrand: now.hostBrand,
      },
      expectedTokens,
    })
    expect(now.rootFound, '冷启动业务页应渲染页面根').toBe(true)
    expect(now.rootClasses.includes('dsh-ds'), '冷启动业务页根应带 .dsh-ds').toBe(true)
    expect(seenMarkers, '冷启动直达业务页时不应挂载过设计系统页').not.toContain('shell:design-system')
    expect(now.design, '冷启动业务页的 html[data-ds-design] 应直接是存储里的 paper').toBe(design)
    expect(now.baseStyle, '不经过设计页也要有入口常驻基础样式').toBe(true)
    expectColor('冷启动业务页 --bg', expectedTokens.bg, now.rootBg)
    expectColor('冷启动业务页 --text', expectedTokens.text, now.rootText)
    expectColor('冷启动业务页 --accent', expectedTokens.accent, now.rootAccent)
    expectLength('冷启动业务页 --fs-xs', expectedTokens.fsXs, now.rootFontXs)
    expectLength('冷启动业务页 --r-sm', expectedTokens.rSm, now.rootRadiusSm)
    expectLength('冷启动业务页 --ctl-md', expectedTokens.ctlMd, now.rootCtlMd)
    expectColor('冷启动业务页宿主 --dsw-alias-bg-base', expectedTokens.hostBase, now.hostBase)
    expectColor('冷启动业务页宿主 --dsw-alias-brand-primary', expectedTokens.hostBrand, now.hostBrand)
    expectCleanRecording(rec, '冷启动直达业务页场景')
    console.log(
      `[k13][behavior] 冷启动直达业务页：activeKey=plugin-updater，挂载过的页面标记=${JSON.stringify(seenMarkers)}；` +
        `paper token（--bg=${now.rootBg}）与基础样式正常`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：离开设计页后基础样式与 token 不消失（页面级样式节点随卸载移除）', async ({ browser }) => {
  test.setTimeout(90_000)
  const design = 'mist'
  const light = expectedDesign(design, 'light')
  const context = await newThemedContext(browser, { design, mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  try {
    await openCockpit(page, state.env.tokenUrl)
    await page.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(400)
    const onDesign = await readThemeState(page, 'shell:design-system')
    expect(onDesign.pageStyle, '设计页应挂载页面级样式节点 <style data-dsh-design-system-page>').toBe(true)
    expect(onDesign.baseStyle, '设计页也应有入口常驻基础样式').toBe(true)
    expectColor('设计页 --bg（mist）', light.roles.bg, onDesign.rootBg)

    await clickCockpitTab(page, '插件更新')
    await page.locator(`[${PAGE_MARKER_ATTR}="distribution:plugin-updater"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(500)
    const after = await readThemeState(page, 'distribution:plugin-updater')
    mergeBehavior('leave-design-page', {
      design,
      onDesign: { baseStyle: onDesign.baseStyle, pageStyle: onDesign.pageStyle, bg: onDesign.rootBg },
      after: {
        baseStyle: after.baseStyle,
        pageStyle: after.pageStyle,
        bg: after.rootBg,
        hostBase: after.hostBase,
        design: after.design,
      },
    })
    expect(after.rootFound, '离开设计页后业务页根应存在').toBe(true)
    expect(after.baseStyle, '离开设计页后入口常驻基础样式不能消失').toBe(true)
    expect(after.pageStyle, '设计页的页面级样式节点应随卸载移除（基础样式保留）').toBe(false)
    expect(after.design, '离开设计页后 html[data-ds-design] 仍是 mist').toBe(design)
    expectColor('业务页 --bg（mist）', light.roles.bg, after.rootBg)
    expectColor('业务页 --text（mist）', light.roles.text, after.rootText)
    expectColor('业务页宿主 --dsw-alias-bg-base（mist）', light.host['--dsw-alias-bg-base'], after.hostBase)
    expectCleanRecording(rec, '离开设计页场景')
    console.log(
      `[k13][behavior] 离开设计页：页面级样式节点 ${onDesign.pageStyle}→${after.pageStyle}，基础样式 ${onDesign.baseStyle}→${after.baseStyle}，业务页 token 仍为 mist`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：跨窗口同步（A 在设计页切 paper → B 经 storage 事件跟随且不写回）', async ({ browser }) => {
  test.setTimeout(90_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const context = await browser.newContext(CONTEXT_OPTIONS)
  await context.addInitScript(() => {
    window.__k13StorageEvents = []
    window.addEventListener('storage', (event) => {
      window.__k13StorageEvents.push({ key: event.key, newValue: event.newValue })
    })
  })
  const pageA = await context.newPage()
  const recA = attachRecorders(pageA)
  const pageB = await context.newPage()
  const recB = attachRecorders(pageB)
  try {
    await openCockpit(pageA, state.env.tokenUrl)
    await pageA.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await openCockpit(pageB, state.env.tokenUrl)
    await clickCockpitTab(pageB, '插件更新')
    await pageB.locator(`[${PAGE_MARKER_ATTR}="distribution:plugin-updater"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await pageB.waitForTimeout(300)
    const beforeB = await readThemeState(pageB, 'distribution:plugin-updater')
    expect(beforeB.design, '初始设计应为默认 stone').toBe('stone')

    const paperCard = pageA.locator('[data-dsh-theme-row="page"] button.dsg-set-card[data-design-id="paper"]')
    await paperCard.click({ timeout: 10_000 })
    await pageA.waitForFunction(
      (designId) => document.documentElement.getAttribute('data-ds-design') === designId,
      design,
      { timeout: 10_000, polling: 100 },
    )
    await waitForThemeApplied(pageB, { design, mode: 'light', expectedHostBase: light.host['--dsw-alias-bg-base'] })
    await pageB.waitForTimeout(400)
    const afterB = await readThemeState(pageB, 'distribution:plugin-updater')
    const afterA = await readThemeState(pageA, 'shell:design-system')
    const storageB = await pageB.evaluate(() => ({
      stored: localStorage.getItem('dsh-design-system:design'),
      events: window.__k13StorageEvents ?? [],
    }))
    const storageA = await pageA.evaluate(() => window.__k13StorageEvents ?? [])
    const paperChecked = await paperCard.getAttribute('aria-checked')
    const designEventsB = storageB.events.filter((event) => event.key === 'dsh-design-system:design')
    mergeBehavior('cross-window-sync', {
      design,
      beforeB: { design: beforeB.design, bg: beforeB.rootBg },
      afterA: { design: afterA.design, bg: afterA.rootBg },
      afterB: { design: afterB.design, bg: afterB.rootBg, text: afterB.rootText, hostBase: afterB.hostBase },
      designEventsB,
      designEventsA: storageA.filter((event) => event.key === 'dsh-design-system:design'),
      paperChecked,
    })
    expect(afterA.design, 'A 点 paper 后自身 html[data-ds-design] 应为 paper').toBe(design)
    expect(afterB.design, 'B 经 storage 事件后 html[data-ds-design] 应跟随为 paper').toBe(design)
    expectColor('B 页面根 --bg（paper）', light.roles.bg, afterB.rootBg)
    expectColor('B 页面根 --text（paper）', light.roles.text, afterB.rootText)
    expectColor('B 宿主 --dsw-alias-bg-base（paper）', light.host['--dsw-alias-bg-base'], afterB.hostBase)
    expectColor('A 页面根 --bg（paper）', light.roles.bg, afterA.rootBg)
    expect(storageB.stored, 'localStorage 里的设计键应为 paper').toBe(design)
    expect(designEventsB.length, `B 应收到 1 次设计键 storage 事件（实际 ${JSON.stringify(storageB.events)}）`).toBe(1)
    expect(designEventsB[0]?.newValue, 'B 收到的 storage 事件 newValue 应为 paper').toBe(design)
    expect(
      storageA.filter((event) => event.key === 'dsh-design-system:design'),
      'A 不应再收到设计键 storage 事件（B 只采用不写回，避免循环）',
    ).toEqual([])
    expect(paperChecked, 'A 的 paper 卡片 aria-checked 应为 true').toBe('true')
    expectCleanRecording(recA, '跨窗口同步 A 页')
    expectCleanRecording(recB, '跨窗口同步 B 页')
    console.log(
      `[k13][behavior] 跨窗口同步：A 切 paper → B html design=${afterB.design}、--bg=${afterB.rootBg}；` +
        `B storage 事件 ${designEventsB.length} 次；A 回写事件 0 次`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：弹窗内切主题（凭证库连接设置对话框保持打开、不重挂载、token 跟随）', async ({ browser }) => {
  test.setTimeout(120_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const context = await newThemedContext(browser, { design: 'stone', mode: 'light' })
  const pageA = await context.newPage()
  const recA = attachRecorders(pageA)
  const pageB = await context.newPage()
  const recB = attachRecorders(pageB)
  const rootMarker = 'credentials:credentials-vaultwarden'
  try {
    await openCockpit(pageA, state.env.tokenUrl)
    await clickCockpitTab(pageA, '凭证库')
    await pageA.locator(`[${PAGE_MARKER_ATTR}="${rootMarker}"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    // 切到第二个标签（插件私有状态），验证切主题后当前标签不被重置。
    const tabs = pageA.locator('.dsh-cv-page .ds-tabs [role="tab"]')
    await tabs.nth(1).click()
    await pageA.waitForTimeout(250)
    await pageA.locator('.dsh-cv-head-actions').getByRole('button', { name: '连接设置', exact: true }).click()
    const dialog = pageA.locator('.ds-dialog[role="dialog"]')
    await dialog.waitFor({ state: 'visible', timeout: 10_000 })
    await pageA.evaluate(() => {
      document.querySelector('.ds-dialog[role="dialog"]')?.setAttribute('data-k13-dialog-node', '1')
      document
        .querySelector('[data-harness-page="credentials:credentials-vaultwarden"]')
        ?.setAttribute('data-k13-root-node', '1')
    })
    const before = await readThemeState(pageA, rootMarker)
    expect(before.design, '切主题前设计应为 stone').toBe('stone')

    await openCockpit(pageB, state.env.tokenUrl)
    // 共享 localStorage 的当前标签已被 A 页写到「凭证库」，B 页直接开的是凭证库；
    // 切到设计系统标签再操作主题卡片。
    await clickCockpitTab(pageB, '设计系统')
    await pageB.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await pageB.locator('[data-dsh-theme-row="page"] button.dsg-set-card[data-design-id="paper"]').click({ timeout: 10_000 })
    await pageA.waitForFunction(
      (designId) => document.documentElement.getAttribute('data-ds-design') === designId,
      design,
      { timeout: 10_000, polling: 100 },
    )
    await waitForThemeApplied(pageA, { design, mode: 'light', expectedHostBase: light.host['--dsw-alias-bg-base'] })
    await pageA.waitForTimeout(400)
    const after = await readThemeState(pageA, rootMarker)
    const dialogState = await pageA.evaluate(() => {
      const dialogNode = document.querySelector('[data-k13-dialog-node="1"]')
      const rootNode = document.querySelector('[data-k13-root-node="1"]')
      const activeTab = document.querySelector('.dsh-cv-page .ds-tabs [role="tab"][aria-selected="true"]')
      const rect = dialogNode === null ? null : dialogNode.getBoundingClientRect()
      return {
        dialogSameNode: dialogNode !== null,
        dialogVisible: rect !== null && rect.width > 0 && rect.height > 0,
        rootSameNode: rootNode !== null,
        dialogRole: dialogNode?.getAttribute('role') ?? null,
        dialogText: dialogNode === null ? '' : getComputedStyle(dialogNode).getPropertyValue('--text').trim(),
        dialogBg: dialogNode === null ? '' : getComputedStyle(dialogNode).getPropertyValue('--bg').trim(),
        dialogScope: dialogNode?.closest('.dsh-ds')?.getAttribute('data-ds-portal') ?? null,
        activeTabText: activeTab?.textContent?.trim() ?? null,
        activeTabControls: activeTab?.getAttribute('aria-controls') ?? null,
      }
    })
    const selectedTab = await tabs.nth(1).getAttribute('aria-selected')
    mergeBehavior('theme-switch-in-dialog', {
      design,
      before: { design: before.design, bg: before.rootBg },
      after: { design: after.design, bg: after.rootBg, text: after.rootText, hostBase: after.hostBase },
      dialogState,
      selectedTab,
    })
    expect(after.design, '切主题后凭证库页 html[data-ds-design] 应为 paper').toBe(design)
    expectColor('弹窗内页面根 --bg（paper）', light.roles.bg, after.rootBg)
    expectColor('弹窗内页面根 --text（paper）', light.roles.text, after.rootText)
    expectColor('弹窗内宿主 --dsw-alias-bg-base（paper）', light.host['--dsw-alias-bg-base'], after.hostBase)
    expect(dialogState.dialogVisible, '切主题后连接设置对话框应保持可见（不关闭）').toBe(true)
    expect(dialogState.dialogRole, '对话框 role 应仍是 dialog').toBe('dialog')
    expect(dialogState.dialogSameNode, '对话框应仍是同一个 DOM 节点（没有因切主题重挂载）').toBe(true)
    expect(dialogState.rootSameNode, '凭证库页根应仍是同一个 DOM 节点（没有因切主题重挂载）').toBe(true)
    expectColor('对话框内继承的 --text（paper）', light.roles.text, dialogState.dialogText)
    expectColor('对话框内继承的 --bg（paper）', light.roles.bg, dialogState.dialogBg)
    // 标签文字里带记录数（如「插件私有状态3」），用 aria-controls 精确判断当前是哪个标签。
    expect(dialogState.activeTabControls, '切主题后凭证库当前标签应保持 private 面板').toBe('dsh-cv-panel-private')
    expect(
      dialogState.activeTabText?.startsWith('插件私有状态'),
      `切主题后凭证库当前标签应保持「插件私有状态」（实际 ${JSON.stringify(dialogState.activeTabText)}）`,
    ).toBe(true)
    expect(selectedTab, '第二个标签 aria-selected 应保持 true').toBe('true')
    await expect(dialog, '切主题后对话框仍应可见').toBeVisible()
    expectCleanRecording(recA, '弹窗内切主题 A 页')
    expectCleanRecording(recB, '弹窗内切主题 B 页')
    console.log(
      `[k13][behavior] 弹窗内切主题：stone→paper，对话框保持打开（同一节点=${dialogState.dialogSameNode}），` +
        `页面根 --bg=${after.rootBg}，对话框 --text=${dialogState.dialogText}，当前标签=${dialogState.activeTabText}`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：键盘（设计页主题卡片 Tab+Enter/Space；凭证库对话框 Tab 循环 / Esc / 焦点恢复）', async ({ browser }) => {
  test.setTimeout(120_000)
  const context = await newThemedContext(browser, { design: 'stone', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  try {
    await openCockpit(page, state.env.tokenUrl)
    await page.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    const cards = page.locator('[data-dsh-theme-row="page"] button.dsg-set-card')
    await expect(cards, '设计页应有三张主题卡片').toHaveCount(3)
    await cards.nth(0).focus()
    const focusedFirst = await page.evaluate(() => document.activeElement?.getAttribute('data-design-id') ?? null)
    await page.keyboard.press('Tab')
    const focusedSecond = await page.evaluate(() => document.activeElement?.getAttribute('data-design-id') ?? null)
    await page.keyboard.press('Enter')
    await page
      .waitForFunction(() => document.documentElement.getAttribute('data-ds-design') === 'paper', null, { timeout: 5_000, polling: 100 })
      .catch(() => {})
    const afterEnter = await page.evaluate(() => ({
      design: document.documentElement.getAttribute('data-ds-design'),
      checked: Array.from(document.querySelectorAll('[data-dsh-theme-row="page"] button.dsg-set-card')).map((button) => ({
        id: button.getAttribute('data-design-id'),
        checked: button.getAttribute('aria-checked'),
      })),
      focus: document.activeElement?.getAttribute('data-design-id') ?? null,
    }))
    expect(focusedFirst, '第一张主题卡聚焦时应是 mist').toBe('mist')
    expect(focusedSecond, 'Tab 后焦点应移到第二张卡（paper）').toBe('paper')
    expect(afterEnter.design, '在 paper 卡上按 Enter 应切到 paper').toBe('paper')
    expect(afterEnter.checked.find((entry) => entry.id === 'paper')?.checked, 'paper 卡 aria-checked 应为 true').toBe('true')
    await page.keyboard.press('Tab')
    const focusedThird = await page.evaluate(() => document.activeElement?.getAttribute('data-design-id') ?? null)
    await page.keyboard.press('Space')
    await page
      .waitForFunction(() => document.documentElement.getAttribute('data-ds-design') === 'stone', null, { timeout: 5_000, polling: 100 })
      .catch(() => {})
    const afterSpace = await page.evaluate(() => ({
      design: document.documentElement.getAttribute('data-ds-design'),
      checked: Array.from(document.querySelectorAll('[data-dsh-theme-row="page"] button.dsg-set-card')).map((button) => ({
        id: button.getAttribute('data-design-id'),
        checked: button.getAttribute('aria-checked'),
      })),
    }))
    expect(focusedThird, '再按 Tab 焦点应移到第三张卡（stone）').toBe('stone')
    expect(afterSpace.design, '在 stone 卡上按 Space 应切到 stone').toBe('stone')
    expect(afterSpace.checked.find((entry) => entry.id === 'stone')?.checked, 'stone 卡 aria-checked 应为 true').toBe('true')

    // 凭证库「连接设置」对话框：Tab 循环、Esc 关闭、焦点还给打开它的按钮。
    await clickCockpitTab(page, '凭证库')
    await page.locator(`[${PAGE_MARKER_ATTR}="credentials:credentials-vaultwarden"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(400)
    const opener = page.locator('.dsh-cv-head-actions').getByRole('button', { name: '连接设置', exact: true })
    await opener.click()
    const dialog = page.locator('.ds-dialog[role="dialog"]')
    await dialog.waitFor({ state: 'visible', timeout: 10_000 })
    await page.waitForTimeout(150)
    const initialFocus = await page.evaluate(() => {
      const active = document.activeElement
      const dialogNode = document.querySelector('.ds-dialog[role="dialog"]')
      return {
        insideDialog: active !== null && dialogNode !== null && dialogNode.contains(active),
        tag: active?.tagName?.toLowerCase() ?? null,
        text: (active?.textContent ?? '').trim().slice(0, 20),
      }
    })
    const forwardEscapes = []
    for (let index = 0; index < 25; index += 1) {
      await page.keyboard.press('Tab')
      const inside = await page.evaluate(() => {
        const active = document.activeElement
        const dialogNode = document.querySelector('.ds-dialog[role="dialog"]')
        return active !== null && dialogNode !== null && dialogNode.contains(active)
      })
      if (!inside) forwardEscapes.push(index)
    }
    const backwardEscapes = []
    for (let index = 0; index < 10; index += 1) {
      await page.keyboard.press('Shift+Tab')
      const inside = await page.evaluate(() => {
        const active = document.activeElement
        const dialogNode = document.querySelector('.ds-dialog[role="dialog"]')
        return active !== null && dialogNode !== null && dialogNode.contains(active)
      })
      if (!inside) backwardEscapes.push(index)
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
    await page
      .waitForFunction(() => (document.activeElement?.textContent ?? '').trim() === '连接设置', null, { timeout: 5_000, polling: 100 })
      .catch(() => {})
    const afterEsc = await page.evaluate(() => ({
      dialogGone: document.querySelector('.ds-dialog[role="dialog"]') === null,
      activeText: (document.activeElement?.textContent ?? '').trim(),
      activeInPage: document.activeElement?.closest('[data-harness-page="credentials:credentials-vaultwarden"]') !== null,
    }))
    mergeBehavior('keyboard', {
      designPage: {
        cardOrder: afterEnter.checked.map((entry) => entry.id),
        focused: [focusedFirst, focusedSecond, focusedThird],
        afterEnter: afterEnter.design,
        afterSpace: afterSpace.design,
      },
      dialog: {
        initialFocus,
        forwardEscapes,
        backwardEscapes,
        afterEsc,
      },
    })
    expect(initialFocus.insideDialog, `对话框打开后初始焦点应在对话框内（实际 ${JSON.stringify(initialFocus)}）`).toBe(true)
    expect(forwardEscapes, 'Tab 循环时焦点不应逃出对话框').toEqual([])
    expect(backwardEscapes, 'Shift+Tab 循环时焦点不应逃出对话框').toEqual([])
    expect(afterEsc.dialogGone, 'Esc 应关闭连接设置对话框').toBe(true)
    expect(afterEsc.activeText, `Esc 关闭后焦点应回到「连接设置」按钮（实际 ${JSON.stringify(afterEsc)}）`).toBe('连接设置')
    expect(afterEsc.activeInPage, '恢复的焦点应在凭证库页内').toBe(true)
    expectCleanRecording(rec, '键盘场景')
    console.log(
      `[k13][behavior] 键盘：设计页卡片 Tab=${focusedFirst}→${focusedSecond}→${focusedThird}，Enter→${afterEnter.design}，Space→${afterSpace.design}；` +
        `对话框 Tab 25 次 / Shift+Tab 10 次均不逃逸，Esc 关闭后焦点回到「${afterEsc.activeText}」`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：窄面板 390px 视口下逐页不崩、页面根可见、无错误（横向溢出如实记录）', async ({ browser }) => {
  test.setTimeout(180_000)
  // 390px 下宿主把侧栏收成抽屉（`data-sidebar-drawer`），左侧「集合」入口在抽屉里不可见；
  // 探针显示宿主 `[data-sidebar-opener]` 在隔离 web profile 点击后 drawer 状态没能稳定展开
  // （见 K13 证据），所以按真实用户缩小窗口的路径：先在 1440 打开驾驶舱，再缩到 390×844，
  // 仍然逐页点标签真实切页，390 下的布局断言是真 390 视口。
  const context = await newThemedContext(browser, { design: 'stone', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const rows = []
  const rootErrors = []
  try {
    await openCockpit(page, state.env.tokenUrl)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(500)
    for (const pageInfo of MATRIX_PAGES) {
      const before = {
        consoleErrors: rec.consoleErrors.length,
        pageErrors: rec.pageErrors.length,
        failedResponses: rec.failedResponses.length,
        requestFailures: rec.requestFailures.length,
      }
      try {
        await openCatalogPage(page, pageInfo)
      } catch (error) {
        // 根没出现不能静默：截图留在 artifacts（失败时保留），异常信息写进 behavior.json。
        const safeKey = pageInfo.key.replace(/[^a-zA-Z0-9_-]/g, '_')
        const shot = path.join(ISO_ARTIFACTS, `narrow-390-${safeKey}.png`)
        await page.screenshot({ path: shot, fullPage: true }).catch(() => {})
        const message = error instanceof Error ? error.message : String(error)
        rootErrors.push({ key: pageInfo.key, label: pageInfo.label, marker: pageInfo.marker, message, screenshot: shot })
        rows.push({
          key: pageInfo.key,
          label: pageInfo.label,
          marker: pageInfo.marker,
          rootFound: false,
          rootVisible: false,
          errors: { console: 0, page: 0, failed: 0, requestFailures: 0 },
        })
        continue
      }
      await page.waitForTimeout(350)
      const metrics = await page.evaluate(
        ({ markerAttr, markerValue }) => {
          const root = document.querySelector(`[${markerAttr}="${markerValue}"]`)
          const doc = document.documentElement
          const rect = root === null ? null : root.getBoundingClientRect()
          return {
            rootFound: root !== null,
            rootVisible: rect !== null && rect.width > 0 && rect.height > 0,
            rootScrollWidth: root?.scrollWidth ?? null,
            rootClientWidth: root?.clientWidth ?? null,
            rootWidth: rect?.width ?? null,
            docScrollWidth: doc.scrollWidth,
            docClientWidth: doc.clientWidth,
            innerWidth: window.innerWidth,
            bodyScrollWidth: document.body.scrollWidth,
          }
        },
        { markerAttr: PAGE_MARKER_ATTR, markerValue: pageInfo.marker },
      )
      const slice = {
        consoleErrors: rec.consoleErrors.slice(before.consoleErrors),
        pageErrors: rec.pageErrors.slice(before.pageErrors),
        failedResponses: rec.failedResponses.slice(before.failedResponses),
        requestFailures: rec.requestFailures.slice(before.requestFailures),
      }
      const classified = classify(slice, state.allowed)
      const pending = matrixPendingMigration(pageInfo)
      rows.push({
        key: pageInfo.key,
        label: pageInfo.label,
        marker: pageInfo.marker,
        ...metrics,
        pendingMigration: pending?.reason ?? null,
        errors: {
          console: classified.unexpectedConsole.length,
          page: classified.pageErrors.length,
          failed: classified.unexpectedFailed.length,
          requestFailures: classified.unexpectedRequestFailures.length,
        },
      })
    }
    const overflows = rows.filter(
      (row) =>
        row.rootFound &&
        ((row.rootScrollWidth ?? 0) > (row.rootClientWidth ?? 0) + 2 || row.docScrollWidth > row.innerWidth + 2),
    )
    mergeBehavior('narrow-390px', {
      viewport: { width: 390, height: 844 },
      design: 'stone',
      openedAt: { width: 1440, height: 900 },
      openPath: '先 1440 打开驾驶舱再缩到 390（390 下宿主侧栏收成抽屉，集合入口不可见）',
      rows,
      rootErrors,
      overflows: overflows.map((row) => ({
        key: row.key,
        label: row.label,
        docScrollWidth: row.docScrollWidth,
        innerWidth: row.innerWidth,
        rootScrollWidth: row.rootScrollWidth,
        rootClientWidth: row.rootClientWidth,
        pendingMigration: row.pendingMigration,
        note:
          row.pendingMigration === null
            ? '非待迁移页，待判归属（页面根/设计页/cockpit 壳）'
            : '阶段 4 待迁移页，溢出随页面迁移清理',
      })),
    })
    const missing = rows.filter((row) => !row.rootFound || !row.rootVisible).map((row) => row.key)
    expect(missing, `390px 下这些页面根没出现/不可见：${missing.join('、') || '无'}`).toEqual([])
    // 横向溢出：未迁移页是阶段 4 待清项，不硬失败；非待迁移页单独列出供阶段 4 判定归属。
    const nonPendingOverflow = overflows.filter((row) => row.pendingMigration === null)
    if (nonPendingOverflow.length > 0) {
      console.log(
        `[k13][behavior] 390px 非待迁移页横向溢出（待判归属）：${nonPendingOverflow
          .map(
            (row) => `${row.key}(doc=${row.docScrollWidth}/${row.innerWidth},root=${row.rootScrollWidth}/${row.rootClientWidth})`,
          )
          .join('；')}`,
      )
    }
    expectCleanRecording(rec, '窄面板 390px 场景')
    console.log(
      `[k13][behavior] 窄面板 390px：${rows.length} 页全部渲染（rootErrors=${rootErrors.length}）；文档 scrollWidth 最大 ${Math.max(
        ...rows.map((row) => row.docScrollWidth ?? 0),
      )} / innerWidth ${rows[0].innerWidth ?? 390}；` +
        `横向溢出页 ${overflows.map((row) => `${row.key}${row.pendingMigration === null ? '(非待迁移)' : '(待迁移)'}`).join('、') || '无'}`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：第三方 --dsw-* 覆盖共存（插件宿主内联 token 与设计页 token 都不被第三方样式表改写）', async ({ browser }) => {
  test.setTimeout(90_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const marker = 'distribution:plugin-updater'
  const context = await newThemedContext(browser, { design, mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  try {
    await openCockpit(page, state.env.tokenUrl)
    await clickCockpitTab(page, '插件更新')
    await page.locator(`[${PAGE_MARKER_ATTR}="${marker}"]`).first().waitFor({ state: 'visible', timeout: 15_000 })
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      const style = document.createElement('style')
      style.setAttribute('data-k13-third-party', '')
      style.textContent =
        ':root{--dsw-alias-brand-primary:rgb(1, 2, 3);--k13-third-party-token:42px}' +
        '.k13-third-party-probe{--dsw-alias-brand-primary:rgb(4, 5, 6);color:var(--dsw-alias-brand-primary);width:var(--k13-third-party-token)}'
      document.head.appendChild(style)
      const probe = document.createElement('div')
      probe.id = 'k13-third-party-probe'
      probe.className = 'k13-third-party-probe'
      probe.textContent = '第三方覆盖探针'
      document.body.appendChild(probe)
    })
    await page.waitForTimeout(150)
    const observed = await page.evaluate(
      ({ markerAttr, markerValue }) => {
        const root = document.querySelector(`[${markerAttr}="${markerValue}"]`)
        const rootStyle = root === null ? null : getComputedStyle(root)
        const probe = document.querySelector('#k13-third-party-probe')
        return {
          htmlBrand: getComputedStyle(document.documentElement).getPropertyValue('--dsw-alias-brand-primary').trim(),
          htmlThirdPartyToken: getComputedStyle(document.documentElement).getPropertyValue('--k13-third-party-token').trim(),
          bodyBrand: getComputedStyle(document.body).getPropertyValue('--dsw-alias-brand-primary').trim(),
          bodyInlineBrand: document.body.style.getPropertyValue('--dsw-alias-brand-primary').trim(),
          probeColor: probe === null ? '' : getComputedStyle(probe).color,
          probeWidth: probe === null ? '' : getComputedStyle(probe).width,
          thirdPartyStylePresent: document.querySelector('style[data-k13-third-party]') !== null,
          rootFound: root !== null,
          rootBg: rootStyle?.getPropertyValue('--bg').trim() ?? '',
          rootBrand: rootStyle?.getPropertyValue('--dsw-alias-brand-primary').trim() ?? '',
        }
      },
      { markerAttr: PAGE_MARKER_ATTR, markerValue: marker },
    )
    mergeBehavior('third-party-token-override', {
      design,
      marker,
      observed,
      expected: {
        hostBrand: light.host['--dsw-alias-brand-primary'],
        rootBg: light.roles.bg,
        rootBrand: light.roles.accent,
        thirdPartyHtmlBrand: 'rgb(1, 2, 3)',
        thirdPartyProbeColor: 'rgb(4, 5, 6)',
      },
    })
    expect(observed.thirdPartyStylePresent, '第三方 <style> 节点应保留（不被宿主/插件清掉）').toBe(true)
    expectColor('body 内联 --dsw-alias-brand-primary 仍是插件宿主值', light.host['--dsw-alias-brand-primary'], observed.bodyBrand)
    expectColor('第三方 :root 的 --dsw-alias-brand-primary 在 html 上生效', 'rgb(1, 2, 3)', observed.htmlBrand)
    expect(observed.htmlThirdPartyToken, '第三方自己的非冲突 token 应保留').toBe('42px')
    expectColor('第三方局部覆盖探针 color 应保留', 'rgb(4, 5, 6)', observed.probeColor)
    expectLength('第三方局部覆盖探针 width 应保留', '42px', observed.probeWidth)
    expect(observed.rootFound, '业务页根应存在').toBe(true)
    expectColor('页面根 --bg 仍是设计值（不被第三方 --dsw-* 影响）', light.roles.bg, observed.rootBg)
    expectColor('页面根 --dsw-alias-brand-primary 仍是设计 accent', light.roles.accent, observed.rootBrand)
    expectCleanRecording(rec, '第三方 token 覆盖共存场景')
    console.log(
      `[k13][behavior] 第三方 --dsw-* 共存：body 内联 brand=${observed.bodyBrand}（插件），html brand=${observed.htmlBrand}（第三方），` +
        `探针 color=${observed.probeColor} / width=${observed.probeWidth}，页面根 --bg=${observed.rootBg}`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('行为：设计资料服务 503 时设计库错误态/重试恢复/不残留旧 iframe，主题与业务页不受影响', async ({ browser }) => {
  test.setTimeout(150_000)
  const design = 'paper'
  const light = expectedDesign(design, 'light')
  const context = await newThemedContext(browser, { design, mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const libraryRequests = []
  const listRequests = () => libraryRequests.filter((entry) => entry.url.includes('/api/harness/design-library/list'))
  const previewRequests = () => libraryRequests.filter((entry) => entry.url.includes('/api/harness/design-library/preview'))
  // 可翻转的故障开关：先把 /list 打成 503 看错误态与重试，再放行；预览先放行出 iframe，再翻成 503 看旧 iframe 是否被移除。
  let listUnavailable = true
  let previewUnavailable = false
  await page.route('**/api/harness/design-library/**', async (route) => {
    const url = route.request().url()
    const method = route.request().method()
    libraryRequests.push({ url, method })
    const induced =
      (listUnavailable && url.includes('/api/harness/design-library/list')) ||
      (previewUnavailable && url.includes('/api/harness/design-library/preview'))
    if (induced) {
      // 纯文本 body：客户端把非 JSON 的响应文本当 `message` 原样显示在 `[data-list-error]` / 预览 alert 里。
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'k13 induced design-library 503' })
      return
    }
    await route.continue()
  })
  const isInducedFailure = (entry) => entry.status === 503 && entry.url.includes('/api/harness/design-library/')
  const isInducedConsole = (entry) =>
    entry.url.includes('/api/harness/design-library/') && /status of 503/.test(entry.text)
  // 预览 iframe 是第三方上游 demo HTML（srcdoc + sandbox=allow-scripts）：它自己的脚本错误 / 被 CSP 拦掉的
  // 外链请求不算本应用的错误（本应用主文档的错误照常会被 expectCleanRecording 抓住）。
  const isPreviewFrameConsole = (entry) => entry.url === 'about:srcdoc' || entry.url === 'about:blank'
  const isExternalResourceFailure = (entry) => {
    try {
      const parsed = new URL(entry.url)
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.hostname !== '127.0.0.1' &&
        parsed.hostname !== 'localhost'
      )
    } catch {
      return false
    }
  }
  try {
    await openCockpit(page, state.env.tokenUrl)
    await page.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(500)
    const onDesign = await readThemeState(page, 'shell:design-system')
    expectColor('503 时设计页 --bg（paper）', light.roles.bg, onDesign.rootBg)
    expectColor('503 时设计页宿主 --dsw-alias-bg-base（paper）', light.host['--dsw-alias-bg-base'], onDesign.hostBase)
    expect(onDesign.rootFound, '503 时设计页根应可见').toBe(true)
    // 首屏（默认主题视图）不请求资料库：列表只在首次切到「设计库」视图后才拉（DSG5）。
    expect(
      libraryRequests.length,
      `设计页首屏（主题视图）不应请求资料库接口：${JSON.stringify(libraryRequests)}`,
    ).toBe(0)

    // 切到「设计库」：首次可视图恰好 1 条 `/list?offset=0&limit=24`，503 → 错误态 + 重试按钮。
    const libraryPanel = page.locator('[data-dsg-panel="library"]')
    await page.getByRole('tab', { name: '设计库' }).first().click()
    await libraryPanel.locator('[data-list-error]').waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(250)
    expect(
      listRequests().length,
      `切到设计库应恰好发 1 条列表请求：${JSON.stringify(listRequests().map((entry) => entry.url))}`,
    ).toBe(1)
    const firstListUrl = listRequests()[0]?.url ?? ''
    expect(firstListUrl, '首次列表请求应是 offset=0&limit=24 的首屏页，不预取其它页').toMatch(
      /\/api\/harness\/design-library\/list\?offset=0&limit=24$/,
    )
    expect(previewRequests().length, '列表 503 时还没有卡片，不应请求 /preview').toBe(0)
    const listAlertText = await libraryPanel.locator('.ds-alert').first().innerText()
    expect(listAlertText, '列表 503 应显示「列表读取失败」错误态').toContain('列表读取失败')
    const listErrorText = await libraryPanel.locator('[data-list-error]').innerText()
    expect(listErrorText, '错误态应显示服务端消息').toContain('k13 induced design-library 503')
    await expect(libraryPanel.locator('[data-action="retry-list"]'), '可重试的 503 应显示「重试」按钮').toBeVisible()
    expect(await libraryPanel.locator('[data-list-summary]').count(), '失败时不应有列表摘要').toBe(0)
    expect(await libraryPanel.locator('[data-gallery-item]').count(), '失败时不应有画廊卡片').toBe(0)
    expect(await libraryPanel.locator('iframe').count(), '资料库 503 时不应有预览 iframe').toBe(0)

    // 恢复：放开 /list，但 /preview 仍 503 → 列表回来、画廊卡片进入视口后懒加载演示失败（不建 iframe）。
    previewUnavailable = true
    listUnavailable = false
    await libraryPanel.locator('[data-action="retry-list"]').click()
    await libraryPanel.locator('[data-list-summary]').waitFor({ state: 'visible', timeout: 20_000 })
    await libraryPanel.locator('[data-gallery-item]').first().waitFor({ state: 'visible', timeout: 20_000 })
    expect(await libraryPanel.locator('[data-list-error]').count(), '重试成功后错误态应消失').toBe(0)
    expect(listRequests().length, '首次 503 + 一次重试 = 2 条列表请求').toBe(2)
    const listSummary = await libraryPanel.locator('[data-list-summary]').innerText()
    const listCards = await libraryPanel.locator('[data-gallery-item]').count()
    expect(listCards, '重试成功后应至少渲染 1 张画廊卡片').toBeGreaterThan(0)

    // 懒加载：只有进入视口的卡片才请求 /preview（不会一次拉满整页），且请求的 id 都来自已渲染卡片。
    await expect.poll(() => previewRequests().length, { timeout: 20_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(500)
    const renderedIds = await libraryPanel
      .locator('[data-gallery-item]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-gallery-item')))
    const previewIds = previewRequests().map((entry) => new URL(entry.url).searchParams.get('id'))
    expect(
      previewIds.every((id) => renderedIds.includes(id)),
      `懒加载只请求已渲染卡片的演示：${JSON.stringify(previewIds)}`,
    ).toBe(true)
    expect(previewIds.length, '懒加载不会一次请求整页全部卡片').toBeLessThan(listCards)
    expect(await libraryPanel.locator('[data-gallery-item] iframe').count(), '演示 503 时卡片不建 iframe').toBe(0)
    const thumbError = await libraryPanel.locator('[data-gallery-item] [data-thumb-error]').first().innerText()
    expect(thumbError, '缩略图 503 显示失败占位').toContain('演示加载失败')

    // 点卡片打开详情弹窗：/get 成功，但 /preview 仍 503 → 左侧「演示读取失败」+ 重试，不残留 iframe。
    const firstCard = libraryPanel.locator('[data-gallery-item]').first()
    const firstId = await firstCard.getAttribute('data-gallery-item')
    await firstCard.click()
    const detailDialog = page.locator('.dsg-detail-dialog')
    await detailDialog.waitFor({ state: 'visible', timeout: 20_000 })
    await detailDialog.locator('[data-detail-id]').waitFor({ state: 'visible', timeout: 20_000 })
    expect(await detailDialog.locator('[data-detail-id]').getAttribute('data-detail-id')).toBe(firstId)
    await detailDialog.locator('[data-action="retry-preview"]').waitFor({ state: 'visible', timeout: 20_000 })
    expect(
      await detailDialog.locator('iframe[data-preview-frame="sandbox"]').count(),
      '演示 503 后弹窗里不残留 iframe',
    ).toBe(0)
    const previewAlertText = await detailDialog.locator('.dsg-detail-stage .ds-alert').first().innerText()
    expect(previewAlertText, '演示 503 应显示「演示读取失败」错误态').toContain('演示读取失败')
    previewUnavailable = false
    await detailDialog.locator('[data-action="retry-preview"]').click()
    const previewFrame = detailDialog.locator('iframe[data-preview-frame="sandbox"]')
    await previewFrame.waitFor({ state: 'visible', timeout: 20_000 })
    const previewId = await previewFrame.getAttribute('data-preview-id')
    expect(
      await detailDialog.locator('iframe[data-preview-frame="sandbox"]').count(),
      '演示重试成功后弹窗里只有 1 个沙箱 iframe',
    ).toBe(1)
    // 关掉详情弹窗再切驾驶舱标签（模态遮罩会挡住标签点击）。
    await page.keyboard.press('Escape')
    await expect(detailDialog).toHaveCount(0)

    await clickCockpitTab(page, '插件更新')
    await page.locator(`[${PAGE_MARKER_ATTR}="distribution:plugin-updater"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(600)
    const onBusiness = await readThemeState(page, 'distribution:plugin-updater')
    expect(onBusiness.rootFound, '503 时业务页根应可见').toBe(true)
    expectColor('503 时业务页 --bg（paper）', light.roles.bg, onBusiness.rootBg)
    expectColor('503 时业务页 --text（paper）', light.roles.text, onBusiness.rootText)
    expectColor('503 时业务页宿主 --dsw-alias-bg-base（paper）', light.host['--dsw-alias-bg-base'], onBusiness.hostBase)
    await expect(page.locator(`[${PAGE_MARKER_ATTR}="distribution:plugin-updater"]`)).toBeVisible()

    expectCleanRecording(rec, '设计资料 503 场景', {
      failed: (entry) => isInducedFailure(entry) || isExternalResourceFailure(entry),
      console: (entry) => isInducedConsole(entry) || isPreviewFrameConsole(entry),
    })
    mergeBehavior('design-library-503', {
      design,
      designLibraryRequests: libraryRequests,
      firstScreen: { libraryRequestsBeforeSwitch: 0 },
      libraryView: {
        firstListRequest: firstListUrl,
        listRequestsAfterSwitch: listRequests().length,
        errorStateVisible: true,
        errorTitle: '列表读取失败',
        errorMessage: listErrorText,
        errorAlertText: listAlertText,
        retryVisible: true,
        dialect: '503 text/plain body → 客户端 message 原样显示',
        recovered: true,
        listCards,
        listSummary,
        lazyPreview: {
          renderedCards: listCards,
          previewRequestsAfterList: previewIds.length,
          onlyRenderedCards: true,
          thumbError,
        },
        previewRequestsWhileListFailed: 0,
      },
      preview: {
        iframeLoaded: true,
        previewId,
        iframeRemovedOn503: true,
        previewErrorTitle: '演示读取失败',
        previewErrorText: previewAlertText,
        previewRetryRecovered: true,
        previewRequests: previewRequests().length,
      },
      designPage: { bg: onDesign.rootBg, hostBase: onDesign.hostBase, errorStateVisible: true },
      businessPage: { bg: onBusiness.rootBg, text: onBusiness.rootText, hostBase: onBusiness.hostBase },
      inducedFailuresFiltered: rec.failedResponses.filter(isInducedFailure).length,
      inducedConsoleErrorsFiltered: rec.consoleErrors.filter(isInducedConsole).length,
      previewFrameConsoleFiltered: rec.consoleErrors.filter(isPreviewFrameConsole).length,
      note:
        '首屏（主题视图）不请求资料库；切到设计库才发 1 条 /list?offset=0&limit=24；列表 503 → 「列表读取失败」+ 重试按钮，点重试恢复；' +
        '恢复后画廊缩略图进入视口才懒加载 /preview（只请求已渲染卡片、不一次拉满整页），503 时卡片显示失败占位不建 iframe；' +
        '点卡片打开详情弹窗，/get 成功而 /preview 503 → 「演示读取失败」+ 重试、不残留 iframe，重试后恢复；设计页/业务页根与 token 正常；' +
        '预览 iframe 内第三方 demo HTML 的 console 错误（about:srcdoc）与被 CSP 拦掉的外链请求不计入本应用错误',
    })
    console.log(
      `[k13][behavior] 设计资料 503：首屏资料库请求 0 条 → 切设计库 1 条 /list（503 错误态 + 重试）→ 重试后恢复（画廊 ${listCards} 张卡片，摘要「${listSummary}」，懒加载 /preview ${previewIds.length} 条）；` +
        `详情弹窗演示 503 → 错误态 + 重试恢复；设计页/业务页根与 token 正常、无未捕获异常、无其它错误`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

// ── 9. 首屏网络 ─────────────────────────────────────────────────────────────────────────

test('首屏网络：设计页不请求资料库接口、不加载其他页面块', async ({ browser }) => {
  test.setTimeout(90_000)
  const context = await newThemedContext(browser, { design: 'paper', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const urls = []
  page.on('request', (request) => urls.push(publicRequestUrl(request)))
  try {
    await openCockpit(page, state.env.tokenUrl)
    await page.locator(`[${PAGE_MARKER_ATTR}="shell:design-system"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(800)
    const analysis = analyzeFirstScreenRequests(urls, { activePageKey: 'design-system' })
    mergeFirstScreen('design-page', {
      design: 'paper',
      activePageKey: 'design-system',
      marker: 'shell:design-system',
      ...analysis,
      urls,
    })
    expect(analysis.missingOwnChunk, `设计页自己的页面块 ${analysis.ownChunk} 应被请求`).toBe(false)
    expect(analysis.loadedOtherPageChunks, '设计页首屏不应加载其他页面块').toEqual([])
    expect(analysis.detailRequests, '设计页首屏不应请求 /design-library/{preview,get} 详情接口').toEqual([])
    // 顶层三标签（主题 / 组件与规范 / 设计库）：首屏（默认主题视图）一条资料库请求都不发；`/list` 只在首次切到「设计库」才拉
    // （行为场景 `design-library-503` 断言切换后恰 1 条 `/list?offset=0&limit=24`，不预取 get/preview）。
    expect(
      analysis.designLibrary,
      `设计页首屏不应请求资料库接口（含 /list）：${JSON.stringify(analysis.designLibrary)}`,
    ).toEqual([])
    expectCleanRecording(rec, '设计页首屏网络场景')
    console.log(
      `[k13][first-screen] 设计页首屏：页面块 ${JSON.stringify(analysis.clientChunks)}；` +
        `其他页面块 ${analysis.loadedOtherPageChunks.length} 个；资料库请求 ${analysis.designLibrary.length} 条（详情 ${analysis.detailRequests.length} 条）`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('首屏网络：冷启动直达业务页不加载设计页块与其他页面块', async ({ browser }) => {
  test.setTimeout(90_000)
  const context = await newThemedContext(browser, { design: 'paper', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const urls = []
  page.on('request', (request) => urls.push(publicRequestUrl(request)))
  try {
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'plugin-updater' })
    await page.locator(`[${PAGE_MARKER_ATTR}="distribution:plugin-updater"]`).first().waitFor({ state: 'visible', timeout: 20_000 })
    await page.waitForTimeout(800)
    const analysis = analyzeFirstScreenRequests(urls, { activePageKey: 'plugin-updater' })
    mergeFirstScreen('business-direct', {
      design: 'paper',
      activePageKey: 'plugin-updater',
      marker: 'distribution:plugin-updater',
      ...analysis,
      urls,
    })
    expect(analysis.missingOwnChunk, `业务页自己的页面块 ${analysis.ownChunk} 应被请求`).toBe(false)
    expect(
      analysis.clientChunks.includes('client.DesignSystemPage.js'),
      '冷启动直达业务页时不应加载设计页块 client.DesignSystemPage.js',
    ).toBe(false)
    expect(analysis.loadedOtherPageChunks, '冷启动直达业务页只应加载自己的页面块').toEqual([])
    expect(analysis.detailRequests, '业务页首屏不应请求 /design-library/{preview,get} 详情接口').toEqual([])
    expect(analysis.designLibrary, '业务页首屏不应请求资料库接口').toEqual([])
    expectCleanRecording(rec, '业务页直达首屏网络场景')
    console.log(
      `[k13][first-screen] 业务页直达：页面块 ${JSON.stringify(analysis.clientChunks)}；` +
        `其他页面块 ${analysis.loadedOtherPageChunks.length} 个；资料库请求 ${analysis.designLibrary.length} 条`,
    )
  } finally {
    await context.close().catch(() => {})
  }
})

test('首屏网络：Horon 总览按需加载，重新打开保留图谱子页', async ({ browser }) => {
  test.setTimeout(90_000)
  const context = await newThemedContext(browser, { design: 'stone', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const urls = []
  page.on('request', request => urls.push(publicRequestUrl(request)))
  try {
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'dsh-horon' })
    await expect(page.locator('.dshhw-overview .dshhw-metrics')).toBeVisible()
    const initial = analyzeFirstScreenRequests(urls, { activePageKey: 'dsh-horon' })
    expect(initial.missingOwnChunk).toBe(false)
    expect(initial.loadedOtherPageChunks).toEqual([])
    expect(urls.every(url => !new URL(url).searchParams.has('token'))).toBe(true)
    await openCatalogPage(page, { key: 'horon-graph' })
    await expect(page.locator('.dshhw-graph-canvas')).toBeVisible()
    // 同一 context 新开页面，沿用存储，避免导航中断原窗口的宿主请求。
    const reopened = await context.newPage()
    const next = attachRecorders(reopened)
    await openCockpit(reopened, state.env.tokenUrl)
    await expect(reopened.locator('.dshhw-graph-canvas')).toBeVisible()
    await expect(reopened.locator('.dwc-tab[aria-selected="true"]')).toHaveAttribute('data-cockpit-page', 'dsh-horon')
    expectCleanRecording(rec, 'Horon 总览和图谱')
    expectCleanRecording(next, '重新打开 Horon 图谱')
  } finally {
    await context.close().catch(() => {})
  }
})

test('Preset 即时编辑和窄屏布局', async ({ browser }) => {
  const context = await newThemedContext(browser, { design: 'stone', mode: 'light' })
  const page = await context.newPage()
  const rec = attachRecorders(page)
  const name = '隔离验收助手'
  const profileName = `k13-preset-${Date.now().toString(36)}`
  const previewPath = '/context-domains/api/agents/preview'
  let completedPreviews = 0
  page.on('requestfinished', (request) => {
    if (new URL(request.url()).pathname === previewPath) completedPreviews += 1
  })
  try {
    await openCockpit(page, state.env.tokenUrl, { activeKey: 'context-domains-agents' })
    const agentPage = page.getByTestId('agents-page')
    const skillsPage = PAGE_CATALOG.find((entry) => entry.key === 'context-domains')
    await openCatalogPage(page, skillsPage)
    const skillsRoot = page.locator(skillsPage.selector)
    await skillsRoot.getByRole('button', { name: '返回 Preset' }).click()
    await expect(agentPage.getByTestId('agents-list')).toBeVisible()
    await expect(skillsRoot).toHaveCount(0)
    await expect(page.locator(`[data-cockpit-page="${PRESET_OVERVIEW.key}"]`)).toBeFocused()
    expect(await readActiveKey(page)).toBe(PRESET_OVERVIEW.key)
    await page.setViewportSize({ width: 390, height: 844 })
    const presetTabs = agentPage.getByRole('tablist', { name: 'Preset 列表视图' })
    await expect(presetTabs.getByRole('tab')).toHaveCount(3)
    await expect.poll(() => presetTabs.evaluate((root) => root.scrollWidth - root.clientWidth)).toBeLessThan(2)
    await expect.poll(() => agentPage.evaluate((root) => root.scrollWidth - root.clientWidth)).toBeLessThan(2)
    await page.setViewportSize(VIEWPORT)
    const hostTab = agentPage.getByRole('tab', { name: 'DSH 系统与其它插件' })
    const customTab = agentPage.getByRole('tab', { name: '定制', exact: true })
    await customTab.click()
    for (const label of ['Archify 图谱', 'Archify 问答']) {
      const card = agentPage.getByRole('article', { name: label })
      await expect(card.getByText('定制', { exact: true })).toBeVisible()
      await expect(card.getByText('外部插件', { exact: true })).toHaveCount(0)
    }
    await hostTab.click()
    const standard = agentPage.getByRole('article').filter({ has: page.getByText('standard', { exact: true }) })
    await expect(standard.getByText('DSH 内置', { exact: true })).toBeVisible()
    await page.setViewportSize({ width: VIEWPORT.width, height: 520 })
    await expect.poll(() => agentPage.evaluate((root) => root.scrollHeight - root.clientHeight)).toBeGreaterThan(0)
    await agentPage.press('End')
    await expect.poll(() => agentPage.evaluate((root) => Math.abs(root.scrollHeight - root.clientHeight - root.scrollTop))).toBeLessThan(2)
    await page.setViewportSize(VIEWPORT)
    await standard.getByRole('button', { name: '查看组成' }).click()
    const composition = page.getByRole('dialog', { name: 'DSH Preset 组成' })
    await expect(composition.getByRole('listbox', { name: '组成分类' })).toBeVisible()
    await expect(composition.getByRole('combobox', { name: '组成分类' })).toHaveCount(0)
    await composition.getByRole('option', { name: /^工具/ }).click()
    const basicTools = composition.getByRole('button', { name: /^基础只读工具/ })
    await expect(basicTools).toHaveAttribute('aria-expanded', 'false')
    await basicTools.focus()
    await page.keyboard.press('Enter')
    await expect(basicTools).toHaveAttribute('aria-expanded', 'true')
    await expect(composition.getByRole('list', { name: '基础只读工具', exact: true }).getByText('grep', { exact: true })).toBeVisible()
    await composition.getByRole('option', { name: /^插件/ }).click()
    const basicPlugins = composition.getByRole('button', { name: /^基础会话插件/ })
    await expect(basicPlugins).toHaveAttribute('aria-expanded', 'false')
    await page.setViewportSize({ width: VIEWPORT.width, height: 550 })
    const compositionBody = composition.locator('.ds-dialog__body')
    await expect.poll(() => compositionBody.evaluate((body) => body.scrollHeight - body.clientHeight)).toBeGreaterThan(0)
    await compositionBody.evaluate((body) => { body.scrollTop = body.scrollHeight })
    await expect.poll(() => compositionBody.evaluate((body) => Math.abs(body.scrollHeight - body.clientHeight - body.scrollTop))).toBeLessThan(2)
    const compositionSearch = composition.getByRole('searchbox', { name: '搜索插件组成' })
    await compositionSearch.fill('文件工具')
    const files = composition.getByRole('listitem').filter({ has: page.getByText('@deepseek-ai/dsh-tool-fs', { exact: true }) })
    await expect(files.getByText('文件工具', { exact: true })).toBeVisible()
    await expect(files.getByText('已加载', { exact: true })).toBeVisible()
    await expect(composition.getByRole('list', { name: '指令与上下文' })).toHaveCount(0)
    await page.setViewportSize({ width: 540, height: 740 })
    const narrowComposition = composition.getByRole('combobox', { name: '组成分类' })
    await expect(narrowComposition).toBeVisible()
    await expect(composition.getByRole('listbox', { name: '组成分类' })).toHaveCount(0)
    await narrowComposition.selectOption('skills')
    await expect(composition.getByRole('searchbox', { name: '搜索组成中的技能' })).toBeVisible()
    await composition.getByRole('button', { name: '复制支持项' }).click()
    const copyPreset = page.getByRole('dialog', { name: '复制 Preset 支持项' })
    await expect(copyPreset.getByText(/提取只读工具、目录指令、时间和技能选项/)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.setViewportSize(VIEWPORT)
    await agentPage.getByRole('tab', { name: '我的 Preset' }).click()
    await agentPage.getByRole('button', { name: '环境管理', exact: true }).click()
    const environment = page.locator('[data-harness-page="context-domains:context-domains"]')
    await expect(environment.getByRole('heading', { name: '环境管理', exact: true })).toBeVisible()
    await expect(environment.getByText(/当前 DSH Profile/)).toBeVisible()
    await environment.getByRole('tab', { name: 'DSH Profile', exact: true }).click()
    await environment.getByRole('textbox', { name: '新 Web Profile 名称' }).fill(profileName)
    const createProfile = page.waitForResponse((response) => new URL(response.url()).pathname === '/context-domains/api/agents/create-profile')
    await environment.getByRole('button', { name: '创建 Web Profile', exact: true }).click()
    expect(await (await createProfile).json()).toMatchObject({
      ok: true, value: { name: profileName, status: 'configured' },
    })
    await expect(environment.getByText(`${profileName} 已配置`, { exact: true })).toBeVisible()
    await environment.getByText(`安装与启动 ${profileName}`, { exact: true }).click()
    await expect(environment.getByText(`dsh --profile ${profileName} --host 127.0.0.1 --port 0 --no-open`, { exact: true })).toBeVisible()
    await environment.getByRole('tab', { name: 'MCP', exact: true }).click()
    await expect(environment.getByText(/MCP 服务由当前 DSH Profile 配置/)).toBeVisible()
    await environment.getByRole('tab', { name: '工具', exact: true }).click()
    await environment.getByRole('searchbox', { name: '搜索环境能力' }).fill('grep')
    const observedGrep = environment.getByRole('listitem').filter({ has: page.getByText('grep', { exact: true }) })
    await expect(observedGrep.getByText(/(?:· |、)standard(?:、|$)/)).toBeVisible()
    await expect(observedGrep.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '工具与来源目录' })).toHaveCount(0)
    await environment.getByRole('button', { name: '返回 Preset' }).click()
    await agentPage.getByRole('button', { name: '新建 Preset', exact: true }).click()
    const purposes = page.getByRole('dialog', { name: '新建 Preset' })
    await expect(purposes.getByRole('radio', { name: '主会话', exact: true })).toBeChecked()
    await expect(purposes.getByText(/可选择全局可见或绑定到指定主 Preset/)).toBeVisible()
    await purposes.getByRole('button', { name: '继续编辑' }).click()
    const editor = agentPage.getByTestId('agents-editor')
    await expect(editor.getByRole('heading', { name: '插件', exact: true })).toBeVisible()
    const basics = editor.getByRole('button', { name: 'DSH 会话基础能力', exact: true })
    await expect(basics).toHaveAttribute('aria-expanded', 'false')
    await expect(editor.getByRole('status').filter({ hasText: 'read、glob、grep' })).toBeVisible()
    await editor.getByRole('searchbox', { name: '搜索插件来源' }).fill('tool-fs-search')
    await expect(basics).toHaveAttribute('aria-expanded', 'true')
    const glob = editor.getByRole('checkbox', { name: 'glob', exact: true })
    await glob.focus()
    await glob.press('Space')
    await expect(glob).not.toBeChecked()
    await expect(editor.getByRole('checkbox', { name: 'grep', exact: true })).toBeChecked()
    await editor.getByRole('searchbox', { name: '搜索插件来源' }).clear()
    await expect(basics).toHaveAttribute('aria-expanded', 'false')
    await expect(editor.getByRole('status').filter({ hasText: /已调整：按名称搜索文件/ })).toBeVisible()
    await basics.click()
    await editor.getByRole('button', { name: '恢复推荐基础', exact: true }).click()
    await expect(editor.getByRole('checkbox', { name: 'glob', exact: true })).toBeChecked()
    await editor.getByRole('navigation', { name: '配置分组' }).getByRole('button', { name: /^基本信息/ }).click()
    await editor.getByLabel('显示名称').fill(name)
    await editor.getByLabel('稳定 ID').fill('k13-helper')
    await editor.getByLabel('职责说明').fill('验证即时编辑。')
    await editor.getByRole('navigation', { name: '配置分组' }).getByRole('button', { name: /^系统提示词/ }).click()
    const prompt = editor.getByRole('textbox', { name: '主要指令' })
    await prompt.fill('阅读用户输入并按优先级列出待核对事项。')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(editor.getByRole('button', { name: '预览并启用' })).toHaveCount(0)
    await expect.poll(() => agentPage.evaluate((root) => root.scrollWidth - root.clientWidth)).toBeLessThan(2)
    await prompt.click({ trial: true, position: { x: 4, y: 12 } })
    await page.screenshot({ path: path.join(ISO_ARTIFACTS, AGENT_EVIDENCE[1]), animations: 'disabled' })
    await editor.getByRole('combobox', { name: '配置分组' }).selectOption('tools')
    const matchingTools = editor.getByRole('searchbox', { name: '搜索工具' })
    await matchingTools.fill('grep')
    await editor.getByRole('combobox', { name: '工具来源类型' }).selectOption('native')
    await editor.getByRole('combobox', { name: '工具可选状态' }).selectOption('manual')
    const grep = editor.getByRole('checkbox', { name: 'grep', exact: true })
    await expect(grep).toBeVisible()
    await expect(grep).toBeChecked()
    await expect.poll(() => agentPage.evaluate((root) => root.scrollWidth - root.clientWidth)).toBeLessThan(2)
    await expect(editor.getByRole('checkbox', { name: 'read', exact: true })).toHaveCount(0)
    await expect(editor.getByRole('status').filter({ hasText: /可勾选 \d+ 项 · 已勾选 3 项 · 命中 1 项/ })).toBeVisible()
    await page.setViewportSize(VIEWPORT)
    await expect.poll(() => completedPreviews).toBeGreaterThan(0)
    await expect(editor.getByText('已保存', { exact: true })).toBeVisible()
    const applied = page.waitForResponse((r) => new URL(r.url()).pathname === '/context-domains/api/agents/save' &&
      r.request().postDataJSON()?.definition?.description === '修改后立即生效。')
    await editor.getByRole('navigation', { name: '配置分组' }).getByRole('button', { name: /^基本信息/ }).click()
    await editor.getByLabel('职责说明').fill('修改后立即生效。')
    expect(await (await applied).json()).toMatchObject({ ok: true, value: { status: 'ready', presetId: 'hc-k13-helper' } })
    await expect(editor.getByText('已保存', { exact: true })).toBeVisible()
    await page.screenshot({ path: path.join(ISO_ARTIFACTS, AGENT_EVIDENCE[0]) })
    await editor.getByRole('button', { name: '返回列表' }).click()
    const custom = agentPage.getByRole('article').filter({ has: page.getByText('hc-k13-helper', { exact: true }) })
    await hostTab.click()
    await expect(standard).toBeVisible()
    await expect(custom).toHaveCount(0)
    await customTab.click()
    await expect(agentPage.getByRole('article', { name: 'Archify 图谱' })).toBeVisible()
    await expect(custom).toHaveCount(0)
    await agentPage.getByRole('tab', { name: '我的 Preset' }).click()
    const registered = agentPage.getByRole('button', { name: '已注册 Preset', exact: true })
    await expect(registered).toHaveAttribute('aria-expanded', 'false')
    await expect(custom).toHaveCount(0)
    await registered.click()
    await expect(custom.getByText('Harness 自定义', { exact: true })).toBeVisible()
    await custom.getByRole('button', { name: '查看组成' }).click()
    await composition.getByRole('option', { name: /^插件/ }).click()
    const customPersona = composition.getByRole('list', { name: '指令与上下文' }).getByRole('listitem').filter({ has: page.getByText('@deepseek-ai/dsh-persona', { exact: true }) })
    await expect(customPersona).toBeVisible()
    await expect(customPersona.getByText(/^(已声明|已加载)$/)).toBeVisible()
    await composition.getByRole('button', { name: '复制支持项' }).click()
    await expect(copyPreset.getByText(/复制当前配置/)).toBeVisible()
    await page.keyboard.press('Escape')
    const list = agentPage.getByTestId('agents-list')
    const presetRow = list.getByRole('table', { name: '我的 Preset', exact: true })
      .getByRole('row').filter({ has: page.getByText(name, { exact: true }) })
    await expect(presetRow).toBeVisible()
    const copyToProfile = presetRow.getByRole('button', { name: '复制到 Profile', exact: true })
    await copyToProfile.click()
    const targetDialog = page.getByRole('dialog', { name: '复制到 DSH Profile' })
    await expect(targetDialog.getByRole('combobox', { name: '复制来源', exact: true })).toHaveCount(0)
    await targetDialog.getByRole('combobox', { name: '目标 Web Profile', exact: true }).selectOption(profileName)
    const copiedProfile = page.waitForResponse((response) => new URL(response.url()).pathname === '/context-domains/api/agents/copy-to-profile')
    await targetDialog.getByRole('button', { name: '确认复制', exact: true }).click()
    const copyOutcome = await (await copiedProfile).json()
    expect(copyOutcome).toMatchObject({ ok: true, value: { profile: profileName, id: expect.any(String) } })
    expect(copyOutcome.value.id).not.toBe('k13-helper')
    await expect(targetDialog.getByText('配置已复制', { exact: true })).toBeVisible()
    await targetDialog.getByRole('button', { name: '关闭', exact: true }).last().click()
    await copyToProfile.click()
    const destination = targetDialog.getByRole('listitem').filter({ has: page.getByText(copyOutcome.value.id, { exact: true }) })
    await expect(destination).toContainText(profileName)
    await expect(destination).not.toContainText('草稿')
    await expect(targetDialog.getByRole('combobox', { name: '目标 Web Profile', exact: true }).locator(`option[value="${profileName}"]`)).toBeDisabled()
    await targetDialog.getByRole('button', { name: '取消', exact: true }).click()
    await presetRow.getByRole('button', { name: '新建会话', exact: true }).click()
    const launch = page.getByRole('dialog', { name: '新建会话' })
    await launch.getByRole('textbox', { name: '工作目录' }).fill(ISO_ROOT)
    const launched = page.waitForResponse((response) => new URL(response.url()).pathname === '/context-domains/api/agents/launch')
    await launch.getByRole('button', { name: '创建空会话' }).click()
    const outcome = await (await launched).json()
    expect(outcome).toMatchObject({ ok: true, value: { status: 'ready', presetId: 'hc-k13-helper' } })
    await expect(page.getByRole('button', { name: `${name} · 主会话`, exact: true })).toBeVisible()
    await page.locator(COCKPIT_ENTRY.collectionRow).click()
    await agentPage.getByRole('button', { name: '运行检查', exact: true }).click()
    const inspection = agentPage.getByTestId('agents-inspect')
    await inspection.getByRole('combobox', { name: '选择会话' }).selectOption(outcome.value.sessionId)
    const toolCheck = inspection.locator('.cdx-agent-inspection-row').filter({ hasText: '当前会话作用域的工具注册表' })
    await expect(toolCheck.getByText('预期', { exact: true }).locator('..')).toHaveText('预期glob、grep、preset_subagent、read、subagent')
    await expect(toolCheck.getByText('当前', { exact: true }).locator('..')).toHaveText('当前glob、grep、preset_subagent、read、subagent')
    await expect(inspection).toContainText('尚无模型步骤证据')
    await inspection.getByRole('button', { name: '返回', exact: true }).click()
    await presetRow.getByRole('button', { name: `${name}的更多操作` }).click()
    await page.getByRole('menuitem', { name: '删除 Preset' }).click()
    const confirm = page.getByRole('dialog', { name: '删除 Preset？' })
    await expect(confirm).toContainText('无法撤销')
    await confirm.getByRole('button', { name: '删除 Preset' }).click()
    await expect(confirm).toHaveCount(0)
    await expect(presetRow).toHaveCount(0)
    await expect(registered).toHaveCount(0)
    expectCleanRecording(rec, 'Preset 即时编辑和窄屏')
    mergeBehavior('agent-live-edit', { automatic: true, launch: 'ready', narrowViewport: 390, screenshots: AGENT_EVIDENCE })
  } finally {
    await context.close().catch(() => {})
  }
})
