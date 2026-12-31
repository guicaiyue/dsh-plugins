/**
 * 3080 测试台的浏览器原语（Playwright + 本机 Chrome + 登录 cookie）。
 *
 * 设计目标是「谁都能复用」：主题代理、lead 复跑、后续阶段 2/4 的页面测试都从这里取
 * 打开页面 / 切驾驶舱页 / 设置设计 / 读计算样式 / 截图这几件事，不各自重写。
 *
 * 环境约定（见 docs/plan/design-system/TESTBED.md）：
 *   - DSH Web：`http://127.0.0.1:3080`（dsh-dev 容器，profile `web` 的 dsh-harness 是
 *     `link:/workspace/dsh-plugins/packages/dsh-harness`，改宿主 dist 后 HMR 热重载）；
 *   - 登录 cookie：`~/.local/state/dsh-dev/cookies.txt`（Netscape 格式，取 `dsh-auth-*` 行）；
 *   - 浏览器：仓库内 `playwright` + `/usr/bin/google-chrome-stable --no-sandbox`。
 *
 * 所有等待都带超时；失败信息里带当前标签页 / URL / 已出现过的 `data-harness-page`，
 * 便于判断是页面没加载还是选择器变了。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { REPO_ROOT, loadPages, pageByKey } from './design-data.mjs'

export { REPO_ROOT }

export const DEFAULT_BASE_URL = 'http://127.0.0.1:3080'
export const DEFAULT_COOKIE_FILE = path.join(os.homedir(), '.local/state/dsh-dev/cookies.txt')
export const CHROME_PATH = '/usr/bin/google-chrome-stable'
export const EVIDENCE_ROOT = path.join(REPO_ROOT, 'docs/plan/design-system/evidence/stage0')

/** 冻结的对外标识（tools/contract-guard/identifiers.json）。 */
export const DESIGN_STORAGE_KEY = 'dsh-design-system:design'
export const COCKPIT_ACTIVE_KEY = 'dsh-cockpit:active'

/** 页面根标记（`moduleId:key`）与设计页样式节点的属性（当前实现）。 */
export const PAGE_MARKER_ATTR = 'data-harness-page'
export const DESIGN_STYLE_ATTR = 'data-dsh-design-system'
/** 阶段 1（DSG1）根入口常驻基础样式的标签属性；与旧的设计系统页样式标签并列探测。 */
export const DESIGN_BASE_STYLE_ATTR = 'data-dsh-design-base'
export const COCKPIT_ROOT = '.dwc-root'
export const COCKPIT_TAB = '.dwc-tab'
export const COCKPIT_CONTENT = '.dwc-content'
const HORON_OVERVIEW = 'dsh-horon'
const PRESET_OVERVIEW = 'context-domains-agents'

/** 设计系统页/业务页共用的角色变量（读计算样式用）。 */
export const ROLE_VARS = [
  '--bg',
  '--bg-elev',
  '--bg-input',
  '--border',
  '--border-strong',
  '--text',
  '--text-2',
  '--text-3',
  '--accent',
  '--on-accent',
]

/** 宿主 token 里断言用到的几个（`HOST_TOKENS` 的键）。 */
export const HOST_VARS = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-module-platform',
  '--dsw-alias-border-l1',
  '--dsw-alias-brand-primary',
  '--dsw-radius-panel',
]

/**
 * 读 Netscape cookies.txt，返回 `dsh-auth-*` 登录 cookie（Playwright `addCookies` 形状）。
 * 文件缺失 / 没有登录行时抛带操作提示的错误。
 */
export function readAuthCookies(cookieFile = DEFAULT_COOKIE_FILE) {
  if (!fs.existsSync(cookieFile)) {
    throw new Error(
      `找不到登录 cookie 文件：${cookieFile}。先确认 dsh-dev 已启动（~/Projects/dsh-docker/dev-url.sh --check），`
        + '或用 --cookie-file 指定 Netscape 格式的 cookies.txt。',
    )
  }
  const lines = fs.readFileSync(cookieFile, 'utf8').split(/\r?\n/)
  const cookies = []
  for (const raw of lines) {
    const line = raw.startsWith('#HttpOnly_') ? raw.slice('#HttpOnly_'.length) : raw
    if (line.trim() === '' || line.startsWith('#')) continue
    const fields = line.split('\t')
    if (fields.length < 7) continue
    const [domain, , cookiePath, , , name, value] = fields
    if (!name.startsWith('dsh-auth-')) continue
    cookies.push({
      name,
      value,
      domain: domain.replace(/^\./, ''),
      path: cookiePath || '/',
    })
  }
  if (cookies.length === 0) {
    throw new Error(`${cookieFile} 里没有 dsh-auth-* 登录 cookie（DSH Web 未登录过？）`)
  }
  return cookies
}

/** 动态 import 仓库里的 playwright（缺了给安装提示）。 */
export async function loadPlaywright() {
  const entry = path.join(REPO_ROOT, 'node_modules/playwright/index.mjs')
  if (!fs.existsSync(entry)) {
    throw new Error('仓库里没有 playwright：在仓库根运行 `pnpm install`（devDependencies 已含 playwright 1.66.1）')
  }
  return import(pathToFileURL(entry).href)
}

/**
 * 起浏览器 + 带 cookie 的上下文 + 一个页面，跑完自动关。
 * 每个用例都用独立 context（localStorage 干净），避免用例间互相污染。
 */
export async function withSession(options, fn) {
  const baseUrl = options?.baseUrl ?? DEFAULT_BASE_URL
  const cookieFile = options?.cookieFile ?? DEFAULT_COOKIE_FILE
  const headless = options?.headless !== false
  const viewport = options?.viewport ?? { width: 1440, height: 900 }
  const cookies = readAuthCookies(cookieFile)
  const { chromium } = await loadPlaywright()
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`找不到 Chrome：${CHROME_PATH}（测试台按本机路径写死，换机器请改 lib/browser.mjs 的 CHROME_PATH）`)
  }
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless,
    args: ['--no-sandbox'],
  })
  const context = await browser.newContext({ viewport })
  await context.addCookies(cookies.map(({ name, value, domain, path: cookiePath }) => ({ name, value, domain, path: cookiePath })))
  const page = await context.newPage()
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(`PAGEERROR: ${error.message}`))
  const session = { browser, context, page, baseUrl, consoleErrors }
  try {
    return await fn(session)
  } finally {
    await browser.close().catch(() => {})
  }
}

/** 打开 DSH 首页并等宿主侧栏出现（登录态失效会停在登录页，这里给明确报错）。 */
export async function gotoHome(page, baseUrl = DEFAULT_BASE_URL, options = {}) {
  const timeout = options.timeout ?? 30000
  const response = await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout })
  if (response !== null && response.status() >= 400) {
    throw new Error(`打开 ${baseUrl}/ 返回 HTTP ${response.status()}`)
  }
  try {
    await page.waitForSelector('button[aria-label="驾驶舱"], [data-dsh-leftpanel-collection]', { timeout })
  } catch {
    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 200)
    throw new Error(`首页没有出现宿主侧栏（cookie 失效或页面未加载完）：url=${page.url()} body=${JSON.stringify(body)}`)
  }
  // 等宿主/插件脚本把侧栏和驾驶舱入口都挂上（注册表 fetch 是异步的）。
  await page.waitForTimeout(options.settleMs ?? 1500)
}

/**
 * 打开驾驶舱。
 * `activeKey` 会先写 `localStorage['dsh-cockpit:active']`（驾驶舱在 mount 时读一次），
 * 所以可以「首次进入驾驶舱就直接落在某个业务页」，不必先经过设计系统页。
 */
export async function openCockpit(page, options = {}) {
  const timeout = options.timeout ?? 15000
  const activePage = options.activeKey === undefined
    ? undefined
    : loadPages().find((candidate) => candidate.key === options.activeKey)
  const activeTabKey = activePage === undefined ? options.activeKey : cockpitPageKey(activePage)
  if (activeTabKey !== undefined) {
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: COCKPIT_ACTIVE_KEY, value: activeTabKey },
    )
  }
  const root = page.locator(COCKPIT_ROOT).first()
  const visibleCockpit = page.locator('button[aria-label="驾驶舱"]').first()
  const visibleFlyItem = page.locator('.lp-fly-item[data-id="cockpit"]').first()
  if ((await visibleCockpit.count()) > 0 && (await visibleCockpit.isVisible().catch(() => false))) {
    // 宿主侧栏直接列了驾驶舱面板行（左侧面板没把它收进集合时）。
    await visibleCockpit.click()
  } else if ((await visibleFlyItem.count()) > 0 && (await visibleFlyItem.isVisible().catch(() => false))) {
    await visibleFlyItem.click()
  } else {
    // 现役实现：左侧面板的「集合 / 驾驶舱」按钮（[data-dsh-leftpanel-collection]）。
    // 本机 3080 的构建点它直接进驾驶舱；若只打开浮层，则再点浮层里的驾驶舱条目。
    const collection = page.locator('[data-dsh-leftpanel-collection]').first()
    if ((await collection.count()) === 0) {
      throw new Error('找不到驾驶舱入口（button[aria-label="驾驶舱"]、左侧面板集合入口、.lp-fly-item[data-id="cockpit"] 都不存在）')
    }
    await collection.click()
    const opened = await root
      .waitFor({ state: 'visible', timeout: 3000 })
      .then(() => true)
      .catch(() => false)
    if (!opened) {
      const flyItem = page.locator('.lp-fly-item[data-id="cockpit"]').first()
      if ((await flyItem.count()) === 0) throw new Error('点了左侧面板集合入口但既没进驾驶舱，也找不到 .lp-fly-item[data-id="cockpit"]')
      await flyItem.click({ timeout })
    }
  }
  await page.waitForSelector(COCKPIT_ROOT, { timeout })
  // 等页面清单（注册表）到位：有标签或空态。
  await page.waitForFunction(
    () => document.querySelector('.dwc-tab') !== null || document.querySelector('.dwc-empty') !== null,
    undefined,
    { timeout },
  )
  if (activePage !== undefined && activeTabKey !== activePage.key) {
    await clickHoronView(page, activePage.key, timeout)
  }
  await page.waitForTimeout(options.settleMs ?? 600)
}

/** 当前驾驶舱标签（label + 是否选中）。 */
export async function listCockpitTabs(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.dwc-tab')].map((tab) => ({
      label: (tab.textContent ?? '').trim(),
      selected: tab.getAttribute('aria-selected') === 'true',
    })),
  )
}

/** 当前页面根元素（`[data-harness-page]`）的标记与类名。 */
export async function currentPageMarker(page) {
  return page.evaluate((attr) => {
    const root = document.querySelector(`[${attr}]`)
    return root === null ? null : { marker: root.getAttribute(attr), className: root.className }
  }, PAGE_MARKER_ATTR)
}

function cockpitPageKey(pageInfo) {
  if (pageInfo.moduleId === 'memory') return HORON_OVERVIEW
  if (pageInfo.moduleId === 'context-domains') return PRESET_OVERVIEW
  return pageInfo.key
}

async function clickHoronView(page, key, timeout) {
  const selector = `[data-horon-view="${key}"]`
  const content = page.locator(COCKPIT_CONTENT)
  const inlineView = content.locator(`${selector}:visible`).first()
  const menu = content.locator('[data-horon-menu]:visible').first()
  await inlineView.or(menu).first().waitFor({ state: 'visible', timeout })
  if (await inlineView.isVisible()) {
    await inlineView.click({ timeout })
    return
  }
  await menu.click({ timeout })
  await page.locator('[role="dialog"]:visible').locator(selector).click({ timeout })
}

/** 走驾驶舱可见导航，工作台子页在各自的顶层标签内打开。 */
export async function activateCockpitPage(page, key, options = {}) {
  const pageInfo = pageByKey(key)
  const tabKey = cockpitPageKey(pageInfo)
  const label = tabKey === key ? (options.label ?? pageInfo.label) : pageByKey(tabKey).label
  const timeout = options.timeout ?? 15000
  // 会话观测进页即弹出选择框；跨页巡检先收起当前弹窗，避免遮罩拦住下一次标签点击。
  const sessionPicker = page.getByRole('dialog', { name: '选择会话', exact: true })
  if (await sessionPicker.isVisible()) {
    if (key === 'session-observe') return
    await sessionPicker.getByRole('button', { name: '关闭', exact: true }).click({ timeout })
  }
  const tab = page.locator(`${COCKPIT_TAB}[data-cockpit-page="${tabKey}"]`)
  try {
    await tab.click({ timeout })
  } catch (error) {
    throw new Error(
      `无法打开驾驶舱标签「${label}」（key=${tabKey}）；当前标签：${(await listCockpitTabs(page)).map((item) => item.label).join('、')}`,
      { cause: error },
    )
  }
  if (pageInfo.moduleId === 'memory') {
    await clickHoronView(page, key, timeout)
  } else if (key === 'context-domains-presets') {
    const marker = pageByKey(PRESET_OVERVIEW).marker
    await page.locator(`[${PAGE_MARKER_ATTR}="${marker}"]`).evaluate((element, key) =>
      element.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', { bubbles: true, detail: key })), key, { timeout })
  } else if (tabKey !== key) {
    await page.locator(`[data-profile-view="${key}"]`).click({ timeout })
  }
}

/** 切到指定页面，等待目标 data-harness-page 标记。 */
export async function switchPage(page, key, options = {}) {
  await activateCockpitPage(page, key, options)
  await waitForPage(page, key, options)
  await page.waitForTimeout(options.settleMs ?? 800)
}

/** 等某页的根元素出现（`data-harness-page="moduleId:key"`）。 */
export async function waitForPage(page, key, options = {}) {
  const pageInfo = pageByKey(key)
  const timeout = options.timeout ?? 15000
  try {
    await page.waitForSelector(`[${PAGE_MARKER_ATTR}="${pageInfo.marker}"]`, { timeout })
  } catch {
    const markers = await page.evaluate(
      (attr) => [...document.querySelectorAll(`[${attr}]`)].map((node) => node.getAttribute(attr)),
      PAGE_MARKER_ATTR,
    )
    throw new Error(
      `等待页面 ${pageInfo.marker}（key=${key}）超时；当前 data-harness-page=${JSON.stringify(markers)} `
        + `标签=${JSON.stringify(await listCockpitTabs(page))}`,
    )
  }
  return pageInfo
}

/** 设置设计：写 localStorage 的 `dsh-design-system:design`（不刷新；冷启动用例自己 reload）。 */
export async function storeDesign(page, designId) {
  await page.evaluate(
    ({ key, value }) => localStorage.setItem(key, value),
    { key: DESIGN_STORAGE_KEY, value: designId },
  )
}

/** 读设计状态：存储值 + `html[data-ds-design]`。 */
export async function readDesignState(page) {
  return page.evaluate(
    ({ key }) => ({
      stored: localStorage.getItem(key),
      htmlAttr: document.documentElement.dataset.dsDesign ?? null,
      htmlThemeSource: document.documentElement.dataset.dsThemeSource ?? null,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
    }),
    { key: DESIGN_STORAGE_KEY },
  )
}

/**
 * 等主题生效（阶段 1 之后）：`html[data-ds-design=id]` 或 body 的 `--dsw-alias-bg-base`
 * 变成期望值。超时不抛错（当前红态会走满超时），由调用方接着断言实际值。
 */
export async function waitForDesignApplied(page, { designId, expectedBase, timeout = 6000 }) {
  await page
    .waitForFunction(
      ({ id, base }) => {
        if (document.documentElement.dataset.dsDesign === id) return true
        const actual = getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim().toLowerCase()
        return actual === base.toLowerCase()
      },
      { id: designId, base: expectedBase },
      { timeout },
    )
    .catch(() => {})
  await page.waitForTimeout(600)
}

/**
 * 记录「本次会话里曾经挂载过的页面根」（`[data-harness-page]` 的出现历史）。
 * 用来证明「业务页直达」用例没有先经过设计系统页。
 */
export async function trackPageMarkers(page) {
  await page.evaluate((attr) => {
    const state = { markers: [] }
    const collect = () => {
      for (const node of document.querySelectorAll(`[${attr}]`)) {
        const marker = node.getAttribute(attr)
        if (marker !== null && !state.markers.includes(marker)) state.markers.push(marker)
      }
    }
    collect()
    window.__dsgPageMarkers = state
    window.__dsgPageObserver?.disconnect?.()
    window.__dsgPageObserver = new MutationObserver(collect)
    window.__dsgPageObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [attr],
    })
  }, PAGE_MARKER_ATTR)
}

export async function trackedPageMarkers(page) {
  return page.evaluate(() => [...(window.__dsgPageMarkers?.markers ?? [])])
}

/**
 * 页面快照：页面根、设计样式节点、页面根角色变量、若干代表元素的计算样式、宿主 token。
 * 只读，不改页面。
 *
 * `options.selectors`：元素名 → CSS 选择器；
 * `options.scaleVars`：额外的阶梯变量名（如 `expectedDesign(...).scales` 的键：`--fs-sm`/`--sp-3`/`--r-sm`/`--ctl-md`），
 *   只并入**页面根**的 `page.vars` 采集，不改变 `ROLE_VARS` 全局常量、`elements[].vars`（角色变量）与 `host.vars`（HOST_VARS）。
 */
export async function probePage(page, options = {}) {
  const selectors = options.selectors ?? {}
  return page.evaluate(
    ({ pageMarkerAttr, designStyleAttr, designBaseStyleAttr, roleVars, scaleVars, hostVars, selectors }) => {
      const readVars = (element, names) => {
        if (element === null || element === undefined) return null
        const style = getComputedStyle(element)
        const out = {}
        for (const name of names) out[name] = style.getPropertyValue(name).trim()
        return out
      }
      const readProps = (element, names) => {
        if (element === null || element === undefined) return null
        const style = getComputedStyle(element)
        const out = {}
        for (const name of names) out[name] = style[name]
        return out
      }
      const root = document.querySelector(`[${pageMarkerAttr}]`)
      const rootVars = [...roleVars, ...scaleVars]
      const styleTags = [...document.querySelectorAll('style')].map((style) => ({
        attrs: [...style.attributes].map((attribute) => attribute.name),
        length: (style.textContent ?? '').length,
      }))
      const designStyle = document.querySelector(`style[${designStyleAttr}]`)
      const designBaseStyle = document.querySelector(`style[${designBaseStyleAttr}]`)
      const elements = {}
      for (const [name, selector] of Object.entries(selectors)) {
        const element = document.querySelector(selector)
        elements[name] = {
          found: element !== null,
          vars: readVars(element, roleVars),
          computed: readProps(element, ['color', 'backgroundColor', 'fontSize', 'height', 'borderRadius', 'padding', 'fontWeight']),
        }
      }
      const bodyStyle = getComputedStyle(document.body)
      const sidebar = document.querySelector('[class*="sidebar"]')
      const sidebarStyle = sidebar === null ? null : getComputedStyle(sidebar)
      return {
        url: location.href,
        title: document.title,
        page: root === null
          ? null
          : {
              marker: root.getAttribute(pageMarkerAttr),
              className: root.className,
              hasDsClass: root.classList.contains('dsh-ds'),
              vars: readVars(root, rootVars),
              computed: readProps(root, ['color', 'backgroundColor', 'fontSize']),
            },
        html: {
          design: document.documentElement.dataset.dsDesign ?? null,
          themeSource: document.documentElement.dataset.dsThemeSource ?? null,
          bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
        },
        designStyle: {
          present: designStyle !== null,
          length: designStyle === null ? 0 : (designStyle.textContent ?? '').length,
        },
        designBaseStyle: {
          present: designBaseStyle !== null,
          length: designBaseStyle === null ? 0 : (designBaseStyle.textContent ?? '').length,
        },
        designStyleAny: {
          present: designStyle !== null || designBaseStyle !== null,
          length:
            (designStyle === null ? 0 : (designStyle.textContent ?? '').length) +
            (designBaseStyle === null ? 0 : (designBaseStyle.textContent ?? '').length),
        },
        styleTags: styleTags.filter((tag) => tag.attrs.some((attr) => attr.startsWith('data-dsh-'))),
        elements,
        host: {
          body: {
            vars: readVars(document.body, hostVars),
            computed: readProps(document.body, ['backgroundColor', 'color']),
          },
          sidebar: sidebar === null
            ? null
            : {
                className: sidebar.className,
                vars: readVars(sidebar, hostVars),
                computed: readProps(sidebar, ['backgroundColor', 'color']),
              },
          bodyVarFallback: bodyStyle.getPropertyValue('--dsw-alias-bg-base').trim(),
          sidebarVarFallback: sidebarStyle === null ? null : sidebarStyle.getPropertyValue('--dsw-alias-bg-base').trim(),
        },
        tabs: [...document.querySelectorAll('.dwc-tab')].map((tab) => ({
          label: (tab.textContent ?? '').trim(),
          selected: tab.getAttribute('aria-selected') === 'true',
        })),
      }
    },
    {
      pageMarkerAttr: PAGE_MARKER_ATTR,
      designStyleAttr: DESIGN_STYLE_ATTR,
      designBaseStyleAttr: DESIGN_BASE_STYLE_ATTR,
      roleVars: options.roleVars ?? ROLE_VARS,
      scaleVars: options.scaleVars ?? [],
      hostVars: options.hostVars ?? HOST_VARS,
      selectors,
    },
  )
}

/**
 * 颜色归一化：把 `#abc` / `#aabbcc` / `#aabbccdd` / `rgb()` / `rgba()` / `color(srgb …)`
 * 都折成 `rgb(r, g, b)`，便于把期望值（设计数据里的 hex）和计算样式比较。
 * 解析不了时返回原字符串（长度/关键字比较仍可用）。
 */
export function normalizeColor(value) {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  if (text === '') return null
  const hex = text.match(/^#([0-9a-f]{3,8})$/)
  if (hex !== null) {
    let digits = hex[1]
    if (digits.length === 3 || digits.length === 4) {
      digits = digits
        .split('')
        .map((char) => char + char)
        .join('')
    }
    if (digits.length === 6 || digits.length === 8) {
      const r = Number.parseInt(digits.slice(0, 2), 16)
      const g = Number.parseInt(digits.slice(2, 4), 16)
      const b = Number.parseInt(digits.slice(4, 6), 16)
      return `rgb(${r}, ${g}, ${b})`
    }
  }
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  if (rgb !== null) {
    return `rgb(${Math.round(Number(rgb[1]))}, ${Math.round(Number(rgb[2]))}, ${Math.round(Number(rgb[3]))})`
  }
  const srgb = text.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (srgb !== null) {
    return `rgb(${Math.round(Number(srgb[1]) * 255)}, ${Math.round(Number(srgb[2]) * 255)}, ${Math.round(Number(srgb[3]) * 255)})`
  }
  return text
}

export function colorsEqual(expected, actual) {
  const left = normalizeColor(expected)
  const right = normalizeColor(actual)
  return left !== null && right !== null && left === right
}

/** 长度比较（px 容差 0.5；非 px 字符串退化为精确比较）。 */
export function lengthsEqual(expected, actual, tolerance = 0.5) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false
  const px = (text) => {
    const match = text.trim().match(/^(-?[\d.]+)px$/)
    return match === null ? null : Number(match[1])
  }
  const left = px(expected)
  const right = px(actual)
  if (left !== null && right !== null) return Math.abs(left - right) <= tolerance
  return expected.trim() === actual.trim()
}

/** 按 kind 比较两个值。 */
export function valuesEqual(kind, expected, actual) {
  if (kind === 'color') return colorsEqual(expected, actual)
  if (kind === 'length') return lengthsEqual(expected, actual)
  return String(expected).trim() === String(actual ?? '').trim()
}

/**
 * 给测试结果留构建指纹：被测的 dist / 设计数据 / 关键源文件是哪一版。
 * 其他代理并行改代码时，靠它区分「我的断言红了」还是「构建换了」。
 */
export function buildFingerprint() {
  const files = [
    'packages/dsh-harness/dist/client.js',
    'packages/dsh-harness/dist/client.DesignSystemPage.js',
    'packages/dsh-harness/dist/client.CredentialsPage.js',
    'packages/dsh-harness/dist/client.PluginUpdaterPage.js',
    'libs/ui/src/generated/design-data.ts',
    'libs/ui/design/active.json',
    'libs/ui/design/dsh-map.json',
    'modules/shell/src/client/DesignSystemPage.tsx',
    'modules/shell/src/client/install.ts',
    'packages/dsh-harness/src/client/entry/apply.ts',
  ]
  const out = {}
  for (const rel of files) {
    const file = path.join(REPO_ROOT, rel)
    if (!fs.existsSync(file)) {
      out[rel] = { exists: false }
      continue
    }
    const stat = fs.statSync(file)
    const hash = cryptoHash(fs.readFileSync(file))
    out[rel] = { exists: true, bytes: stat.size, mtime: stat.mtime.toISOString(), sha256: hash }
  }
  return out
}

function cryptoHash(buffer) {
  // 只留前 16 位十六进制，够区分版本。
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16)
}

/** 当前仓库 HEAD（写进结果，方便对照）。 */
export function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

/** 当前所有页面 key（给 --list-pages 之类的工具用）。 */
export function allPageKeys() {
  return loadPages().map((page) => page.key)
}
