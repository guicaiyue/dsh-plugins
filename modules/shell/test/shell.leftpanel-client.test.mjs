// modules/shell/test/shell.leftpanel-client.test.mjs —— 左侧面板浏览器半边（mountLeftpanel）。
// 搬自旧包 packages/dsh-leftpanel/test/client-boundaries.test.mjs 的用例，并加严：
//   - 投影/归一化是纯函数，逐条断言；
//   - 集合模式挂载、卡片双列逐行摊、溢出条目、键盘环、选中项失效降级；
//   - **bug ① 回归**：运行时关掉集合模式后，注入的行/卡片/钉标记/折起的「更多」必须清掉
//     （K12a 独立复现的 bug）；
//   - 设置页 section 的渲染、开关只写自己那一半、失效记录；
//   - 首屏镜像两个键的名字与格式（冻结），宿主成功读是权威、失败保留镜像并标 load；
//   - 可重入：dispose 后再 mount 不留重复样式/行/卡片。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COLLECTION_ATTR,
  COLLECTION_MIRROR_KEY,
  Element,
  HIDE_ATTR,
  MIRROR_KEY,
  MORE_HIDE_ATTR,
  PIN_ATTR,
  STATE_PATH,
  buildSidebar,
  createEnv,
  findAll,
  okJson,
  reportRows,
  withLeftpanel,
} from './helpers/leftpanel-dom.mjs'

const panels = (...ids) => ids.map((id, order) => ({ id, label: id[0].toUpperCase() + id.slice(1), order }))
const rowsOf = (...ids) => ids.map((id) => id[0].toUpperCase() + id.slice(1))

/** 类名单词判定：migrate-shell 之后本模块钩子（`.lp-*`）与共享 kit 类名（`.ds-*`）同挂一个元素。 */
const hasClass = (node, name) => String(node.props?.className ?? '').split(' ').includes(name)
/** DOM 元素的类名分词（同一份夹具里 DOM 元素直接带 `className` 字符串）。 */
const classTokens = (element) => String(element?.className ?? '').split(/\s+/).filter(Boolean)

/** 一个跟着 POST 走的假宿主：把补丁合并进 doc，像真宿主一样回整份文档。 */
function fakeHost(initial = {}) {
  const doc = {
    version: 1,
    hidden: initial.hidden ?? [],
    collection: initial.collection ?? { enabled: true, selectedId: null },
  }
  return {
    doc,
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') {
        const patch = JSON.parse(init.body)
        if (patch.hidden !== undefined) doc.hidden = patch.hidden
        if (patch.collection !== undefined) doc.collection = patch.collection
      }
      return okJson({ version: 1, hidden: [...doc.hidden], collection: { ...doc.collection } })
    },
  }
}

// ── 纯函数 ───────────────────────────────────────────────────────────────

test('投影按 order 排序、一 id 一行、标签解析与外壳一致', async () => {
  const { projectPanels } = await import('../src/client/leftpanel/state.ts')
  // `entriesOfSlot` 的形状是 `{ options }` 包装（与外壳一致）；直接传裸选项不算数。
  const raw = [
    { id: 'schedules', label: 'Schedules', order: 10 },
    { id: 'plugins', label: () => 'Plugins', order: 0 },
    { id: 'plugins', label: 'Plugins (duplicate)', order: 5 },
    { id: 'mcp', label: 'MCP', order: 5 },
    { label: 'No id', order: 1 },
    null,
    { id: 'bad-order', label: 'Bad order', order: 'nope' },
    { id: 'null-label', label: null, order: 20 },
    { id: 'number-label', label: 42, order: 21 },
    {
      id: 'throwing-label',
      label: () => {
        throw new Error('boom')
      },
      order: 22,
    },
  ]
  const projected = projectPanels(raw.map((entry) => (entry === null ? entry : { options: entry })))
  assert.deepEqual(projected, [
    { id: 'plugins', label: 'Plugins' },
    { id: 'bad-order', label: 'Bad order' },
    { id: 'mcp', label: 'MCP' },
    { id: 'schedules', label: 'Schedules' },
    { id: 'null-label', label: 'null-label' },
    { id: 'number-label', label: '42' },
    { id: 'throwing-label', label: 'throwing-label' },
  ])
})

test('归一化边界：只认干净 id、去重排序、集合设置缺省为开', async () => {
  const { normalizeIds, normalizeCollection } = await import('../src/client/leftpanel/state.ts')
  assert.deepEqual(normalizeIds(['b', 'a', 'a']), ['a', 'b'])
  assert.deepEqual(normalizeIds([' a b ', '', 42, null, 'ok']), ['ok'])
  assert.deepEqual(normalizeIds('nope'), [])
  assert.deepEqual(normalizeIds(['x'.repeat(121)]), [])
  assert.deepEqual(normalizeCollection(undefined), { enabled: true, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: 'true' }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ enabled: false, selectedId: ' has space ' }), { enabled: false, selectedId: null })
  assert.deepEqual(normalizeCollection({ selectedId: ' horon ' }), { enabled: true, selectedId: 'horon' })
  assert.deepEqual(normalizeCollection('nope'), { enabled: true, selectedId: null })
})

// ── 隐藏集 / 行列表遍历 ──────────────────────────────────────────────────

test('隐藏的行拿到标记，其余不拿（0.1.x 裸按钮与 0.2.x 包裹式各跑一遍）', async () => {
  for (const wrapped of [false, true]) {
    await withLeftpanel(
      {
        entries: [
          { id: 'plugins', label: 'Plugins', order: 0 },
          { id: 'token-dashboard', label: 'Token usage', order: 5 },
          { id: 'left-panel', label: 'Left menu', order: 7 },
        ],
        rows: ['Plugins', 'Token usage', 'Left menu'],
        hidden: ['token-dashboard'],
        collection: { enabled: false, selectedId: null },
        wrapped,
      },
      async (run) => {
        assert.deepEqual(reportRows(run.nav), [
          { label: 'Plugins', hidden: false },
          { label: 'Token usage', hidden: true },
          { label: 'Left menu', hidden: false },
        ])
        const marked = [...run.nav.children].filter((node) => node.hasAttribute(HIDE_ATTR))
        assert.equal(marked.length, 1)
        if (wrapped) {
          assert.equal(marked[0].tagName, 'DIV', '0.2.x 标记打在包装盒上')
          assert.equal(marked[0].firstElementChild.hasAttribute(HIDE_ATTR), false, '行按钮自己不动')
          assert.equal(marked[0].firstElementChild.getAttribute('aria-label'), 'Token usage')
        } else {
          assert.equal(marked[0].tagName, 'BUTTON')
        }
      },
    )
  }
})

test('行数与投影对不上时退回按名字隐藏；名字也对不上就一行都不藏', async () => {
  await withLeftpanel(
    {
      entries: [
        { id: 'plugins', label: 'Plugins', order: 0 },
        { id: 'token-dashboard', label: 'Token usage', order: 5 },
        { id: 'left-panel', label: 'Left menu', order: 7 },
      ],
      rows: ['Plugins', 'Ghost', 'Token usage', 'Left menu'],
      hidden: ['plugins'],
      collection: { enabled: false, selectedId: null },
    },
    async (run) => {
      assert.deepEqual(reportRows(run.nav), [
        { label: 'Plugins', hidden: true },
        { label: 'Ghost', hidden: false },
        { label: 'Token usage', hidden: false },
        { label: 'Left menu', hidden: false },
      ])
    },
  )

  await withLeftpanel(
    {
      entries: [
        { id: 'plugins', label: 'Plugins', order: 0 },
        { id: 'token-dashboard', label: 'Token usage', order: 5 },
        { id: 'left-panel', label: 'Left menu', order: 7 },
      ],
      rows: ['Alpha', 'Beta', 'Gamma'],
      hidden: ['token-dashboard'],
      collection: { enabled: false, selectedId: null },
    },
    async (run) => {
      assert.equal(reportRows(run.nav).some((row) => row.hidden), false, '名字对不上宁可不藏')
    },
  )
})

test('没有行列表（侧栏没渲染）时什么都不做也不抛', async () => {
  await withLeftpanel(
    { entries: [], rows: [], hidden: ['plugins'], collection: { enabled: false, selectedId: null } },
    async (run) => {
      assert.equal(run.nav.children.length, 0)
      assert.equal(run.collectionRow(), null)
      assert.equal(run.card(), null)
      assert.deepEqual(reportRows(run.nav), [])
    },
  )
})

// ── 集合模式 ─────────────────────────────────────────────────────────────

test('集合模式默认开：一行留在列表顶上，面板行全折起，行列表被钉住，卡片挂在 body 上', async () => {
  await withLeftpanel({ entries: panels('plugins', 'schedules', 'archify'), rows: rowsOf('plugins', 'schedules', 'archify') }, async (run) => {
    const row = run.collectionRow()
    assert.ok(row, '集合行必须注入')
    assert.equal(row.parentElement, run.nav)
    assert.equal(run.nav.children[0], row, '它坐在被折起的行上面')
    for (const item of reportRows(run.nav)) assert.equal(item.hidden, true, `${item.label} 折起来`)
    assert.equal(run.nav.hasAttribute(PIN_ATTR), true, '钉的是行列表，不是行')
    assert.equal(row.hasAttribute(PIN_ATTR), false)
    const card = run.card()
    assert.ok(card, '卡片挂在 body 上')
    assert.equal(card.hidden, true, '点开前是关着的')
  })
})

test('集合模式关着：不注入行/卡片，面板行照常可见；用户隐藏集仍生效', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      hidden: ['plugins'],
      collection: { enabled: false, selectedId: null },
    },
    async (run) => {
      assert.equal(run.collectionRow(), null)
      assert.equal(run.card(), null)
      assert.equal(run.nav.hasAttribute(PIN_ATTR), false)
      assert.deepEqual(reportRows(run.nav), [
        { label: 'Plugins', hidden: true },
        { label: 'Schedules', hidden: false },
      ])
    },
  )
})

test('bug ① 回归：运行时关掉集合模式，注入的行/卡片/钉标记/折起的「更多」都清掉，行恢复可见', async () => {
  const host = fakeHost()
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      launcher: true,
      wrapped: true,
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      assert.ok(run.collectionRow(), '开着一行')
      assert.ok(run.card(), '卡片挂着')
      assert.equal(run.nav.hasAttribute(PIN_ATTR), true, '行列表钉着')
      assert.equal(run.nav.lastElementChild.getAttribute(MORE_HIDE_ATTR), '', '「更多」折着')
      assert.equal(run.docListeners.get('pointerdown')?.size ?? 0, 1, '文档级点外面监听在')
      for (const item of reportRows(run.nav)) assert.equal(item.hidden, true)

      // 用户在设置页把「集合模式」关掉。
      run.handle.actions.toggleCollection()
      await run.flush()

      assert.equal(run.collectionRow(), null, '注入的行必须被摘掉（旧实现在这里漏了）')
      assert.equal(run.card(), null, '浮层卡片必须被摘掉')
      assert.equal(run.nav.hasAttribute(PIN_ATTR), false, '行列表不能还钉着')
      assert.equal(run.nav.lastElementChild.hasAttribute(MORE_HIDE_ATTR), false, '「更多」必须放回来')
      assert.equal(run.docListeners.get('pointerdown')?.size ?? 0, 0, '文档级监听器必须摘掉，开关不能越堆越多')
      for (const item of reportRows(run.nav)) assert.equal(item.hidden, false, `${item.label} 恢复可见`)
      assert.deepEqual(
        run.fetchCalls.filter((call) => call.init?.method === 'POST').map((call) => JSON.parse(call.init.body)),
        [{ collection: { enabled: false, selectedId: null } }],
        '只写集合那一半',
      )

      // 再打开：重新注入一份（不是旧的残留），而且只此一份。
      run.handle.actions.toggleCollection()
      await run.flush()
      assert.equal(run.nav.children.filter((node) => node.getAttribute(COLLECTION_ATTR) !== null).length, 1)
      assert.ok(run.collectionRow())
      assert.ok(run.card())
      assert.equal(run.nav.hasAttribute(PIN_ATTR), true)
      assert.equal(run.nav.lastElementChild.getAttribute(MORE_HIDE_ATTR), '')
      assert.equal(run.docListeners.get('pointerdown')?.size ?? 0, 1, '监听器只有一个')
      for (const item of reportRows(run.nav)) assert.equal(item.hidden, true)
    },
  )
})

test('卡片逐行铺两列（不是列优先），溢出的动作条目排在面板后面', async () => {
  for (const count of [1, 2, 3, 4]) {
    const ids = Array.from({ length: count }, (_, index) => `p${index}`)
    await withLeftpanel(
      {
        entries: ids.map((id, order) => ({ id, label: `P${order}`, order })),
        rows: ids.map((_, index) => `P${index}`),
      },
      async (run) => {
        const columns = run.card().querySelector('.lp-fly-cols').children
        const left = columns[0].children.map((item) => item.getAttribute('data-id'))
        const right = columns[1].children.map((item) => item.getAttribute('data-id'))
        assert.deepEqual(left, ids.filter((_, index) => index % 2 === 0), `左列（${count} 行）`)
        assert.deepEqual(right, ids.filter((_, index) => index % 2 === 1), `右列（${count} 行）`)
      },
    )
  }
})

test('外壳「更多」的条目进卡片第二层（接在面板后面），启动器折起；关模式放回来', async () => {
  const menuItems = ['Browse more', 'Create plugin'].map((label) => {
    const item = new Element('DIV')
    item.setAttribute('role', 'menuitem')
    item.setAttribute('aria-label', label)
    return item
  })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules', 'archify'),
      rows: rowsOf('plugins', 'schedules', 'archify'),
      launcher: true,
      menuItems,
    },
    async (run) => {
      await run.wait(80)
      const columns = run.card().querySelector('.lp-fly-cols').children
      const left = columns[0].children
      const right = columns[1].children
      const reading = []
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        if (left[index] !== undefined) reading.push(left[index])
        if (right[index] !== undefined) reading.push(right[index])
      }
      assert.deepEqual(
        reading.map((item) => item.querySelector('.lp-fly-item-name').textContent),
        ['Plugins', 'Schedules', 'Archify', 'Browse more', 'Create plugin'],
      )
      assert.equal(run.nav.lastElementChild.getAttribute(MORE_HIDE_ATTR), '')

      run.handle.actions.toggleCollection()
      await run.flush()
      assert.equal(run.nav.lastElementChild.hasAttribute(MORE_HIDE_ATTR), false, '关掉后「更多」放回来')
    },
  )
})

test('选中项消失时降级成「没有选中」；选中项还在时行与卡片都标出它', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: 'ghost' },
    },
    async (run) => {
      const row = run.collectionRow()
      assert.equal(row.getAttribute('aria-label'), '集合')
      assert.equal(row.getAttribute('data-has-selection'), 'false')
      const card = run.card()
      assert.equal(card.querySelectorAll('.lp-fly-item').filter((item) => item.getAttribute('data-selected') === 'true').length, 0)
    },
  )

  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: 'plugins' },
    },
    async (run) => {
      const row = run.collectionRow()
      assert.equal(row.getAttribute('aria-label'), '集合 / Plugins')
      assert.equal(row.getAttribute('data-has-selection'), 'true')
      const selected = run
        .card()
        .querySelectorAll('.lp-fly-item')
        .filter((item) => item.getAttribute('data-selected') === 'true')
      assert.deepEqual(selected.map((item) => item.getAttribute('data-id')), ['plugins'])
    },
  )
})

test('点集合行：没选中时只开卡片、不导航、不落盘；有选中时打开面板并落盘选中项', async () => {
  const host = fakeHost({ collection: { enabled: true, selectedId: null } })
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), fetchImpl: host.fetchImpl },
    async (run) => {
      await run.flush()
      const row = run.collectionRow()
      row.click()
      assert.deepEqual(run.layoutCalls, [], '首次使用不导航')
      assert.equal(run.card().hidden, false, '它把卡片露出来')
      assert.equal(row.getAttribute('aria-expanded'), 'true')
      assert.equal(run.fetchCalls.filter((call) => call.init?.method === 'POST').length, 0)
    },
  )

  const host2 = fakeHost({ collection: { enabled: true, selectedId: 'plugins' } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: 'plugins' },
      fetchImpl: host2.fetchImpl,
    },
    async (run) => {
      await run.flush()
      run.collectionRow().click()
      assert.deepEqual(run.layoutCalls, ['plugins'], '选中的那一行打开它')
      assert.equal(run.card().hidden, true, '并关掉卡片')
      await run.flush()
      const post = run.fetchCalls.find((call) => call.init?.method === 'POST')
      assert.ok(post)
      assert.equal(post.url, STATE_PATH)
      assert.deepEqual(JSON.parse(post.init.body), { collection: { enabled: true, selectedId: 'plugins' } })
    },
  )
})

test('卡片里点面板条目：走 layout 服务；没有 layout 时退回点真实行', async () => {
  const host = fakeHost()
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), fetchImpl: host.fetchImpl },
    async (run) => {
      await run.flush()
      run.collectionRow().click()
      const item = run.card().querySelectorAll('.lp-fly-item').find((node) => node.getAttribute('data-id') === 'schedules')
      assert.ok(item)
      item.click()
      assert.deepEqual(run.layoutCalls, ['schedules'])
      assert.equal(run.card().hidden, true)
    },
  )

  // layout.selectPanel 抛错 → 退路是点真实行。
  const host2 = fakeHost()
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      fetchImpl: host2.fetchImpl,
      layoutThrows: true,
    },
    async (run) => {
      await run.flush()
      run.collectionRow().click()
      const clicks = []
      const realRow = run.nav.children.find((node) => node.getAttribute('aria-label') === 'Schedules')
      realRow.addEventListener('click', () => clicks.push('schedules'))
      const item = run.card().querySelectorAll('.lp-fly-item').find((node) => node.getAttribute('data-id') === 'schedules')
      item.click()
      assert.deepEqual(clicks, ['schedules'], 'layout 不可用时点真实行')
    },
  )
})

test('键盘：↓ 走环、→ 换列、Enter 打开、Esc 关掉并把焦点还给行', async () => {
  const host = fakeHost({ collection: { enabled: true, selectedId: 'plugins' } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules', 'archify'),
      rows: rowsOf('plugins', 'schedules', 'archify'),
      collection: { enabled: true, selectedId: 'plugins' },
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      const row = run.collectionRow()
      const card = run.card()
      row.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
      assert.equal(card.hidden, false, '↓ 打开卡片')
      const items = card.querySelectorAll('.lp-fly-item')
      assert.equal(items.length, 3)
      const focused = () => items.find((item) => item.getAttribute('data-focus') === 'true')
      const focusedLabel = () => focused()?.querySelector('.lp-fly-item-name').textContent
      assert.equal(focusedLabel(), 'Plugins', '焦点落在第一项')

      // 逐行摊开：左列 Plugins / Archify，右列 Schedules → 环是 Plugins、Schedules、Archify。
      card.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
      assert.equal(focusedLabel(), 'Schedules', '↓ 沿环走一步（同视觉行的右列）')
      card.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
      assert.equal(focusedLabel(), 'Archify', '→ 沿环再走一步')
      card.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
      assert.equal(focusedLabel(), 'Archify', '到端点就停，不绕圈')

      card.dispatchEvent({ type: 'keydown', key: 'Escape' })
      assert.equal(card.hidden, true, 'Esc 关卡片')
      assert.equal(row.getAttribute('aria-expanded'), 'false')
      assert.equal(focused(), undefined, '卡片里不留高亮')

      row.dispatchEvent({ type: 'keydown', key: 'Enter' })
      assert.equal(card.hidden, false, 'Enter 再打开')
      assert.equal(focusedLabel(), 'Plugins', '重新打开时高亮回到第一项')
      card.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
      card.dispatchEvent({ type: 'keydown', key: 'Enter' })
      assert.deepEqual(run.layoutCalls, ['schedules'], 'Enter 打开当前高亮项')
    },
  )
})

test('点外面关掉卡片；卡片在时行列表仍是钉住的', async () => {
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules') },
    async (run) => {
      await run.flush()
      run.collectionRow().click()
      assert.equal(run.card().hidden, false)
      run.documentStub.dispatchEvent({ type: 'pointerdown', target: run.body })
      assert.equal(run.card().hidden, true, '点外面关掉卡片')
    },
  )
})

test('折叠轨（窄侧栏）：行只留字形，选中项打角标标记', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: 'plugins' },
      rail: true,
    },
    async (run) => {
      const row = run.collectionRow()
      assert.equal(row.getAttribute('data-collapsed'), 'true')
      assert.equal(row.getAttribute('data-has-selection'), 'true')
    },
  )
})

// ── 首屏镜像与宿主权威 ───────────────────────────────────────────────────

test('两个存储键的名字与格式是冻结的；镜像里的脏数据被归一化', async () => {
  assert.equal(MIRROR_KEY, 'dsh-leftpanel:hidden')
  assert.equal(COLLECTION_MIRROR_KEY, 'dsh-leftpanel:collection')

  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      rawHidden: JSON.stringify(['plugins', 'plugins', ' bad id ', '', 42, 'schedules']),
      rawCollection: JSON.stringify({ enabled: false, selectedId: null }),
      fetchImpl: () => Promise.reject(new Error('no host')),
    },
    async (run) => {
      assert.deepEqual([...run.snapshot().hidden], ['plugins', 'schedules'])
      assert.deepEqual(reportRows(run.nav), [
        { label: 'Plugins', hidden: true },
        { label: 'Schedules', hidden: true },
      ])
      assert.deepEqual({ ...run.snapshot().collection }, { enabled: false, selectedId: null })
    },
  )

  await withLeftpanel(
    {
      entries: panels('plugins'),
      rows: rowsOf('plugins'),
      rawHidden: '{not json',
      rawCollection: '{not json',
      fetchImpl: () => Promise.reject(new Error('no host')),
    },
    async (run) => {
      assert.deepEqual([...run.snapshot().hidden], [])
      assert.deepEqual({ ...run.snapshot().collection }, { enabled: true, selectedId: null }, '坏的集合镜像回到默认（开）')
      assert.ok(run.collectionRow() !== null, '默认开 → 注入集合行')
    },
  )
})

test('宿主读成功时它是权威：覆盖镜像，并把两个键写成宿主的值', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      hidden: ['plugins'],
      collection: { enabled: true, selectedId: 'plugins' },
      fetchImpl: async () => okJson({ version: 1, hidden: [], collection: { enabled: true, selectedId: null } }),
    },
    async (run) => {
      await run.flush()
      assert.deepEqual([...run.snapshot().hidden], [])
      assert.deepEqual({ ...run.snapshot().collection }, { enabled: true, selectedId: null })
      assert.equal(run.snapshot().error, null)
      assert.deepEqual(JSON.parse(run.localStorage.getItem(MIRROR_KEY)), [])
      assert.deepEqual(JSON.parse(run.localStorage.getItem(COLLECTION_MIRROR_KEY)), { enabled: true, selectedId: null })
      assert.equal(run.collectionRow().getAttribute('aria-label'), '集合', '宿主的选中项赢过镜像')
    },
  )
})

test('宿主读失败时保留镜像并标 load（改动只活在这个标签页）', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      hidden: ['plugins'],
      collection: { enabled: false, selectedId: null },
    },
    async (run) => {
      await run.flush()
      assert.equal(run.snapshot().error, 'load')
      assert.deepEqual([...run.snapshot().hidden], ['plugins'])
      assert.deepEqual(reportRows(run.nav), [
        { label: 'Plugins', hidden: true },
        { label: 'Schedules', hidden: false },
      ])
    },
  )
})

// ── 设置页 section ───────────────────────────────────────────────────────

test('设置页：开关只写自己那一半；隐藏集镜像与 POST 都是排序后的数组', async () => {
  const host = fakeHost()
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), fetchImpl: host.fetchImpl },
    async (run) => {
      await run.flush()
      const switches = () => findAll(run.renderSection(), (node) => typeof node.props?.onToggle === 'function')

      const hidePlugins = switches().find((node) => String(node.props.label).startsWith('Plugins —'))
      assert.ok(hidePlugins, '每个面板行有自己的开关')
      assert.equal(hidePlugins.props.checked, true)
      hidePlugins.props.onToggle()
      await run.flush()
      let posts = run.fetchCalls.filter((call) => call.init?.method === 'POST')
      assert.equal(posts.length, 1)
      assert.deepEqual(JSON.parse(posts[0].init.body), { hidden: ['plugins'] })
      assert.deepEqual([...run.snapshot().hidden], ['plugins'])
      assert.deepEqual(JSON.parse(run.localStorage.getItem(MIRROR_KEY)), ['plugins'])
      assert.deepEqual(
        reportRows(run.nav).find((row) => row.label === 'Plugins'),
        { label: 'Plugins', hidden: true },
        '集合模式下所有面板行仍折着（隐藏集只影响关掉集合模式后的表现）',
      )

      const collectionSwitch = switches().find((node) => String(node.props.label).startsWith('集合模式 —'))
      assert.ok(collectionSwitch, '集合模式有自己的开关')
      collectionSwitch.props.onToggle()
      await run.flush()
      posts = run.fetchCalls.filter((call) => call.init?.method === 'POST')
      assert.equal(posts.length, 2)
      assert.deepEqual(JSON.parse(posts[1].init.body), { collection: { enabled: false, selectedId: null } })
      assert.deepEqual({ ...run.snapshot().collection }, { enabled: false, selectedId: null })
      assert.deepEqual([...run.snapshot().hidden], ['plugins'], '隐藏集没被动过')
    },
  )
})

test('设置页：失效记录列出来，清除只留还活着的 id；没有面板时显示空态', async () => {
  const host = fakeHost({ hidden: ['ghost', 'plugins'], collection: { enabled: false, selectedId: null } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      hidden: ['ghost', 'plugins'],
      collection: { enabled: false, selectedId: null },
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      const tree = run.renderSection()
      const stale = findAll(tree, (node) => node.props?.['data-section'] === 'stale')
      assert.equal(stale.length, 1, '失效记录列出来')
      assert.ok(findAll(stale[0], (node) => node.children?.includes('ghost')).length > 0)

      const clear = findAll(stale[0], (node) => hasClass(node, 'lp-act'))[0]
      assert.ok(clear)
      clear.props.onClick()
      await run.flush()
      const post = run.fetchCalls.find((call) => call.init?.method === 'POST')
      assert.deepEqual(JSON.parse(post.init.body), { hidden: ['plugins'] })
      assert.deepEqual([...run.snapshot().hidden], ['plugins'])
      assert.equal(findAll(run.renderSection(), (node) => node.props?.['data-section'] === 'stale').length, 0)
    },
  )

  await withLeftpanel({ entries: [], rows: [], collection: { enabled: false, selectedId: null } }, async (run) => {
    const tree = run.renderSection()
    const panelsSection = findAll(tree, (node) => node.props?.['data-section'] === 'panels')[0]
    assert.ok(panelsSection)
    assert.equal(findAll(panelsSection, (node) => hasClass(node, 'lp-empty')).length, 1, '没有面板时显示空态')
    assert.equal(findAll(tree, (node) => node.props?.['data-section'] === 'fixed').length, 1, '固定控件照常列出')
  })
})

test('设置页：文案走 locale 座位；缺 key 时用兜底译者（不会漏出 leftPanel. 前缀）', async () => {
  await withLeftpanel(
    { entries: panels('plugins'), rows: rowsOf('plugins'), collection: { enabled: false, selectedId: null } },
    async (run) => {
      const tree = run.renderSection((key) => `t:${key}`)
      const head = findAll(tree, (node) => node.props?.className === 'lp-h1')[0]
      assert.equal(head.children[0], 't:title')
      const root = findAll(tree, (node) => node.props?.className === 'lp-root dsh-ds')[0]
      assert.ok(root, '页面根带 .lp-root 与 .dsh-ds 作用域')
      const noT = run.renderSection()
      const fallbackHead = findAll(noT, (node) => node.props?.className === 'lp-h1')[0]
      assert.equal(fallbackHead.children[0], '左栏菜单', '没传 t 时用兜底译者')
      const html = JSON.stringify(noT)
      assert.doesNotMatch(html, /leftPanel\./, '兜底译文里不漏出命名空间前缀')
    },
  )
})

test('设置页：开关的可访问名用真实文案（不再是缺失的 show/hide key）', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins'),
      rows: rowsOf('plugins'),
      hidden: ['plugins'],
      collection: { enabled: false, selectedId: null },
    },
    async (run) => {
      const switches = findAll(run.renderSection(), (node) => typeof node.props?.onToggle === 'function')
      const pluginSwitch = switches.find((node) => String(node.props.label).startsWith('Plugins —'))
      assert.ok(pluginSwitch)
      assert.equal(pluginSwitch.props.label, 'Plugins — 已隐藏')
      assert.equal(pluginSwitch.props.checked, false, '隐藏了 → 开关是关的')
      assert.doesNotMatch(String(pluginSwitch.props.label), /leftPanel\./)
    },
  )
})

// ── 注册、样式、可重入 ──────────────────────────────────────────────────

test('注册：一个 settings.section（id left-panel / order 18 / locale leftPanel），effect 标签都带 left-panel:', async () => {
  await withLeftpanel({ entries: panels('plugins'), rows: rowsOf('plugins') }, async (run) => {
    assert.equal(run.slotRegistrations.length, 1, '只注册一个设置页 section')
    const section = run.slotRegistrations[0]
    assert.equal(section.options.name, 'settings.section')
    assert.equal(section.options.id, 'left-panel')
    assert.equal(section.options.order, 18)
    assert.equal(section.options.locale, 'leftPanel')
    assert.equal(section.options.key, undefined, 'section 不带 key')
    assert.equal(section.options.inject, undefined, '不自己声明 inject（会与 locale 座位冲突）')
    assert.equal(section.options.label(), '左栏菜单')
    assert.equal(typeof section.component, 'function')

    assert.ok(run.effects.length > 0)
    for (const label of run.effects) {
      assert.match(label, /^left-panel: /, `effect "${label}" 要带命名空间`)
    }
    assert.ok(run.effects.includes('left-panel: dictionaries'))
    assert.ok(run.effects.includes('left-panel: styles'))
    assert.ok(run.effects.includes('left-panel: host state'))
  })
})

test('文案：注册 zh/en 两份键集相同的字典，非空', async () => {
  await withLeftpanel({ entries: panels('plugins'), rows: rowsOf('plugins') }, async (run) => {
    assert.equal(run.localeRegistrations.length, 1)
    const { namespace, dictionaries } = run.localeRegistrations[0]
    assert.equal(namespace, 'leftPanel')
    const zhKeys = Object.keys(dictionaries.zh).sort()
    const enKeys = Object.keys(dictionaries.en).sort()
    assert.deepEqual(zhKeys, enKeys)
    for (const key of zhKeys) {
      assert.equal(typeof dictionaries.zh[key], 'string')
      assert.equal(typeof dictionaries.en[key], 'string')
      assert.notEqual(dictionaries.zh[key].trim(), '')
      assert.notEqual(dictionaries.en[key].trim(), '')
    }
    assert.equal(dictionaries.zh.nav, '左栏菜单')
    assert.equal(dictionaries.en.nav, 'Left menu')
    assert.equal(dictionaries.zh.collectionNav, '集合')
  })
})

test('样式：一条 <style>、带隐藏规则与集合/卡片规则、无远程资源；卸载时移除', async () => {
  await withLeftpanel({ entries: panels('plugins'), rows: rowsOf('plugins') }, async (run) => {
    assert.equal(run.styles.length, 1, '只注入一个 style 元素')
    const style = run.styles[0]
    const css = style.textContent
    assert.match(css, /\[data-dsh-leftpanel-hidden\]\s*\{\s*display:\s*none !important/, '隐藏规则')
    assert.match(css, /\.lp-root\b/)
    assert.match(css, /\[data-dsh-leftpanel-collection\]/)
    assert.match(css, /\.lp-coll\b/)
    assert.match(css, /\.lp-fly\b/)
    assert.match(css, /\.lp-fly-cols\b/)
    assert.match(css, /\.lp-panel\{[^}]*overflow:hidden/, '设置页容器保留自己的布局规则（卡片外观来自 ds-card）')
    assert.doesNotMatch(css, /\.lp-panel\{[^}]*position:fixed/, '设置页容器不能变成浮层')
    assert.match(css, /\.lp-fly\{position:fixed/, '浮层自己拥有 fixed 定位')
    assert.doesNotMatch(css, /\.lp-switch|\.lp-knob/, '开关皮肤来自共享 kit 的 ds-switch（不再自带）')
    assert.match(css, /\.lp-fly\[hidden\]\{display:none\}/, 'ds-menu 的 display 会盖掉 [hidden]，这条必须留着')
    assert.match(
      css,
      /@media \(prefers-reduced-motion:reduce\)\{\.lp-coll,\.lp-coll-chev\{transition:none\}\}/,
      '模块自己的过渡在减少动效下关掉（ds-* 由 kit 的规则兜）',
    )
    // 颜色只认角色变量；唯一的例外是外壳拥有的行列表节点（不在 `.dsh-ds` 子树里），
    // 它走「角色变量 → 宿主 token」的回退链。
    assert.match(css, /\[data-dsh-leftpanel-pinned\]\{[^}]*--dsw-alias-bg-module-platform/, '外壳节点按回退链取色')
    const withoutPinned = css.replace(/\[data-dsh-leftpanel-pinned\]\{[^}]*\}/, '')
    assert.doesNotMatch(withoutPinned, /--dsw-/, '其余规则一律用角色变量，不再依赖宿主 token')
    assert.doesNotMatch(css, /@import/)
    assert.doesNotMatch(css, /url\(\s*['"]?https?:/)
    assert.equal(style.getAttribute('data-plugin'), 'dsh-leftpanel')

    run.handle.dispose()
    assert.equal(style.parentElement, null, '卸载时把样式整块摘掉')
  })
})

test('可重入：dispose 后再 mount 不留重复样式/行/卡片，卸载把隐藏标记与行都复原', async () => {
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), launcher: true },
    async (run) => {
      assert.equal(run.styles.length, 1)
      assert.equal(run.nav.children.filter((node) => node.getAttribute(COLLECTION_ATTR) !== null).length, 1)
      run.handle.dispose()
      assert.equal(run.nav.children.filter((node) => node.getAttribute(COLLECTION_ATTR) !== null).length, 0, '行摘掉')
      assert.equal(run.body.children.length, 0, '卡片摘掉')
      assert.equal(run.nav.hasAttribute(PIN_ATTR), false)
      assert.equal(run.nav.lastElementChild.hasAttribute(MORE_HIDE_ATTR), false)
      assert.equal(run.docListeners.get('pointerdown')?.size ?? 0, 0)
      for (const item of reportRows(run.nav)) assert.equal(item.hidden, false, '卸载后行都恢复可见')

      // 根行关掉再打开：重新 mount 一份，只有一份副作用。
      const again = run.mount()
      assert.equal(run.styles.length, 2, '新的一份样式（旧的已摘）')
      assert.equal(again.element.row()?.parentElement, run.nav)
      assert.equal(run.nav.children.filter((node) => node.getAttribute(COLLECTION_ATTR) !== null).length, 1)
      assert.equal(run.body.children.filter((node) => node.getAttribute('data-dsh-leftpanel-card') !== null).length, 1)
      assert.equal(run.docListeners.get('pointerdown')?.size ?? 0, 1)
      for (const item of reportRows(run.nav)) assert.equal(item.hidden, true)
    },
  )
})

test('行观察器：集合模式开着时挂着，关掉且没有隐藏项时断开，卸载也断开', async () => {
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), collection: { enabled: true, selectedId: null } },
    async (run) => {
      const active = run.observers.filter((observer) => observer.disconnected === false && observer.target !== null)
      assert.equal(active.length, 1, '集合模式开着 → 观察器挂着')

      run.handle.actions.toggleCollection()
      await run.flush()
      assert.equal(
        run.observers.filter((observer) => observer.disconnected === false && observer.target !== null).length,
        0,
        '关掉且隐藏集为空 → 观察器断开',
      )

      run.handle.actions.toggle('plugins')
      await run.flush()
      assert.equal(
        run.observers.filter((observer) => observer.disconnected === false && observer.target !== null).length,
        1,
        '有隐藏项 → 观察器又挂上',
      )
    },
  )

  await withLeftpanel({ entries: panels('plugins'), rows: rowsOf('plugins') }, async (run) => {
    const observer = run.observers.find((candidate) => candidate.disconnected === false)
    assert.ok(observer)
    run.handle.dispose()
    assert.equal(observer.disconnected, true, '卸载断开观察器')
  })
})

test('选中的面板被打开走 layout；设置页渲染的树里带集合开关、面板开关与固定控件', async () => {
  await withLeftpanel(
    { entries: panels('plugins', 'schedules'), rows: rowsOf('plugins', 'schedules'), collection: { enabled: false, selectedId: null } },
    async (run) => {
      const tree = run.renderSection()
      const collectionRow = findAll(tree, (node) => node.props?.['data-row'] === 'collection')[0]
      assert.ok(collectionRow, '集合模式在面板表顶上一行')
      const panelRows = findAll(tree, (node) => node.props?.className === 'lp-row' && node.props?.['data-hidden'] !== undefined)
      assert.equal(panelRows.length, 2, '两个面板行')
      const fixedRows = findAll(findAll(tree, (node) => node.props?.['data-section'] === 'fixed')[0], (node) => node.props?.className === 'lp-row')
      assert.equal(fixedRows.length, 5, '五个固定控件只列不给开关')
      assert.equal(findAll(fixedRows[0], (node) => node.props?.role === 'switch').length, 0)
      assert.equal(findAll(tree, (node) => hasClass(node, 'lp-note')).length, 1, '说明块还在')
      assert.ok(hasClass(findAll(tree, (node) => hasClass(node, 'lp-note'))[0], 'ds-card'), '说明块用共享卡片 ds-card')
    },
  )
})

// ── DSG6 阶段 4（migrate-shell）：浮层语义 + 共享 kit ───────────────────

test('卡片：弹层语义（role=dialog / aria-modal / 标题关联 / tabindex=-1）与共享 kit 类名', async () => {
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: 'plugins' },
    },
    async (run) => {
      const row = run.collectionRow()
      const card = run.card()
      assert.equal(card.getAttribute('role'), 'dialog')
      assert.equal(card.getAttribute('aria-modal'), 'true', '浮层按模态对话框播报')
      assert.equal(card.getAttribute('tabindex'), '-1', '浮层自己可聚焦（没有子项时 Tab 圈仍有着落）')
      assert.equal(card.getAttribute('id'), 'dsh-leftpanel-card')
      assert.equal(row.getAttribute('aria-controls'), 'dsh-leftpanel-card', '行指向它控制的浮层')
      assert.equal(row.getAttribute('aria-haspopup'), 'dialog')
      const titleId = card.getAttribute('aria-labelledby')
      assert.ok(titleId, '要有标题关联')
      const title = card.querySelector('.lp-fly-title')
      assert.ok(title, '读屏标题元素在（视觉上藏起来）')
      assert.equal(title.getAttribute('id'), titleId, 'aria-labelledby 指向它')
      assert.equal(title.tagName, 'H2')
      assert.equal(title.textContent, '集合', '标题复用 locale 的 collectionNav（不新增文案键）')
      assert.equal(run.card().hidden, true, '点开前是关着的')

      assert.ok(classTokens(card).includes('lp-fly'), '冻结的 .lp-fly 钩子还在')
      assert.ok(classTokens(card).includes('dsh-ds'), '带设计变量作用域')
      // kit 的浮层规则是 `.dsh-ds .ds-menu`：作用域要挂在祖先上，`ds-menu` 在卡片内层
      // （同挂一个元素不匹配——卡片挂 body 下，外面没有 `.dsh-ds` 子树）。
      const menu = card.querySelector('.ds-menu')
      assert.ok(menu, '浮层外观来自共享 ds-menu')
      assert.ok(classTokens(menu).includes('lp-fly-menu'))
      assert.equal(menu.firstElementChild, title, '标题在菜单结构最前（两列条目与底部提示照原结构排）')
      assert.equal(card.firstElementChild, menu, '卡片里就是这层菜单（定位壳只留 fixed）')
      const items = card.querySelectorAll('.lp-fly-item')
      assert.equal(items.length, 2, '两个面板条目')
      for (const item of items) assert.ok(classTokens(item).includes('ds-menu__item'), '条目外观来自 ds-menu__item')
      const selected = items.find((item) => item.getAttribute('data-id') === 'plugins')
      assert.ok(selected)
      assert.equal(selected.getAttribute('data-state'), 'checked', '选中项用 kit 菜单的已选中态')
      assert.equal(selected.getAttribute('data-selected'), 'true', '模块自己的选中钩子还在')
      const notSelected = items.find((item) => item.getAttribute('data-id') === 'schedules')
      assert.equal(notSelected.getAttribute('data-state'), null)
      assert.equal(notSelected.getAttribute('data-selected'), null)
      assert.ok(card.querySelectorAll('.ds-kbd').length >= 1, '底部键帽用共享 ds-kbd')
      assert.match(run.styles[0].textContent, /\.lp-fly-title\{position:absolute;width:1px/, '标题视觉上藏起来')
    },
  )
})

test('卡片：点击/键盘打开把焦点移进浮层；Esc 关掉把焦点还给行，且不会立刻重开', async () => {
  const host = fakeHost({ collection: { enabled: true, selectedId: null } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: null },
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      const row = run.collectionRow()
      const card = run.card()
      const items = card.querySelectorAll('.lp-fly-item')
      assert.equal(run.documentStub.activeElement, run.body, '打开前焦点在 body')

      row.click()
      assert.equal(card.hidden, false)
      assert.equal(row.getAttribute('aria-expanded'), 'true')
      assert.equal(run.documentStub.activeElement, items[0], '点击打开 → 焦点移进浮层第一项')
      assert.equal(items[0].getAttribute('data-focus'), 'true')

      // Esc：关掉 + 焦点回行；「聚焦即打开」被压住，卡片不会弹回来
      card.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} })
      assert.equal(card.hidden, true)
      assert.equal(row.getAttribute('aria-expanded'), 'false')
      assert.equal(run.documentStub.activeElement, row, '焦点还给行')
      assert.equal(items[0].hasAttribute('data-focus'), false, '关掉时清掉键盘高亮')

      // 行上再按 ↓ 重新打开：焦点与高亮都回到第一项
      row.dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {} })
      assert.equal(card.hidden, false)
      assert.equal(run.documentStub.activeElement, items[0])
      assert.equal(items[0].getAttribute('data-focus'), 'true')

      // 换焦点再回到行：抑制只压住程序化还焦点那一次，之后「聚焦即打开」照常
      const otherRow = run.nav.children.find((node) => node !== row && node.getAttribute('aria-label') === 'Schedules')
      otherRow.focus()
      card.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} })
      otherRow.focus()
      row.focus()
      assert.equal(card.hidden, false, '行重新拿到焦点仍能打开卡片')
      assert.equal(run.documentStub.activeElement, items[0], '焦点跟着进浮层')
    },
  )
})

test('卡片：悬停打开不抢焦点；指针离开延迟关闭不挪焦点；点外面只关卡片', async () => {
  const host = fakeHost({ collection: { enabled: true, selectedId: null } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: null },
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      const row = run.collectionRow()
      const card = run.card()
      const other = run.nav.children.find((node) => node.getAttribute('aria-label') === 'Schedules')
      other.focus()

      row.dispatchEvent({ type: 'pointerenter' })
      assert.equal(card.hidden, false, '悬停打开')
      assert.equal(run.documentStub.activeElement, other, '悬停不抢焦点（别打断正在别处输入的人）')
      assert.equal(card.querySelector('.lp-fly-item').getAttribute('data-focus'), 'true', '高亮仍落第一项，箭头可接着走')

      card.dispatchEvent({ type: 'pointerleave' })
      await run.wait(220)
      assert.equal(card.hidden, true, '指针离开延迟后关掉')
      assert.equal(run.documentStub.activeElement, other, '关掉不挪焦点')

      row.dispatchEvent({ type: 'pointerenter' })
      assert.equal(card.hidden, false)
      run.documentStub.dispatchEvent({ type: 'pointerdown', target: run.body })
      assert.equal(card.hidden, true, '点外面关掉')
      assert.equal(run.documentStub.activeElement, other, '点外面不抢焦点')
    },
  )
})

test('卡片：Tab / Shift+Tab 在浮层内循环（弹层焦点圈），不在边缘时不拦截', async () => {
  const host = fakeHost({ collection: { enabled: true, selectedId: null } })
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: true, selectedId: null },
      fetchImpl: host.fetchImpl,
    },
    async (run) => {
      await run.flush()
      const row = run.collectionRow()
      const card = run.card()
      const items = card.querySelectorAll('.lp-fly-item')
      assert.equal(items.length, 2, '两个可聚焦项')
      row.click()
      assert.equal(run.documentStub.activeElement, items[0])

      const press = (key, shiftKey) => {
        let prevented = 0
        card.dispatchEvent({ type: 'keydown', key, shiftKey, preventDefault() { prevented += 1 } })
        return prevented
      }
      assert.equal(press('Tab', false), 0, '首项不是末项 → 交给浏览器正常走')
      items[1].focus()
      assert.equal(press('Tab', false), 1)
      assert.equal(run.documentStub.activeElement, items[0], '末项 Tab 回绕到首项')
      items[0].focus()
      assert.equal(press('Tab', true), 1)
      assert.equal(run.documentStub.activeElement, items[1], '首项 Shift+Tab 回绕到末项')
      // 焦点停在卡片本身（tabindex=-1）：Tab 进首项、Shift+Tab 进末项
      card.focus()
      assert.equal(press('Tab', false), 1)
      assert.equal(run.documentStub.activeElement, items[0])
      card.focus()
      assert.equal(press('Tab', true), 1)
      assert.equal(run.documentStub.activeElement, items[1])
    },
  )
})

test('卡片：键盘环把高亮行滚进视口（默认 smooth；prefers-reduced-motion 时不传 smooth）', async () => {
  const base = {
    entries: panels('plugins', 'schedules'),
    rows: rowsOf('plugins', 'schedules'),
    collection: { enabled: true, selectedId: null },
  }
  await withLeftpanel(base, async (run) => {
    await run.flush()
    run.collectionRow().click()
    const card = run.card()
    const items = card.querySelectorAll('.lp-fly-item')
    card.dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {} })
    assert.equal(items[1].scrollCalls?.length, 1, '移动键盘高亮就把目标行滚进视口')
    assert.deepEqual(items[1].scrollCalls[0], { block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  })
  await withLeftpanel({ ...base, reducedMotion: true }, async (run) => {
    await run.flush()
    run.collectionRow().click()
    const card = run.card()
    const items = card.querySelectorAll('.lp-fly-item')
    card.dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {} })
    assert.equal(items[1].scrollCalls?.length, 1)
    assert.equal(items[1].scrollCalls[0].behavior, undefined, 'prefers-reduced-motion 时不传 smooth')
    assert.equal(items[1].scrollCalls[0].block, 'nearest')
  })
})

test('设置页：重复皮肤用共享 kit（ds-switch / ds-btn / ds-badge / ds-card / ds-alert / ds-empty），模块钩子保留', async () => {
  // 宿主读失败 → 顶部错误提示条
  await withLeftpanel(
    {
      entries: panels('plugins', 'schedules'),
      rows: rowsOf('plugins', 'schedules'),
      collection: { enabled: false, selectedId: null },
      fetchImpl: () => Promise.reject(new Error('down')),
    },
    async (run) => {
      await run.flush()
      assert.equal(run.snapshot().error, 'load')
      const tree = run.renderSection()
      assert.ok(findAll(tree, (node) => node.props?.className === 'lp-root dsh-ds')[0], '设置页根保留 .lp-root.dsh-ds 作用域')

      const alert = findAll(tree, (node) => hasClass(node, 'lp-err'))[0]
      assert.ok(alert, '错误提示条还在')
      assert.ok(hasClass(alert, 'ds-alert') && hasClass(alert, 'ds-alert--danger'), '提示条用共享 ds-alert')
      assert.equal(alert.props.role, 'alert')
      assert.equal(findAll(alert, (node) => hasClass(node, 'ds-alert__text')).length, 1, '正文结构照 StatusAlert')

      const switches = findAll(tree, (node) => typeof node.props?.onToggle === 'function')
      assert.ok(switches.length >= 2, '集合开关 + 面板开关')
      for (const sw of switches) {
        // 开关是函数组件：展开一次看它画出来的按钮（树本身只到 `<Switch>` 元素为止）。
        const button = sw.type(sw.props)
        assert.equal(button.props.className, 'ds-switch', '开关外观全交给 ds-switch（不再自己写 lp-switch/lp-knob）')
        assert.equal(button.props.role, 'switch')
        assert.equal(button.props['aria-checked'], sw.props.checked ? 'true' : 'false')
        assert.equal(button.props['data-state'], sw.props.checked ? 'checked' : 'unchecked')
        assert.equal(button.props['aria-label'], sw.props.label, '可访问名仍是真实文案')
        assert.equal(findAll(button, (node) => node.props?.className === 'ds-switch__thumb').length, 1, '滑块用 ds-switch__thumb')
      }

      const reset = findAll(tree, (node) => hasClass(node, 'lp-act'))[0]
      assert.ok(reset, '复位按钮还在')
      assert.ok(hasClass(reset, 'ds-btn'), '按钮外观用共享 ds-btn')
      assert.ok(hasClass(reset, 'ds-btn--sm') && hasClass(reset, 'ds-btn--neutral'))

      const hiddenBadge = findAll(tree, (node) => hasClass(node, 'lp-state') && node.props?.['data-tone'] === 'hidden')[0]
      assert.ok(hiddenBadge)
      assert.ok(hasClass(hiddenBadge, 'ds-badge') && hasClass(hiddenBadge, 'ds-badge--warn'), '隐藏态徽标用 ds-badge--warn')
      const shownBadge = findAll(tree, (node) => hasClass(node, 'lp-state') && node.props?.['data-tone'] === 'shown')[0]
      assert.ok(shownBadge)
      assert.ok(hasClass(shownBadge, 'ds-badge'))
      assert.equal(hasClass(shownBadge, 'ds-badge--warn'), false)

      const panelBoxes = findAll(tree, (node) => hasClass(node, 'lp-panel'))
      assert.ok(panelBoxes.length >= 1)
      for (const panelBox of panelBoxes) assert.ok(hasClass(panelBox, 'ds-card'), '面板容器用共享 ds-card')
      const note = findAll(tree, (node) => hasClass(node, 'lp-note'))[0]
      assert.ok(hasClass(note, 'ds-card'), '说明块用共享 ds-card')
    },
  )

  await withLeftpanel({ entries: [], rows: [], collection: { enabled: false, selectedId: null } }, async (run) => {
    const empty = findAll(run.renderSection(), (node) => hasClass(node, 'lp-empty'))[0]
    assert.ok(empty)
    assert.ok(hasClass(empty, 'ds-empty'), '空态用共享 ds-empty')
    assert.equal(findAll(empty, (node) => node.props?.className === 'ds-empty__text').length, 1)
  })
})
