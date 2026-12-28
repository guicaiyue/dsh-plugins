// modules/shell/test/shell.page.test.mjs —— 设计系统页的按需块（dist/client.DesignSystemPage.js）在 jsdom
// 里用真 React 跑真实构建产物（装配见 design-page-harness.mjs）。
// 覆盖：块只 require 宿主模块表 / 首屏主题视图（四标签、样式注入与清理、无数据请求）/
// 局部试色不改全局、应用到 DSH 才调桥 / 组件视图的真实交互（尺寸、状态、对话框焦点与 Escape）/
// 桥未安装降级 / 设计库懒加载与切标签保状态。
// 前提：先跑过 dsh-harness:build（project.json 的 test 目标 dependsOn 它）。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  act,
  click,
  createBridge,
  createFakeLibrary,
  mountPage,
  pressKey,
  rootTabs,
  selectOption,
  settle,
  switchView,
} from './design-page-harness.mjs'

const PAGE_STYLE_ATTR = 'data-dsh-design-system-page'

test('浏览器块：页面块只 require react / jsx-runtime / 共享块，共享块只 require 宿主模块表', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    assert.deepEqual([...new Set(page.requiredPage)].sort(), ['./client.src.js', 'react', 'react/jsx-runtime'])
    assert.deepEqual([...new Set(page.requiredShared)].sort(), [
      '@deepseek-ai/dsh-client-ui-primitives',
      'react',
      'react-dom',
      'react/jsx-runtime',
    ])
    for (const specifier of [...page.requiredPage, ...page.requiredShared]) {
      assert.equal(/theme|gallery|@dsh-harness\/ui$/.test(specifier), false, `块不 require 旧入口：${specifier}`)
    }
    assert.equal(typeof page.root, 'object')
  } finally {
    await page.unmount()
  }
})

test('首屏（主题视图）：根标记、四标签、样式注入与卸载、桥选择器在、没有数据请求', async () => {
  const bridge = createBridge()
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    const root = page.container.querySelector('.dsg-root')
    assert.ok(root, '根元素 .dsg-root')
    assert.equal(root.getAttribute('data-dsh-design-system'), '', '根属性（K13 页面基线）')
    assert.equal(root.getAttribute('data-harness-page'), 'shell:design-system')
    assert.equal(root.getAttribute('data-page-marker'), 'shell:design-system')
    assert.equal(root.getAttribute('data-dsg-view'), 'theme', '默认视图是主题')
    // 页头整层已移除：三个状态胶囊挪到标签栏那一行最右，与 Tabs 同一行。
    assert.equal(root.querySelector('.dsg-head') === null, true, '页头（标题 + lede）整层移除')
    assert.equal(root.querySelector('.dsg-title') === null, true, '不再有页面大标题')
    const tabbar = root.querySelector('.dsg-tabbar')
    assert.ok(tabbar, '标签栏一行')
    assert.ok(tabbar.querySelector('[role="tablist"][aria-label="设计系统视图"]'), '标签栏里有视图 Tabs')
    const status = tabbar.querySelector('[data-theme-status]')
    assert.ok(status, '主题状态条在标签栏一行里')
    assert.equal(status.parentElement, tabbar, '状态胶囊与 Tabs 同一行')
    assert.match(status.querySelector('[data-status-design]')?.textContent ?? '', /暖石墨/)

    const tabs = rootTabs(page.container)
    assert.deepEqual(tabs.map((tab) => tab.textContent), ['主题', '组件', '设计库', '规范与检查'])
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true')
    assert.equal(tabs[1].getAttribute('aria-selected'), 'false')
    for (const tab of tabs) assert.ok(tab.getAttribute('aria-controls'), '标签通过 aria-controls 指向面板')

    const panels = [...page.container.querySelectorAll('.dsg-view')]
    assert.deepEqual(panels.map((panel) => panel.getAttribute('data-dsg-panel')), ['theme', 'components', 'library', 'spec'])
    assert.deepEqual(panels.map((panel) => panel.hidden), [false, true, true, true], '只有当前面板可见；四个视图都常驻')
    for (const panel of panels) assert.equal(panel.getAttribute('role'), 'tabpanel')

    assert.ok(page.container.querySelector('[data-stub-selector="page"]'), '主题视图渲染入口共享的选择器（Selector variant="page"）')
    assert.match(page.container.querySelector('[data-status-scheme]')?.textContent ?? '', /浅色/)
    assert.match(page.container.querySelector('[data-status-host]')?.textContent ?? '', /已连接/)

    // 页面外壳样式：注入一次、卸载时移除；不覆盖共享控件类。
    const style = document.head.querySelector(`style[${PAGE_STYLE_ATTR}]`)
    assert.ok(style, '页面注入自己的布局 CSS')
    assert.match(style.textContent ?? '', /\.dsg-root/)
    assert.equal(style.textContent?.includes('.ds-btn'), false, '页面外壳 CSS 不覆盖 .ds-* 控件')
    assert.equal(document.head.querySelectorAll(`style[${PAGE_STYLE_ATTR}]`).length, 1, '只注入一份')

    // 首屏只渲染主题：不请求资料库（库的 /list 懒加载）。
    assert.deepEqual(library.calls, [], '首屏不应有 /list、/get、/preview 请求')
    assert.equal(page.fetchCalls.length, 0)

    await page.unmount()
    assert.equal(document.head.querySelector(`style[${PAGE_STYLE_ATTR}]`) === null, true, '卸载后移除样式节点')
    assert.equal(document.querySelector('.dsg-root') === null, true, '卸载后根节点移除')
  } finally {
    await page.unmount()
  }
})

test('主题视图：候选只改预览容器与 token 读数（不碰全局 / html 属性 / 存储）；「应用到 DSH」才调 bridge.select', async () => {
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    const preview = page.container.querySelector('[data-preview-design]')
    assert.equal(preview?.getAttribute('data-preview-design'), 'stone')
    assert.equal(preview?.getAttribute('data-preview-mode'), 'light')
    assert.equal(document.documentElement.hasAttribute('data-ds-design'), false, '页面不改 html[data-ds-design]')

    const bgStone = preview?.style.getPropertyValue('--bg')
    assert.ok(bgStone.length > 0, '预览容器挂上了候选 token（内联自定义属性）')
    const bgRow = page.container.querySelector('[data-token-name="--bg"]')
    assert.equal(bgRow?.getAttribute('data-token-value'), bgStone, 'token 表读数与预览容器一致')
    assert.equal(bridge.selectCalls.length, 0)

    const candidate = page.container.querySelector('[aria-label="局部试色设计"]')
    assert.ok(candidate, '局部试色 SegmentedControl')
    assert.deepEqual([...candidate.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent), ['冷雾', '纸本', '暖石墨'])
    const paperTab = [...candidate.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '纸本')
    await click(paperTab, '候选设计「纸本」')

    const previewPaper = page.container.querySelector('[data-preview-design]')
    assert.equal(previewPaper?.getAttribute('data-preview-design'), 'paper', '候选切到纸本')
    const bgPaper = previewPaper?.style.getPropertyValue('--bg')
    assert.notEqual(bgPaper, bgStone, '预览容器底色换成纸本')
    assert.equal(page.container.querySelector('[data-token-name="--bg"]')?.getAttribute('data-token-value'), bgPaper)
    assert.equal(page.container.querySelector('[data-token-design]')?.getAttribute('data-token-design'), 'paper')
    assert.equal(bridge.selectCalls.length, 0, '换候选不调用桥的 select')
    assert.equal(bridge.design, 'stone', '全局设计未变')
    assert.equal(document.documentElement.hasAttribute('data-ds-design'), false, '仍不碰 html 属性')
    assert.equal(page.container.querySelector('[data-current-design]')?.getAttribute('data-current-design'), 'stone', '当前全局外观区块仍显示 stone')

    const apply = page.container.querySelector('[data-action="apply-design"]')
    assert.equal(apply?.disabled, false)
    await click(apply, '应用到 DSH')
    assert.deepEqual(bridge.selectCalls, ['paper'], '点应用才调 bridge.select(candidate)')
    assert.equal(bridge.design, 'paper')
    assert.equal(page.container.querySelector('[data-current-design]')?.getAttribute('data-current-design'), 'paper')
    assert.equal(page.container.querySelector('[data-preview-design]')?.getAttribute('data-preview-design'), 'paper')
    assert.match(page.container.textContent ?? '', /已应用到 DSH/)
    assert.equal(document.documentElement.hasAttribute('data-ds-design'), false, '仍是桥负责写全局属性，页面不直接写')

    // 切回主题视图：应用后预览与全局一致（应用按钮禁用），预览状态保留。
    await switchView(page.container, '组件')
    await switchView(page.container, '主题')
    assert.equal(page.container.querySelector('[data-preview-design]')?.getAttribute('data-preview-design'), 'paper')
    assert.equal(page.container.querySelector('[data-action="apply-design"]')?.disabled, true, '与全局一致时禁止重复应用')
  } finally {
    await page.unmount()
  }
})

test('主题视图：桥 select 返回 false → 显示失败提示，全局不变；明暗跟随桥快照', async () => {
  const bridge = createBridge({ design: 'stone', rejectSelect: true })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    const candidate = page.container.querySelector('[aria-label="局部试色设计"]')
    const paper = [...candidate.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '纸本')
    await click(paper, '候选「纸本」')
    await click(page.container.querySelector('[data-action="apply-design"]'), '应用')
    assert.match(page.container.textContent ?? '', /应用失败/)
    assert.equal(bridge.design, 'stone', '全局仍是原设计')
    assert.equal(page.container.querySelector('[data-current-design]')?.getAttribute('data-current-design'), 'stone')

    // 明暗跟随桥：切深色 → 预览 mode 与 token 值跟着变（全局设计不动）。
    const lightBg = page.container.querySelector('[data-preview-design]')?.style.getPropertyValue('--bg')
    await act(async () => {
      bridge.setColorScheme('dark')
    })
    await settle()
    assert.equal(page.container.querySelector('[data-preview-design]')?.getAttribute('data-preview-mode'), 'dark')
    assert.notEqual(page.container.querySelector('[data-preview-design]')?.style.getPropertyValue('--bg'), lightBg)
    assert.match(page.container.querySelector('[data-status-scheme]')?.textContent ?? '', /深色/)
    assert.equal(bridge.design, 'stone')
  } finally {
    await page.unmount()
  }
})

test('组件视图：真实控件交互（尺寸/状态/设计切换）、对话框焦点与 Escape、切主题不关对话框、状态保持', async () => {
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    await switchView(page.container, '组件')
    assert.equal(page.container.querySelector('.dsg-root')?.getAttribute('data-dsg-view'), 'components')

    const demo = page.container.querySelector('[data-demo-state]')
    assert.equal(demo?.getAttribute('data-demo-state'), 'default')
    assert.equal(demo?.getAttribute('data-demo-size'), 'md')

    const sizeGroup = page.container.querySelector('[aria-label="示例尺寸"]')
    const smTab = [...sizeGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'sm')
    await click(smTab, '尺寸 sm')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-size'), 'sm')

    const stateGroup = page.container.querySelector('[aria-label="示例状态"]')
    assert.deepEqual(
      [...stateGroup.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
      ['默认', '悬停', '按下', '聚焦', '禁用', '忙碌', '错误'],
    )
    const disabledTab = [...stateGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '禁用')
    await click(disabledTab, '状态「禁用」')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-state'), 'disabled')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-size'), 'sm', '尺寸与状态互不覆盖')

    // 全局设计切换（原生 Select → 桥 select）：组件目录文案与页面状态仍在。
    const designSelect = page.container.querySelector('select[aria-label="切换全局设计"]')
    assert.ok(designSelect, '组件视图有全局设计下拉（共享 Select）')
    await selectOption(designSelect, 'paper', '切换全局设计')
    assert.deepEqual(bridge.selectCalls, ['paper'])
    assert.equal(bridge.design, 'paper')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-state'), 'disabled', '换主题后示例状态保留')

    // 契约目录：51 项、筛选（全部 / 可直接使用 / 待实现）。
    const catalogue = page.container.querySelector('[aria-label="组件契约目录"]')
    assert.ok(catalogue, '契约目录表格')
    assert.equal(catalogue.querySelectorAll('tbody tr').length, 51, '51 项契约都列出来')
    const filter = page.container.querySelector('[aria-label="契约状态筛选"]')
    const readyTab = [...filter.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '可直接使用 43')
    assert.ok(readyTab, '筛选有「可直接使用 43」')
    await click(readyTab, '筛选「可直接使用」')
    assert.equal(catalogue.querySelectorAll('tbody tr').length, 43)
    const plannedTab = [...filter.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '待实现 8')
    await click(plannedTab, '筛选「待实现」')
    assert.equal(catalogue.querySelectorAll('tbody tr').length, 8)
    const allTab = [...filter.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '全部 51')
    await click(allTab, '筛选「全部」')
    assert.equal(catalogue.querySelectorAll('tbody tr').length, 51)

    // 对话框示例：打开「编辑设计说明」→ 初始焦点在 data-modal-autofocus 控件 → Escape 关闭 → 焦点还给触发器。
    const trigger = page.container.querySelector('[data-demo-action="open-dialog"]')
    assert.ok(trigger, '按钮示例里有「打开对话框」')
    trigger.focus()
    await click(trigger, '打开对话框')
    const dialog = document.querySelector('[role="dialog"]')
    assert.ok(dialog, '对话框通过 portal 挂到 document.body')
    assert.equal(dialog.getAttribute('aria-modal'), 'true')
    assert.match(dialog.querySelector('h2')?.textContent ?? '', /编辑设计说明/)
    assert.ok(dialog.contains(document.activeElement), '打开后焦点进入对话框')
    assert.notEqual(document.activeElement?.getAttribute('data-modal-autofocus'), null, '初始焦点落在 data-modal-autofocus 的控件上')
    assert.equal(document.activeElement?.tagName, 'INPUT', '自动聚焦到输入框')

    // 打开对话框时切全局设计（页面重渲染）：对话框不关、焦点保持。
    await act(async () => {
      bridge.bridge.select('stone')
    })
    await settle()
    assert.ok(document.querySelector('[role="dialog"]'), '换主题不关对话框')
    assert.ok(document.querySelector('[role="dialog"]').contains(document.activeElement), '换主题不丢焦点')

    // Escape 只关最上层对话框，焦点还给打开前的按钮。
    await pressKey('Escape')
    assert.equal(document.querySelector('[role="dialog"]') === null, true, 'Escape 关闭对话框')
    assert.equal(document.activeElement === trigger, true, '关闭后焦点回到触发器')

    // 打开抽屉 → 过滤对话框（两层）→ Escape 先关顶层（确认框/抽屉），不一次全关。
    await click(page.container.querySelector('[data-demo-action="open-drawer"]'), '打开抽屉')
    assert.ok(document.querySelector('[role="dialog"][aria-modal="true"]'))
    await pressKey('Escape')
    assert.equal(document.querySelector('[role="dialog"]') === null, true, '抽屉 Escape 关闭')

    // 切走再切回：尺寸 / 状态 / 设计筛选保留（四个视图常驻 + 状态在组件内）。
    await switchView(page.container, '主题')
    await switchView(page.container, '组件')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-state'), 'disabled')
    assert.equal(page.container.querySelector('[data-demo-state]')?.getAttribute('data-demo-size'), 'sm')
  } finally {
    await page.unmount()
  }
})

test('桥未安装：页面仍可渲染主题视图，显示「主题桥未安装」而不是崩；组件视图仍可看契约', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: null, fetchImpl: library.fetchImpl })
  try {
    assert.ok(page.container.querySelector('.dsg-root'))
    assert.match(page.container.textContent ?? '', /主题桥未安装/)
    assert.match(page.container.querySelector('[data-status-host]')?.textContent ?? '', /未连接/)
    assert.equal(page.container.querySelector('[data-stub-selector]') === null, true)
    // 局部试色不依赖桥。
    const candidate = page.container.querySelector('[aria-label="局部试色设计"]')
    await click([...candidate.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '纸本'), '候选「纸本」')
    assert.equal(page.container.querySelector('[data-preview-design]')?.getAttribute('data-preview-design'), 'paper')
    // 应用按钮给出失败提示（桥不在）。
    await click(page.container.querySelector('[data-action="apply-design"]'), '应用')
    assert.match(page.container.textContent ?? '', /主题桥未安装或未提供切换函数/)
    await switchView(page.container, '组件')
    assert.equal(page.container.querySelectorAll('[aria-label="组件契约目录"] tbody tr').length, 51)
  } finally {
    await page.unmount()
  }
})

test('设计库视图：首次可见才拉 /list（一次），缩略图与详情按需；切走再切回不重复请求、保留筛选', async () => {
  const bridge = createBridge()
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    assert.equal(library.calls.length, 0, '库未可见时不请求')
    await switchView(page.container, '设计库')
    assert.deepEqual(library.calls.map((call) => `${call.method} ${call.path}`), ['GET /list'], '首次进入只拉列表')
    assert.deepEqual(library.calls[0].query, { offset: '0', limit: '24' })

    const cards = [...page.container.querySelectorAll('[data-view="library"] [data-gallery-item]')]
    assert.equal(cards.length, 2, '画廊两张卡片（纸本 + 我的条目）')
    assert.match(cards[0].textContent ?? '', /纸本/)
    assert.match(cards[1].textContent ?? '', /我的条目/)
    assert.equal(cards[0].getAttribute('role'), 'button', '卡片可被键盘打开')
    assert.equal(cards[0].getAttribute('tabindex'), '0')
    assert.equal(page.container.querySelectorAll('[data-gallery-shot] iframe').length, 0, '缩略图进入视口前不建 iframe')
    assert.match(page.container.querySelector('[data-list-summary]')?.textContent ?? '', /共 2 条匹配/)
    assert.equal(library.calls.some((call) => call.path === '/get' || call.path === '/preview'), false, '首屏不拉详情与预览')

    // 点第一张卡片（纸本）→ 详情弹窗 + /get?id=paper；打开即请求 /preview。
    await click(cards[0], '卡片「纸本」')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'paper')
    assert.ok(document.querySelector('[role="dialog"]'), '详情以弹窗打开（portal 到 body）')
    assert.equal(document.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'paper')
    assert.equal(document.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'reviewed')
    assert.equal(document.querySelector('[data-detail-prompt]')?.textContent, '纸本提示词：暖纸色、大圆角。')
    assert.equal(library.calls.some((call) => call.path === '/preview' && call.query.id === 'paper'), true, '打开即请求演示')

    // 点标签筛选 → /list?tag=…；切走再切回：不重复请求，筛选与选中都保留。
    await pressKey('Escape')
    assert.equal(document.querySelector('[role="dialog"]') === null, true, 'Escape 关闭详情弹窗')
    const tagChip = [...page.container.querySelectorAll('[data-tag-bar] button')].find((button) => button.textContent.startsWith('按钮'))
    assert.ok(tagChip, '标签栏有「按钮」筛选项')
    await click(tagChip, '标签「按钮」')
    const lastList = library.calls.filter((call) => call.path === '/list').at(-1)
    assert.equal(lastList.query.tag, '按钮')
    assert.equal(page.container.querySelector('[data-list-summary]')?.textContent?.includes('共 1 条匹配'), true)

    await switchView(page.container, '主题')
    await switchView(page.container, '设计库')
    assert.equal(library.calls.filter((call) => call.path === '/list').length, 2, '切回不重复拉列表')
    assert.equal(
      [...page.container.querySelectorAll('[data-tag-bar] button')].find((button) => button.textContent.startsWith('按钮'))?.getAttribute('aria-pressed'),
      'true',
    )

    // 弹窗开着时切走视图：模态关闭，不会留在隐藏视图上。
    await click(page.container.querySelector('[data-gallery-item]'), '卡片「纸本」')
    assert.ok(document.querySelector('[role="dialog"]'))
    await switchView(page.container, '主题')
    assert.equal(document.querySelector('[role="dialog"]') === null, true, '切走视图关闭详情弹窗')
  } finally {
    await page.unmount()
  }
})
