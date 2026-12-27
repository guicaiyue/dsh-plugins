// modules/shell/test/shell.library.test.mjs —— 设计系统页「设计库」与「规范与检查」视图的行为测试
// （jsdom + 真 React + 真实构建产物；装配与资料库路由替身见 design-page-harness.mjs）。
// 覆盖：详情与相关跳转、已审沙箱 iframe（CSP 最先 + 角色 token）、未审只读源码、
// 检索/标签/清空筛选、401/503 与重试、新建/编辑（409 冲突重试与放弃）/删除（二次确认）/
// 撤销（同 id 恢复）、使用指南按需读取、规范与检查视图的生成物新鲜度与目录数字。
import assert from 'node:assert/strict'
import test from 'node:test'

import { CATALOG } from '../src/client/generated/catalog.ts'
import { USAGE } from '../src/client/generated/usage.ts'
import {
  MINE_DEMO_HTML,
  PREVIEW_CSP,
  click,
  createBridge,
  createFakeLibrary,
  mountPage,
  pressKey,
  setInput,
  switchView,
} from './design-page-harness.mjs'

const LIBRARY = '[data-view="library"]'

function dialog() {
  return document.querySelector('[role="dialog"]')
}

function dialogButton(label) {
  const found = [...(dialog()?.querySelectorAll('button') ?? [])].find((button) => button.textContent === label)
  assert.ok(found, `对话框里找不到按钮「${label}」`)
  return found
}

async function listRows(page) {
  return [...page.container.querySelectorAll(`${LIBRARY} [role="option"]`)]
}

async function openLibrary(page) {
  await switchView(page.container, '设计库')
  const rows = await listRows(page)
  assert.ok(rows.length >= 1, '设计库列表应有条目')
  return rows
}

test('设计库：详情与相关跳转；已审在 allow-scripts iframe 里跑（CSP 最先、注入当前设计 token）；未审只展源码不建 iframe', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const rows = await openLibrary(page)
    assert.equal(rows.length, 2)
    await click(rows[0], '列表行「纸本」')
    assert.equal(library.calls.at(-1).path, '/get')
    assert.equal(page.container.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'paper')
    assert.equal(page.container.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'reviewed')
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '0')
    assert.equal(page.container.querySelector('[data-detail-prompt]')?.textContent, '纸本提示词：暖纸色、大圆角。')
    // 相关设计：paper 关联 stone，但替身里没有 stone → 未解析徽标。
    assert.match(page.container.querySelector('[data-related]')?.textContent ?? '', /stone（未解析）/)

    // 已审示例：点「预览沙箱」才请求 /preview，渲染 sandbox=allow-scripts 的 iframe。
    assert.equal(library.calls.some((call) => call.path === '/preview'), false, '未点预览前不请求 /preview')
    await click(page.container.querySelector('[data-action="load-preview"]'), '预览沙箱')
    assert.equal(library.calls.at(-1).path, '/preview')
    assert.equal(library.calls.at(-1).query.id, 'paper')
    const iframe = page.container.querySelector('iframe[data-preview-frame="sandbox"]')
    assert.ok(iframe, '已审示例渲染沙箱 iframe')
    assert.equal(iframe.getAttribute('sandbox'), 'allow-scripts', 'sandbox 恒为 allow-scripts')
    assert.equal(iframe.getAttribute('data-preview-sandbox'), 'allow-scripts')
    assert.equal(iframe.hasAttribute('allow-same-origin'), false, '绝不给 allow-same-origin')
    assert.equal(iframe.getAttribute('referrerpolicy'), 'no-referrer')
    assert.equal(iframe.getAttribute('data-preview-id'), 'paper')
    assert.match(page.container.querySelector('[data-lib-preview]')?.textContent ?? '', /已审 · 可执行（沙箱 iframe）/)

    const srcdoc = iframe.getAttribute('srcdoc') ?? ''
    assert.ok(srcdoc.includes('<title>纸本示例</title>'), 'srcdoc 保留宿主返回的示例 HTML')
    assert.ok(srcdoc.includes('<button>纸本按钮</button>'), '示例正文保留')
    assert.ok(srcdoc.indexOf('Content-Security-Policy') < srcdoc.indexOf('<title>'), 'CSP meta 在 head 里排在标题/样式之前')
    assert.ok(srcdoc.includes(`content="${PREVIEW_CSP.replace(/"/g, '&quot;')}"`) || srcdoc.includes(PREVIEW_CSP), '使用宿主响应的 csp')
    assert.match(srcdoc, /html:root\{--ui-bg:/, '注入当前设计的显示层变量（html:root 比示例 :root 更具体）')
    assert.equal(srcdoc.includes('allow-same-origin'), false, 'srcdoc 里不出现 allow-same-origin')

    // 未审条目（mine）：点选 → /get；点预览 → /preview；不建 iframe，只给源码与信号说明。
    const mineRow = (await listRows(page)).find((row) => (row.textContent ?? '').includes('我的条目'))
    assert.ok(mineRow, '列表里有「我的条目」')
    await click(mineRow, '列表行「我的条目」')
    assert.equal(library.calls.at(-1).path, '/get')
    assert.equal(library.calls.at(-1).query.id, 'mine')
    assert.equal(page.container.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'unreviewed')
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '2')
    assert.equal(page.container.querySelector('[data-detail-field="summary"]')?.textContent, '个人条目摘要')
    assert.match(page.container.querySelector('[data-related]')?.textContent ?? '', /纸本（paper）/, '相关条目解析成可点标签')
    assert.match(page.container.querySelector('[data-inferred-contracts]')?.textContent ?? '', /dialog/, '按标签「弹窗」推断出 dialog')
    assert.match(page.container.querySelector('[data-inferred-contracts]')?.textContent ?? '', /command-palette（待实现）/, '待实现契约单独标出')

    await click(page.container.querySelector('[data-action="load-preview"]'), '预览沙箱')
    assert.equal(library.calls.at(-1).path, '/preview')
    assert.equal(library.calls.at(-1).query.id, 'mine')
    assert.equal(page.container.querySelector('iframe[data-preview-frame="sandbox"]') === null, true, '未审示例绝不建 iframe')
    assert.equal(page.container.querySelector('[data-preview-frame-wrap]') === null, true)
    assert.match(page.container.querySelector('[data-lib-preview]')?.textContent ?? '', /未审 · 只读源码/)
    assert.equal(page.container.querySelector('[data-preview-source]')?.textContent, MINE_DEMO_HTML, '源码原文展示')
    assert.match(page.container.querySelector('[data-lib-preview]')?.textContent ?? '', /未审示例不执行脚本/)

    // 点相关条目「纸本（paper）」→ 直接选中 paper（再发一次 /get）。
    const relatedChip = [...page.container.querySelectorAll('[data-related] button')].find((button) =>
      (button.textContent ?? '').includes('纸本'),
    )
    assert.ok(relatedChip, '相关条目是可点的 Chip')
    await click(relatedChip, '相关条目「纸本」')
    assert.equal(library.calls.at(-1).path, '/get')
    assert.equal(library.calls.at(-1).query.id, 'paper')
    assert.equal(page.container.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'paper')
    assert.equal(page.container.querySelector('[data-preview-source]') === null, true, '换条目后预览复位（不沿用上一条源码）')
  } finally {
    await page.unmount()
  }
})

test('设计库：检索、标签筛选、空结果清空；点标签跳筛选；首屏只请求 /list', async () => {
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
    assert.equal((await listRows(page)).length, 1, '关键字「弹窗」只匹配我的条目')
    assert.match(page.container.querySelector('[data-list-summary]')?.textContent ?? '', /共 1 条匹配 · · 关键字|共 1 条匹配.*关键字/)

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
    assert.equal((await listRows(page)).length, 0)
    assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /没有匹配的设计/)
    await click(page.container.querySelector('[data-action="clear-filters"]'), '清空筛选')
    const cleared = library.calls.at(-1)
    assert.equal(cleared.path, '/list')
    assert.equal(cleared.query.q, undefined)
    assert.equal(cleared.query.tag, undefined)
    assert.equal((await listRows(page)).length, 2)
  } finally {
    await page.unmount()
  }
})

test('设计库：401 未授权不给重试；503 预览失败可重试；删除预备 /preview 失败则不弹确认、不删数据', async () => {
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
      assert.equal(page.container.querySelector('iframe[data-preview-frame="sandbox"]') === null, true)
    } finally {
      await page.unmount()
    }
  }
  // 503：列表已加载，预览与删除预备失败各有提示与重试。
  {
    const library = createFakeLibrary()
    const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
    try {
      const rows = await openLibrary(page)
      await click(rows[0], '列表行「纸本」')
      await click(page.container.querySelector('[data-action="load-preview"]'), '预览沙箱')
      assert.ok(page.container.querySelector('iframe[data-preview-frame="sandbox"]'))

      library.setUnavailable(true)
      await click(page.container.querySelector('[data-action="load-preview"]'), '重新加载预览')
      assert.equal(page.container.querySelector('iframe[data-preview-frame="sandbox"]') === null, true, '失败后不保留旧 iframe：状态被重置')
      assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /预览读取失败/)
      assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /authentication unavailable/)
      assert.ok(page.container.querySelector('[data-action="retry-preview"]'), '503 预览失败可重试')

      library.setUnavailable(false)
      await click(page.container.querySelector('[data-action="retry-preview"]'), '重试预览')
      assert.ok(page.container.querySelector('iframe[data-preview-frame="sandbox"]'), '重试成功恢复沙箱 iframe')

      // 删除预备失败：选我的人条目，断服务后点删除 → 不弹确认框，记录仍在。
      const mineRow = (await listRows(page)).find((row) => (row.textContent ?? '').includes('我的条目'))
      await click(mineRow, '列表行「我的条目」')
      library.setUnavailable(true)
      await click(page.container.querySelector('[data-action="delete-design"]'), '删除')
      assert.equal(dialog() === null, true, '预备失败不打开确认对话框')
      assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /无法准备删除/)
      assert.ok(library.design('mine'), '没有删除任何数据')
      library.setUnavailable(false)
    } finally {
      await page.unmount()
    }
  }
})

test('设计库：新建条目（必填校验、POST 只带新建字段、成功后清筛选并选中新条目）；指南按需读取且不重复请求', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    await openLibrary(page)
    await click(page.container.querySelector('[data-action="new-design"]'), '新建条目')
    assert.ok(dialog(), '打开新建对话框')
    assert.match(dialog().querySelector('h2')?.textContent ?? '', /新建设计条目/)

    // 空表单提交：本地校验失败，不发 POST /create。
    await click(dialogButton('新建'), '新建（空表单）')
    assert.match(dialog().querySelector('[data-form-error]')?.textContent ?? '', /名称、prompt 与 demoHtml 必填/)
    assert.equal(library.calls.some((call) => call.path === '/create'), false, '校验失败不发请求')

    await setInput(dialog().querySelector('[data-field="name"]'), '草稿设计', '名称')
    await setInput(dialog().querySelector('[data-field="id"]'), 'draft-one', 'id')
    await setInput(dialog().querySelector('[data-field="tags"]'), '按钮，提示', '标签')
    await setInput(dialog().querySelector('[data-field="related"]'), 'paper', '关联')
    await setInput(dialog().querySelector('[data-field="summary"]'), '草稿摘要', '摘要')
    await setInput(dialog().querySelector('[data-field="prompt"]'), '草稿提示词', 'prompt')
    await setInput(dialog().querySelector('[data-field="demoHtml"]'), '<div>草稿示例</div>', 'demoHtml')
    await click(dialogButton('新建'), '新建')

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

    assert.equal(dialog() === null, true, '成功后关闭表单')
    assert.match(page.container.querySelector('[data-notice]')?.textContent ?? '', /已新建「草稿设计」（id draft-one，rev 1）/)
    assert.equal(library.design('draft-one')?.name, '草稿设计')
    assert.equal(library.design('draft-one')?.reviewStatus, 'unreviewed')
    // 成功后清筛选、重拉列表并选中新条目。
    const listCalls = library.calls.filter((call) => call.path === '/list')
    assert.ok(listCalls.at(-1).query.q === undefined, '新建后清空检索关键字')
    assert.equal(page.container.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'draft-one')
    assert.equal(page.container.querySelector('[data-detail-review]')?.getAttribute('data-detail-review'), 'unreviewed')
    assert.equal((await listRows(page)).length, 3)

    // 指南：点开才 GET /guide；关掉再开不重复请求。
    const guideOpens = () => page.container.querySelector('[data-action="toggle-guide"]')
    await click(guideOpens(), '查看使用指南')
    assert.equal(library.calls.filter((call) => call.path === '/guide').length, 1)
    assert.match(dialog().querySelector('[data-guide-text]')?.textContent ?? '', /设计库使用指南/)
    await pressKey('Escape')
    assert.equal(dialog() === null, true, 'Escape 关闭指南')
    await click(guideOpens(), '再次打开指南')
    assert.equal(library.calls.filter((call) => call.path === '/guide').length, 1, '指南已缓存，不重复请求')
    assert.ok(dialog().querySelector('[data-guide-text]'))
    await pressKey('Escape')
  } finally {
    await page.unmount()
  }
})

test('设计库：编辑 409 保留草稿；「刷新版本并重试」用最新 revision 成功；「放弃」关表单并重读最新详情', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const rows = await openLibrary(page)
    const mineRow = rows.find((row) => (row.textContent ?? '').includes('我的条目'))
    await click(mineRow, '列表行「我的条目」')
    await click(page.container.querySelector('[data-action="edit-design"]'), '编辑')
    assert.ok(dialog(), '打开编辑对话框')
    assert.match(dialog().querySelector('h2')?.textContent ?? '', /编辑设计条目/)
    // 打开编辑会经 /preview 取回 demoHtml（详情不带 demoHtml）。
    assert.equal(library.calls.some((call) => call.path === '/preview' && call.query.id === 'mine'), true)
    assert.equal(dialog().querySelector('[data-field="name"]')?.value, '我的条目')
    assert.equal(dialog().querySelector('[data-field="id"]')?.disabled, true, '编辑时 id 不可改')
    assert.equal(dialog().querySelector('[data-field="demoHtml"]')?.value, MINE_DEMO_HTML)

    // 别人先更新到 rev 5（带外部改动），页面草稿仍基于 rev 2。
    const record = library.records.get('mine')
    record.revision = 5
    record.design.name = '外部改的新名字'
    await setInput(dialog().querySelector('[data-field="name"]'), '我的草稿名', '名称')
    await click(dialogButton('保存修改'), '保存修改 → 409')
    const firstUpdate = library.calls.filter((call) => call.path === '/update').at(-1)
    assert.equal(firstUpdate.body.expectedRevision, 2)
    assert.equal(firstUpdate.body.id, 'mine', '更新请求由客户端补上目标 id')
    assert.match(dialog().querySelector('[data-form-conflict]')?.textContent ?? '', /当前是 5/)
    assert.equal(dialog().querySelector('[data-field="name"]')?.value, '我的草稿名', '冲突后草稿保留')
    assert.equal(library.design('mine')?.name, '外部改的新名字', '冲突不改库里的数据')

    // 刷新版本并重试：GET /get 取最新 revision → POST /update(expectedRevision=5) 成功。
    await click(dialog().querySelector('[data-action="conflict-retry"]'), '刷新版本并重试')
    const getAfterConflict = library.calls.filter((call) => call.path === '/get').at(-1)
    assert.equal(getAfterConflict.query.id, 'mine')
    const retryUpdate = library.calls.filter((call) => call.path === '/update').at(-1)
    assert.equal(retryUpdate.body.expectedRevision, 5)
    assert.equal(dialog() === null, true, '重试成功后关闭表单')
    assert.match(page.container.querySelector('[data-notice]')?.textContent ?? '', /已用最新版本保存「我的草稿名」（rev 6）/)
    assert.equal(library.design('mine')?.name, '我的草稿名')
    assert.equal(library.design('mine')?.revision, 6)
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '6', '详情重新读取')

    // 再制造一次冲突，这次选「放弃」：关表单、重读最新详情、不发 update。
    await click(page.container.querySelector('[data-action="edit-design"]'), '再次编辑')
    // 重试保存后 records 里是新的记录对象；重新取当前记录再模拟外部改动。
    const latestRecord = library.records.get('mine')
    latestRecord.revision = 9
    latestRecord.design.name = '又有人改名'
    await setInput(dialog().querySelector('[data-field="name"]'), '这次要放弃的草稿', '名称')
    const updateCountBefore = library.calls.filter((call) => call.path === '/update').length
    await click(dialogButton('保存修改'), '保存修改 → 409')
    assert.ok(dialog().querySelector('[data-form-conflict]'))
    await click(dialog().querySelector('[data-action="conflict-discard"]'), '放弃冲突')
    assert.equal(dialog() === null, true, '放弃后关闭表单')
    assert.equal(library.calls.filter((call) => call.path === '/update').length, updateCountBefore + 1, '放弃不再提交')
    assert.equal(library.calls.filter((call) => call.path === '/get').at(-1).query.id, 'mine', '放弃后重读详情')
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '9')
    // 重新打开编辑：草稿已丢弃，字段是库里的最新值。
    await click(page.container.querySelector('[data-action="edit-design"]'), '再次编辑')
    assert.equal(dialog().querySelector('[data-field="name"]')?.value, '又有人改名')
    await pressKey('Escape')
    assert.equal(dialog() === null, true)
  } finally {
    await page.unmount()
  }
})

test('设计库：删除需二次确认（预备 /preview → 勾选后才能删）；删除后可撤销为同 id 新版本；删除冲突不改数据', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    const rows = await openLibrary(page)
    const mineRow = rows.find((row) => (row.textContent ?? '').includes('我的条目'))
    await click(mineRow, '列表行「我的条目」')

    // 点删除：先 /preview 取回可恢复字段，再弹确认框（默认按钮禁用，必须勾选确认框）。
    await click(page.container.querySelector('[data-action="delete-design"]'), '删除')
    assert.equal(library.calls.at(-1).path, '/preview')
    assert.equal(library.calls.at(-1).query.id, 'mine')
    assert.ok(dialog(), '打开删除确认框')
    assert.match(dialog().querySelector('h2')?.textContent ?? '', /删除「我的条目」？/)
    assert.equal(dialog().querySelector('input[type="checkbox"]').getAttribute('data-modal-autofocus'), '', '焦点默认落在确认框（不落在危险按钮）')
    assert.equal(document.activeElement === dialog().querySelector('input[type="checkbox"]'), true)
    assert.match(dialog().textContent ?? '', /我确认删除这条设计/)
    let deleteButton = dialogButton('删除')
    assert.equal(deleteButton.disabled, true, '未勾选前「删除」禁用')

    // 先试一次删除冲突：勾选后外部已经改了版本 → 409，不删、关闭确认框、重读详情。
    const record = library.records.get('mine')
    record.revision = 3
    await click(dialog().querySelector('input[type="checkbox"]'), '确认框')
    deleteButton = dialogButton('删除')
    assert.equal(deleteButton.disabled, false, '勾选后可删')
    await click(deleteButton, '确认删除 → 409')
    const conflictedDelete = library.calls.filter((call) => call.path === '/delete').at(-1)
    assert.equal(conflictedDelete.body.expectedRevision, 2)
    assert.equal(conflictedDelete.body.id, 'mine')
    assert.equal(dialog() === null, true, '冲突后关闭确认框')
    assert.match(page.container.querySelector(`${LIBRARY}`)?.textContent ?? '', /未删除：版本冲突：期望 revision 2，当前是 3/)
    assert.ok(library.design('mine'), '冲突不删数据')
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '3', '冲突后重读详情得新版本')

    // 再删一次：成功 → 撤销横幅出现，列表重拉（只剩纸本），详情清空。
    await click(page.container.querySelector('[data-action="delete-design"]'), '删除（第二次）')
    await click(dialog().querySelector('input[type="checkbox"]'), '确认框')
    await click(dialogButton('删除'), '确认删除')
    const deleted = library.calls.filter((call) => call.path === '/delete').at(-1)
    assert.equal(deleted.body.expectedRevision, 3)
    assert.equal(dialog() === null, true)
    assert.match(page.container.querySelector('[data-undo-banner]')?.textContent ?? '', /已删除「我的条目」（删除前版本 rev 3）/)
    assert.equal(library.design('mine'), null, '替身里 mine 已成墓碑（不可见）')
    assert.equal((await listRows(page)).length, 1, '列表只剩纸本')
    assert.equal(page.container.querySelector('[data-detail-id]') === null, true, '删除后详情清空')
    assert.match(page.container.querySelector(`${LIBRARY} .dsg-lib-detail`)?.textContent ?? '', /选择一条设计/)

    // 撤销：POST /create 用相同 id + 完整字段恢复；成功后再重拉列表并选中恢复的条目。
    await click(page.container.querySelector('[data-action="undo-delete"]'), '撤销删除')
    const undoCreate = library.calls.filter((call) => call.path === '/create').at(-1)
    assert.ok(undoCreate, '撤销发 POST /create')
    assert.equal(undoCreate.body.id, 'mine', '用相同 id 恢复')
    assert.equal(undoCreate.body.name, '我的条目')
    assert.deepEqual(undoCreate.body.tags, ['弹窗'])
    assert.equal(undoCreate.body.prompt, '我的提示词：弹窗示例。')
    assert.equal(undoCreate.body.demoHtml, MINE_DEMO_HTML)
    assert.equal(page.container.querySelector('[data-undo-banner]') === null, true, '撤销横幅收起')
    assert.match(page.container.querySelector('[data-notice]')?.textContent ?? '', /已撤销删除：用相同 id 恢复「我的条目」（rev 5）/)
    assert.equal(library.design('mine')?.revision, 5, '删除写墓碑 rev 4，撤销新建 rev 5')
    assert.equal((await listRows(page)).length, 2, '列表恢复两条')
    assert.equal(page.container.querySelector('[data-detail-id]')?.getAttribute('data-detail-id'), 'mine', '撤销后选中恢复的条目')
    assert.equal(page.container.querySelector('[data-detail-revision]')?.getAttribute('data-detail-revision'), '5')
  } finally {
    await page.unmount()
  }
})

test('规范与检查视图：生成物新鲜、规则/角色/模式/维护流程/契约缺口/用量表都渲染', async () => {
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    assert.equal(library.calls.length, 0)
    await switchView(page.container, '规范与检查')
    const spec = page.container.querySelector('[data-view="spec"]')
    assert.ok(spec, '规范与检查视图')

    // 生成物新鲜度（默认当前就是新鲜的；陈旧提示由单测 usageFreshness 覆盖）。
    assert.equal(spec.querySelector('[data-usage-stale]')?.getAttribute('data-usage-stale'), 'false')
    assert.ok(spec.querySelector('[data-usage-generated-at]')?.getAttribute('data-usage-generated-at'), '显示生成时间')
    assert.match(spec.querySelector('[data-usage-generated-at]')?.textContent ?? '', /\d{4}-\d{2}-\d{2}/)

    // 规则：15 条，每条有 id 与检查方式。
    const rules = [...spec.querySelectorAll('[data-rule-list] [data-rule-id]')]
    assert.equal(rules.length, CATALOG.rules.length, '展示生成物里的全部规则')
    assert.equal(rules.length >= 10, true)
    assert.ok(rules.every((rule) => rule.getAttribute('data-rule-id') && (rule.textContent ?? '').length > 10), '每条规则有 id 与说明')
    assert.ok(spec.querySelector('[data-role-list]'), '角色 token 清单')
    assert.ok(spec.querySelector('[data-pattern-list]'), '模式清单')
    assert.ok(spec.querySelector('[data-maintain-flow]'), '维护流程')
    assert.ok(spec.querySelector('[data-maintain-flow]')?.textContent?.includes('生成'), '维护流程含生成步骤')

    // 契约缺口：生成物里的 kitGaps 逐条列出（契约 → 缺的 kit 类）。
    const gaps = spec.querySelector('[data-kit-gaps]')
    assert.ok(gaps, '契约缺口区块')
    assert.equal(gaps.children.length, CATALOG.kitGaps.length, '缺口条目数 = 生成物 kitGaps 数')
    for (const gap of CATALOG.kitGaps.slice(0, 4)) {
      assert.match(gaps.textContent ?? '', new RegExp(`${gap.contract} → \\.${gap.class.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `缺口里列出 ${gap.contract}`)
    }
    assert.match(spec.textContent ?? '', new RegExp(`${CATALOG.contractTotals.total} 契约`), '契约总数来自生成物')

    // 用量表：按页面列出共享组件用量，含本页（设计系统），行数 = 生成物页数。
    assert.ok(spec.querySelector('[data-usage-table]'), '用量表')
    assert.match(spec.querySelector('[data-usage-table]')?.textContent ?? '', /设计系统/)
    assert.equal(spec.querySelectorAll('[data-usage-table] tbody tr').length, USAGE.pages.length, '用量表列出全部页面')
    assert.equal(spec.querySelector('[data-usage-table]')?.textContent?.includes('shell:design-system'), true)
    assert.match(spec.querySelector('[data-usage-commands]')?.textContent ?? '', /inventory\.mjs/)
    // 规范视图不请求资料库接口。
    assert.equal(library.calls.length, 0)
  } finally {
    await page.unmount()
  }
})

test('规范与检查视图：生成物超过阈值时标「可能过期」并说明原因（时间注入）', async () => {
  const realNow = Date.now
  const eightDays = 8 * 24 * 60 * 60 * 1000
  Date.now = () => realNow() + eightDays
  const library = createFakeLibrary()
  const page = await mountPage({ bridge: createBridge().bridge, fetchImpl: library.fetchImpl })
  try {
    await switchView(page.container, '规范与检查')
    const spec = page.container.querySelector('[data-view="spec"]')
    assert.equal(spec.querySelector('[data-usage-stale]')?.getAttribute('data-usage-stale'), 'true', '超过阈值标 stale')
    assert.match(spec.textContent ?? '', /可能过期/, '页面明确提示数据可能过期')
    assert.match(spec.textContent ?? '', /重新生成/, '提示怎么处理（重跑生成器）')
    assert.equal(library.calls.length, 0, '规范视图读生成物，不请求资料库')
  } finally {
    Date.now = realNow
    await page.unmount()
  }
})
