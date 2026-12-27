#!/usr/bin/env node
/**
 * 失败用例 1 · 业务页直达缺样式（不经过「设计系统」页）。
 *
 * 场景：全新浏览器上下文（无 localStorage）→ 先写 `dsh-cockpit:active=plugin-updater`
 * → 点侧栏「驾驶舱」直接落在「插件更新」页，**从不打开设计系统页**。
 *
 * 阶段 0（2026-12-26 15:0x 前）为红：`DesignSystemPage` 挂载时才注入 `DESIGN_CSS`，业务页根
 * 只有 `.dsh-ds`，`--bg/--text/--fs-*` 全空，`.ds-btn` 退化成浏览器默认按钮。
 * 阶段 1 已落地（根入口常驻 `style[data-dsh-design-base]`）：直达业务页也拿到当前设计（默认 stone）
 * 的角色变量与阶梯变量，`.dsh-pu` / `.ds-btn` 计算样式与设计值一致，本用例应通过；若基础样式
 * 没常驻/被提前卸载，这里会重新变红。
 *
 * 期望值来源：角色变量取 `expectedDesign('stone')`；`.ds-btn` 用 `expectedComponent('stone','button','md')`
 * 按 stone 的 `recipes.button.md`（radius pill → 999px、fs 2xs → 11px、height ctl-md → 28px）解析。
 *
 * 方案依据：docs/plan/dsh-design-system.md「一套规范，两条使用路径 → 1. 启动时使主题生效」
 * 第 2、5 条（根入口在业务页渲染前安装作用域基础样式；不等待页面注册表）。
 */
import {
  expectVars,
  expectComputed,
} from '../lib/asserts.mjs'
import {
  gotoHome,
  openCockpit,
  probePage,
  trackPageMarkers,
  trackedPageMarkers,
  waitForPage,
} from '../lib/browser.mjs'
import { runCaseModule, isMainCase } from '../lib/case.mjs'
import { expectedComponent, expectedDesign } from '../lib/design-data.mjs'

export const NAME = 'business-page-direct'
export const TITLE = '业务页直达缺样式（不打开设计系统页，直达「插件更新」）'
export const SCHEME = [
  'docs/plan/dsh-design-system.md · 一套规范，两条使用路径 → 1. 启动时使主题生效（第 2 条：根入口在业务页渲染前安装限定作用域的基础样式；第 5 条：根入口启动就读取偏好并应用）',
  'docs/plan/dsh-design-system.md · 实施次序与验收 · 阶段 1 退出条件：真实 DSH 上主题联动、作用域隔离',
]

const TARGET_KEY = 'plugin-updater'
const UPDATER_SELECTORS = {
  content: '.dsh-pu',
  title: '.dsh-pu-title',
  button: '.dsh-pu .ds-btn',
}

export async function run(ctx) {
  const page = ctx.page
  const stone = expectedDesign('stone', 'light')
  const button = expectedComponent('stone', 'button', 'md')

  await gotoHome(page, ctx.baseUrl)
  await trackPageMarkers(page)
  ctx.record('before', {
    designState: await page.evaluate(() => ({
      stored: localStorage.getItem('dsh-design-system:design'),
      htmlAttr: document.documentElement.dataset.dsDesign ?? null,
    })),
    styleTags: await page.evaluate(() =>
      [...document.querySelectorAll('style')]
        .map((style) => [...style.attributes].map((attribute) => attribute.name))
        .filter((attrs) => attrs.some((attr) => attr.startsWith('data-dsh-'))),
    ),
  })

  // 首次进入驾驶舱就落在业务页：驾驶舱在 mount 时读 `dsh-cockpit:active`。
  await openCockpit(page, { activeKey: TARGET_KEY })
  await waitForPage(page, TARGET_KEY)
  await page.waitForTimeout(1000)

  const probe = await probePage(page, {
    selectors: UPDATER_SELECTORS,
    scaleVars: Object.keys(stone.scales),
  })
  const markers = await trackedPageMarkers(page)
  ctx.record('observedPageMarkers', markers)
  ctx.record('page', probe.page)
  ctx.record('designStyle', probe.designStyle)
  ctx.record('designBaseStyle', probe.designBaseStyle)
  ctx.record('designStyleAny', probe.designStyleAny)
  ctx.record('styleTags', probe.styleTags)
  ctx.record('html', probe.html)
  ctx.record('elements', probe.elements)
  ctx.record('dsBtnExpectation', {
    source: 'libs/ui/design/designs/stone.json recipes.button.md + ui-spec.json slots',
    size: button.size,
    slots: button.slots,
    height: button.height,
    borderRadius: button.borderRadius,
    fontSize: button.fontSize,
  })

  await ctx.shot('01-plugin-updater-direct')
  const content = page.locator('.dsh-pu')
  if ((await content.count()) > 0) {
    await ctx.shotLocator('02-plugin-updater-content', content)
  }

  // 场景前提：设计系统页从未挂载（否则就不是「直达业务页」了）。
  ctx.expect('design-system-never-mounted', '本次会话从未挂载过设计系统页（shell:design-system）', {
    expected: false,
    actual: markers.includes('shell:design-system'),
    pass: !markers.includes('shell:design-system'),
  })
  ctx.expect('page-root-marker', '页面根 data-harness-page 是插件更新页', {
    expected: 'distribution:plugin-updater',
    actual: probe.page?.marker ?? null,
  })
  ctx.expect('page-root-has-ds', '页面根带 .dsh-ds 作用域类', {
    expected: true,
    actual: probe.page?.hasDsClass ?? false,
    pass: probe.page?.hasDsClass === true,
  })

  // 角色变量与阶梯变量：设计系统页没开过，也要是当前设计（stone）的值。
  expectVars(ctx, 'page-root', probe.page?.vars, {
    '--bg': stone.roles.bg,
    '--bg-elev': stone.roles['bg-elev'],
    '--text': stone.roles.text,
    '--accent': stone.roles.accent,
    '--border': stone.roles.border,
    '--fs-sm': stone.scales['--fs-sm'],
    '--fs-md': stone.scales['--fs-md'],
    '--sp-3': stone.scales['--sp-3'],
  })

  // 业务页自身的计算样式：设计变量没定义时这些都会退回宿主/浏览器默认值。
  expectComputed(ctx, 'updater-content', probe.elements.content, 'color', stone.roles.text, 'color')
  expectComputed(ctx, 'updater-title', probe.elements.title, 'fontSize', stone.scales['--fs-md'], 'length')
  expectComputed(ctx, 'ds-btn', probe.elements.button, 'borderRadius', button.borderRadius, 'length')
  expectComputed(ctx, 'ds-btn', probe.elements.button, 'fontSize', button.fontSize, 'length')
  expectComputed(ctx, 'ds-btn', probe.elements.button, 'height', button.height, 'length')
  expectComputed(ctx, 'ds-btn', probe.elements.button, 'color', stone.roles.text, 'color')

  ctx.record('consoleErrors', ctx.consoleErrors)
  ctx.record('screenshotDir', ctx.caseDir)
}

if (isMainCase(import.meta.url)) {
  process.exitCode = await runCaseModule({ name: NAME, title: TITLE, scheme: SCHEME, run })
}

export default { name: NAME, title: TITLE, scheme: SCHEME, run }
