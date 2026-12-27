#!/usr/bin/env node
/**
 * 阶段 3（DSG5）设计系统页四视图 + 资料库 UI + 沙箱预览的 3080 端到端核对脚本。
 *
 * 覆盖：首屏不请求资料库；四视图 1440×900 与 390×844 截图；三设计 × 浅/深色；
 * 局部试色不改全局、应用到 DSH 才写全局；资料库检索/详情/沙箱 iframe 与 CSP/网络记录
 * （无外部请求、无弹窗、无顶层跳转、未审只读源码）；个人条目新建/编辑/删除/撤销/
 * 冲突（409，保留草稿、刷新重试、放弃）/未授权（真实 401 探针 + 页面提示）/503 降级。
 *
 * 运行：node docs/plan/design-system/evidence/design-page/verify.mjs
 * 产物：docs/plan/design-system/evidence/design-page/verify/report.json + *.png
 *
 * 注意：脚本会改 3080 profile 的全局设计/明暗，结束时恢复 stone + 浅色；会创建一个
 * `e2e-dsg5-*` 临时条目并在结尾删除（UI 删除成墓碑后，再用 docker exec 清掉记录文件）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  openCockpit,
  switchPage,
  loadPlaywright,
  buildFingerprint,
  gitHead,
  colorsEqual,
  REPO_ROOT,
} from '../../../../../tools/design/system/lib/browser.mjs'
import { expectedDesign } from '../../../../../tools/design/system/lib/design-data.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, 'verify')
fs.mkdirSync(OUT, { recursive: true })

const BASE_URL = 'http://127.0.0.1:3080'
const LIB_PREFIX = '/api/harness/design-library'
const uiSpec = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'libs/ui/design/ui-spec.json'), 'utf8'))
const RULE_COUNT = uiSpec.rules.length

const checks = []
const shots = []
const notes = []
const check = (id, expected, actual, detail = '') => {
  const pass = JSON.stringify(expected) === JSON.stringify(actual)
  checks.push({ id, expected, actual, pass, detail })
  if (!pass) console.log(`FAIL ${id}: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)} ${detail}`)
  return pass
}
const note = (message) => {
  notes.push(message)
  console.log('note:', message)
}
const shot = async (page, name) => {
  const file = path.join(OUT, name)
  await page.screenshot({ path: file })
  shots.push(path.relative(REPO_ROOT, file))
}
const wait = (page, ms) => page.waitForTimeout(ms)

/** 设计库视图当前状态（列表/详情/提示）。 */
async function readLibrary(page) {
  return page.evaluate(() => {
    const visibleDialog = () => [...document.querySelectorAll('[role="dialog"]')].find((node) => node.getBoundingClientRect().height > 0) ?? null
    const root = document.querySelector('[data-view="library"]')
    if (root === null) return null
    const detail = root.querySelector('[data-detail-id]')
    return {
      rows: [...root.querySelectorAll('[role="option"]')].map((row) => (row.textContent ?? '').trim()),
      detail: detail === null ? null : {
        id: detail.getAttribute('data-detail-id'),
        revision: Number(detail.getAttribute('data-detail-revision') ?? '0'),
        source: detail.getAttribute('data-detail-source'),
        review: detail.getAttribute('data-detail-review'),
      },
      notice: root.querySelector('[data-notice]')?.textContent ?? '',
      undoBanner: root.querySelector('[data-undo-banner]')?.textContent ?? null,
      // 表单对话框是 portal，挂在 body 下、不在 [data-view="library"] 子树里。
      formConflict: visibleDialog()?.querySelector('[data-form-conflict]')?.textContent ?? null,
      formError: visibleDialog()?.querySelector('[data-form-error]')?.textContent ?? null,
      listError: root.querySelector('[data-list-error]')?.textContent ?? null,
      summary: root.querySelector('[data-list-summary]')?.textContent ?? '',
      text: root.textContent ?? '',
    }
  })
}

async function readTheme(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-harness-page="shell:design-system"]')
    const current = root?.querySelector('[data-current-design]')
    const preview = root?.querySelector('[data-preview-design]')
    const tokenRow = root?.querySelector('[data-token-name="--bg"]')
    const style = preview ? getComputedStyle(preview) : null
    return {
      currentDesign: current?.getAttribute('data-current-design') ?? null,
      currentScheme: current?.getAttribute('data-current-scheme') ?? null,
      previewDesign: preview?.getAttribute('data-preview-design') ?? null,
      previewMode: preview?.getAttribute('data-preview-mode') ?? null,
      tokens: {
        bg: style?.getPropertyValue('--bg').trim() ?? null,
        text: style?.getPropertyValue('--text').trim() ?? null,
        accent: style?.getPropertyValue('--accent').trim() ?? null,
      },
      tokenRow: tokenRow === null ? null : {
        name: tokenRow.getAttribute('data-token-name'),
        value: tokenRow.getAttribute('data-token-value'),
        design: tokenRow.getAttribute('data-token-design'),
      },
      htmlDesign: document.documentElement.dataset.dsDesign ?? null,
      stored: localStorage.getItem('dsh-design-system:design'),
      applyDisabled: root?.querySelector('[data-action="apply-design"]')?.disabled ?? null,
      text: root?.textContent ?? '',
    }
  })
}

/** 关掉设置弹窗后宿主会回到会话首页；重新进驾驶舱并停到设计系统页。 */
async function enterDesignPage(page) {
  await openCockpit(page)
  await switchPage(page, 'design-system')
  await wait(page, 600)
}

async function clickTab(page, label) {
  await page.locator('[role="tablist"][aria-label="设计系统视图"] [role="tab"]').filter({ hasText: label }).first().click()
  await wait(page, 500)
}

async function openSettings(page) {
  await page.locator('button[aria-label="账号菜单"]').click()
  await wait(page, 500)
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.waitForSelector('[data-dsh-theme-row="settings"]', { timeout: 10000 })
  await wait(page, 600)
}

async function clickDesignCard(page, designId) {
  await page.locator(`[data-dsh-theme-row="settings"] [data-design-id="${designId}"]`).click()
  await wait(page, 900)
}

async function clickAppearance(page, label) {
  const clicked = await page.evaluate((text) => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')]
    const dialog = dialogs.find((node) => node.getBoundingClientRect().height > 0) ?? document
    const buttons = [...dialog.querySelectorAll('button')].filter((btn) => (btn.textContent ?? '').trim() === text)
    if (buttons.length === 0) return 0
    buttons[0].click()
    return buttons.length
  }, label)
  await wait(page, 1200)
  return clicked
}

async function closeSettings(page) {
  const result = await page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')]
    const dialog = dialogs.find((node) => node.getBoundingClientRect().height > 0)
    if (dialog === undefined) return 'no-visible-dialog'
    const close = [...dialog.querySelectorAll('button')].find((btn) => (btn.textContent ?? '').trim() === '关闭' || (btn.getAttribute('aria-label') ?? '') === '关闭')
    if (close === undefined) return 'no-close-button'
    close.click()
    return 'clicked'
  })
  await wait(page, 900)
  return result
}

/** 只让下一次匹配请求走伪造响应，其余放行；返回卸载函数。 */
async function installOnce(context, urlPattern, respond) {
  let used = false
  const handler = async (route) => {
    if (used) {
      await route.continue()
      return
    }
    used = true
    await respond(route)
  }
  await context.route(urlPattern, handler)
  return async () => {
    await context.unroute(urlPattern, handler)
  }
}

const jsonRoute = (status, payload) => async (route) => {
  await route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
  })
}
const textRoute = (status, body) => async (route) => {
  await route.fulfill({ status, contentType: 'text/plain; charset=utf-8', body })
}

const report = {
  startedAt: new Date().toISOString(),
  head: gitHead(),
  fingerprintStart: buildFingerprint(),
  checks,
  shots,
  notes,
  network: {},
  cleanup: {},
}

await withSession({}, async (session) => {
  const { page, context } = session
  const requests = []
  const responses = []
  const failed = []
  const mainNavigations = []
  const popups = []
  page.on('request', (request) => requests.push({ url: request.url(), method: request.method(), resourceType: request.resourceType() }))
  page.on('response', (response) => responses.push({ url: response.url(), status: response.status() }))
  page.on('requestfailed', (request) => failed.push({ url: request.url(), error: request.failure()?.errorText ?? '' }))
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) mainNavigations.push(frame.url())
  })
  page.on('popup', () => popups.push('popup'))
  page.on('pageerror', (error) => console.log('PAGEERROR', error.stack ?? error.message))

  const allowedUrl = (url) => url.startsWith(BASE_URL)
    || url.startsWith('about:')
    || url.startsWith('data:')
    || url.startsWith('blob:')
    || url.startsWith('devtools:')
  const libPathOf = (url) => {
    try {
      const parsed = new URL(url)
      if (!parsed.pathname.startsWith(LIB_PREFIX)) return null
      return parsed.pathname.slice(LIB_PREFIX.length) + parsed.search
    } catch {
      return null
    }
  }
  const libCallsSince = (index) => requests.slice(index).map((entry) => libPathOf(entry.url)).filter((value) => value !== null)
  const externalRequestsSince = (index) => requests.slice(index).filter((entry) => !allowedUrl(entry.url)).map((entry) => entry.url)

  // ---------- A. 首屏：四视图渲染、首屏不请求资料库 ----------
  console.log('STEP A first screen')
  await gotoHome(page)
  await openCockpit(page)
  await switchPage(page, 'design-system')
  await wait(page, 1200)

  const firstScreen = await page.evaluate(() => {
    const root = document.querySelector('[data-harness-page="shell:design-system"]')
    const tabs = [...document.querySelectorAll('[role="tablist"][aria-label="设计系统视图"] [role="tab"]')].map((tab) => (tab.textContent ?? '').trim())
    const panels = [...document.querySelectorAll('[data-dsg-panel]')].map((panel) => ({
      id: panel.getAttribute('data-dsg-panel'),
      hidden: panel.hasAttribute('hidden'),
    }))
    return {
      marker: root?.getAttribute('data-harness-page') ?? null,
      className: root?.className ?? null,
      view: root?.getAttribute('data-dsg-view') ?? null,
      tabs,
      panels,
      selector: root?.querySelector('[data-dsh-theme-row="page"]') !== null,
      themeStatus: root?.querySelector('[data-theme-status]')?.textContent ?? '',
      pageStyle: document.querySelector('style[data-dsh-design-system-page]')?.textContent.length ?? 0,
      baseStyle: document.querySelector('style[data-dsh-design-base]')?.textContent.length ?? 0,
    }
  })
  check('firstScreen.marker', 'shell:design-system', firstScreen.marker)
  check('firstScreen.rootClass', true, (firstScreen.className ?? '').split(/\s+/).includes('dsh-ds') && (firstScreen.className ?? '').split(/\s+/).includes('dsg-root'), firstScreen.className)
  check('firstScreen.tabs', ['主题', '组件', '设计库', '规范与检查'], firstScreen.tabs)
  check('firstScreen.defaultView', 'theme', firstScreen.view)
  check('firstScreen.panels', [
    { id: 'theme', hidden: false },
    { id: 'components', hidden: true },
    { id: 'library', hidden: true },
    { id: 'spec', hidden: true },
  ], firstScreen.panels)
  check('firstScreen.selectorPresent', true, firstScreen.selector, '主题视图复用设置页同一个选择器（data-dsh-theme-row="page"）')
  check('firstScreen.themeStatus', true, /已连接/.test(firstScreen.themeStatus) && /浅色|深色/.test(firstScreen.themeStatus), firstScreen.themeStatus)
  check('firstScreen.pageStyle', true, firstScreen.pageStyle > 0)
  check('firstScreen.baseStyle', true, firstScreen.baseStyle > 100000, `length=${firstScreen.baseStyle}`)
  const firstScreenLib = libCallsSince(0)
  check('firstScreen.noLibraryRequests', [], firstScreenLib, '首屏（主题视图）不请求资料库')
  await shot(page, 'view-theme-1440.png')

  // ---------- B. 四视图 1440 截图 ----------
  console.log('STEP B four views 1440')
  await clickTab(page, '组件')
  check('components.view', 'components', await page.locator('[data-harness-page="shell:design-system"]').getAttribute('data-dsg-view'))
  const componentInfo = await page.evaluate(() => {
    const panel = document.querySelector('[data-dsg-panel="components"]')
    return {
      catalogueRows: panel?.querySelectorAll('[aria-label="组件契约目录"] tbody tr').length ?? 0,
      demoSegments: [...(panel?.querySelectorAll('[data-demo-state]') ?? [])].length,
    }
  })
  check('components.catalogueRows', true, componentInfo.catalogueRows > 30, `rows=${componentInfo.catalogueRows}`)
  await shot(page, 'view-components-1440.png')

  const libraryMark = requests.length
  await clickTab(page, '设计库')
  await page.waitForSelector('[data-view="library"] [role="option"]', { timeout: 20000 })
  await wait(page, 800)
  const libraryFirst = await readLibrary(page)
  const libraryCalls = libCallsSince(libraryMark)
  check('library.firstLoadOnlyList', true, libraryCalls.length === 1 && libraryCalls[0].startsWith('/list'), JSON.stringify(libraryCalls))
  check('library.firstLoadNoDetail', false, libraryCalls.some((call) => call.startsWith('/get') || call.startsWith('/preview')), JSON.stringify(libraryCalls))
  check('library.rowsVisible', true, libraryFirst.rows.length > 0, `rows=${libraryFirst.rows.length}`)
  await shot(page, 'view-library-1440.png')

  await clickTab(page, '规范与检查')
  await wait(page, 600)
  const specInfo = await page.evaluate(() => {
    const panel = document.querySelector('[data-dsg-panel="spec"]')
    return {
      stale: panel?.querySelector('[data-usage-stale]')?.getAttribute('data-usage-stale') ?? null,
      generatedAt: panel?.querySelector('[data-usage-generated-at]')?.textContent ?? null,
      rules: panel?.querySelectorAll('[data-rule-list] [data-rule-id]').length ?? 0,
      roles: panel?.querySelectorAll('[data-role-list] .dsg-rule-item').length ?? 0,
      patterns: panel?.querySelectorAll('[data-pattern-list] .dsg-rule-item').length ?? 0,
      gaps: panel?.querySelectorAll('[data-kit-gaps] > span').length ?? 0,
      maintain: panel?.querySelector('[data-maintain-flow]')?.textContent ?? '',
      usageTable: panel?.querySelector('[data-usage-table]')?.textContent ?? '',
      usageCommands: panel?.querySelector('[data-usage-commands]')?.textContent ?? '',
    }
  })
  check('spec.usageFresh', 'false', specInfo.stale)
  check('spec.generatedAt', true, /生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(specInfo.generatedAt ?? ''), specInfo.generatedAt)
  check('spec.rules', RULE_COUNT, specInfo.rules)
  check('spec.roles', true, specInfo.roles >= 10, `roles=${specInfo.roles}`)
  check('spec.patterns', true, specInfo.patterns >= 5, `patterns=${specInfo.patterns}`)
  check('spec.kitGaps', true, specInfo.gaps >= 8, `gaps=${specInfo.gaps}`)
  check('spec.maintainFlow', true, /生成/.test(specInfo.maintain), specInfo.maintain.slice(0, 80))
  check('spec.usageTableHasDesignSystem', true, specInfo.usageTable.includes('设计系统'))
  check('spec.usageCommands', true, specInfo.usageCommands.includes('inventory.mjs'))
  const specMark = requests.length
  check('spec.noLibraryRequests', [], libCallsSince(specMark))
  await shot(page, 'view-spec-1440.png')

  // ---------- C. 四视图 390×844 截图 ----------
  console.log('STEP C mobile views')
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [label, id] of [['主题', 'theme'], ['组件', 'components'], ['设计库', 'library'], ['规范与检查', 'spec']]) {
    await clickTab(page, label)
    await wait(page, 500)
    const view = await page.locator('[data-harness-page="shell:design-system"]').getAttribute('data-dsg-view')
    check(`mobile.${id}.view`, id, view)
    await shot(page, `view-${id}-390.png`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await clickTab(page, '主题')
  await wait(page, 500)

  // ---------- D. 三设计 × 浅/深色 ----------
  console.log('STEP D designs')
  for (const designId of ['stone', 'paper', 'mist']) {
    for (const mode of ['light', 'dark']) {
      console.log('  design', designId, mode)
      await openSettings(page)
      await clickDesignCard(page, designId)
      const clicked = await clickAppearance(page, mode === 'light' ? '浅色' : '深色')
      const closed = await closeSettings(page)
      check(`designs.${designId}.${mode}.settingsClick`, true, clicked > 0 && closed === 'clicked', `clicked=${clicked} closed=${closed}`)
      await enterDesignPage(page)
      await clickTab(page, '主题')
      await wait(page, 600)
      const info = await readTheme(page)
      const expected = expectedDesign(designId, mode).roles
      check(`designs.${designId}.${mode}.currentDesign`, designId, info.currentDesign)
      check(`designs.${designId}.${mode}.currentScheme`, mode, info.currentScheme)
      check(`designs.${designId}.${mode}.previewDesign`, designId, info.previewDesign)
      check(`designs.${designId}.${mode}.previewMode`, mode, info.previewMode)
      check(`designs.${designId}.${mode}.bg`, true, colorsEqual(expected.bg, info.tokens.bg), `expected=${expected.bg} actual=${info.tokens.bg}`)
      check(`designs.${designId}.${mode}.text`, true, colorsEqual(expected.text, info.tokens.text), `expected=${expected.text} actual=${info.tokens.text}`)
      check(`designs.${designId}.${mode}.accent`, true, colorsEqual(expected.accent, info.tokens.accent), `expected=${expected.accent} actual=${info.tokens.accent}`)
      check(`designs.${designId}.${mode}.tokenRow`, true, info.tokenRow?.name === '--bg' && colorsEqual(expected.bg, info.tokenRow?.value), JSON.stringify(info.tokenRow))
      check(`designs.${designId}.${mode}.htmlDesign`, designId, info.htmlDesign)
      const storedMatches = designId === 'stone' ? info.stored === null || info.stored === 'stone' : info.stored === designId
      check(`designs.${designId}.${mode}.stored`, true, storedMatches, `stored=${JSON.stringify(info.stored)}（stone 是默认设计，没写存储时为空）`)
      await shot(page, `design-${designId}-${mode}.png`)
    }
  }
  // 恢复默认：stone + 浅色。
  await openSettings(page)
  await clickDesignCard(page, 'stone')
  await clickAppearance(page, '浅色')
  await closeSettings(page)
  await enterDesignPage(page)
  await clickTab(page, '主题')
  await wait(page, 600)

  // ---------- E. 局部试色：只改预览，应用到 DSH 才写全局 ----------
  console.log('STEP E local preview')
  const beforePreview = await readTheme(page)
  check('preview.beforeGlobal', 'stone', beforePreview.htmlDesign)
  const candidate = page.locator('[aria-label="局部试色设计"] [role="tab"]').filter({ hasText: '纸本' }).first()
  await candidate.click()
  await wait(page, 500)
  const duringPreview = await readTheme(page)
  const paperLight = expectedDesign('paper', 'light').roles
  check('preview.candidate', 'paper', duringPreview.previewDesign)
  check('preview.bgPaper', true, colorsEqual(paperLight.bg, duringPreview.tokens.bg), `actual=${duringPreview.tokens.bg}`)
  check('preview.globalUnchanged', 'stone', duringPreview.htmlDesign, '局部试色不写全局 html 属性')
  check('preview.storedUnchanged', 'stone', duringPreview.stored, '局部试色不写存储')
  check('preview.applyEnabled', false, duringPreview.applyDisabled)
  await shot(page, 'theme-local-preview-paper.png')

  await page.locator('[data-action="apply-design"]').click()
  await wait(page, 1200)
  const afterApply = await readTheme(page)
  check('preview.applyHtml', 'paper', afterApply.htmlDesign)
  check('preview.applyStored', 'paper', afterApply.stored)
  check('preview.applyDisabled', true, afterApply.applyDisabled, '应用后与全局一致，按钮禁用')
  const afterApplyText = (await readTheme(page)).text
  check('preview.applyNote', true, afterApplyText.includes('已应用到 DSH') && afterApplyText.includes('纸本'), '应用后页面出现「已应用」提示')
  // 恢复 stone + 浅色。
  await openSettings(page)
  await clickDesignCard(page, 'stone')
  await clickAppearance(page, '浅色')
  await closeSettings(page)
  await enterDesignPage(page)
  await clickTab(page, '主题')
  await wait(page, 600)
  check('preview.restored', 'stone', (await readTheme(page)).htmlDesign)

  // ---------- F. 设计库：标签筛选、检索、详情、沙箱预览、网络记录 ----------
  console.log('STEP F library')
  await clickTab(page, '设计库')
  await wait(page, 500)
  const libraryStatePreserved = await readLibrary(page)
  check('library.statePreserved', true, libraryStatePreserved.rows.length > 0, '切走再切回保留列表')
  const tagMark = requests.length
  const tagClicked = await page.evaluate(() => {
    const bar = document.querySelector('[data-tag-bar]')
    const button = [...(bar?.querySelectorAll('button') ?? [])].find((node) => (node.textContent ?? '').trim() !== '全部')
    if (button === undefined) return false
    button.click()
    return true
  })
  check('library.tagChip', true, tagClicked)
  await wait(page, 1000)
  const tagCalls = libCallsSince(tagMark)
  check('library.tagFilterRequest', true, tagCalls.length === 1 && /^\/list\?.*tag=/.test(tagCalls[0]), JSON.stringify(tagCalls))
  await shot(page, 'library-tag-filter.png')
  // 清空筛选（点「全部」）。
  await page.evaluate(() => {
    const bar = document.querySelector('[data-tag-bar]')
    const all = [...(bar?.querySelectorAll('button') ?? [])].find((node) => (node.textContent ?? '').trim() === '全部')
    all?.click()
  })
  await wait(page, 900)

  const searchMark = requests.length
  await page.locator('[data-view="library"] [data-field="search-query"]').fill('按钮')
  await page.locator('[data-action="search"]').click()
  await wait(page, 1000)
  const searchCalls = libCallsSince(searchMark)
  const searchState = await readLibrary(page)
  check('library.searchRequest', true, searchCalls.length === 1 && /^\/list\?.*q=/.test(searchCalls[0]), JSON.stringify(searchCalls))
  check('library.searchNoDetail', false, searchCalls.some((call) => call.startsWith('/get') || call.startsWith('/preview')))
  check('library.searchSummary', true, /共 \d+ 条匹配 \/ 库内 \d+ 条/.test(searchState.summary), searchState.summary)
  check('library.searchRows', true, searchState.rows.length > 0, `rows=${searchState.rows.length}`)
  await shot(page, 'library-search.png')

  // 选第一条 → /get 详情（不自动 /preview）。
  const detailMark = requests.length
  await page.locator('[data-view="library"] [role="option"]').first().click()
  await wait(page, 1000)
  const detailState = await readLibrary(page)
  const detailCalls = libCallsSince(detailMark)
  check('library.selectCallsGet', true, detailCalls.length === 1 && /^\/get\?id=/.test(detailCalls[0]), JSON.stringify(detailCalls))
  check('library.detailLoaded', true, detailState.detail !== null, JSON.stringify(detailState.detail))
  const detailMeta = await page.evaluate(() => {
    const root = document.querySelector('[data-view="library"]')
    return {
      prompt: root?.querySelector('[data-detail-prompt]')?.textContent?.length ?? 0,
      related: root?.querySelectorAll('[data-related] [data-tag-jump], [data-related] button').length ?? 0,
      previewIframe: root?.querySelector('iframe[data-preview-frame="sandbox"]') !== null,
    }
  })
  check('library.detailPrompt', true, detailMeta.prompt > 0, `promptChars=${detailMeta.prompt}`)
  check('library.detailNoAutoPreview', false, detailMeta.previewIframe, '详情加载不自动执行预览')
  await shot(page, 'library-detail.png')

  // 预览沙箱：iframe 属性 + srcdoc CSP + 首部注入当前设计 token。
  const previewMark = requests.length
  const navCountBefore = mainNavigations.length
  await page.locator('[data-action="load-preview"]').click()
  await page.waitForSelector('iframe[data-preview-frame="sandbox"]', { timeout: 15000 })
  await wait(page, 900)
  const previewCalls = libCallsSince(previewMark)
  check('library.previewCallsPreview', true, previewCalls.some((call) => /^\/preview\?id=/.test(call)), JSON.stringify(previewCalls))
  const iframeInfo = await page.evaluate(() => {
    const iframe = document.querySelector('iframe[data-preview-frame="sandbox"]')
    if (iframe === null) return null
    const srcdoc = iframe.getAttribute('srcdoc') ?? ''
    return {
      sandbox: iframe.getAttribute('sandbox'),
      srcDocLength: srcdoc.length,
      hasCspMeta: srcdoc.includes('http-equiv="Content-Security-Policy"'),
      cspDefaultNone: srcdoc.includes("default-src 'none'"),
      cspScriptInline: srcdoc.includes("script-src 'unsafe-inline'"),
      cspConnectNone: srcdoc.includes("connect-src 'none'"),
      cspFormNone: srcdoc.includes("form-action 'none'"),
      cspFrameNone: srcdoc.includes("frame-src 'none'"),
      cspBaseNone: srcdoc.includes("base-uri 'none'"),
      hasRootTokenBlock: srcdoc.includes('html:root{'),
      hasDesignToken: srcdoc.includes('--ui-bg:'),
      allowSameOriginInSrcDoc: srcdoc.includes('allow-same-origin'),
      title: iframe.getAttribute('title'),
      dataPreviewId: iframe.getAttribute('data-preview-id'),
      dataPreviewSandbox: iframe.getAttribute('data-preview-sandbox'),
      frameWrap: iframe.closest('[data-preview-frame-wrap]') !== null,
    }
  })
  check('sandbox.iframePresent', true, iframeInfo !== null)
  check('sandbox.attr', 'allow-scripts', iframeInfo?.sandbox, 'sandbox 只有 allow-scripts（无 allow-same-origin / allow-popups / allow-top-navigation）')
  check('sandbox.noSameOriginInAttr', false, (iframeInfo?.sandbox ?? '').includes('allow-same-origin'))
  check('sandbox.cspMeta', true, iframeInfo?.hasCspMeta)
  check('sandbox.cspDefaultNone', true, iframeInfo?.cspDefaultNone)
  check('sandbox.cspScriptInline', true, iframeInfo?.cspScriptInline)
  check('sandbox.cspConnectNone', true, iframeInfo?.cspConnectNone)
  check('sandbox.cspFormNone', true, iframeInfo?.cspFormNone)
  check('sandbox.cspFrameNone', true, iframeInfo?.cspFrameNone)
  check('sandbox.cspBaseNone', true, iframeInfo?.cspBaseNone)
  check('sandbox.rootTokenBlock', true, iframeInfo?.hasRootTokenBlock)
  check('sandbox.designTokenInjected', true, iframeInfo?.hasDesignToken)
  check('sandbox.noAllowSameOriginInSrcDoc', false, iframeInfo?.allowSameOriginInSrcDoc)
  check('sandbox.frameWrap', true, iframeInfo?.frameWrap)
  await shot(page, 'library-sandbox-preview.png')

  // 网络：进入资料库/预览期间不出现外部请求；主框架不跳转；无弹窗。
  const externalBeforeProbe = externalRequestsSince(0)
  check('network.noExternalBeforeProbe', [], externalBeforeProbe)
  check('network.noPopupBeforeProbe', [], popups)
  check('network.mainNavStableBeforeProbe', navCountBefore, mainNavigations.length)

  // 沙箱内探针：opaque origin、storage/fetch/top 访问被拦、window.open 被拦。
  let frameProbe = null
  try {
    const handle = await page.$('iframe[data-preview-frame="sandbox"]')
    const contentFrame = await handle.contentFrame()
    frameProbe = await contentFrame.evaluate(async () => {
      const out = {}
      try {
        out.origin = window.origin
      } catch (error) {
        out.origin = `threw:${error.name}`
      }
      out.locationHref = location.href
      try {
        localStorage.getItem('probe')
        out.localStorage = 'allowed'
      } catch (error) {
        out.localStorage = `blocked:${error.name}`
      }
      try {
        out.fetch = await fetch('https://example.com/dsg5-probe').then(() => 'allowed', () => 'blocked')
      } catch (error) {
        out.fetch = `threw:${error.name}`
      }
      try {
        out.popup = window.open('https://example.com/dsg5-popup') === null ? 'null' : 'opened'
      } catch (error) {
        out.popup = `threw:${error.name}`
      }
      try {
        void window.top.location.href
        out.topLocation = 'allowed'
      } catch (error) {
        out.topLocation = `blocked:${error.name}`
      }
      return out
    })
  } catch (error) {
    note(`沙箱内 evaluate 不可用：${error.message}`)
  }
  report.frameProbe = frameProbe
  if (frameProbe !== null) {
    check('frameProbe.originOpaque', 'null', frameProbe.origin, '无 allow-same-origin → opaque origin')
    check('frameProbe.localStorageBlocked', true, String(frameProbe.localStorage).startsWith('blocked'), frameProbe.localStorage)
    check('frameProbe.fetchBlocked', 'blocked', frameProbe.fetch, 'CSP connect-src none 拦住外联')
    check('frameProbe.popupBlocked', 'null', frameProbe.popup, '无 allow-popups → window.open 返回 null')
    check('frameProbe.topLocationBlocked', true, String(frameProbe.topLocation).startsWith('blocked'), frameProbe.topLocation)
    check('frameProbe.locationHref', true, String(frameProbe.locationHref).startsWith('about:'), frameProbe.locationHref)
  } else {
    note('未取得 frameProbe：隔离结论仅由 iframe 属性 + CSP + 网络记录支撑')
  }
  await wait(page, 800)
  const externalResponses = responses.filter((entry) => !allowedUrl(entry.url)).map((entry) => entry.url)
  const externalFailed = failed.filter((entry) => !allowedUrl(entry.url))
  check('network.noExternalResponses', [], externalResponses, '沙箱探针期间没有任何外部响应落地')
  check('network.popups', [], popups, '沙箱与页面均未开弹窗')
  check('network.mainNavStable', navCountBefore, mainNavigations.length, '主框架未跳转')
  note(`外部请求尝试（应被 CSP/沙箱拦住，均无响应）：${JSON.stringify(externalFailed)}`)

  // 资料服务 503 降级：预览读取失败 + 可重试，重试恢复 iframe。
  const removePreviewRoute = await installOnce(context, /\/api\/harness\/design-library\/preview(\?|$)/, textRoute(503, 'authentication unavailable'))
  await page.locator('[data-action="load-preview"]').click()
  await wait(page, 1200)
  const degraded = await page.evaluate(() => {
    const root = document.querySelector('[data-view="library"]')
    return {
      iframe: root?.querySelector('iframe[data-preview-frame="sandbox"]') !== null,
      text: root?.textContent ?? '',
      retry: root?.querySelector('[data-action="retry-preview"]') !== null,
      previewText: root?.querySelector('[data-lib-preview]')?.textContent ?? '',
    }
  })
  await removePreviewRoute()
  check('degrade503.noIframeAfterFailure', false, degraded.iframe, '预览失败不保留旧 iframe')
  check('degrade503.previewError', true, degraded.previewText.includes('预览读取失败'), degraded.previewText.slice(0, 120))
  check('degrade503.serverMessage', true, degraded.previewText.includes('authentication unavailable'), degraded.previewText.slice(0, 200))
  check('degrade503.retryVisible', true, degraded.retry)
  await shot(page, 'library-preview-503.png')
  await page.locator('[data-action="retry-preview"]').click()
  await page.waitForSelector('iframe[data-preview-frame="sandbox"]', { timeout: 15000 })
  await wait(page, 800)
  check('degrade503.retryRecovers', true, (await page.$('iframe[data-preview-frame="sandbox"]')) !== null)

  // ---------- G. 个人条目：未授权（真实 401 + 页面提示）、新建、未审不执行、编辑、冲突、删除/撤销 ----------
  console.log('STEP G personal CRUD')
  // 真实未授权探针：不带 cookie 直接打宿主写路由（auth: required）。
  const { request } = await loadPlaywright()
  const anon = await request.newContext({ baseURL: BASE_URL })
  const anonResponse = await anon.post(`${LIB_PREFIX}/create`, {
    data: { name: '未授权探针', prompt: 'x', demoHtml: '<div>x</div>' },
  })
  const anonBody = (await anonResponse.text()).slice(0, 80)
  await anon.dispose()
  report.unauthProbe = { status: anonResponse.status(), body: anonBody }
  check('unauth.realHostProbe', 401, anonResponse.status(), `body=${anonBody}`)
  check('unauth.realHostBody', true, anonBody.includes('unauthorized'), anonBody)

  const tempId = `e2e-dsg5-${Date.now().toString(36)}`
  const tempName = `E2E 临时设计 ${tempId.slice(-4)}`
  const demoHtml = `<div data-e2e-demo="">临时示例</div>\n<script>window.__dsgE2eExecuted = true</script>`
  const tempPrompt = `这是一个端到端临时条目（${tempId}），用于验证个人条目 CRUD 与未审内容只读。`
  await page.locator('[data-action="new-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible [data-field="name"]', { timeout: 10000 })
  const dialog = () => page.locator('[role="dialog"]:visible').first()
  await dialog().locator('[data-field="name"]').fill(tempName)
  await dialog().locator('[data-field="id"]').fill(tempId)
  await dialog().locator('[data-field="tags"]').fill('e2e, 临时')
  await dialog().locator('[data-field="summary"]').fill('端到端临时条目摘要')
  await dialog().locator('[data-field="prompt"]').fill(tempPrompt)
  await dialog().locator('[data-field="demoHtml"]').fill(demoHtml)
  await wait(page, 300)

  // 未授权写入被拒：拦截一次 /create 返回真实形状的 401 纯文本；表单保留草稿并给明确提示。
  const removeCreateRoute = await installOnce(context, /\/api\/harness\/design-library\/create$/, textRoute(401, 'unauthorized'))
  await dialog().getByRole('button', { name: '新建', exact: true }).click()
  await wait(page, 1000)
  const unauthorizedForm = await readLibrary(page)
  const unauthorizedDialogOpen = (await page.locator('[role="dialog"]:visible').count()) > 0
  const unauthorizedName = await dialog().locator('[data-field="name"]').inputValue().catch(() => null)
  await removeCreateRoute()
  check('unauth.formError', true, (unauthorizedForm.formError ?? '').includes('未授权') && (unauthorizedForm.formError ?? '').includes('登录凭据'), unauthorizedForm.formError)
  check('unauth.dialogStaysOpen', true, unauthorizedDialogOpen, '401 后不关表单')
  check('unauth.draftKept', tempName, unauthorizedName, '401 后草稿保留')
  check('unauth.notCreated', false, (await readLibrary(page)).rows.some((row) => row.includes(tempName)), '401 后没有新条目')
  await shot(page, 'library-create-401.png')

  // 再次提交（真实路由）→ 成功。
  await dialog().getByRole('button', { name: '新建', exact: true }).click()
  await page.waitForSelector('[role="dialog"]:visible', { state: 'detached', timeout: 10000 }).catch(() => {})
  await wait(page, 1200)
  const created = await readLibrary(page)
  check('create.notice', true, /已新建/.test(created.notice) && created.notice.includes(tempId), created.notice)
  check('create.detailSelected', tempId, created.detail?.id)
  check('create.revision', 1, created.detail?.revision)
  check('create.reviewUnreviewed', 'unreviewed', created.detail?.review)
  check('create.inList', true, created.rows.some((row) => row.includes(tempName)), `rows=${created.rows.length}`)

  // 未审内容：只展源码、不建 iframe、脚本不执行。
  const unreviewedMark = requests.length
  await page.locator('[data-action="load-preview"]').click()
  await wait(page, 1200)
  const unreviewed = await page.evaluate(() => {
    const root = document.querySelector('[data-view="library"]')
    return {
      iframe: root?.querySelector('iframe[data-preview-frame="sandbox"]') !== null,
      source: root?.querySelector('[data-preview-source]')?.textContent ?? '',
      text: root?.querySelector('[data-lib-preview]')?.textContent ?? '',
      executed: window.__dsgE2eExecuted !== undefined,
    }
  })
  const unreviewedCalls = libCallsSince(unreviewedMark)
  check('unreviewed.noIframe', false, unreviewed.iframe, '未审不建 iframe')
  check('unreviewed.sourceShown', true, unreviewed.source.includes('__dsgE2eExecuted'), '只展示源码文本')
  check('unreviewed.warnReadonly', true, unreviewed.text.includes('未审内容只读'), unreviewed.text.slice(0, 120))
  check('unreviewed.scriptNotExecuted', false, unreviewed.executed, '示例里的脚本没有执行')
  check('unreviewed.previewFetched', true, unreviewedCalls.some((call) => /^\/preview\?id=/.test(call)), JSON.stringify(unreviewedCalls))
  await shot(page, 'library-unreviewed-source.png')

  // 编辑：改名称/摘要 → 保存成功，revision +1。
  const revAfterCreate = (await readLibrary(page)).detail?.revision ?? 0
  await page.locator('[data-action="edit-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible [data-field="name"]', { timeout: 10000 })
  const editedName = `${tempName}·改`
  await dialog().locator('[data-field="name"]').fill(editedName)
  await dialog().locator('[data-field="summary"]').fill('端到端临时条目摘要（已编辑）')
  await dialog().getByRole('button', { name: '保存修改', exact: true }).click()
  await page.waitForSelector('[role="dialog"]:visible', { state: 'detached', timeout: 10000 }).catch(() => {})
  await wait(page, 1200)
  const afterEdit = await readLibrary(page)
  check('edit.notice', true, /已保存/.test(afterEdit.notice), afterEdit.notice)
  check('edit.revision', revAfterCreate + 1, afterEdit.detail?.revision)
  check('edit.listName', true, afterEdit.rows.some((row) => row.includes(editedName)), `rows=${afterEdit.rows.length}`)
  const revAfterEdit = afterEdit.detail?.revision ?? 0

  // 冲突（刷新版本并重试）：伪造一次 409（形状同宿主）→ 保留草稿 → 真实 /get + /update 成功。
  await page.locator('[data-action="edit-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible [data-field="name"]', { timeout: 10000 })
  const retryName = `${tempName}·冲突重试`
  await dialog().locator('[data-field="name"]').fill(retryName)
  const conflictMessage = `版本冲突：期望 revision ${revAfterEdit}，当前是 ${revAfterEdit + 1}；请刷新后重试`
  const removeUpdateRoute1 = await installOnce(context, /\/api\/harness\/design-library\/update$/, jsonRoute(409, {
    ok: false,
    error: { code: 'revision-conflict', message: conflictMessage },
  }))
  await dialog().getByRole('button', { name: '保存修改', exact: true }).click()
  await wait(page, 1000)
  const conflict1 = await readLibrary(page)
  const conflictDialogOpen = (await page.locator('[role="dialog"]:visible').count()) > 0
  const conflictDraft = await dialog().locator('[data-field="name"]').inputValue().catch(() => null)
  await removeUpdateRoute1()
  check('conflict.formConflict', true, (conflict1.formConflict ?? '').includes(`当前是 ${revAfterEdit + 1}`), conflict1.formConflict)
  check('conflict.dialogStaysOpen', true, conflictDialogOpen)
  check('conflict.draftKept', retryName, conflictDraft, '冲突后草稿保留')
  check('conflict.revisionUnchanged', revAfterEdit, conflict1.detail?.revision)
  await shot(page, 'library-edit-conflict.png')
  await dialog().locator('[data-action="conflict-retry"]').click()
  await page.waitForSelector('[role="dialog"]:visible', { state: 'detached', timeout: 10000 }).catch(() => {})
  await wait(page, 1200)
  const afterRetry = await readLibrary(page)
  check('conflict.retryNotice', true, /已用最新版本保存/.test(afterRetry.notice), afterRetry.notice)
  check('conflict.retryRevision', revAfterEdit + 1, afterRetry.detail?.revision)
  check('conflict.retryName', true, afterRetry.rows.some((row) => row.includes(retryName)), `rows=${afterRetry.rows.length}`)
  const revAfterRetry = afterRetry.detail?.revision ?? 0

  // 冲突（放弃）：再伪造一次 409 → 放弃关表单、重读最新详情、名称保持库里的值。
  await page.locator('[data-action="edit-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible [data-field="name"]', { timeout: 10000 })
  await dialog().locator('[data-field="name"]').fill(`${tempName}·要放弃`)
  const removeUpdateRoute2 = await installOnce(context, /\/api\/harness\/design-library\/update$/, jsonRoute(409, {
    ok: false,
    error: { code: 'revision-conflict', message: `版本冲突：期望 revision ${revAfterRetry}，当前是 ${revAfterRetry + 1}；请刷新后重试` },
  }))
  await dialog().getByRole('button', { name: '保存修改', exact: true }).click()
  await wait(page, 1000)
  await removeUpdateRoute2()
  await dialog().locator('[data-action="conflict-discard"]').click()
  await wait(page, 1200)
  const afterDiscard = await readLibrary(page)
  check('conflict.discardCloses', 0, await page.locator('[role="dialog"]:visible').count())
  check('conflict.discardRevision', revAfterRetry, afterDiscard.detail?.revision)
  check('conflict.discardKeepsLibraryName', true, afterDiscard.rows.some((row) => row.includes(retryName)) && !afterDiscard.rows.some((row) => row.includes('要放弃')), `rows=${afterDiscard.rows.length}`)

  // 删除冲突：伪造一次 409 → 不删、重新读详情、显示「未删除」；然后真实删除成功 → 撤销恢复。
  const revBeforeDelete = afterDiscard.detail?.revision ?? 0
  await page.locator('[data-action="delete-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible input[type="checkbox"]', { timeout: 10000 })
  const deleteDialogTitle = await dialog().locator('h2').first().textContent().catch(() => '')
  await dialog().locator('label').filter({ hasText: '我确认删除这条设计' }).click()
  await wait(page, 200)
  check('delete.ackChecked', true, await dialog().locator('input[type="checkbox"]').isChecked(), '勾选「我确认删除这条设计」')
  const removeDeleteRoute = await installOnce(context, /\/api\/harness\/design-library\/delete$/, jsonRoute(409, {
    ok: false,
    error: { code: 'revision-conflict', message: `版本冲突：期望 revision ${revBeforeDelete}，当前是 ${revBeforeDelete + 1}；请刷新后重试` },
  }))
  await dialog().getByRole('button', { name: '删除', exact: true }).click()
  await wait(page, 1200)
  const deleteConflict = await readLibrary(page)
  const deleteConflictDialogs = await page.locator('[role="dialog"]:visible').count()
  await removeDeleteRoute()
  check('delete.confirmTitle', true, /删除「/.test(deleteDialogTitle ?? ''), deleteDialogTitle)
  check('delete.conflictDialogClosed', 0, deleteConflictDialogs)
  check('delete.conflictMessage', true, (deleteConflict.text ?? '').includes('未删除') && (deleteConflict.text ?? '').includes('当前是'), '冲突后显示未删除并说明当前版本')
  check('delete.conflictStillInList', true, deleteConflict.rows.some((row) => row.includes(retryName)), '冲突不改数据')
  check('delete.conflictRevision', revBeforeDelete, deleteConflict.detail?.revision)

  // 真实删除 → 撤销横幅；列表隐藏、详情清空。
  await page.locator('[data-action="delete-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible input[type="checkbox"]', { timeout: 10000 })
  await dialog().locator('label').filter({ hasText: '我确认删除这条设计' }).click()
  await wait(page, 200)
  check('delete.ackChecked', true, await dialog().locator('input[type="checkbox"]').isChecked(), '勾选「我确认删除这条设计」')
  await dialog().getByRole('button', { name: '删除', exact: true }).click()
  await wait(page, 1400)
  const afterDelete = await readLibrary(page)
  check('delete.undoBanner', true, /已删除/.test(afterDelete.undoBanner ?? '') && (afterDelete.undoBanner ?? '').includes(retryName), afterDelete.undoBanner)
  check('delete.hiddenFromList', false, afterDelete.rows.some((row) => row.includes(retryName)), `rows=${afterDelete.rows.length}`)
  check('delete.detailCleared', null, afterDelete.detail)
  await shot(page, 'library-undo-banner.png')

  // 撤销删除：同一 id 重新创建（revision = 删除前 + 2）。
  await page.locator('[data-action="undo-delete"]').click()
  await wait(page, 1500)
  const afterUndo = await readLibrary(page)
  check('undo.notice', true, /已撤销删除：用相同 id 恢复/.test(afterUndo.notice) && new RegExp(`rev ${revBeforeDelete + 2}`).test(afterUndo.notice), afterUndo.notice)
  check('undo.detailId', tempId, afterUndo.detail?.id)
  check('undo.revision', revBeforeDelete + 2, afterUndo.detail?.revision, '删除 +1，同 id 重建再 +1')
  check('undo.inList', true, afterUndo.rows.some((row) => row.includes(retryName)), `rows=${afterUndo.rows.length}`)

  // 收尾：把临时条目真正删掉（不撤销），再清掉墓碑记录文件。
  await page.locator('[data-action="delete-design"]').click()
  await page.waitForSelector('[role="dialog"]:visible input[type="checkbox"]', { timeout: 10000 })
  await dialog().locator('label').filter({ hasText: '我确认删除这条设计' }).click()
  await wait(page, 200)
  check('delete.ackChecked', true, await dialog().locator('input[type="checkbox"]').isChecked(), '勾选「我确认删除这条设计」')
  await dialog().getByRole('button', { name: '删除', exact: true }).click()
  await wait(page, 1400)
  const afterCleanupDelete = await readLibrary(page)
  check('cleanup.deletedFromList', false, afterCleanupDelete.rows.some((row) => row.includes(retryName)), `rows=${afterCleanupDelete.rows.length}`)

  const statusBefore = await page.evaluate(async (prefix) => {
    const res = await fetch(`${prefix}/status`)
    return res.json()
  }, LIB_PREFIX)
  const recordsDir = statusBefore?.value?.recordsDir ?? null
  report.cleanup.recordsDir = recordsDir
  report.cleanup.statusAfterDelete = {
    userRecords: statusBefore?.value?.userRecords ?? null,
    deletions: statusBefore?.value?.deletions ?? null,
  }
  if (typeof recordsDir === 'string') {
    const containerFile = `${recordsDir}/${tempId}.json`
    try {
      execFileSync('docker', ['exec', 'dsh-dev', 'rm', '-f', containerFile], { stdio: 'pipe' })
      execFileSync('docker', ['exec', 'dsh-dev', 'test', '!', '-e', containerFile], { stdio: 'pipe' })
      report.cleanup.recordFileRemoved = true
      note(`已清理临时条目记录文件：${containerFile}`)
    } catch (error) {
      report.cleanup.recordFileRemoved = false
      note(`未能用 docker exec 清理记录文件（${error.message}）；墓碑已由 UI 删除隐藏`)
    }
  } else {
    report.cleanup.recordFileRemoved = false
    note('status 没有返回 recordsDir；无法清理墓碑记录文件')
  }
  const statusAfterCleanup = await page.evaluate(async (prefix) => {
    const res = await fetch(`${prefix}/status`)
    return res.json()
  }, LIB_PREFIX)
  report.cleanup.statusAfterFileRemoval = {
    userRecords: statusAfterCleanup?.value?.userRecords ?? null,
    deletions: statusAfterCleanup?.value?.deletions ?? null,
    visibleTotal: statusAfterCleanup?.value?.visibleTotal ?? null,
  }
  check('cleanup.recordFileRemoved', true, report.cleanup.recordFileRemoved)
  check('cleanup.statusUserRecordsZero', 0, report.cleanup.statusAfterFileRemoval.userRecords, JSON.stringify(report.cleanup.statusAfterFileRemoval))

  // ---------- H. 收尾：控制台错误与网络汇总 ----------
  console.log('STEP H wrap up')
  const consoleErrors = session.consoleErrors ?? []
  // 预期日志：① 我们主动伪造的 401/409/503（浏览器对非 2xx 总会记一条）；② 沙箱探针的 CSP /
  // allow-popups 拦截；③ Chromium 不支持 navigate-to 指令的告警（宿主 CSP 常量里带它，无害但会打日志）。
  const expectedConsolePatterns = [
    /Failed to load resource: the server responded with a status of (401|409|503) \(/,
    /Refused to connect|Content Security Policy|net::ERR_BLOCKED_BY_CSP|net::ERR_FAILED/i,
    /Unrecognized Content-Security-Policy directive 'navigate-to'/,
    /Blocked opening 'https:\/\/example\.com\/dsg5-popup' in a new window because the request was made in a sandboxed frame whose 'allow-popups' permission is not set/,
  ]
  const expectedConsole = consoleErrors.filter((text) => expectedConsolePatterns.some((pattern) => pattern.test(text)))
  const unexpectedConsole = consoleErrors.filter((text) => !expectedConsolePatterns.some((pattern) => pattern.test(text)))
  report.network = {
    totalRequests: requests.length,
    libraryCalls: [...new Set(requests.map((entry) => libPathOf(entry.url)).filter((value) => value !== null))],
    externalRequests: [...new Set(requests.filter((entry) => !allowedUrl(entry.url)).map((entry) => entry.url))],
    externalResponses,
    externalFailed,
    popups,
    mainNavigations,
    consoleErrors,
    expectedConsole,
    unexpectedConsole,
  }
  check('console.noUnexpectedErrors', [], unexpectedConsole, '只忽略伪造 401/409/503、沙箱探针 CSP 拦截与 navigate-to 告警')
  if (consoleErrors.some((text) => /navigate-to/.test(text))) note('Chromium 不支持 CSP navigate-to 指令（宿主 PREVIEW_CSP 仍带它），会打一条无害告警；沙箱已禁用顶层导航，实际拦得住。')
  report.fingerprintEnd = buildFingerprint()
  report.fingerprintStable = JSON.stringify(report.fingerprintStart) === JSON.stringify(report.fingerprintEnd)
})

report.finishedAt = new Date().toISOString()
report.passed = checks.every((item) => item.pass)
report.passedCount = checks.filter((item) => item.pass).length
report.total = checks.length
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${report.passed ? 'PASS' : 'FAIL'} ${report.passedCount}/${report.total} checks; shots=${shots.length}`)
if (!report.passed) {
  for (const item of checks.filter((entry) => !entry.pass)) {
    console.log(`  - ${item.id}: expected=${JSON.stringify(item.expected)} actual=${JSON.stringify(item.actual)} ${item.detail}`)
  }
}
process.exit(report.passed ? 0 : 1)
