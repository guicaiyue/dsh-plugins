// modules/shell/test/shell.library.test.mjs —— 设计系统页「设计库」与「组件与规范」两个二级页的行为测试
// （jsdom + 真 React + 真实构建产物；装配与资料库路由替身见 design-page-harness.mjs）。
// 覆盖：画廊缩略图懒加载（进入视口才 /preview、并发闸/缓存、离开视口卸载 iframe、未审只展示源码）、
// 详情弹窗左右分栏（打开即加载演示、相关设计在弹窗内切换、CSP 最先 + 角色 token 注入）、
// 检索/标签/清空筛选、401/503 与重试、新建/编辑（409 冲突重试与放弃）/删除（二次确认）/
// 撤销（同 id 恢复）、使用指南按需读取、基础规范的规则检索/分级/折叠、页面检查的逐页统计/
// 问题筛选/分页/file:line 详情与快照新鲜度。
import assert from 'node:assert/strict'
import test from 'node:test'

import { USAGE } from '../src/client/generated/usage.ts'
import { MAINTAIN_FLOW, ROLE_TOKENS, SCALE_GROUPS, SPEC_PATTERNS, SPEC_RULES } from '../src/client/design/tokens.ts'
import {
  MINE_DEMO_HTML,
  PREVIEW_CSP,
  click,
  createBridge,
  createFakeLibrary,
  intersect,
  mountPage,
  openComponentsSection,
  pressKey,
  setInput,
  switchView,
} from './design-page-harness.mjs'

const LIBRARY = '[data-view="library"]'

function dialogs() {
  return [...document.querySelectorAll('[role="dialog"]')]
}

function detailDialog() {
  return document.querySelector('.dsg-detail-dialog')
}

function formDialog() {
  return document.querySelector('[data-design-form]')?.closest('[role="dialog"]') ?? null
}

function confirmDialog() {
  return dialogs().find((dialog) => (dialog.textContent ?? '').includes('我确认删除这条设计')) ?? null
}

function dialogButton(root, label) {
  assert.ok(root, '找不到对话框')
  const found = [...root.querySelectorAll('button')].find((button) => button.textContent === label)
  assert.ok(found, `对话框里找不到按钮「${label}」`)
  return found
}

function cards(page) {
  return [...page.container.querySelectorAll(`${LIBRARY} [data-gallery-item]`)]
}

async function openLibrary(page) {
  await switchView(page.container, '设计库')
  const found = cards(page)
  assert.ok(found.length >= 1, '设计库画廊应有卡片')
  return found
}

test('设计库：画廊缩略图懒加载（进视口才 /preview、离开卸载、未审只展示源码、缓存命中不重复请求）', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const found = await openLibrary(page)
    assert.equal(found.length, 2)
    assert.equal(library.calls.some((call) => call.path === '/preview'), false, '进入视口前不请求 /preview')
    assert.equal(found[0].querySelectorAll('iframe').length, 0, '进入视口前不建 iframe')

    // 第一张（纸本，已审）进入视口 → 请求 /preview → 缩略图 iframe。
    await intersect(found[0].querySelector('[data-gallery-shot]'))
    assert.equal(library.calls.at(-1).path, '/preview')
    assert.equal(library.calls.at(-1).query.id, 'paper')
    const thumb = found[0].querySelector('iframe[data-preview-frame="thumb"]')
    assert.ok(thumb, '已审缩略图渲染沙箱 iframe')
    assert.equal(thumb.getAttribute('sandbox'), 'allow-scripts', 'sandbox 恒为 allow-scripts')
    assert.equal(thumb.getAttribute('data-preview-sandbox'), 'allow-scripts')
    assert.equal(thumb.hasAttribute('allow-same-origin'), false, '绝不给 allow-same-origin')
    assert.equal(thumb.getAttribute('referrerpolicy'), 'no-referrer')
    assert.equal(thumb.getAttribute('tabindex'), '-1', '缩略图不可 Tab 聚焦')
    assert.equal(thumb.getAttribute('aria-hidden'), 'true', '缩略图对辅助技术隐藏')
    const thumbSrc = thumb.getAttribute('srcdoc') ?? ''
    assert.ok(thumbSrc.includes('<title>纸本示例</title>'), 'srcdoc 保留宿主返回的示例 HTML')
    assert.ok(thumbSrc.indexOf('Content-Security-Policy') < thumbSrc.indexOf('<title>'), 'CSP meta 在 head 里排在标题/样式之前')
    assert.ok(thumbSrc.includes(`content="${PREVIEW_CSP.replace(/"/g, '&quot;')}"`) || thumbSrc.includes(PREVIEW_CSP), '使用宿主响应的 csp')
    assert.match(thumbSrc, /html:root\{--ui-bg:/, '注入当前设计的显示层变量')
    assert.equal(thumbSrc.includes('allow-same-origin'), false, 'srcdoc 里不出现 allow-same-origin')

    // 第二张（我的条目，未审）进入视口 → /preview，但只展示源码、不建 iframe。
    await intersect(found[1].querySelector('[data-gallery-shot]'))
    assert.equal(library.calls.at(-1).path, '/preview')
    assert.equal(library.calls.at(-1).query.id, 'mine')
    assert.equal(found[1].querySelector('iframe'), null, '未审内容绝不建 iframe')
    assert.equal(found[1].querySelector('[data-thumb-source]')?.textContent, MINE_DEMO_HTML, '未审缩略图只展示源码')
    assert.equal(found[1].querySelector('[data-thumb-source]')?.textContent?.includes('srcdoc'), false)

    // 离开视口 → 卸载 iframe（避免几十个动画演示同时跑）。
    await intersect(found[0].querySelector('[data-gallery-shot]'), false)
    assert.equal(found[0].querySelector('iframe'), null, '离开视口卸载缩略图 iframe')

    // 重新进入视口：缓存命中（id@revision），不再请求 /preview。
    const previewCalls = library.calls.filter((call) => call.path === '/preview').length
    await intersect(found[0].querySelector('[data-gallery-shot]'))
    assert.equal(library.calls.filter((call) => call.path === '/preview').length, previewCalls, '缓存命中不重复请求')
    assert.ok(found[0].querySelector('iframe[data-preview-frame="thumb"]'), '回到视口恢复缩略图')
  } finally {
    await page.unmount()
  }
})

test('设计库：点卡片打开详情弹窗（左右分栏、打开即加载演示、相关设计在弹窗内切换、Escape 关闭还焦点）', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const found = await openLibrary(page)
    found[0].focus()
    await click(found[0], '卡片「纸本」')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'paper')
    const dialog = detailDialog()
    assert.ok(dialog, '详情以弹窗打开（portal 到 body）')
    assert.equal(document.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'paper')
    assert.equal(document.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'reviewed')
    assert.equal(document.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '0')
    assert.equal(document.querySelector('[data-detail-prompt]')?.textContent, '纸本提示词：暖纸色、大圆角。')
    assert.match(dialog.textContent ?? '', /暖纸色、大圆角/, '摘要')
    assert.match(dialog.textContent ?? '', /适合内容型页面/, '适用场景')
    assert.match(dialog.querySelector('[data-related]')?.textContent ?? '', /stone（未解析）/)

    // 打开即请求 /preview 并加载演示（不用先点「预览沙箱」）；弹窗左侧是沙箱 iframe。
    assert.equal(library.calls.some((call) => call.path === '/preview' && call.query.id === 'paper'), true)
    const frame = dialog.querySelector('iframe[data-preview-frame="sandbox"]')
    assert.ok(frame, '详情左侧渲染大尺寸沙箱演示')
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts')
    assert.equal(frame.hasAttribute('allow-same-origin'), false)
    assert.equal(frame.getAttribute('data-preview-id'), 'paper')
    const srcdoc = frame.getAttribute('srcdoc') ?? ''
    assert.ok(srcdoc.includes('<title>纸本示例</title>'))
    assert.ok(srcdoc.indexOf('Content-Security-Policy') < srcdoc.indexOf('<title>'))
    assert.match(srcdoc, /html:root\{--ui-bg:/)
    assert.equal(dialog.querySelector('.dsg-detail-right')?.getAttribute('aria-label'), '设计信息')
    // 左侧演示按固定设计视口（480×360）渲染再等比缩放到左栏；关闭按钮固定在弹窗右上角。
    assert.ok(dialog.querySelector('.dsg-detail-fitbox .dsg-detail-viewport iframe[data-preview-frame="sandbox"]'), '演示在缩放容器里')
    assert.equal(dialog.querySelector('.dsg-detail-split')?.style.getPropertyValue('--dsg-preview-w'), '480px')
    assert.equal(dialog.querySelector('.dsg-detail-split')?.style.getPropertyValue('--dsg-preview-h'), '360px')
    assert.equal(dialog.querySelector('.dsg-detail-right [data-action="close-detail"]') === null, true, '关闭按钮不在右栏（窄屏会夹在演示和名称之间）')
    assert.ok(dialog.querySelector('.dsg-detail-close [data-action="close-detail"]'), '关闭按钮固定在弹窗右上角')
    assert.equal(page.container.querySelector('.dsg-gallery-root')?.style.getPropertyValue('--dsg-preview-h'), '360px', '缩略图与详情共用 480×360 设计视口')

    // 关闭：Escape 关弹窗，焦点回到打开它的卡片。
    await pressKey('Escape')
    assert.equal(detailDialog() === null, true, 'Escape 关闭详情弹窗')
    assert.equal(document.activeElement === found[0], true, '关闭后焦点回到卡片')

    // 未审条目：弹窗右侧是详情，左侧只读源码、不建 iframe。
    await click(found[1], '卡片「我的条目」')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'mine')
    const mineDialog = detailDialog()
    assert.ok(mineDialog)
    assert.equal(document.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'mine')
    assert.equal(document.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'unreviewed')
    assert.equal(document.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '2')
    assert.equal(document.querySelector('[data-detail-field="summary"]')?.textContent, '个人条目摘要')
    assert.match(mineDialog.querySelector('[data-related]')?.textContent ?? '', /纸本（paper）/, '相关条目解析成可点标签')
    assert.match(mineDialog.querySelector('[data-inferred-contracts]')?.textContent ?? '', /dialog/, '按标签「弹窗」推断出 dialog')
    assert.match(mineDialog.querySelector('[data-inferred-contracts]')?.textContent ?? '', /command-palette（待实现）/, '待实现契约单独标出')
    assert.equal(mineDialog.querySelector('iframe') === null, true, '未审示例绝不建 iframe')
    assert.equal(mineDialog.querySelector('[data-preview-source]')?.textContent, MINE_DEMO_HTML, '源码原文展示')
    assert.match(mineDialog.textContent ?? '', /未审示例不执行脚本/)

    // 点相关设计「纸本（paper）」→ 在同一个弹窗内切换详情（不叠第二个弹窗）。
    const relatedChip = [...mineDialog.querySelectorAll('[data-related] button')].find((button) =>
      (button.textContent ?? '').includes('纸本'),
    )
    assert.ok(relatedChip, '相关条目是可点的 Chip')
    await click(relatedChip, '相关条目「纸本」')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'paper')
    assert.equal(dialogs().length, 1, '相关跳转不叠第二个弹窗')
    assert.equal(document.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'paper')
    assert.equal(document.querySelector('[data-preview-source]') === null, true, '换条目后源码视图复位')
    assert.ok(detailDialog()?.querySelector('iframe[data-preview-frame="sandbox"]'), '换条目后演示仍在弹窗左侧')
  } finally {
    await page.unmount()
  }
})

test('设计库：检索、标签筛选、空结果清空；点标签跳筛选；不点卡片不发 /preview', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    await openLibrary(page)
    const query = page.container.querySelector('[data-field="search-query"]')
    assert.ok(query, '有检索输入框')
    await setInput(query, '弹窗', '检索关键字')
    await click(page.container.querySelector('[data-action="search"]'), '搜索')
    const searched = library.calls.at(-1)
    assert.equal(searched.path, '/list')
    assert.equal(searched.query.q, '弹窗')
    assert.equal(searched.query.offset, '0')
    assert.equal(cards(page).length, 1, '关键字「弹窗」只匹配我的条目')
    assert.match(page.container.querySelector('[data-list-summary]')?.textContent ?? '', /共 1 条匹配/)
    assert.match(page.container.querySelector('[data-list-summary]')?.textContent ?? '', /关键字/)

    // 标签筛选：当前 q=弹窗，点标签「弹窗 1」→ q 与 tag 一起带上；再点同一标签 → 取消 tag。
    const tagButton = [...page.container.querySelectorAll('[data-tag-bar] button')].find((button) =>
      (button.textContent ?? '').startsWith('弹窗'),
    )
    assert.ok(tagButton, '标签栏有「弹窗」计数')
    await click(tagButton, '标签「弹窗」')
    assert.equal(library.calls.at(-1).query.tag, '弹窗')
    assert.equal(library.calls.at(-1).query.q, '弹窗')
    assert.equal(
      [...page.container.querySelectorAll('[data-tag-bar] button')].find((button) => (button.textContent ?? '').startsWith('弹窗'))?.getAttribute('aria-pressed'),
      'true',
    )
    await click(
      [...page.container.querySelectorAll('[data-tag-bar] button')].find((button) => (button.textContent ?? '').startsWith('弹窗')),
      '标签「弹窗」（取消）',
    )
    assert.equal(library.calls.at(-1).query.tag, undefined, '再点一次取消标签筛选')

    // 空结果：EmptyState + 「清空筛选」→ 清空 q 与 tag 并重新拉列表。
    await setInput(page.container.querySelector('[data-field="search-query"]'), '绝不存在的关键字', '检索关键字')
    await click(page.container.querySelector('[data-action="search"]'), '搜索')
    assert.equal(cards(page).length, 0)
    assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /没有匹配的设计/)
    await click(page.container.querySelector('[data-action="clear-filters"]'), '清空筛选')
    const cleared = library.calls.at(-1)
    assert.equal(cleared.path, '/list')
    assert.equal(cleared.query.q, undefined)
    assert.equal(cleared.query.tag, undefined)
    assert.equal(cards(page).length, 2)
    assert.equal(library.calls.some((call) => call.path === '/preview'), false, '不点卡片 / 不进视口不发 /preview')
  } finally {
    await page.unmount()
  }
})

test('设计库：401 未授权不给重试；列表 503 可重试；演示失败有重试且不残留 iframe；删除预备失败则不弹确认、不删数据', async () => {
  // 401：一开始就未授权，进入设计库 → 列表错误（未授权，不给重试按钮）。
  {
    const library = createFakeLibrary({ deny: true })
    const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
    try {
      await switchView(page.container, '设计库')
      const alert = page.container.querySelector('[data-list-error]')
      assert.ok(alert, '显示列表错误')
      assert.match(alert.textContent ?? '', /未授权/)
      assert.match(alert.textContent ?? '', /登录凭据/, '把 401 翻成人能看懂的提示')
      assert.equal(page.container.querySelector('[data-action="retry-list"]') === null, true, '未授权一把不提供重试')
      assert.equal(page.container.querySelector('iframe') === null, true)
    } finally {
      await page.unmount()
    }
  }
  // 503：列表失败 → 重试恢复；演示失败 → 弹窗里错误态 + 重试，且不残留 iframe。
  {
    const library = createFakeLibrary({ unavailable: true })
    const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
    try {
      await switchView(page.container, '设计库')
      assert.match(page.container.querySelector('[data-list-error]')?.textContent ?? '', /authentication unavailable/)
      assert.ok(page.container.querySelector('[data-action="retry-list"]'), '503 列表失败可重试')
      library.setUnavailable(false)
      await click(page.container.querySelector('[data-action="retry-list"]'), '重试列表')
      assert.equal(page.container.querySelector('[data-list-error]') === null, true, '重试成功后错误态消失')
      assert.equal(cards(page).length, 2)

      // 演示失败：/get 正常、/preview 503 → 弹窗左侧「演示读取失败」+ 重试，无 iframe。
      library.setPreviewUnavailable(true)
      await click(cards(page)[0], '卡片「纸本」')
      const dialog = detailDialog()
      assert.ok(dialog, '详情弹窗仍打开')
      assert.match(dialog.textContent ?? '', /演示读取失败/)
      assert.match(dialog.textContent ?? '', /preview unavailable/)
      assert.equal(dialog.querySelector('iframe[data-preview-frame="sandbox"]') === null, true, '失败后不残留 iframe')
      assert.ok(dialog.querySelector('[data-action="retry-preview"]'), '演示失败可重试')

      library.setPreviewUnavailable(false)
      await click(dialog.querySelector('[data-action="retry-preview"]'), '重试演示')
      assert.ok(detailDialog()?.querySelector('iframe[data-preview-frame="sandbox"]'), '重试成功恢复沙箱 iframe')
      assert.equal(detailDialog()?.querySelectorAll('iframe').length, 1, '弹窗里只有 1 个演示 iframe')

      // 删除预备失败：演示读取失败时点删除 → 不弹确认框、不删数据。
      await pressKey('Escape')
      library.setPreviewUnavailable(true)
      await click(cards(page)[1], '卡片「我的条目」')
      assert.match(detailDialog()?.textContent ?? '', /演示读取失败/)
      await click(detailDialog().querySelector('[data-action="delete-design"]'), '删除')
      assert.equal(confirmDialog() === null, true, '预备失败不打开确认对话框')
      assert.match(detailDialog()?.textContent ?? '', /无法准备删除/)
      assert.ok(library.design('mine'), '没有删除任何数据')
      library.setPreviewUnavailable(false)
      await pressKey('Escape')
    } finally {
      await page.unmount()
    }
  }
})

test('设计库：新建条目（必填校验、POST 只带新建字段、成功后清筛选并打开新条目详情）；指南按需读取且不重复请求', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    await openLibrary(page)
    await click(page.container.querySelector('[data-action="new-design"]'), '新建条目')
    assert.ok(formDialog(), '打开新建对话框')
    assert.match(formDialog().querySelector('h2')?.textContent ?? '', /新建设计条目/)

    // 空表单提交：本地校验失败，不发 POST /create。
    await click(dialogButton(formDialog(), '新建'), '新建（空表单）')
    assert.match(formDialog().querySelector('[data-form-error]')?.textContent ?? '', /名称、prompt 与 demoHtml 必填/)
    assert.equal(library.calls.some((call) => call.path === '/create'), false, '校验失败不发请求')

    await setInput(formDialog().querySelector('[data-field="name"]'), '草稿设计', '名称')
    await setInput(formDialog().querySelector('[data-field="id"]'), 'draft-one', 'id')
    await setInput(formDialog().querySelector('[data-field="tags"]'), '按钮，提示', '标签')
    await setInput(formDialog().querySelector('[data-field="related"]'), 'paper', '关联')
    await setInput(formDialog().querySelector('[data-field="summary"]'), '草稿摘要', '摘要')
    await setInput(formDialog().querySelector('[data-field="prompt"]'), '草稿提示词', 'prompt')
    await setInput(formDialog().querySelector('[data-field="demoHtml"]'), '<div>草稿示例</div>', 'demoHtml')
    await click(dialogButton(formDialog(), '新建'), '新建')

    const createCall = library.calls.find((call) => call.path === '/create')
    assert.ok(createCall, '发了 POST /create')
    assert.equal(createCall.method, 'POST')
    assert.equal(createCall.body.id, 'draft-one')
    assert.equal(createCall.body.name, '草稿设计')
    assert.deepEqual(createCall.body.tags, ['按钮', '提示'], '全角逗号也按分隔符解析')
    assert.deepEqual(createCall.body.related, ['paper'])
    assert.equal(createCall.body.prompt, '草稿提示词')
    assert.equal(createCall.body.demoHtml, '<div>草稿示例</div>')
    assert.equal('expectedRevision' in createCall.body, false, '新建不带 expectedRevision')

    assert.equal(formDialog() === null, true, '成功后关闭表单')
    assert.match(document.querySelector('[data-notice]')?.textContent ?? '', /已新建「草稿设计」（id draft-one，rev 1）/)
    assert.equal(library.design('draft-one')?.name, '草稿设计')
    assert.equal(library.design('draft-one')?.reviewStatus, 'unreviewed')
    // 成功后清筛选、重拉列表并打开新条目详情。
    const listCalls = library.calls.filter((call) => call.path === '/list')
    assert.ok(listCalls.at(-1).query.q === undefined, '新建后清空检索关键字')
    assert.equal(detailDialog()?.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'draft-one')
    assert.equal(detailDialog()?.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'unreviewed')
    assert.equal(cards(page).length, 3)

    // 指南：点开才 GET /guide；关掉再开不重复请求。
    await pressKey('Escape')
    assert.equal(detailDialog() === null, true)
    const guideOpens = () => page.container.querySelector('[data-action="toggle-guide"]')
    await click(guideOpens(), '查看使用指南')
    assert.equal(library.calls.filter((call) => call.path === '/guide').length, 1)
    assert.match(document.querySelector('[data-guide-text]')?.textContent ?? '', /设计库使用指南/)
    await pressKey('Escape')
    assert.equal(document.querySelector('[data-guide-text]') === null, true, 'Escape 关闭指南')
    await click(guideOpens(), '再次打开指南')
    assert.equal(library.calls.filter((call) => call.path === '/guide').length, 1, '指南已缓存，不重复请求')
    assert.ok(document.querySelector('[data-guide-text]'))
    await pressKey('Escape')
  } finally {
    await page.unmount()
  }
})

test('设计库：编辑 409 保留草稿；「刷新版本并重试」用最新 revision 成功；「放弃」关表单并重读最新详情', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const found = await openLibrary(page)
    const mineCard = found.find((card) => (card.textContent ?? '').includes('我的条目'))
    await click(mineCard, '卡片「我的条目」')
    await click(detailDialog().querySelector('[data-action="edit-design"]'), '编辑')
    assert.ok(formDialog(), '打开编辑对话框')
    assert.match(formDialog().querySelector('h2')?.textContent ?? '', /编辑设计条目/)
    // 打开详情已取回演示内容（详情不带 demoHtml）。
    assert.equal(library.calls.some((call) => call.path === '/preview' && call.query.id === 'mine'), true)
    assert.equal(formDialog().querySelector('[data-field="name"]')?.value, '我的条目')
    assert.equal(formDialog().querySelector('[data-field="id"]')?.disabled, true, '编辑时 id 不可改')
    assert.equal(formDialog().querySelector('[data-field="demoHtml"]')?.value, MINE_DEMO_HTML)

    // 别人先更新到 rev 5（带外部改动），页面草稿仍基于 rev 2。
    const record = library.records.get('mine')
    record.revision = 5
    record.design.name = '外部改的新名字'
    await setInput(formDialog().querySelector('[data-field="name"]'), '我的草稿名', '名称')
    await click(dialogButton(formDialog(), '保存修改'), '保存修改 → 409')
    const firstUpdate = library.calls.filter((call) => call.path === '/update').at(-1)
    assert.equal(firstUpdate.body.expectedRevision, 2)
    assert.equal(firstUpdate.body.id, 'mine', '更新请求由客户端补上目标 id')
    assert.match(formDialog().querySelector('[data-form-conflict]')?.textContent ?? '', /当前是 5/)
    assert.equal(formDialog().querySelector('[data-field="name"]')?.value, '我的草稿名', '冲突后草稿保留')
    assert.equal(library.design('mine')?.name, '外部改的新名字', '冲突不改库里的数据')

    // 刷新版本并重试：GET /get 取最新 revision → POST /update(expectedRevision=5) 成功。
    await click(formDialog().querySelector('[data-action="conflict-retry"]'), '刷新版本并重试')
    const getAfterConflict = library.calls.filter((call) => call.path === '/get').at(-1)
    assert.equal(getAfterConflict.query.id, 'mine')
    const retryUpdate = library.calls.filter((call) => call.path === '/update').at(-1)
    assert.equal(retryUpdate.body.expectedRevision, 5)
    assert.equal(formDialog() === null, true, '重试成功后关闭表单')
    assert.match(detailDialog()?.querySelector('[data-notice]')?.textContent ?? '', /已用最新版本保存「我的草稿名」（rev 6）/)
    assert.equal(library.design('mine')?.name, '我的草稿名')
    assert.equal(library.design('mine')?.revision, 6)
    assert.equal(detailDialog()?.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '6', '详情重新读取')

    // 再制造一次冲突，这次选「放弃」：关表单、重读最新详情、不发 update。
    await click(detailDialog().querySelector('[data-action="edit-design"]'), '再次编辑')
    // 重试保存后 records 里是新的记录对象；重新取当前记录再模拟外部改动。
    const latestRecord = library.records.get('mine')
    latestRecord.revision = 9
    latestRecord.design.name = '又有人改名'
    await setInput(formDialog().querySelector('[data-field="name"]'), '这次要放弃的草稿', '名称')
    const updateCountBefore = library.calls.filter((call) => call.path === '/update').length
    await click(dialogButton(formDialog(), '保存修改'), '保存修改 → 409')
    assert.ok(formDialog().querySelector('[data-form-conflict]'))
    await click(formDialog().querySelector('[data-action="conflict-discard"]'), '放弃冲突')
    assert.equal(formDialog() === null, true, '放弃后关闭表单')
    assert.equal(library.calls.filter((call) => call.path === '/update').length, updateCountBefore + 1, '放弃不再提交')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'mine', '放弃后重读详情')
    assert.equal(detailDialog()?.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '9')
    // 重新打开编辑：草稿已丢弃，字段是库里的最新值；Escape 只关最上层表单，详情弹窗还在。
    await click(detailDialog().querySelector('[data-action="edit-design"]'), '再次编辑')
    assert.equal(formDialog().querySelector('[data-field="name"]')?.value, '又有人改名')
    await pressKey('Escape')
    assert.equal(formDialog() === null, true, 'Escape 关闭编辑表单')
    assert.ok(detailDialog(), 'Escape 不一次关掉详情弹窗')
    await pressKey('Escape')
    assert.equal(detailDialog() === null, true)
  } finally {
    await page.unmount()
  }
})

test('设计库：删除需二次确认（勾选后才能删）；删除后可撤销为同 id 新版本；删除冲突不改数据', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const found = await openLibrary(page)
    const mineCard = found.find((card) => (card.textContent ?? '').includes('我的条目'))
    await click(mineCard, '卡片「我的条目」')
    const previewsBefore = library.calls.filter((call) => call.path === '/preview').length

    // 点删除：确认框叠在详情弹窗上（默认按钮禁用，必须勾选确认框）。
    await click(detailDialog().querySelector('[data-action="delete-design"]'), '删除')
    const confirm = confirmDialog()
    assert.ok(confirm, '打开删除确认框')
    assert.match(confirm.querySelector('h2')?.textContent ?? '', /删除「我的条目」？/)
    assert.equal(confirm.querySelector('input[type="checkbox"]').getAttribute('data-modal-autofocus'), '', '焦点默认落在确认框（不落在危险按钮）')
    assert.equal(document.activeElement === confirm.querySelector('input[type="checkbox"]'), true)
    assert.ok(detailDialog(), '确认框不关掉详情弹窗')
    assert.equal(library.calls.filter((call) => call.path === '/preview').length, previewsBefore, '删除预备复用已缓存的演示，不重复请求')
    let deleteButton = dialogButton(confirm, '删除')
    assert.equal(deleteButton.disabled, true, '未勾选前「删除」禁用')

    // 先试一次删除冲突：勾选后外部已经改了版本 → 409，不删、关闭确认框、重读详情。
    const record = library.records.get('mine')
    record.revision = 3
    await click(confirm.querySelector('input[type="checkbox"]'), '确认框')
    deleteButton = dialogButton(confirm, '删除')
    assert.equal(deleteButton.disabled, false, '勾选后可删')
    await click(deleteButton, '确认删除 → 409')
    const conflictedDelete = library.calls.filter((call) => call.path === '/delete').at(-1)
    assert.equal(conflictedDelete.body.expectedRevision, 2)
    assert.equal(conflictedDelete.body.id, 'mine')
    assert.equal(confirmDialog() === null, true, '冲突后关闭确认框')
    assert.match(detailDialog()?.textContent ?? '', /未删除：版本冲突：期望 revision 2，当前是 3/)
    assert.ok(library.design('mine'), '冲突不删数据')
    assert.equal(detailDialog()?.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '3', '冲突后重读详情得新版本')

    // 再删一次：成功 → 撤销横幅出现，列表重拉（只剩纸本），详情弹窗关闭。
    await click(detailDialog().querySelector('[data-action="delete-design"]'), '删除（第二次）')
    await click(confirmDialog().querySelector('input[type="checkbox"]'), '确认框')
    await click(dialogButton(confirmDialog(), '删除'), '确认删除')
    const deleted = library.calls.filter((call) => call.path === '/delete').at(-1)
    assert.equal(deleted.body.expectedRevision, 3)
    assert.equal(confirmDialog() === null, true)
    assert.equal(detailDialog() === null, true, '删除成功后关闭详情弹窗')
    assert.match(page.container.querySelector('[data-undo-banner]')?.textContent ?? '', /已删除「我的条目」（删除前版本 rev 3）/)
    assert.equal(library.design('mine'), null, '替身里 mine 已成墓碑（不可见）')
    assert.equal(cards(page).length, 1, '画廊只剩纸本')
    assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /纸本/)

    // 撤销：POST /create 用相同 id + 完整字段恢复；成功后再重拉列表并打开恢复的条目详情。
    const previewsBeforeUndo = library.calls.filter((call) => call.path === '/preview').length
    await click(page.container.querySelector('[data-action="undo-delete"]'), '撤销删除')
    const undoCreate = library.calls.filter((call) => call.path === '/create').at(-1)
    assert.ok(undoCreate, '撤销发 POST /create')
    assert.equal(undoCreate.body.id, 'mine', '用相同 id 恢复')
    assert.equal(undoCreate.body.name, '我的条目')
    assert.deepEqual(undoCreate.body.tags, ['弹窗'])
    assert.equal(undoCreate.body.prompt, '我的提示词：弹窗示例。')
    assert.equal(undoCreate.body.demoHtml, MINE_DEMO_HTML)
    assert.equal(page.container.querySelector('[data-undo-banner]') === null, true, '撤销横幅收起')
    assert.match(detailDialog()?.querySelector('[data-notice]')?.textContent ?? '', /已撤销删除：用相同 id 恢复「我的条目」（rev 5）/)
    assert.equal(library.design('mine')?.revision, 5, '删除写墓碑 rev 4，撤销新建 rev 5')
    assert.equal(cards(page).length, 2, '画廊恢复两张')
    assert.equal(detailDialog()?.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'mine', '撤销后打开恢复的条目')
    assert.equal(detailDialog()?.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '5')
    assert.ok(
      library.calls.filter((call) => call.path === '/preview').length > previewsBeforeUndo,
      '删除让该 id 的预览缓存失效：恢复后重新请求演示',
    )
  } finally {
    await page.unmount()
  }
})

// ---------------------------------------------------------------------------
// 「组件与规范」内的两个二级页：基础规范（rules）与页面检查（usage）
// ---------------------------------------------------------------------------

/** 进「组件与规范」→ 点某个二级目录项 → 返回该分段里的 SpecView 根。 */
async function openSpecSection(page, section) {
  await switchView(page.container, '组件与规范')
  await openComponentsSection(page.container, section)
  const wrapper = page.container.querySelector(`[data-components-section="${section}"]`)
  assert.ok(wrapper, `二级内容容器 ${section} 应常驻`)
  assert.equal(wrapper.hidden, false, `切到 ${section} 后该分段可见`)
  const root = wrapper.querySelector(`[data-view="spec"][data-spec-section="${section}"]`)
  assert.ok(root, `${section} 里应渲染 SpecView 实例`)
  return root
}

const PROGRAM_RULES = SPEC_RULES.filter((rule) => rule.check === 'program')
const MODEL_RULES = SPEC_RULES.filter((rule) => rule.check !== 'program')

test('基础规范：规则全量/分级/检索、规范资料折叠、计数都来自生成物（不发资料库请求）', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    assert.equal(library.calls.length, 0)
    const spec = await openSpecSection(page, 'rules')

    // 规则：生成物里的全部规则都渲染，id 与检查方式可逐条核对。
    const rules = [...spec.querySelectorAll('[data-rule-list] [data-rule-id]')]
    assert.equal(rules.length, SPEC_RULES.length, '展示生成物里的全部规则')
    assert.deepEqual(
      rules.map((rule) => rule.getAttribute('data-rule-id')),
      SPEC_RULES.map((rule) => rule.id),
      '规则 id 与生成物一致（顺序也一致）',
    )
    assert.ok(rules.every((rule) => (rule.textContent ?? '').length > 10), '每条规则有 id 与说明')
    assert.match(
      spec.querySelector('[data-spec-rule-count]')?.textContent ?? '',
      new RegExp(`匹配 ${SPEC_RULES.length} / 共 ${SPEC_RULES.length} 条`),
      '计数文本来自生成物',
    )
    assert.equal(rules.length >= 10, true, '规则数量下限')

    // 分级筛选：chips 文案带数字；点「程序检查」只剩 program，「评审准则」只剩 model。
    const chips = [...spec.querySelectorAll('[role="group"][aria-label="规则检查方式筛选"] button')]
    assert.deepEqual(
      chips.map((chip) => chip.textContent),
      [`全部 ${SPEC_RULES.length}`, `程序检查 ${PROGRAM_RULES.length}`, `评审准则 ${MODEL_RULES.length}`],
      '分级筛选文案与数量来自生成物',
    )
    await click(chips[1], '程序检查')
    const programList = [...spec.querySelectorAll('[data-rule-list] [data-rule-id]')]
    assert.equal(programList.length, PROGRAM_RULES.length)
    assert.ok(programList.every((rule) => rule.getAttribute('data-rule-check') === 'program'))
    assert.equal(chips[1].getAttribute('aria-pressed'), 'true', '当前分级有选中态')
    await click(chips[2], '评审准则')
    const modelList = [...spec.querySelectorAll('[data-rule-list] [data-rule-id]')]
    assert.equal(modelList.length, MODEL_RULES.length)
    assert.ok(modelList.every((rule) => rule.getAttribute('data-rule-check') !== 'program'))

    // 检索：按规则 id 片段收窄；无命中给空态并能一键清空恢复全量。
    await click(chips[0], '全部')
    const search = spec.querySelector('input[data-field="rule-search"]')
    assert.ok(search, '规则检索框')
    const target = SPEC_RULES[0]
    await setInput(search, target.id.slice(0, 4), '规则检索')
    const matched = [...spec.querySelectorAll('[data-rule-list] [data-rule-id]')]
    assert.ok(matched.length >= 1 && matched.length < SPEC_RULES.length, '检索收窄了规则列表')
    assert.ok(matched.some((rule) => rule.getAttribute('data-rule-id') === target.id), '命中目标规则')
    assert.match(
      spec.querySelector('[data-spec-rule-count]')?.textContent ?? '',
      new RegExp(`匹配 ${matched.length} / 共`),
      '检索后的计数跟着变',
    )
    await setInput(search, '这条规则不存在 zzz', '规则检索')
    assert.ok(spec.querySelector('[data-rule-empty]'), '无命中显示空态')
    await click(spec.querySelector('[data-action="clear-rule-filters"]'), '清空规则筛选')
    assert.equal(spec.querySelectorAll('[data-rule-list] [data-rule-id]').length, SPEC_RULES.length, '清空筛选恢复全量')

    // 规范资料：五个折叠默认收起，展开后是生成物里的角色 / 刻度 / 模式 / 流程 / 检查命令。
    const foldKeys = ['roles', 'scales', 'patterns', 'flow', 'check']
    for (const key of foldKeys) {
      const fold = spec.querySelector(`[data-spec-fold="${key}"]`)
      assert.ok(fold, `规范资料折叠 ${key}`)
      assert.equal(fold.querySelector('.ds-collapsible__trigger')?.getAttribute('aria-expanded'), 'false', `${key} 默认收起`)
      assert.equal(fold.querySelector('.ds-collapsible__panel')?.hidden, true, `${key} 面板默认隐藏`)
    }
    const openFold = async (key) => {
      const fold = spec.querySelector(`[data-spec-fold="${key}"]`)
      await click(fold.querySelector('.ds-collapsible__trigger'), `展开 ${key}`)
      assert.equal(fold.querySelector('.ds-collapsible__trigger')?.getAttribute('aria-expanded'), 'true')
      assert.equal(fold.querySelector('.ds-collapsible__panel')?.hidden, false, `${key} 展开后可见`)
      return fold
    }
    const roles = await openFold('roles')
    assert.equal(roles.querySelectorAll('[data-role-list] li').length, ROLE_TOKENS.length, '角色数 = 生成物')
    const scales = await openFold('scales')
    assert.equal(scales.querySelectorAll('[data-scale-list] > div').length, SCALE_GROUPS.length, '刻度组数 = 生成物')
    assert.match(scales.querySelector('[data-scale-list]')?.textContent ?? '', /--fs|--r-|--sp-|--ctl-/, '刻度列出变量')
    const patterns = await openFold('patterns')
    assert.equal(patterns.querySelectorAll('[data-pattern-list] li').length, SPEC_PATTERNS.length, '模式数 = 生成物')
    const flow = await openFold('flow')
    assert.equal(flow.querySelectorAll('[data-maintain-flow] li').length, MAINTAIN_FLOW.length, '维护流程步数 = 生成物')
    assert.ok(flow.querySelector('[data-maintain-flow]')?.textContent?.includes('生成'), '维护流程含生成步骤')
    const check = await openFold('check')
    assert.match(check.querySelector('[data-spec-check-commands]')?.textContent ?? '', /tools\/design\/cli\.mjs/, '程序检查命令')
    assert.match(check.querySelector('[data-spec-check-commands]')?.textContent ?? '', /lint:design/)

    // kit 缺类已归组件视图（详情里按契约给），基础规范不再重复整表。
    assert.equal(spec.querySelector('[data-kit-gaps]'), null, 'kit 缺类不在基础规范里重复')
    // 两个二级页共用一份注入样式（引用计数，只挂一个节点）。
    assert.equal(document.head.querySelectorAll('style[data-dsh-design-spec]').length, 1, '规范样式只注入一份')
    // 读生成物，不请求资料库。
    assert.equal(library.calls.length, 0)
  } finally {
    await page.unmount()
  }
})

test('页面检查：逐页统计/问题筛选/分页/详情 file:line 都来自生成物（不发资料库请求）', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const spec = await openSpecSection(page, 'usage')
    const totals = USAGE.totals
    const pageCount = Math.ceil(USAGE.pages.length / 6)

    // 快照新鲜度：默认新鲜；生成时间可读。
    assert.equal(spec.querySelector('[data-spec-stale]')?.getAttribute('data-spec-stale'), 'false')
    assert.equal(spec.querySelector('[data-usage-stale]')?.getAttribute('data-usage-stale'), 'false')
    assert.ok(spec.querySelector('[data-usage-generated-at]')?.getAttribute('data-usage-generated-at'), '显示生成时间')
    assert.match(spec.querySelector('[data-usage-generated-at]')?.textContent ?? '', /\d{4}-\d{2}-\d{2}/)

    // 顶部关键数字直接取生成物 totals。
    const stat = (key) => spec.querySelector(`[data-spec-total="${key}"]`)?.textContent ?? ''
    assert.match(stat('pages'), new RegExp(`^${String(totals.pages)}`), '页面数')
    assert.match(stat('custom'), new RegExp(`^${String(totals.customControlCount)}`), '自造控件数')
    assert.match(stat('style'), new RegExp(`^${String(totals.styleInjectionCount)}`), '样式注入数')
    assert.match(stat('legacy'), new RegExp(`^${String(totals.legacySignalCount)}`), '旧皮肤线索数')
    assert.match(stat('migration'), new RegExp(`^${String(totals.migrationItemCount)}`), '迁移建议数')

    // 逐页列表按每页 6 条分页，页数 = ceil(页数 / 6)。
    const pagination = spec.querySelector('[data-usage-pagination][data-spec-usage-pagination]')
    assert.ok(pagination, '分页条')
    assert.equal(pagination.getAttribute('data-page-size'), '6')
    assert.equal(pagination.getAttribute('data-page-count'), String(pageCount))
    const pageItems = () => [...spec.querySelectorAll('[data-usage-pages] [data-page-item]')]
    assert.equal(pageItems().length, Math.min(6, USAGE.pages.length), '第一页条数 = 每页条数')
    assert.match(spec.querySelector('[data-spec-usage-count]')?.textContent ?? '', new RegExp(`匹配 ${USAGE.pages.length} / 共`))

    const seenKeys = pageItems().map((item) => item.getAttribute('data-spec-page'))
    const issueCounts = pageItems().map((item) => Number(item.getAttribute('data-page-issues')))
    for (let index = 1; index < pageCount; index += 1) {
      await click(pagination.querySelector('button[aria-label="下一页"]'), '下一页')
      assert.equal(
        spec.querySelector('[data-usage-pagination]')?.getAttribute('data-page-of'),
        `${String(index + 1)}/${String(pageCount)}`,
      )
      for (const item of pageItems()) {
        seenKeys.push(item.getAttribute('data-spec-page'))
        issueCounts.push(Number(item.getAttribute('data-page-issues')))
      }
    }
    assert.equal(seenKeys.length, USAGE.pages.length, '翻完所有页正好覆盖全部页面')
    assert.equal(new Set(seenKeys).size, USAGE.pages.length, '翻页不重复、不丢页')
    assert.equal(seenKeys.includes('shell:design-system'), true, '包含本页（设计系统）')

    // 线索优先：有快照线索的页排在前面、无线索的页排在后面，且一页都不丢。
    const pagesWithIssues = USAGE.pages.filter(
      (page) =>
        page.customControlCount + page.styleInjectionCount + page.legacySignalCount + page.migration.length > 0,
    ).length
    assert.equal(
      issueCounts.filter((count) => count > 0).length,
      pagesWithIssues,
      '有线索的页数 = 生成物里的页数',
    )
    assert.ok(
      issueCounts.slice(0, pagesWithIssues).every((count) => count > 0),
      '有线索的页都排在前面',
    )
    assert.ok(
      issueCounts.slice(pagesWithIssues).every((count) => count === 0),
      '无线索的页都排在后面',
    )
    await click(spec.querySelector('[data-usage-pagination] button[aria-label="上一页"]'), '上一页')

    // 问题筛选：chips 数字 = 涉及页数；筛「旧皮肤线索」只剩涉及页，并可清空。
    const issueChips = [...spec.querySelectorAll('[role="group"][aria-label="问题筛选"] button')]
    assert.deepEqual(
      issueChips.map((chip) => chip.textContent),
      [
        `全部 ${totals.pages}`,
        `自造控件 ${totals.pagesWithCustomControls}`,
        `样式注入 ${totals.pagesWithStyleInjection}`,
        `旧皮肤线索 ${totals.pagesWithLegacySignals}`,
        `迁移建议 ${totals.migrationPageCount}`,
      ],
      '问题筛选选项与数字来自生成物（按页计）',
    )
    await click(issueChips[3], '旧皮肤线索')
    assert.equal(
      pageItems().length,
      Math.min(totals.pagesWithLegacySignals, 6),
      '筛选后只剩涉及旧皮肤线索的页',
    )
    assert.ok(
      pageItems().every((item) => Number(item.getAttribute('data-page-issues')) > 0),
      '筛选后的页都有快照线索',
    )
    await click(issueChips[0], '全部')
    assert.equal(pageItems().length, Math.min(6, USAGE.pages.length))

    // 详情：点「详情」开弹窗（portal 到 body），逐条给 file:line；Escape 关闭。
    await click(pageItems()[0].querySelector('[data-action="open-issue-detail"]'), '检查详情')
    const detail = document.querySelector('[data-issue-detail][data-spec-usage-detail]')
    assert.ok(detail, '检查详情弹窗')
    assert.equal(detail.getAttribute('data-issue-page'), pageItems()[0].getAttribute('data-spec-page'), '详情对应所点的页')
    assert.ok(detail.closest('[role="dialog"]'), '详情在对话框里')
    const issues = [...detail.querySelectorAll('[data-issue-item][data-issue-kind]')]
    assert.ok(issues.length > 0, '详情列出问题项')
    assert.ok(
      issues.every((item) => item.querySelector('[data-issue-path]') !== null),
      '每条问题都带 file:line 位置',
    )
    assert.ok([...detail.querySelectorAll('[data-issue-path]')].every((node) => /:\d+$/.test(node.textContent ?? '')), '位置形如 file:line')
    assert.ok(detail.querySelector('[data-issue-group="shared"]'), '共享组件引用分组')
    await pressKey('Escape')
    assert.equal(document.querySelector('[data-issue-detail]'), null, 'Escape 关闭详情')

    // 命令与扫描口径放在次级折叠里（默认收起）。
    const commandsFold = page.container.querySelector('[data-spec-fold="usage-commands"]')
    assert.equal(commandsFold?.querySelector('.ds-collapsible__trigger')?.getAttribute('aria-expanded'), 'false')
    await click(commandsFold.querySelector('.ds-collapsible__trigger'), '展开检查命令')
    assert.match(commandsFold.querySelector('[data-usage-commands]')?.textContent ?? '', /inventory\.mjs/)
    assert.match(commandsFold.querySelector('[data-usage-commands]')?.textContent ?? '', /--check/)
    assert.match(commandsFold.textContent ?? '', /--write-usage/, '给出重新生成命令')
    assert.match(commandsFold.querySelector('[data-usage-criteria]')?.textContent ?? '', /扫描口径/)

    assert.equal(library.calls.length, 0, '页面检查读生成物，不请求资料库')
  } finally {
    await page.unmount()
  }
})

test('页面检查：超过阈值标「快照可能过期」；切到别的二级页只关详情、筛选与页码保留', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const spec = await openSpecSection(page, 'usage')
    // 先筛一个子集并翻页，后面验证切走再切回时状态还在。
    const chips = [...spec.querySelectorAll('[role="group"][aria-label="问题筛选"] button')]
    await click(chips[4], '迁移建议')
    const filteredCount = Number(spec.querySelector('[data-spec-usage-count]')?.textContent?.match(/匹配 (\d+)/)?.[1] ?? '0')
    assert.equal(filteredCount, USAGE.totals.migrationPageCount, '迁移建议筛选命中页数 = 生成物')
    await click(spec.querySelectorAll('[data-usage-pages] [data-page-item] [data-action="open-issue-detail"]')[0], '检查详情')
    assert.ok(document.querySelector('[data-issue-detail]'), '详情弹窗打开')

    // 切到基础规范（active=false）：详情弹窗关掉，但筛选与页码不清。
    await openComponentsSection(page.container, 'rules')
    assert.equal(document.querySelector('[data-issue-detail]'), null, '切走时关掉 portal 详情')
    await openComponentsSection(page.container, 'usage')
    assert.equal(
      spec.querySelector('[data-spec-usage-count]')?.textContent?.includes(`匹配 ${String(USAGE.totals.migrationPageCount)}`),
      true,
      '切回后问题筛选保留',
    )
    assert.equal(
      [...spec.querySelectorAll('[role="group"][aria-label="问题筛选"] button')][4].getAttribute('aria-pressed'),
      'true',
      '保留的筛选项仍有选中态',
    )
    assert.equal(document.querySelector('[data-issue-detail]'), null, '切回不自动重开详情')
  } finally {
    await page.unmount()
  }
})

test('页面检查：生成时间超过 7 天标「快照可能过期」并说明怎么处理（时间注入）', async () => {
  const realNow = Date.now
  const eightDays = 8 * 24 * 60 * 60 * 1000
  Date.now = () => realNow() + eightDays
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const spec = await openSpecSection(page, 'usage')
    assert.equal(spec.querySelector('[data-spec-stale]')?.getAttribute('data-spec-stale'), 'true', '超过阈值标 stale')
    assert.match(spec.textContent ?? '', /可能过期/, '页面明确提示快照可能过期')
    assert.match(spec.textContent ?? '', /重新生成/, '提示怎么处理（重跑生成器）')
    assert.equal(library.calls.length, 0, '页面检查读生成物，不请求资料库')
  } finally {
    Date.now = realNow
    await page.unmount()
  }
})
