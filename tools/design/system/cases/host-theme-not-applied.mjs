#!/usr/bin/env node
/**
 * 失败用例 3 · 宿主没有被主题接管。
 *
 * 场景：把 `dsh-design-system:design` 写成 `paper` 后刷新（冷启动直达），
 * 检查 DSH 宿主原生界面（会话画布 body / 侧栏）的 `--dsw-alias-*` 与计算背景色。
 * 再进设计系统页、试着点一次「纸本」卡片、切到业务页，确认宿主状态不回退。
 *
 * 现状（2026-12-26）：`initDesign/setDesignId` 只写 `html[data-ds-design]` 与 localStorage；
 * 没有任何代码调用 `ctx.theme.overrideTokens`，宿主 body 的 `--dsw-alias-bg-base` 始终是默认
 * `#fff`，`--dsw-alias-brand-primary` 始终是 `#0f1115`，刷新后 `html[data-ds-design]` 也是 null。
 * 期望（阶段 1 之后）：根入口启动读取偏好并对宿主应用 `HOST_TOKENS.paper`（浅色）；
 * body `--dsw-alias-bg-base` = paper 的 `bg`（#f6f1e8）、`--dsw-alias-brand-primary` = paper 的
 * `accent`（#a85c24）、`--dsw-radius-panel` = paper 的圆角 `xl`（26px），body 计算背景色同步变化。
 *
 * 方案依据：docs/plan/dsh-design-system.md「一套规范，两条使用路径 → 1. 启动时使主题生效」
 * 第 4 条（按设计 ID 调用 `ctx.theme.overrideTokens(source, HOST_TOKENS[id])`）与第 5 条
 * （根入口启动就读取偏好，主题服务就绪即应用）；「如何证明已接管」。
 */
import { expectVars } from '../lib/asserts.mjs'
import {
  gotoHome,
  openCockpit,
  probePage,
  storeDesign,
  switchPage,
  waitForDesignApplied,
  waitForPage,
} from '../lib/browser.mjs'
import { runCaseModule, isMainCase } from '../lib/case.mjs'
import { expectedDesign, loadDesignSource } from '../lib/design-data.mjs'

export const NAME = 'host-theme-not-applied'
export const TITLE = '选择 paper 后宿主原生界面（--dsw-* / 计算背景色）必须跟着变'
export const SCHEME = [
  'docs/plan/dsh-design-system.md · 一套规范，两条使用路径 → 1. 启动时使主题生效（第 4 条：ctx.theme.overrideTokens(source, HOST_TOKENS[id])；第 5 条：根入口启动读偏好、主题服务就绪即应用）',
  'docs/plan/dsh-design-system.md · 用户能看到的结果（选 Paper 后当前会话、侧栏、设置、驾驶舱同步变化）与「如何证明已接管」',
]

const DESIGN_ID = 'paper'
const MODE = 'light'

export async function run(ctx) {
  const page = ctx.page
  const paper = expectedDesign(DESIGN_ID, MODE)
  const paperName = loadDesignSource().designs[DESIGN_ID]?.name ?? DESIGN_ID
  const expectedHostBase = paper.host['--dsw-alias-bg-base']

  await gotoHome(page, ctx.baseUrl)
  const initial = await probePage(page)
  ctx.record('before', {
    designState: await page.evaluate(() => ({
      stored: localStorage.getItem('dsh-design-system:design'),
      htmlAttr: document.documentElement.dataset.dsDesign ?? null,
    })),
    hostBodyVars: initial.host.body.vars,
    hostBodyComputed: initial.host.body.computed,
    hostSidebarVars: initial.host.sidebar?.vars ?? null,
    hostSidebarComputed: initial.host.sidebar?.computed ?? null,
    styleTags: initial.styleTags,
  })
  await ctx.shot('01-home-default-stone')

  // 冷启动路径：直接写存储后刷新（不经过设计系统页）。
  await storeDesign(page, DESIGN_ID)
  await gotoHome(page, ctx.baseUrl)
  await waitForDesignApplied(page, { designId: DESIGN_ID, expectedBase: expectedHostBase })
  const cold = await probePage(page)
  ctx.record('coldStart', {
    designState: await page.evaluate(() => ({
      stored: localStorage.getItem('dsh-design-system:design'),
      htmlAttr: document.documentElement.dataset.dsDesign ?? null,
    })),
    hostBodyVars: cold.host.body.vars,
    hostBodyComputed: cold.host.body.computed,
    hostSidebarVars: cold.host.sidebar?.vars ?? null,
    hostSidebarComputed: cold.host.sidebar?.computed ?? null,
    designStyle: cold.designStyle,
    designBaseStyle: cold.designBaseStyle,
    designStyleAny: cold.designStyleAny,
    styleTags: cold.styleTags,
  })
  await ctx.shot('02-home-after-reload-paper')

  // ── 宿主接管（冷启动）───────────────────────────────────────────────
  ctx.expect('cold:html-design-attr', '刷新后 html[data-ds-design] 应为 paper（根入口启动读偏好）', {
    expected: DESIGN_ID,
    actual: cold.html.design,
  })
  expectVars(ctx, 'cold:host-body', cold.host.body.vars, {
    '--dsw-alias-bg-base': paper.host['--dsw-alias-bg-base'],
    '--dsw-alias-bg-layer-1': paper.host['--dsw-alias-bg-layer-1'],
    '--dsw-alias-border-l1': paper.host['--dsw-alias-border-l1'],
    '--dsw-alias-brand-primary': paper.host['--dsw-alias-brand-primary'],
    '--dsw-radius-panel': paper.host['--dsw-radius-panel'],
  })
  ctx.expect('cold:body-computed-background', '会话画布（body）计算背景色同步为 paper 的 bg', {
    expected: paper.roles.bg,
    actual: cold.host.body.computed.backgroundColor,
    kind: 'color',
    note: 'body 背景规则是 var(--dsw-alias-bg-base)；变量错了这里也会是默认白',
  })
  expectVars(ctx, 'cold:host-sidebar', cold.host.sidebar?.vars ?? null, {
    '--dsw-alias-bg-base': paper.host['--dsw-alias-bg-base'],
  })

  // ── 设计系统页上选择纸本 / 宿主保持 paper ────────────────────────────
  await openCockpit(page, { activeKey: 'design-system' })
  await waitForPage(page, 'design-system')
  await page.waitForTimeout(800)

  let cardClicked = false
  const card = page.locator('.dsg-set-card', { hasText: paperName }).first()
  if ((await card.count()) > 0 && (await card.isVisible().catch(() => false))) {
    await card.click()
    cardClicked = true
    await page.waitForTimeout(1000)
  }
  ctx.record('designPageSelection', {
    cardClicked,
    cardSelector: '.dsg-set-card',
    paperName,
    note: '阶段 3 四视图改造后卡片选择器可能变化；点不到时不影响下面的冷启动硬断言',
  })

  const inDesignPage = await probePage(page)
  await ctx.shot('03-design-system-paper')
  ctx.record('inDesignPage', {
    html: inDesignPage.html,
    designStyle: inDesignPage.designStyle,
    designBaseStyle: inDesignPage.designBaseStyle,
    designStyleAny: inDesignPage.designStyleAny,
    hostBodyVars: inDesignPage.host.body.vars,
    hostBodyComputed: inDesignPage.host.body.computed,
    hostSidebarVars: inDesignPage.host.sidebar?.vars ?? null,
    hostSidebarComputed: inDesignPage.host.sidebar?.computed ?? null,
  })
  ctx.expect('design-page:html-design-attr', '设计系统页上 html[data-ds-design] 仍为 paper', {
    expected: DESIGN_ID,
    actual: inDesignPage.html.design,
  })
  expectVars(ctx, 'design-page:host-body', inDesignPage.host.body.vars, {
    '--dsw-alias-bg-base': paper.host['--dsw-alias-bg-base'],
    '--dsw-alias-brand-primary': paper.host['--dsw-alias-brand-primary'],
  })

  // ── 切到业务页：宿主仍是 paper（主题不随页面卸载）─────────────────────
  await switchPage(page, 'plugin-updater')
  await page.waitForTimeout(800)
  const onBusiness = await probePage(page)
  await ctx.shot('04-plugin-updater-paper')
  ctx.record('onBusinessPage', {
    page: onBusiness.page,
    html: onBusiness.html,
    hostBodyVars: onBusiness.host.body.vars,
    hostBodyComputed: onBusiness.host.body.computed,
    designStyle: onBusiness.designStyle,
  })
  ctx.expect('business-page:html-design-attr', '业务页上 html[data-ds-design] 仍为 paper', {
    expected: DESIGN_ID,
    actual: onBusiness.html.design,
  })
  expectVars(ctx, 'business-page:host-body', onBusiness.host.body.vars, {
    '--dsw-alias-bg-base': paper.host['--dsw-alias-bg-base'],
    '--dsw-alias-brand-primary': paper.host['--dsw-alias-brand-primary'],
  })

  ctx.record('consoleErrors', ctx.consoleErrors)
}

if (isMainCase(import.meta.url)) {
  process.exitCode = await runCaseModule({ name: NAME, title: TITLE, scheme: SCHEME, run })
}

export default { name: NAME, title: TITLE, scheme: SCHEME, run }
