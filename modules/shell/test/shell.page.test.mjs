// modules/shell/test/shell.page.test.mjs —— 设计系统页的按需块（dist/client.DesignSystemPage.js）在 jsdom
// 里用真 React 跑真实构建产物（装配见 design-page-harness.mjs）。
// 覆盖：块只 require 宿主模块表 / 首屏主题视图（三个顶层标签、样式注入与清理、无数据请求）/
// 局部试色不改全局、应用到 DSH 才调桥 / 「组件与规范」二级目录（组件浏览 / 基础规范 / 页面检查）/
// 契约目录的检索·状态·分类·分页、选中即换示例与详情、引用折叠与 kit 缺类、待实现替代 /
// 示例真实交互（尺寸、状态、对话框焦点与 Escape、切主题不关弹窗）/ 桥未安装降级 /
// 设计库懒加载与切标签保状态。
// 前提：先跑过 dsh-harness:build（project.json 的 test 目标 dependsOn 它）。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  act,
  click,
  componentByName,
  componentItems,
  componentNavItems,
  contractField,
  createBridge,
  createFakeLibrary,
  mountPage,
  openComponentsSection,
  pickContract,
  pressKey,
  rootTabs,
  selectedComponentItem,
  selectOption,
  setInput,
  settle,
  settleFrame,
  stubMatchMedia,
  switchView,
} from './design-page-harness.mjs'
import { CONTRACT_PAGE_SIZE, CONTRACT_REF_PREVIEW } from '../src/client/design/constants.ts'
import { CONTRACTS, CONTRACT_TOTALS, KIT_GAPS } from '../src/client/design/tokens.ts'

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

test('首屏（主题视图）：根标记、三标签、样式注入与卸载、桥选择器在、没有数据请求', async () => {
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
    assert.deepEqual(tabs.map((tab) => tab.textContent), ['主题', '组件与规范', '设计库'])
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true')
    assert.equal(tabs[1].getAttribute('aria-selected'), 'false')
    for (const tab of tabs) assert.ok(tab.getAttribute('aria-controls'), '标签通过 aria-controls 指向面板')

    const panels = [...page.container.querySelectorAll('.dsg-view')]
    assert.deepEqual(panels.map((panel) => panel.getAttribute('data-dsg-panel')), ['theme', 'components', 'library'])
    assert.deepEqual(panels.map((panel) => panel.hidden), [false, true, true], '只有当前面板可见；三个顶层视图都常驻')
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
    await switchView(page.container, '组件与规范')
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

/** 进「组件与规范」顶层标签，返回该面板（默认停在组件浏览）。 */
async function openComponents(page) {
  await switchView(page.container, '组件与规范')
  const panel = page.container.querySelector('[data-dsg-panel="components"]')
  assert.ok(panel, '组件与规范面板')
  assert.equal(panel.hidden, false, '组件与规范面板可见')
  return panel
}

/** 当前契约详情里的 name（`data-component-name`）。 */
function contractName(container) {
  return container.querySelector('[data-contract-detail]')?.getAttribute('data-component-name')
}

test('组件与规范：二级目录默认组件浏览、51 项契约分页/检索/筛选、选中即换示例与详情', async () => {
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    const panel = await openComponents(page)
    assert.equal(page.container.querySelector('.dsg-root')?.getAttribute('data-dsg-view'), 'components')

    // 二级目录：三项、默认组件浏览；三个内容段常驻、只有当前段可见。
    const navItems = componentNavItems(page.container)
    assert.deepEqual(navItems.map((item) => item.textContent), ['组件浏览', '基础规范', '页面检查'])
    assert.equal(navItems[0].getAttribute('aria-current'), 'page', '默认停在组件浏览')
    const sections = [...panel.querySelectorAll('[data-components-section]')]
    assert.deepEqual(
      sections.map((section) => section.getAttribute('data-components-section')),
      ['browse', 'rules', 'usage'],
      '三段常驻（顺序 = 左目录顺序）',
    )
    assert.deepEqual(sections.map((section) => section.hidden), [false, true, true], '只有当前段可见')
    for (const section of sections) assert.ok(section.getAttribute('role'), '每段有 role')

    // 宽屏：目录直接铺在详情左侧（没有抽屉入口）；「跳到示例」在，点击后焦点进示例画布。
    assert.equal(page.container.querySelector('[data-open-catalog]'), null, '宽屏不渲染「切换组件」抽屉入口')
    const skipToDemo = page.container.querySelector('[data-skip-to-demo]')
    assert.ok(skipToDemo, '宽屏也有「跳到示例」')
    await click(skipToDemo, '跳到示例')
    assert.equal(document.activeElement, page.container.querySelector('[data-demo]'), '跳到示例把焦点交给示例画布')

    // 契约目录：默认选中第一项 button；首页 CONTRACT_PAGE_SIZE 项；总数来自生成物。
    const firstPage = Math.min(CONTRACT_PAGE_SIZE, CONTRACTS.length)
    assert.equal(componentItems(page.container).length, firstPage, '首页条数 = 每页条数')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(CONTRACTS.length),
      '目录总数 = 51 项契约',
    )
    assert.equal(selectedComponentItem(page.container)?.getAttribute('data-component-name'), CONTRACTS[0].name, '默认选中第一项')
    assert.equal(contractName(page.container), CONTRACTS[0].name, '详情与选中项一致')
    const pagination = page.container.querySelector('[data-component-pagination] nav[aria-label="组件目录分页"]')
    assert.ok(pagination, '目录分页条')
    assert.equal(pagination.querySelector('[aria-current="page"]')?.textContent, '1')
    assert.equal(
      pagination.querySelectorAll('button[aria-label^="第 "]').length,
      Math.ceil(CONTRACTS.length / CONTRACT_PAGE_SIZE),
      '页数 = ceil(51 / 每页条数)',
    )

    // 翻页：换一批条目、页码跟着走，且不会跑出总数。
    const firstPageNames = componentItems(page.container).map((item) => item.getAttribute('data-component-name'))
    await click(pagination.querySelector('button[aria-label="下一页"]'), '目录下一页')
    assert.equal(page.container.querySelector('[data-component-pagination] [aria-current="page"]')?.textContent, '2')
    const secondPageNames = componentItems(page.container).map((item) => item.getAttribute('data-component-name'))
    assert.deepEqual(
      secondPageNames,
      CONTRACTS.slice(CONTRACT_PAGE_SIZE, CONTRACT_PAGE_SIZE * 2).map((contract) => contract.name),
      '第二页是接下来的 10 项',
    )
    assert.equal(secondPageNames.some((name) => firstPageNames.includes(name)), false, '两页不重复')
    await click(page.container.querySelector('[data-component-pagination] button[aria-label="上一页"]'), '目录上一页')
    assert.equal(
      page.container.querySelector('[data-component-pagination] [aria-current="page"]')?.textContent,
      '1',
    )

    // 检索：中文名、英文名、导出名都能命中同一个契约；清空后回到全量。
    const search = page.container.querySelector('input[aria-label="搜索组件"]')
    assert.ok(search, '组件检索框')
    for (const keyword of ['对话框', 'dialog', 'Dialog']) {
      await setInput(search, keyword, '组件检索')
      const hits = componentItems(page.container)
      assert.equal(hits.length, 1, `检索「${keyword}」只命中一项`)
      assert.equal(hits[0].getAttribute('data-component-name'), 'dialog', `检索「${keyword}」命中 dialog`)
      assert.equal(
        page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
        '1',
        '计数跟着检索变',
      )
    }
    await setInput(search, '', '组件检索')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(CONTRACTS.length),
      '清空检索恢复全量',
    )

    // 状态筛选：文案带数字，切到「可直接使用 / 待实现」时总数与行数跟着变。
    const statusFilter = page.container.querySelector('[aria-label="契约状态筛选"]')
    const statusTabs = [...statusFilter.querySelectorAll('[role="tab"]')]
    assert.deepEqual(
      statusTabs.map((tab) => tab.textContent),
      [
        `全部 ${String(CONTRACT_TOTALS.total)}`,
        `可直接使用 ${String(CONTRACT_TOTALS.ready)}`,
        `待实现 ${String(CONTRACT_TOTALS.planned)}`,
      ],
      '状态筛选项与数字来自生成物',
    )
    await click(statusTabs[1], '筛选「可直接使用」')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(CONTRACT_TOTALS.ready),
    )
    assert.ok(
      componentItems(page.container).every((item) => item.querySelector('[aria-label="待实现"]') === null),
      '可直接使用里没有待实现项',
    )
    await click(statusTabs[2], '筛选「待实现」')
    const plannedItems = componentItems(page.container)
    assert.equal(plannedItems.length, CONTRACT_TOTALS.planned, '待实现不足一页，全部列出')
    assert.ok(plannedItems.every((item) => item.querySelector('[aria-label="待实现"]') !== null), '待实现项有标记')
    await click(statusTabs[0], '筛选「全部」')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(CONTRACTS.length),
    )

    // 分类筛选：切到「布局」只剩布局类契约。
    const layoutCount = CONTRACTS.filter((contract) => contract.tier === 'layout').length
    const tierSelect = page.container.querySelector('select[aria-label="契约分类筛选"]')
    assert.ok(tierSelect, '分类筛选下拉')
    await selectOption(tierSelect, 'layout', '契约分类筛选')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(layoutCount),
      '布局类契约数来自生成物',
    )
    assert.ok(
      componentItems(page.container).every((item) => item.getAttribute('data-component-name') !== 'dialog'),
      '布局筛选里没有 dialog',
    )
    await selectOption(tierSelect, 'all', '契约分类筛选')

    // 选另一个契约：详情与示例一起换（选中态跟着走）。
    await pickContract(page.container, 'dialog')
    assert.equal(contractName(page.container), 'dialog')
    assert.equal(selectedComponentItem(page.container)?.getAttribute('data-component-name'), 'dialog', '选中态跟着切')
    assert.match(page.container.querySelector('[data-contract-detail]')?.textContent ?? '', /对话框/)
    assert.equal(library.calls.length, 0, '组件与规范不请求资料库')
  } finally {
    await page.unmount()
  }
})

test('组件与规范：契约详情字段/引用折叠/kit 缺类/待实现替代，示例真实交互与切主题不关弹窗', async () => {
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    await openComponents(page)

    // 详情字段：10 个 data-contract-field 都在，值与生成物一致（以 dialog 为例）。
    const dialogContract = CONTRACTS.find((contract) => contract.name === 'dialog')
    assert.ok(dialogContract, '生成物里有 dialog 契约')
    await pickContract(page.container, 'dialog')
    for (const field of ['name', 'export', 'status', 'desc', 'class', 'a11y', 'variants', 'sizes', 'states', 'refs', 'alternatives']) {
      assert.ok(contractField(page.container, field), `详情缺字段 ${field}`)
    }
    assert.equal(contractField(page.container, 'class')?.textContent?.trim(), `.${dialogContract.class}`)
    assert.equal(contractField(page.container, 'a11y')?.textContent?.trim(), dialogContract.a11y)
    assert.match(contractField(page.container, 'export')?.textContent ?? '', /Dialog/)

    // 引用折叠：默认只露前 CONTRACT_REF_PREVIEW 条，点「查看全部」在弹窗里看全量。
    const refs = [...contractField(page.container, 'refs').querySelectorAll('[data-contract-ref]')]
    assert.equal(refs.length, Math.min(CONTRACT_REF_PREVIEW, dialogContract.refs.length), '默认只渲染前几条引用')
    assert.ok(refs.every((ref) => /:\d+$/.test(ref.textContent ?? '')), '引用带 file:line')
    const expand = contractField(page.container, 'refs').querySelector('[data-refs-expand]')
    assert.ok(expand, '引用超过折叠条数时有「查看全部」')
    assert.equal(expand.getAttribute('aria-expanded'), 'false')
    await click(expand, '查看全部引用')
    const dialog = document.querySelector('[data-refs-dialog]')
    assert.ok(dialog, '引用弹窗')
    assert.equal(dialog.querySelectorAll('.dsg-refs-item').length, dialogContract.refs.length, '弹窗列出全部引用')
    assert.ok(dialog.closest('[role="dialog"]'), '引用弹窗是对话框（portal 到 body）')
    await pressKey('Escape')
    assert.equal(document.querySelector('[data-refs-dialog]'), null, 'Escape 关闭引用弹窗')

    // kit 缺类：生成物里的每一条缺口都在对应契约详情里标出来（契约 → .类）。
    assert.equal(KIT_GAPS.length > 0, true, '生成物里有 kit 缺类')
    for (const gap of KIT_GAPS) {
      await pickContract(page.container, gap.contract)
      const gapMark = page.container.querySelector('[data-contract-detail] [data-kit-gap]')
      assert.ok(gapMark, `kit 缺类 ${gap.contract} 应在详情里标出`)
      assert.match(
        gapMark.textContent ?? '',
        new RegExp(`${gap.contract} → \\.${gap.class.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        `缺类标记写清 ${gap.contract} → .${gap.class}`,
      )
    }
    await pickContract(page.container, 'dialog')
    assert.equal(
      page.container.querySelector('[data-contract-detail] [data-kit-gap]'),
      null,
      'kit 类齐全的契约不显示缺类标记',
    )

    // 待实现契约：示例区说明待实现并给可点的替代项。
    await pickContract(page.container, 'slider')
    assert.ok(page.container.querySelector('[data-demo] [data-demo-unavailable]'), '待实现契约显示待实现说明')
    const alternatives = [...page.container.querySelectorAll('[data-demo-alternative]')]
    assert.ok(alternatives.length > 0, '待实现契约给出替代项')
    const target = alternatives[0].getAttribute('data-demo-alternative')
    await click(alternatives[0], '替代项')
    assert.equal(contractName(page.container), target, '点替代项跳到对应契约')

    // 示例：尺寸 / 状态 / 全局设计三个控件改变示例；对话框真实交互（焦点、Escape、切主题不关）。
    const demoRoot = () => page.container.querySelector('[data-demo]')
    assert.equal(demoRoot()?.getAttribute('data-demo-size'), 'md')
    assert.equal(demoRoot()?.getAttribute('data-demo-state'), 'default')
    const sizeGroup = page.container.querySelector('[aria-label="示例尺寸"]')
    await click([...sizeGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'sm'), '尺寸 sm')
    assert.equal(demoRoot()?.getAttribute('data-demo-size'), 'sm')
    const stateGroup = page.container.querySelector('[aria-label="示例状态"]')
    assert.deepEqual(
      [...stateGroup.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
      ['默认', '悬停', '按下', '聚焦', '禁用', '忙碌', '错误'],
    )
    await click([...stateGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '禁用'), '状态「禁用」')
    assert.equal(demoRoot()?.getAttribute('data-demo-state'), 'disabled')
    assert.equal(demoRoot()?.getAttribute('data-demo-size'), 'sm', '尺寸与状态互不覆盖')

    const designSelect = page.container.querySelector('select[aria-label="切换全局设计"]')
    assert.ok(designSelect, '全局设计下拉')
    await selectOption(designSelect, 'paper', '切换全局设计')
    assert.deepEqual(bridge.selectCalls, ['paper'])
    assert.equal(bridge.design, 'paper')
    assert.equal(demoRoot()?.getAttribute('data-demo-state'), 'disabled', '换主题后示例状态保留')

    // 禁用态走真实 props（按钮 disabled），先切回默认再验证对话框交互。
    await click([...stateGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === '默认'), '状态「默认」')
    assert.equal(demoRoot()?.getAttribute('data-demo-state'), 'default')

    // 对话框示例：选中 dialog → 打开 → 焦点进入 → 切主题不关 → Escape 还焦点。
    await pickContract(page.container, 'dialog')
    const trigger = page.container.querySelector('[data-demo-action="open-dialog"]')
    assert.ok(trigger, 'dialog 契约的示例里有「打开对话框」')
    trigger.focus()
    await click(trigger, '打开对话框')
    const modal = document.querySelector('[role="dialog"]')
    assert.ok(modal, '对话框 portal 到 body')
    assert.match(modal.querySelector('h2')?.textContent ?? '', /编辑设计说明/)
    assert.ok(modal.contains(document.activeElement), '打开后焦点进入对话框')
    assert.equal(document.activeElement?.getAttribute('data-modal-autofocus'), '', '初始焦点落在 data-modal-autofocus 控件')
    await act(async () => {
      bridge.bridge.select('stone')
    })
    await settle()
    assert.ok(document.querySelector('[role="dialog"]'), '换主题不关对话框')
    assert.ok(document.querySelector('[role="dialog"]')?.contains(document.activeElement), '换主题不丢焦点')
    await pressKey('Escape')
    assert.equal(document.querySelector('[role="dialog"]'), null, 'Escape 关闭对话框')
    assert.equal(document.activeElement === trigger, true, '关闭后焦点回到触发器')

    // 抽屉示例在 drawer 契约里。
    await pickContract(page.container, 'drawer')
    const drawerTrigger = page.container.querySelector('[data-demo-action="open-drawer"]')
    assert.ok(drawerTrigger, 'drawer 契约有打开抽屉')
    await click(drawerTrigger, '打开抽屉')
    assert.ok(document.querySelector('[role="dialog"][aria-modal="true"]'), '抽屉打开')
    await pressKey('Escape')
    assert.equal(document.querySelector('[role="dialog"]'), null, '抽屉 Escape 关闭')
  } finally {
    await page.unmount()
  }
})

test('组件与规范：二级目录与顶层视图切走再切回，检索/筛选/选中/示例状态都保留', async () => {
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    await openComponents(page)
    const search = page.container.querySelector('input[aria-label="搜索组件"]')
    await setInput(search, 'dialog', '组件检索')
    await click(componentByName(page.container, 'dialog'), '契约 dialog')
    const sizeGroup = page.container.querySelector('[aria-label="示例尺寸"]')
    await click([...sizeGroup.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'sm'), '尺寸 sm')

    // 切到基础规范再切回组件浏览：检索词、选中项、示例尺寸都在。
    await openComponentsSection(page.container, 'rules')
    assert.equal(page.container.querySelector('[data-components-section="rules"]')?.hidden, false)
    await openComponentsSection(page.container, 'browse')
    assert.equal(page.container.querySelector('input[aria-label="搜索组件"]')?.value, 'dialog', '检索词保留')
    assert.equal(contractName(page.container), 'dialog', '选中契约保留')
    assert.equal(componentItems(page.container).length, 1, '筛选结果保留')
    assert.equal(page.container.querySelector('[data-demo]')?.getAttribute('data-demo-size'), 'sm', '示例尺寸保留')

    // 切顶层视图再切回：状态仍在（三个顶层视图常驻）。
    await switchView(page.container, '主题')
    await openComponents(page)
    assert.equal(page.container.querySelector('input[aria-label="搜索组件"]')?.value, 'dialog')
    assert.equal(contractName(page.container), 'dialog')
    assert.equal(page.container.querySelector('[data-demo]')?.getAttribute('data-demo-size'), 'sm')

    // 二级目录切走后仍停在原来那段（组件浏览）。
    await openComponentsSection(page.container, 'usage')
    await switchView(page.container, '设计库')
    await openComponents(page)
    assert.equal(
      page.container.querySelector('[data-components-section="usage"]')?.hidden,
      false,
      '切回时仍停在页面检查段',
    )
  } finally {
    await page.unmount()
  }
})

test('组件与规范（窄屏 ≤860）：目录进抽屉、选中后抽屉关且焦点落到标题、重开保留检索与页码；跳到示例把焦点交给示例画布', async () => {
  stubMatchMedia({ '(max-width: 860px)': true, '(min-width: 1101px)': false })
  const bridge = createBridge({ design: 'stone' })
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: bridge.bridge, fetchImpl: library.fetchImpl })
  try {
    await openComponents(page)
    // 窄屏：目录不铺在页面上，只有「切换组件」能打开它；分页换成紧凑形态。
    assert.equal(page.container.querySelector('[data-component-catalog]'), null, '窄屏目录不直接铺在页面上')
    const openCatalog = page.container.querySelector('[data-open-catalog]')
    assert.ok(openCatalog, '窄屏有「切换组件」入口')
    assert.equal(openCatalog.getAttribute('aria-haspopup'), 'dialog')

    // 「跳到示例」是组件浏览里第一个可聚焦控件（键盘不用先穿过目录与分页）。
    const skip = page.container.querySelector('[data-skip-to-demo]')
    assert.ok(skip, '有「跳到示例」')
    assert.equal(componentNavItems(page.container).length, 3, '二级目录仍是三项')
    const firstFocusable = page.container.querySelector(
      '[data-components-section="browse"] button, [data-components-section="browse"] input, [data-components-section="browse"] select',
    )
    assert.equal(firstFocusable, skip, '组件浏览里第一个可聚焦控件是「跳到示例」')
    await click(skip, '跳到示例')
    const demoStage = page.container.querySelector('[data-demo]')
    assert.equal(document.activeElement, demoStage, '跳转后焦点在示例画布')
    assert.equal(demoStage.getAttribute('tabindex'), '-1', '示例画布可编程聚焦但不进 Tab 序列')
    assert.equal(demoStage.getAttribute('role'), 'group')
    assert.equal(demoStage.getAttribute('aria-label'), '组件示例')

    // 打开抽屉：目录带 data-in-drawer，搜索 / 筛选 / 紧凑分页都在；不再有数字页码。
    await click(openCatalog, '切换组件')
    const drawer = document.querySelector('.ds-drawer')
    assert.ok(drawer, '目录在共享 Drawer 里打开')
    const catalog = drawer.querySelector('[data-component-catalog][data-in-drawer]')
    assert.ok(catalog, '抽屉里的目录带 data-in-drawer')
    assert.ok(catalog.querySelector('[data-pager-compact]'), '窄屏用紧凑分页')
    assert.equal(catalog.querySelector('nav[aria-label="组件目录分页"]'), null, '窄屏不渲染数字页码')
    assert.ok(catalog.querySelector('[data-component-filter]'), '状态筛选仍在')
    assert.ok(catalog.querySelector('select[aria-label="契约分类筛选"]'), '分类筛选仍在')

    // 检索并选中一项：抽屉自动关闭，详情 / 示例换成它，焦点交给组件标题。
    const search = catalog.querySelector('input[aria-label="搜索组件"]')
    await setInput(search, 'dialog', '组件检索')
    assert.equal(catalog.querySelector('[data-component-count]')?.getAttribute('data-component-count'), '1')
    await click(catalog.querySelector('[data-component-item][data-component-name="dialog"]'), '契约 dialog')
    await settleFrame()
    assert.equal(document.querySelector('.ds-drawer'), null, '选中后抽屉自动关闭')
    assert.equal(contractName(page.container), 'dialog', '详情换成选中的契约')
    const title = page.container.querySelector('h2[data-contract-field="name"]')
    assert.ok(title, '详情里有组件标题')
    assert.equal(title.getAttribute('tabindex'), '-1')
    assert.equal(document.activeElement, title, '焦点落到新组件标题（不是回到抽屉入口）')

    // 重新打开抽屉：检索词与页码都由父级持有，不因抽屉卸载而丢。
    await click(page.container.querySelector('[data-open-catalog]'), '切换组件')
    const reopened = document.querySelector('.ds-drawer [data-component-catalog]')
    assert.ok(reopened, '重新打开抽屉')
    assert.equal(reopened.querySelector('input[aria-label="搜索组件"]')?.value, 'dialog', '检索词保留')
    await setInput(reopened.querySelector('input[aria-label="搜索组件"]'), '', '组件检索')
    // 清空检索后目录会跳回「当前选中契约」所在页（上方 effect），所以这里按它算期望页码。
    const dialogPage = Math.floor(CONTRACTS.findIndex((contract) => contract.name === 'dialog') / CONTRACT_PAGE_SIZE) + 1
    const totalPages = Math.ceil(CONTRACTS.length / CONTRACT_PAGE_SIZE)
    assert.equal(reopened.querySelectorAll('[data-component-item]').length, CONTRACT_PAGE_SIZE, '清空检索后仍是一页 10 项')
    assert.match(
      reopened.querySelector('[data-pager-compact]')?.textContent ?? '',
      new RegExp(`第 ${String(dialogPage)} / ${String(totalPages)} 页`),
      '清空检索后跳回选中契约所在页',
    )
    await click(reopened.querySelector('[data-pager-compact] button[aria-label="下一页"]'), '下一页')
    assert.match(
      reopened.querySelector('[data-pager-compact]')?.textContent ?? '',
      new RegExp(`第 ${String(dialogPage + 1)} / ${String(totalPages)} 页`),
      '紧凑分页能翻页',
    )
    await pressKey('Escape')
    assert.equal(document.querySelector('.ds-drawer'), null, 'Escape 关闭抽屉')
    await click(page.container.querySelector('[data-open-catalog]'), '切换组件')
    const third = document.querySelector('.ds-drawer [data-component-catalog]')
    assert.match(
      third.querySelector('[data-pager-compact]')?.textContent ?? '',
      new RegExp(`第 ${String(dialogPage + 1)} / ${String(totalPages)} 页`),
      '重开抽屉页码保留',
    )
    assert.equal(third.querySelectorAll('[data-component-item]').length, 10, '重开抽屉仍是 10 项')
    assert.equal(library.calls.length, 0, '组件与规范不请求资料库')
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
    await switchView(page.container, '组件与规范')
    assert.equal(
      page.container.querySelector('[data-component-count]')?.getAttribute('data-component-count'),
      String(CONTRACTS.length),
      '桥不在也能浏览 51 项契约目录',
    )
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
