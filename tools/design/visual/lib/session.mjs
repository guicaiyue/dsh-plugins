// tools/design/visual/lib/session.mjs —— 视觉矩阵的浏览器会话（真实路径切主题）
//
// 复用 tools/design/system/lib/browser.mjs 的只读原语（cookie / 首页 / 驾驶舱 / 打开页面），
// 这里只补视觉矩阵需要的东西：
//   - 每个组合（design × mode）一个全新 context：`colorScheme: mode` + 独立 localStorage；
//   - 设计走真实路径：`addInitScript` 在页面脚本前写 `localStorage['dsh-design-system:design']`，
//     等价于用户存过偏好后冷启动/刷新（根入口启动即读偏好并应用，不是改 dataset 模拟）；
//   - 明暗走宿主 theme 服务：context 的 `colorScheme` 让 `prefers-color-scheme` 生效。
//     3080 测试台的 profile patch 把 `ui-theme.preference` 固定成 `light`（不是 `system`），
//     所以单靠 `emulateMedia` 不会变暗；这里在**本 context 内**把 `POST /api/settings/describe`
//     响应里的 `ui-theme.preference` 改写成 `system`（等价于用户把宿主外观设为「跟随系统」），
//     再让宿主 ThemeRuntime 自己解析 → `body[data-ds-dark-theme]` → harness 主题层取 dark 色板。
//     不改 3080 的 profile 文件，也不手改 `body` 属性。
import { existsSync } from 'node:fs'
import { relative } from 'node:path'
import {
  CHROME_PATH,
  DEFAULT_BASE_URL,
  DEFAULT_COOKIE_FILE,
  DESIGN_STORAGE_KEY,
  PAGE_MARKER_ATTR,
  activateCockpitPage,
  loadPlaywright,
  openCockpit,
  readAuthCookies,
} from '../../system/lib/browser.mjs'
import { REPRESENTATIVE_SELECTORS } from './expect.mjs'

const PAGE_READY_SELECTORS = {
  'horon-maintenance': ['.dshhw-maint-node .ds-input'],
  'horon-review': ['.dshhw-review-list', '.ds-empty', '.ds-alert--danger'],
}

export { CHROME_PATH, DEFAULT_BASE_URL, DEFAULT_COOKIE_FILE, DESIGN_STORAGE_KEY }

/** 环境错误（cookie 失效 / 测试台不可达 / 缺浏览器）：check.mjs 以退出码 2 结束。 */
export class EnvironmentError extends Error {
  constructor(message) {
    super(message)
    this.name = 'EnvironmentError'
  }
}

/** 解析登录 cookie：`--cookie name=value` 优先，其次 cookies.txt，再其次空（会停在登录页）。 */
export function resolveCookies({ baseUrl, cookieFile, cookie }) {
  const hostname = new URL(baseUrl).hostname
  if (typeof cookie === 'string' && cookie.trim() !== '') {
    const text = cookie.trim()
    const eq = text.indexOf('=')
    if (eq <= 0) throw new EnvironmentError('--cookie 需要 name=value 形式')
    return [{ name: text.slice(0, eq), value: text.slice(eq + 1), domain: hostname, path: '/' }]
  }
  if (typeof cookieFile === 'string' && cookieFile.trim() !== '') {
    return readAuthCookies(cookieFile).map(({ name, value, domain, path: cookiePath }) => ({
      name,
      value,
      domain,
      path: cookiePath ?? '/',
    }))
  }
  return []
}

/** 用 cookie 请求 /api/harness/registry：确认测试台可用 + 记录页面清单（cookie 失效给明确报错）。 */
export async function preflightRegistry({ baseUrl, cookies }) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const url = new URL('api/harness/registry', base).toString()
  const header = cookies.map((entry) => `${entry.name}=${entry.value}`).join('; ')
  let response
  try {
    response = await fetch(url, { headers: header === '' ? {} : { cookie: header } })
  } catch (error) {
    throw new EnvironmentError(
      `连不上 ${baseUrl}（${error?.message ?? error}）；确认 3080 的 dsh-dev 容器在跑（~/Projects/dsh-docker/dev-url.sh --check）`,
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new EnvironmentError(
      `GET ${url} 返回 HTTP ${response.status}：登录 cookie 缺失或失效。`
        + '先跑 ~/Projects/dsh-docker/dev-url.sh（会从容器日志取 token 重新登录），或用 --cookie-file 指定有效 cookies.txt',
    )
  }
  if (!response.ok) {
    throw new EnvironmentError(`GET ${url} 返回 HTTP ${response.status}`)
  }
  let body
  try {
    body = await response.json()
  } catch (error) {
    throw new EnvironmentError(`GET ${url} 返回的不是 JSON（${error?.message ?? error}）`)
  }
  const modules = Array.isArray(body?.modules) ? body.modules : []
  return {
    url,
    package: body?.package ?? null,
    activeModules: Array.isArray(body?.activeModules) ? body.activeModules : [],
    pages: modules.flatMap((module) =>
      (Array.isArray(module.pages) ? module.pages : []).map((page) => `${module.id}:${page.key}`),
    ),
  }
}

/** 启动本机 Chrome（仓库内 playwright，缺 playwright 时抛错给 check.mjs 映射退出码 2）。 */
export async function launchBrowser({ headless = true } = {}) {
  let playwright
  try {
    playwright = await loadPlaywright()
  } catch (error) {
    throw new EnvironmentError(
      `缺少 playwright（可选依赖）：${error?.message ?? error}。安装：pnpm add -D -w playwright`,
    )
  }
  if (!existsSync(CHROME_PATH)) {
    throw new EnvironmentError(`找不到 Chrome：${CHROME_PATH}（tools/design/system/lib/browser.mjs 的 CHROME_PATH）`)
  }
  return playwright.chromium.launch({
    executablePath: CHROME_PATH,
    headless,
    args: ['--no-sandbox'],
  })
}

/**
 * 在 context 内把宿主 `ui-theme.preference` 改写成 `system`，让 `colorScheme` 模拟生效。
 * 只影响本 context 的 `settings/describe` 响应；不改 3080 的 profile，也不改任何 DOM 属性。
 */
async function rewriteThemePreferenceToSystem(context, log) {
  await context.route('**/api/settings/describe', async (route) => {
    let response
    try {
      response = await route.fetch()
    } catch {
      await route.continue().catch(() => {})
      return
    }
    const text = await response.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      await route.fulfill({ response, body: text }).catch(() => {})
      return
    }
    const namespaces = json?.result?.value?.namespaces
    const theme = Array.isArray(namespaces) ? namespaces.find((entry) => entry?.ns === 'ui-theme') : undefined
    let changed = false
    if (theme !== undefined) {
      for (const field of ['value', 'user']) {
        if (theme[field] && typeof theme[field] === 'object' && theme[field].preference !== 'system') {
          theme[field].preference = 'system'
          changed = true
        }
      }
    }
    if (!changed) {
      await route.fulfill({ response, body: text }).catch(() => {})
      return
    }
    const message = 'settings/describe: ui-theme.preference → system (per-context, for colorScheme emulation)'
    if (!log.includes(message)) log.push(message)
    await route
      .fulfill({
        response,
        body: JSON.stringify(json),
        headers: { ...response.headers(), 'content-type': 'application/json' },
      })
      .catch(() => {})
  })
}

function createErrorLog() {
  const empty = () => ({ consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [] })
  let active = null
  const startup = empty()
  const push = (bucket, value) => {
    ;(active ?? startup)[bucket].push(value)
  }
  return {
    attach(page) {
      page.on('console', (message) => {
        if (message.type() === 'error') push('consoleErrors', message.text())
      })
      page.on('pageerror', (error) => push('pageErrors', `PAGEERROR: ${error.message}`))
      page.on('requestfailed', (request) => {
        const failure = request.failure()?.errorText ?? ''
        if (failure.includes('ERR_ABORTED')) return
        push('failedRequests', `${request.method()} ${request.url()} (${failure})`)
      })
      page.on('response', (response) => {
        const status = response.status()
        if (status < 400) return
        if (response.url().endsWith('/favicon.ico')) return
        push('httpErrors', `${status} ${response.request().method()} ${response.url()}`)
      })
    },
    begin() {
      active = empty()
    },
    take() {
      const result = active ?? empty()
      active = null
      return result
    },
    startup() {
      return { ...startup }
    },
  }
}

/**
 * 打开一个组合（design × mode）：全新 context + cookie + colorScheme + localStorage 偏好。
 * 返回 { context, page, errors, themeLog, close }。
 */
export async function openComboSession({
  browser,
  baseUrl = DEFAULT_BASE_URL,
  design,
  mode,
  viewport = { width: 1440, height: 900 },
  cookies = [],
  forceSystemPreference = true,
  headless = true,
} = {}) {
  const context = await browser.newContext({
    viewport,
    colorScheme: mode === 'dark' ? 'dark' : 'light',
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  })
  if (cookies.length > 0) await context.addCookies(cookies)
  const themeLog = []
  if (forceSystemPreference) await rewriteThemePreferenceToSystem(context, themeLog)
  await context.addInitScript(
    ({ key, value }) => {
      try {
        window.localStorage.setItem(key, value)
      } catch {
        // 存储不可用时宿主会退回默认设计；断言里会如实报出。
      }
    },
    { key: DESIGN_STORAGE_KEY, value: design },
  )
  const page = await context.newPage()
  const errors = createErrorLog()
  errors.attach(page)

  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  let response
  try {
    response = await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 })
  } catch (error) {
    await context.close().catch(() => {})
    throw new EnvironmentError(`打开 ${base} 失败：${error?.message ?? error}`)
  }
  if (response !== null && response.status() >= 400) {
    await context.close().catch(() => {})
    throw new EnvironmentError(`打开 ${base} 返回 HTTP ${response.status()}（cookie 失效？）`)
  }
  try {
    await page.waitForSelector('button[aria-label="驾驶舱"], [data-dsh-leftpanel-collection]', { timeout: 30000 })
  } catch {
    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 200)
    await context.close().catch(() => {})
    throw new EnvironmentError(
      `首页没有出现宿主侧栏（cookie 失效或页面未加载完）：url=${page.url()} body=${JSON.stringify(body)}`,
    )
  }
  await page.waitForTimeout(1200)
  await openCockpit(page, { settleMs: 600 })
  // 等宿主 theme 服务把偏好解析出来（system + colorScheme → body[data-ds-dark-theme]）。
  await page
    .waitForFunction(
      ({ wanted, dark }) =>
        document.documentElement.dataset.dsDesign === wanted
        && document.body.hasAttribute('data-ds-dark-theme') === dark,
      { wanted: design, dark: mode === 'dark' },
      { timeout: 6000 },
    )
    .catch(() => {})

  return {
    context,
    page,
    errors,
    themeLog,
    async close() {
      await context.close().catch(() => {})
    },
  }
}

/** 两帧 + 字体就绪 + 小等，让切换后的页面稳定下来（配合 reducedMotion，避免过渡态截图）。 */
export async function settle(page, ms = 250) {
  await page
    .evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      })
    })
    .catch(() => {})
  await page.waitForTimeout(ms)
}

function targetUrl(baseUrl, route) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return new URL(String(route ?? '/').replace(/^\/+/, ''), base).toString()
}

/**
 * 切到目标页面：
 *   - 页面目标（有 key）：走驾驶舱导航，等 `[data-harness-page="<module>:<key>"]`；
 *   - 旧路由目标（无 key）：直接 `goto(route)`，可选 click / waitFor。
 */
export async function switchToTarget(session, target, options = {}) {
  const { page, baseUrl = DEFAULT_BASE_URL } = session
  const timeout = options.timeout ?? 20000
  const settleMs = options.settleMs ?? 650
  if (typeof target.key !== 'string') {
    const response = await page.goto(targetUrl(baseUrl, target.route), {
      waitUntil: 'domcontentloaded',
      timeout,
    })
    if (response !== null && response.status() >= 400) {
      throw new Error(`打开 ${target.route} 返回 HTTP ${response.status()}`)
    }
    if (typeof target.click === 'string') await page.click(target.click, { timeout })
    if (typeof target.waitFor === 'string') await page.waitForSelector(target.waitFor, { timeout })
    await settle(page, settleMs)
    return
  }
  await activateCockpitPage(page, target.key, { label: target.label, timeout })
  try {
    await page.waitForSelector(target.selector, { timeout })
  } catch {
    const markers = await page.evaluate(
      (attr) => [...document.querySelectorAll(`[${attr}]`)].map((node) => node.getAttribute(attr)),
      PAGE_MARKER_ATTR,
  activateCockpitPage,
    )
    throw new Error(
      `等待页面 ${target.marker ?? target.key}（selector=${target.selector}）超时；当前 data-harness-page=${JSON.stringify(markers)}`,
    )
  }
  if (typeof target.waitFor === 'string' && target.waitFor !== target.selector) {
    await page.waitForSelector(target.waitFor, { timeout }).catch(() => {})
  }
  // 等首屏内容：部分页面（如插件更新）打开后先显示「检查中…」，数据到位才渲染 .ds-*；
  // 不等就会抓到加载空态，把代表元素全部误记成缺口（并发/慢响应时尤其明显）。
  // 只在**当前页面根内**等任一代表元素出现（正常页面几乎立刻满足），找不到就按缺口记录，不失败。
  // 注意必须限定在页面根内：shell 外壳自己的驾驶舱（`.ds-tabs__tab` 等）也是 `.ds-*`，
  // 若在整份文档里找，等首屏内容会立刻被壳的 `.ds-*` 满足而失效（DSG6 迁移后实测）。
  const readySelectors = PAGE_READY_SELECTORS[target.key] ?? Object.values(REPRESENTATIVE_SELECTORS)
  await page
    .waitForFunction(
      ({ rootSelector, selectors }) => {
        const root = document.querySelector(rootSelector)
        if (root === null) return false
        return selectors.some((selector) => root.querySelector(selector)?.getClientRects().length > 0)
      },
      { rootSelector: target.selector, selectors: readySelectors },
      { timeout: options.contentTimeout ?? 5000 },
    )
    .catch(() => {})
  await settle(page, settleMs)
}

/**
 * 读页面快照：根元素、根上全部角色/阶梯 token、宿主 token、代表元素计算样式、html/body 主题状态。
 * 只读；找不到的元素记 found:false（调用方记缺口，不崩）。
 */
export async function probeTarget(page, { target, roleTokens, scaleTokens, hostVars, repSelectors = REPRESENTATIVE_SELECTORS }) {
  return page.evaluate(
    ({ selector, roleTokens, scaleTokens, hostVars, repSelectors }) => {
      const root = selector ? document.querySelector(selector) : null
      const allMarkers = [...document.querySelectorAll('[data-harness-page]')].map((node) =>
        node.getAttribute('data-harness-page'),
      )
      const readStyle = (element) => {
        const style = getComputedStyle(element)
        return {
          color: style.color,
          backgroundColor: style.backgroundColor,
          borderTopColor: style.borderTopColor,
          fontSize: style.fontSize,
          height: style.height,
          borderRadius: style.borderRadius,
          fontWeight: style.fontWeight,
          display: style.display,
        }
      }
      const pick = (scope, sel) => {
        const nodes = [...scope.querySelectorAll(sel)]
        if (nodes.length === 0) return null
        const visible = nodes.find((node) => {
          const rect = node.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0
        })
        const element = visible ?? nodes[0]
        return { element, visible: visible !== undefined, count: nodes.length }
      }
      const rootVars = {}
      if (root !== null) {
        const rootStyle = getComputedStyle(root)
        for (const name of [...roleTokens, ...scaleTokens]) rootVars[name] = rootStyle.getPropertyValue(name).trim()
      }
      const bodyStyle = getComputedStyle(document.body)
      const host = {}
      for (const name of hostVars) host[name] = bodyStyle.getPropertyValue(name).trim()
      const elements = {}
      const scope = root ?? document.body
      for (const [kind, sel] of Object.entries(repSelectors)) {
        const found = pick(scope, sel)
        elements[kind] =
          found === null
            ? { found: false }
            : {
                found: true,
                visible: found.visible,
                count: found.count,
                className: String(found.element.className ?? ''),
                style: readStyle(found.element),
              }
      }
      return {
        url: location.href,
        title: document.title,
        marker: root === null ? null : root.getAttribute('data-harness-page'),
        markers: allMarkers,
        rootFound: root !== null,
        rootClassName: root === null ? null : root.className,
        rootHasDs: root === null ? false : root.classList.contains('dsh-ds'),
        rootVars,
        host,
        elements,
        html: {
          design: document.documentElement.dataset.dsDesign ?? null,
          themeSource: document.documentElement.dataset.dsThemeSource ?? null,
          bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
        },
        baseStylePresent: document.querySelector('style[data-dsh-design-base]') !== null,
        bodyBackground: bodyStyle.backgroundColor,
        bodyColor: bodyStyle.color,
        tabs: [...document.querySelectorAll('.dwc-tab')].map((node) => (node.textContent ?? '').trim()),
      }
    },
    { selector: target.selector, roleTokens, scaleTokens, hostVars, repSelectors },
  )
}

/** 显示用相对路径（不打印绝对路径/cookie 值）。 */
export function displayPath(file, base = process.cwd()) {
  const rel = relative(base, file)
  return rel === '' ? '.' : rel
}
