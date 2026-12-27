#!/usr/bin/env node
/**
 * 失败用例 2 · 离开展示页后样式消失。
 *
 * 场景：先进入「设计系统」页（此时样式在）→ 切到业务页「插件更新」。
 *
 * 阶段 0（2026-12-26 15:0x 前）为红：`style[data-dsh-design-system]` 由 `DesignSystemPage` 的 effect
 * 注入并在卸载时 `remove()`，切走后角色变量与 `.ds-*` kit 一起消失，业务页掉回宿主/浏览器默认样式。
 * 阶段 1 已落地：设计系统页只负责自己的样式；公共作用域样式（`style[data-dsh-design-base]`）与主题由
 * 根入口常驻，离开设计页后业务页仍然拿到设计变量与组件样式，本用例应通过；若常驻样式被页面卸载
 * 或注入顺序回退，这里会重新变红。
 *
 * 样式节点是否还在只是 evidence（同时认旧 `data-dsh-design-system` 与阶段 1 的 `data-dsh-design-base`）；
 * 硬断言在页面根的角色/阶梯变量与 `.dsh-pu` / `.ds-btn` 的计算样式上。
 * `.ds-btn` 期望按 `expectedComponent('stone','button','md')` 从 stone 的 `recipes.button.md` 解析。
 *
 * 方案依据：docs/plan/dsh-design-system.md「已核实的缺口」第 1 条；
 * 「一套规范，两条使用路径 → 1. 启动时使主题生效」第 2、5 条（离开设计页只卸载该页专用内容）。
 */
import {
  expectVars,
  expectComputed,
} from '../lib/asserts.mjs'
import {
  gotoHome,
  openCockpit,
  probePage,
  switchPage,
  waitForPage,
} from '../lib/browser.mjs'
import { runCaseModule, isMainCase } from '../lib/case.mjs'
import { expectedComponent, expectedDesign } from '../lib/design-data.mjs'

export const NAME = 'leave-design-system-page'
export const TITLE = '进入设计系统页后再切到业务页，样式/变量必须还在'
export const SCHEME = [
  'docs/plan/dsh-design-system.md · 已核实的缺口 第 1 条（DesignSystemPage 挂载时才 initDesign 并注入 DESIGN_CSS/PAGE_CSS，离开即删除）',
  'docs/plan/dsh-design-system.md · 一套规范，两条使用路径 → 1. 启动时使主题生效（第 2 条作用域基础样式常驻；第 5 条：离开设计页只卸载该页专用内容）',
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

  // 1) 先进设计系统页（首次打开驾驶舱默认就是它，这里显式写 active 保证确定性）。
  await openCockpit(page, { activeKey: 'design-system' })
  await waitForPage(page, 'design-system')
  await page.waitForTimeout(1000)
  const designPage = await probePage(page, { scaleVars: Object.keys(stone.scales) })
  ctx.record('onDesignSystemPage', {
    page: designPage.page,
    designStyle: designPage.designStyle,
    designBaseStyle: designPage.designBaseStyle,
    designStyleAny: designPage.designStyleAny,
    styleTags: designPage.styleTags,
    html: designPage.html,
  })
  await ctx.shot('01-design-system-page')

  // 前提检查：在设计系统页上样式确实是在的（否则后面的失败不说明问题）。
  expectVars(ctx, 'design-page-root', designPage.page?.vars, {
    '--bg': stone.roles.bg,
    '--text': stone.roles.text,
  })
  ctx.expect('design-sheet-on-design-page', '设计系统页上存在设计样式节点（旧 data-dsh-design-system 或阶段 1 的 data-dsh-design-base）', {
    expected: true,
    actual: designPage.designStyleAny.present,
    pass: designPage.designStyleAny.present,
    severity: 'evidence',
    note: '阶段 1 后基础样式由根入口常驻（data-dsh-design-base）；两个标签任一存在即算在，只作证据记录',
  })

  // 2) 不刷新、直接切到业务页。
  await switchPage(page, TARGET_KEY)
  await page.waitForTimeout(1000)
  const updater = await probePage(page, {
    selectors: UPDATER_SELECTORS,
    scaleVars: Object.keys(stone.scales),
  })
  ctx.record('afterLeaving', {
    page: updater.page,
    designStyle: updater.designStyle,
    designBaseStyle: updater.designBaseStyle,
    designStyleAny: updater.designStyleAny,
    styleTags: updater.styleTags,
    html: updater.html,
    elements: updater.elements,
  })
  ctx.record('dsBtnExpectation', {
    source: 'libs/ui/design/designs/stone.json recipes.button.md + ui-spec.json slots',
    size: button.size,
    slots: button.slots,
    height: button.height,
    borderRadius: button.borderRadius,
    fontSize: button.fontSize,
  })
  await ctx.shot('02-plugin-updater-after-leave')
  const content = page.locator('.dsh-pu')
  if ((await content.count()) > 0) {
    await ctx.shotLocator('03-plugin-updater-content-after-leave', content)
  }

  ctx.expect('after-leave-marker', '切换后的页面根是插件更新页', {
    expected: 'distribution:plugin-updater',
    actual: updater.page?.marker ?? null,
  })
  ctx.expect('after-leave-has-ds', '页面根仍带 .dsh-ds', {
    expected: true,
    actual: updater.page?.hasDsClass ?? false,
    pass: updater.page?.hasDsClass === true,
  })

  // 证据：当前实现里，设计页注入的 `style[data-dsh-design-system]` 在切换后被移除。
  ctx.expect('design-sheet-after-leave', '离开设计系统页后样式节点仍在（当前实现会被移除）', {
    expected: true,
    actual: updater.designStyleAny.present,
    pass: updater.designStyleAny.present,
    severity: 'evidence',
    note: '旧标签或阶段 1 的 data-dsh-design-base 任一仍在即算在；只记录现状，硬断言在下面的变量/计算样式上',
  })

  // 硬断言：离开设计系统页后，业务页的角色变量、阶梯变量与计算样式仍是设计值。
  expectVars(ctx, 'after-leave-root', updater.page?.vars, {
    '--bg': stone.roles.bg,
    '--bg-elev': stone.roles['bg-elev'],
    '--text': stone.roles.text,
    '--accent': stone.roles.accent,
    '--border': stone.roles.border,
    '--fs-sm': stone.scales['--fs-sm'],
    '--fs-md': stone.scales['--fs-md'],
    '--sp-3': stone.scales['--sp-3'],
  })
  expectComputed(ctx, 'after-leave-content', updater.elements.content, 'color', stone.roles.text, 'color')
  expectComputed(ctx, 'after-leave-title', updater.elements.title, 'fontSize', stone.scales['--fs-md'], 'length')
  expectComputed(ctx, 'after-leave-ds-btn', updater.elements.button, 'borderRadius', button.borderRadius, 'length')
  expectComputed(ctx, 'after-leave-ds-btn', updater.elements.button, 'fontSize', button.fontSize, 'length')
  expectComputed(ctx, 'after-leave-ds-btn', updater.elements.button, 'height', button.height, 'length')
  expectComputed(ctx, 'after-leave-ds-btn', updater.elements.button, 'color', stone.roles.text, 'color')

  ctx.record('consoleErrors', ctx.consoleErrors)
}

if (isMainCase(import.meta.url)) {
  process.exitCode = await runCaseModule({ name: NAME, title: TITLE, scheme: SCHEME, run })
}

export default { name: NAME, title: TITLE, scheme: SCHEME, run }
