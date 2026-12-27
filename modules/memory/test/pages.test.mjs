// modules/memory/test/pages.test.mjs
// 四个 Horon 驾驶舱页面的**真实构建产物**（node:vm 里跑 `packages/dsh-harness/dist/` 的
// `client.ConsolePage.js` / `client.GraphPage.js` / `client.SettingsPage.js` /
// `client.MaintenancePage.js`，入口 `client.js` 先 install）。
//
// 搬自旧包 `packages/dsh-horon/client.js` 的四页（旧包没有浏览器侧测试，这些是 ME2 新写的）：
// 入口样式注入与卸载清理、四页挂载渲染（K13 选择器类名 + `data-harness-page`）、请求与错误态、
// 以及每页至少一个真实交互（记忆页准备运行时、配置页保存、图谱页选节点/过滤/读正文、
// 维护页只读命令 + 写操作二次确认 + 历史）。
//
// 前提：先跑过 `dsh-harness:build`（memory 的 project.json test 目标 dependsOn 它）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

/** API 前缀（冻结面）。 */
const API = '/dsh-horon/_dsh'

/** 我们的请求层读 `response.text()`：假响应按这个形状造。 */
const json = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
})

/** 登记表载荷（入口读它决定登记哪些页面；只登记 memory）。 */
const REGISTRY = { rows: [{ moduleId: null, active: true }], activeModules: ['memory'] }

/** 按 `METHOD /suffix` 路由假 fetch（`/dsh-horon/_dsh` 之外一律回空对象）。 */
function makeRuntime(handlers) {
  return createRuntime({
    fetch: async (url, init) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      if (!path.startsWith(API)) {
        const read = handlers[method + ' ' + path]
        if (read) return typeof read === 'function' ? read(init) : read
        if (path === '/api/harness/registry') return json(REGISTRY)
        if (path === '/dsh-horon/api/reviews') return json([{ concept_id: 5, concept_name: '待审示例' }])
        return json({})
      }
      const suffix = path.slice(API.length)
      const key = `${method} ${suffix}`
      const input = { body: bodyOf({ init }) }
      const handler = handlers[key] ?? handlers[suffix]
      if (handler === undefined) throw new Error(`unexpected ${key}`)
      return typeof handler === 'function' ? handler(input) : handler
    },
  })
}

/** 本模块自己的 API 调用（按时间顺序）。 */
function apiCalls(runtime) {
  return runtime.fetches
    .filter((call) => call.url.startsWith(API))
    .map((call) => ({
      path: call.url.slice(API.length),
      method: call.init?.method ?? 'GET',
      body: bodyOf(call),
    }))
}

const tree = (runtime) => runtime.mini.tree
const settleMore = (runtime) => settle(runtime, 10)

/** 挂一页：先装入口（发布套件 + 样式），再加载页面块。 */
async function mountPage(runtime, chunk, exportName) {
  const handle = installEntry(runtime)
  await settleMore(runtime)
  runtime.mountPage(chunk, exportName)
  await settleMore(runtime)
  return handle
}

function button(treeNow, text) {
  const found = findAll(
    treeNow,
    (node) => node.type === 'button' && (textOf(node).includes(text) || node.props['aria-label']?.includes(text)),
  )[0]
  assert.ok(found, `找不到按钮：${text}`)
  return found
}

/** 类名 token 包含（共享组件类与模块钩子类混在同一 `className` 上）。 */
function hasClass(node, token) {
  return String(node.props?.className ?? '').split(/\s+/).includes(token)
}

/** 按字段 label 文案找 `.ds-field`（ui-react `Field` 渲染的字段壳）。 */
function field(treeNow, labelText) {
  const found = findAll(
    treeNow,
    (node) =>
      hasClass(node, 'ds-field') &&
      findAll(node, (inner) => inner.type === 'label' && textOf(inner).includes(labelText)).length > 0,
  )[0]
  assert.ok(found, `找不到字段：${labelText}`)
  return found
}

/** 取字段里的控件（input / textarea / select）。 */
function control(treeNow, labelText, tag = 'input') {
  const inner = findAll(field(treeNow, labelText), (node) => node.type === tag)[0]
  assert.ok(inner, `字段「${labelText}」里没有 ${tag}`)
  return inner
}

async function click(runtime, node) {
  assert.equal(typeof node.props?.onClick, 'function', '节点必须有 onClick')
  node.props.onClick(fakeEvent())
  await settleMore(runtime)
}

async function change(runtime, node, value) {
  assert.equal(typeof node.props?.onChange, 'function', '节点必须有 onChange')
  node.props.onChange(fakeEvent({ target: { value, checked: value === true } }))
  await settleMore(runtime)
}

/* ───────────────────────── 入口：样式 / 文案 / 套件 ───────────────────────── */

test('入口：注入一份 dsh-horon 样式、注册 zh/en 字典并发布套件；卸载时样式与套件一起摘掉', async (t) => {
  const dictionaries = {}
  let lang = 'zh'
  const locale = {
    register(ns, dicts) {
      dictionaries[ns] = dicts
      return () => {
        delete dictionaries[ns]
      }
    },
    bind(ns) {
      return (key, params) => {
        const table = dictionaries[ns]?.[lang] ?? dictionaries[ns]?.zh
        const template = table?.[key]
        if (typeof template !== 'string') return key
        if (params === undefined) return template
        return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) =>
          params[name] === undefined ? match : String(params[name]),
        )
      }
    },
  }
  const runtime = makeRuntime({ 'GET /status': json({ local: { ready: true, python: '/py' } }) })
  const handle = installEntry(runtime, { locale })
  await settleMore(runtime)
  t.after(() => handle.dispose())

  assert.equal(dictionaries['dsh-horon']?.zh?.nav, 'Horon 记忆', '中文 nav 文案原样注册')
  assert.equal(dictionaries['dsh-horon']?.en?.nav, 'Horon memory', '英文 nav 文案原样注册')
  const style = runtime.document.styles.find(
    (node) => node.attributes['data-plugin-css'] === 'dsh-horon/plugin.css',
  )
  assert.ok(style, '注入了一份 data-plugin-css="dsh-horon/plugin.css" 的样式')
  assert.equal(style.attributes['data-plugin'] === 'dsh-horon', true)
  assert.match(style.textContent, /\.dshhw-page/)
  assert.match(style.textContent, /\.dshhw-graph-page/)

  // 页面块此时还没被加载（按需）：先挂「Horon 记忆」块，中文标签来自字典。
  assert.ok(!runtime.loadedFiles().includes('client.ConsolePage.js'), '入口 apply 后页面块仍未加载')
  runtime.mountPage('client.ConsolePage.js', 'ConsolePage')
  await settleMore(runtime)
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon 记忆')

  // 卸载入口：样式整块移除、字典与套件一起摘掉（再挂页面会因套件缺失而报错）。
  handle.dispose()
  assert.equal(style.removed, true, '卸载时把样式整块移除')
  assert.equal(dictionaries['dsh-horon'], undefined, '卸载时撤掉文案字典')
  assert.throws(() => runtime.mountPage('client.ConsolePage.js', 'ConsolePage'), /__dshMemoryKit/)
})

test('入口：切到英文时页面文案与标签走 en 字典（旧包 locale 行为保留）', async (t) => {
  const dict = { zh: { title: 'Horon 记忆', localPanelNote: '中文说明' }, en: { title: 'Horon memory', localPanelNote: 'en note' } }
  const locale = { register() {}, bind: () => (key) => dict.en[key] ?? key }
  const runtime = makeRuntime({ 'GET /status': json({ local: { ready: true, python: '/py' } }) })
  const handle = installEntry(runtime, { locale })
  await settleMore(runtime)
  t.after(() => handle.dispose())
  runtime.mountPage('client.ConsolePage.js', 'ConsolePage')
  await settleMore(runtime)
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon memory')
})

test('入口：页面块按需加载 —— apply 后只加载 client.js，挂页时才加载各自的块', async (t) => {
  const runtime = makeRuntime({
    'GET /status': json({ local: { ready: true, python: '/py' } }),
    'GET /config': json({ config: {}, resolved: {}, editable: true }),
  })
  const handle = installEntry(runtime)
  await settleMore(runtime)
  t.after(() => handle.dispose())
  assert.deepEqual(runtime.loadedFiles(), ['client.js'], '入口 apply 后只有入口块被 materialize（没有页面代码）')
  for (const chunk of ['ConsolePage', 'GraphPage', 'SettingsPage', 'MaintenancePage']) {
    assert.ok(
      !runtime.loadedFiles().includes(`client.${chunk}.js`),
      `入口 apply 不得加载页面块 client.${chunk}.js`,
    )
  }
  runtime.mountPage('client.ConsolePage.js', 'ConsolePage')
  await settleMore(runtime)
  assert.ok(runtime.loadedFiles().includes('client.ConsolePage.js'), '挂页时才按需加载页面块')
})

/* ────────────────────────────── Horon 记忆页 ────────────────────────────── */

test('记忆页：挂载渲染（K13 类名 + 页面标记）、状态条、准备/重试交互与错误态', async (t) => {
  let statusPayload = { local: { ready: true, python: '/py' } }
  const runtime = makeRuntime({
    'GET /status': () => json(statusPayload),
    'GET /graph': json({ nodes: [{ id: 5, name: '关联示例', degree: 4 }], links: [], stats: { tags: 2 } }),
    'POST /prepare': (input) => {
      assert.deepEqual(input.body, {}, 'POST /prepare body 是空对象')
      return json({ ready: true, python: '/py2' })
    },
  })
  const handle = await mountPage(runtime, 'client.ConsolePage.js', 'ConsolePage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dsh-ds')[0]
  assert.ok(root, '根元素是 .dshhw-page.dsh-ds（设计系统作用域）')
  assert.equal(root.props['data-harness-page'], 'memory:dsh-horon', '页面标记是「模块 id:页面 key」')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon 记忆')
  assert.match(textOf(root), /待审示例/)
  assert.match(textOf(root), /关联示例/)
  assert.equal(findAll(root, node => node.props?.['data-horon-view']).length, 6)
  await click(runtime, button(tree(runtime), '详情'))
  assert.match(textOf(tree(runtime)), /运行时已就绪：\/py/, 'LocalStatus 显示就绪与 python 路径')

  await click(runtime, button(tree(runtime), '准备 / 重试运行时'))
  assert.ok(
    apiCalls(runtime).some((call) => call.path === '/prepare' && call.method === 'POST'),
    '点了「准备 / 重试运行时」→ POST /prepare',
  )
  assert.match(textOf(tree(runtime)), /运行时已就绪：\/py2/, '准备后状态条显示新的 python')
  runtime.unmountPage()

  // 失败态：GET /status 500 → 页面显示「操作失败：{message}」。
  const failing = makeRuntime({ 'GET /status': json({ error: 'boom' }, 500) })
  const handle2 = await mountPage(failing, 'client.ConsolePage.js', 'ConsolePage')
  t.after(() => handle2.dispose())
  assert.match(textOf(tree(failing)), /操作失败：boom/)
})

test('记忆页：准备失败与缺少源码分别显示，并停止读取总览数据', async (t) => {
  for (const [local, title] of [[{ state: 'failed', error: 'broken' }, '运行时失败'], [{ available: false }, '缺少源码']]) {
    const runtime = makeRuntime({ 'GET /status': json({ local }) })
    const handle = await mountPage(runtime, 'client.ConsolePage.js', 'ConsolePage')
    t.after(() => handle.dispose())
    const badge = findAll(tree(runtime), node => hasClass(node, 'dshhw-workspace-status'))[0]
    assert.ok(badge)
    assert.ok(findAll(tree(runtime), node => node.type === 'button' && node.props['aria-label']?.includes(title)).length)
    assert.equal(runtime.fetches.some(call => /\/(graph|reviews)$/.test(call.url)), false)
    runtime.unmountPage()
  }
})

/* ────────────────────────────── Horon 配置页 ────────────────────────────── */

const SETTINGS_CONFIG = {
  config: {
    dataDir: '/data/old',
    proxy: 'https://proxy',
    HORON_EMBEDDING_MODEL: 'embed-model',
    HORON_NAMER_MODEL: 'namer-model',
  },
  resolved: { dataDir: '/data/old', dbFile: '/data/old/horon.db', envFile: '/data/old/.env', root: '/src' },
  editable: true,
  defaultDataDir: '~/.horon',
  defaultProxy: 'https://gh-proxy.com',
}

function settingsControl(treeNow, labelText, tag = 'input') {
  const label = findAll(treeNow, (node) => node.type === 'label' && textOf(node) === labelText)[0]
  assert.ok(label?.props.htmlFor, `找不到设置标签：${labelText}`)
  const input = findAll(treeNow, (node) => node.type === tag && node.props?.id === label.props.htmlFor)[0]
  assert.ok(input, `找不到设置控件：${labelText}`)
  return input
}

test('配置页：挂载渲染、保存 POST /config、还原、准备运行时与降级提示', async (t) => {
  const runtime = makeRuntime({
    'GET /config': json(SETTINGS_CONFIG),
    'GET /status': json({ local: { ready: true, python: '/py' } }),
    'POST /config': json({ ok: true }),
    'POST /prepare': json({ ready: true, python: '/py3' }),
  })
  const handle = await mountPage(runtime, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dsh-ds')[0]
  assert.ok(root, '配置页根元素也在 .dshhw-page.dsh-ds 里')
  assert.equal(root.props['data-harness-page'], 'memory:horon-settings')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon 配置')
  assert.match(textOf(root), /实际生效: \/data\/old\/horon\.db · \/data\/old\/\.env · \/src/)
  assert.equal(settingsControl(tree(runtime), '数据目录').props.value, '/data/old')
  assert.equal(settingsControl(tree(runtime), 'HORON_EMBEDDING_MODEL').props.value, 'embed-model')

  // 改数据目录 → 保存 → 请求体带新草稿 + 显示已保存提示。
  await change(runtime, settingsControl(tree(runtime), '数据目录'), '/data/new')
  await click(runtime, button(tree(runtime), '保存'))
  const saveCall = apiCalls(runtime).find((call) => call.path === '/config' && call.method === 'POST')
  assert.ok(saveCall, '点保存 → POST /config')
  assert.equal(saveCall.body?.config?.dataDir, '/data/new', '请求体是当前草稿')
  assert.equal(saveCall.body?.config?.HORON_EMBEDDING_MODEL, 'embed-model', '未改字段原样提交')
  assert.ok(
    findAll(tree(runtime), (node) => hasClass(node, 'ds-alert--ok')).map(textOf).some((text) => /已保存，插件正在重载/.test(text)),
    '保存成功显示「已保存，插件正在重载。」',
  )

  // 还原：回到「上一次保存 / 初始」的草稿（保存后 initial 已更新为刚保存的值）。
  await change(runtime, settingsControl(tree(runtime), '数据目录'), '/data/other')
  await click(runtime, button(tree(runtime), '还原'))
  assert.equal(settingsControl(tree(runtime), '数据目录').props.value, '/data/new')

  // 准备运行时：POST /prepare 带当前草稿。
  await click(runtime, button(tree(runtime), '准备 / 重试运行时'))
  const prepareCall = apiCalls(runtime).find((call) => call.path === '/prepare')
  assert.ok(prepareCall, '点准备运行时 → POST /prepare')
  assert.equal(prepareCall.body?.config?.dataDir, '/data/new')
  runtime.unmountPage()

  // 降级：editable=false 显示 editBlocked；GET /config 失败时显示错误文案。
  const blocked = makeRuntime({
    'GET /config': json({ ...SETTINGS_CONFIG, editable: false }),
    'GET /status': json({ local: { ready: true } }),
  })
  const handle2 = await mountPage(blocked, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle2.dispose())
  assert.match(textOf(blocked.mini.tree), /没有提供配置编辑器/)
  blocked.unmountPage()

  const failing = makeRuntime({ 'GET /config': json({ error: 'cfg boom' }, 500) })
  const handle3 = await mountPage(failing, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle3.dispose())
  assert.match(textOf(failing.mini.tree), /cfg boom/)
})

/* ────────────────────────────── Horon 图谱页 ────────────────────────────── */

const GRAPH = {
  nodes: [
    { id: 1, name: 'alpha', role: 'plain', tags: ['T'], degree: 2, byte_size: 2048, is_active: false },
    { id: 2, name: 'T', role: 'plain', tags: ['T'], degree: 1, byte_size: 10 },
    { id: 3, name: 'sense', role: 'sensor', tags: ['T'], is_active: true, degree: 1 },
    { id: 4, name: 'logicx', role: 'logic', tags: [], degree: 0 },
    { id: 5, name: 'guarded', role: 'guard', tags: ['T'], degree: 1, lifespan: 'session' },
  ],
  links: [
    { source: 1, target: 3, kind: 'directed', status: 'active' },
    { source: 2, target: 1, kind: 'association', status: null },
  ],
  stats: { nodes: 5, links: 2 },
}

test('图谱页：挂载渲染（.dshhw-graph-page + SVG + 图例）、选节点/读正文/关闭详情', async (t) => {
  let readError = false
  const runtime = makeRuntime({
    'GET /graph': json(GRAPH),
    'GET /dsh-horon/api/concepts/1': () => json({ id: 1, content: '## 第一段\n\n正文示例' }),
    'GET /dsh-horon/api/concepts/3': () => readError
      ? json({ detail: 'read boom' }, 500) : json({ id: 3, content: '重试成功' }),
  })
  const handle = await mountPage(runtime, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dshhw-graph-page dsh-ds')[0]
  assert.ok(root, '根元素带 .dshhw-graph-page（K13 基线选择器）')
  assert.equal(root.props['data-harness-page'], 'memory:horon-graph')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon 图谱')
  assert.ok(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-graph-svg')[0], 'SVG 画布在')
  const nodes = findAll(tree(runtime), (node) => node.type === 'g' && node.props?.['data-node-id'] !== undefined)
  assert.equal(nodes.length, 5, '五个节点都画出来')
  assert.equal(nodes.filter(node => node.props.tabIndex === 0).length, 1, '图谱只占一个 Tab 停靠点')
  const legendItems = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-graph-legend-item').map(textOf)
  assert.ok(legendItems.includes('5 节点'), `图例节点数：${JSON.stringify(legendItems)}`)
  assert.ok(legendItems.includes('2 连线'))
  assert.equal(findAll(tree(runtime), (node) => hasClass(node, 'dshhw-graph-detail')).length, 0)
  assert.match(textOf(tree(runtime)), /点击图中的节点查看详情/)

  // 选节点：点 id=1 的 g → 详情面板 + has-detail 布局。
  await click(runtime, nodes.find((node) => node.props['data-node-id'] === 1))
  const detail = findAll(tree(runtime), (node) => hasClass(node, 'dshhw-graph-detail'))[0]
  assert.ok(detail, '点节点打开详情面板')
  assert.equal(textOf(findAll(detail, (node) => node.type === 'h4')[0]), 'alpha')
  assert.match(textOf(detail), /ID1/, '详情列出 ID')
  assert.match(textOf(detail), /角色plain（记忆）/, '详情列出角色中文名')
  assert.match(textOf(detail), /2\.0 KB \(2048 B\)/, '正文大小格式化')
  assert.equal(
    findAll(tree(runtime), (node) => node.props?.className === 'dshhw-graph-body has-detail').length,
    1,
    '画布列变成 has-detail 两栏',
  )

  assert.match(textOf(detail), /第一段正文示例/)
  assert.equal(runtime.fetches.filter(call => call.url.endsWith('/concepts/1')).length, 1)
  assert.equal(apiCalls(runtime).some(call => call.path === '/maintenance/run'), false)
  readError = true
  await click(runtime, nodes.find(node => node.props['data-node-id'] === 3))
  assert.match(textOf(tree(runtime)), /读取正文失败：read boom/)
  assert.doesNotMatch(textOf(tree(runtime)), /正文示例/)
  readError = false
  await click(runtime, button(tree(runtime), '重试'))
  assert.match(textOf(tree(runtime)), /重试成功/)

  // 关闭详情：面板消失、回到 detailHint。
  await click(runtime, button(tree(runtime), '关闭'))
  assert.equal(findAll(tree(runtime), (node) => hasClass(node, 'dshhw-graph-detail')).length, 0)
  assert.match(textOf(tree(runtime)), /点击图中的节点查看详情/)
})

test('图谱页：仅选中时读取，切换节点后较慢的旧正文不能覆盖当前内容', async (t) => {
  let resolveFirst
  const runtime = makeRuntime({
    'GET /graph': json(GRAPH),
    'GET /dsh-horon/api/concepts/1': () => new Promise(resolve => { resolveFirst = resolve }),
    'GET /dsh-horon/api/concepts/2': json({ id: 2, content: '第二节点' }),
  })
  const handle = await mountPage(runtime, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle.dispose())
  const node = id => findAll(tree(runtime), item => item.props?.['data-node-id'] === id)[0]
  node(1).props.onMouseEnter()
  await settleMore(runtime)
  assert.ok(!runtime.fetches.some(call => call.url.includes('/concepts/')))
  await click(runtime, node(1))
  await click(runtime, node(2))
  resolveFirst(json({ id: 1, content: '第一节点' }))
  await settleMore(runtime)
  assert.match(textOf(tree(runtime)), /第二节点/)
  assert.doesNotMatch(textOf(tree(runtime)), /第一节点/)
})

test('图谱页：搜索 / 角色过滤 / 显示 Tag 连线 / 空图 / 加载与失败重试', async (t) => {
  const runtime = makeRuntime({ 'GET /graph': json(GRAPH) })
  const handle = await mountPage(runtime, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle.dispose())

  // 搜索：只剩命中节点，并出现「当前显示 x / y 个节点」。
  const search = control(tree(runtime), '搜索', 'input')
  assert.ok(search)
  const searchField = field(tree(runtime), '搜索')
  assert.ok(findAll(searchField, (node) => node.type === 'input')[0])
  await change(runtime, findAll(searchField, (node) => node.type === 'input')[0], 'sense')
  let ids = findAll(tree(runtime), (node) => node.type === 'g' && node.props?.['data-node-id'] !== undefined).map(
    (node) => node.props['data-node-id'],
  )
  assert.deepEqual(ids, [3], '搜索 sense 只剩命中的 sensor 节点')
  assert.match(textOf(tree(runtime)), /当前显示 1 \/ 5 个节点/)

  // 清空搜索，角色过滤选 guard → 只剩 guarded。
  await change(runtime, findAll(field(tree(runtime), '搜索'), (node) => node.type === 'input')[0], '')
  const roleSelect = findAll(field(tree(runtime), '角色'), (node) => node.type === 'select')[0]
  await change(runtime, roleSelect, 'guard')
  ids = findAll(tree(runtime), (node) => node.type === 'g' && node.props?.['data-node-id'] !== undefined).map(
    (node) => node.props['data-node-id'],
  )
  assert.deepEqual(ids, [5], '角色过滤 guard 只剩守卫节点')
  await change(runtime, findAll(field(tree(runtime), '角色'), (node) => node.type === 'select')[0], '')

  // 阅读路径按需展开，和用户对标签连线的选择相互独立。
  const beforeLines = findAll(tree(runtime), (node) => node.type === 'line').length
  assert.ok(beforeLines > 2, '开 Tag 连线时 tag 辐条让 line 数多于后端两条边')
  const checkbox = findAll(tree(runtime), (node) => node.type === 'input' && node.props?.type === 'checkbox')[0]
  await change(runtime, checkbox, false)
  const edges = () => findAll(tree(runtime), node => node.type === 'line').map(node => node.props.className)
  assert.equal(edges().length, 1)
  assert.match(edges()[0], /link--directed/)
  const alpha = () => findAll(tree(runtime), node => node.props?.['data-node-id'] === 1)[0]
  alpha().props.onMouseEnter()
  await settleMore(runtime)
  assert.ok(edges().some(name => name.includes('link--association')))
  alpha().props.onMouseLeave()
  await settleMore(runtime)
  assert.equal(edges().length, 1)
  await click(runtime, alpha())
  assert.ok(edges().some(name => name.includes('link--association')), '选中后保留阅读路径')
  runtime.unmountPage()

  // 空图：显示 empty 文案（still .dshhw-graph-page）。
  const empty = makeRuntime({ 'GET /graph': json({ nodes: [], links: [], stats: {} }) })
  const handle2 = await mountPage(empty, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle2.dispose())
  assert.match(textOf(empty.mini.tree), /图谱里还没有节点。/)
  assert.ok(findAll(empty.mini.tree, (node) => node.props?.className === 'dshhw-page dshhw-graph-page dsh-ds')[0])
  empty.unmountPage()

  // 加载中：请求未回来时显示「正在加载图谱…」；随后成功渲染。
  let release
  const pending = new Promise((resolve) => {
    release = () => resolve(json(GRAPH))
  })
  let first = true
  const loading = makeRuntime({
    'GET /graph': () => {
      if (first) {
        first = false
        return pending
      }
      return json(GRAPH)
    },
  })
  const handle3 = await mountPage(loading, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle3.dispose())
  assert.match(textOf(loading.mini.tree), /正在加载图谱…/)
  release()
  await settleMore(loading)
  assert.ok(findAll(loading.mini.tree, (node) => node.props?.className === 'dshhw-graph-svg')[0], '请求回来后画出 SVG')
  loading.unmountPage()

  // 失败：显示「加载图谱失败：{message}」+「重试」；点重试重新拉并渲染。
  let fail = true
  const failing = makeRuntime({
    'GET /graph': () => {
      if (fail) {
        fail = false
        return json({ error: 'graph boom' }, 500)
      }
      return json(GRAPH)
    },
  })
  const handle4 = await mountPage(failing, 'client.GraphPage.js', 'GraphPage')
  t.after(() => handle4.dispose())
  assert.match(textOf(failing.mini.tree), /加载图谱失败：graph boom/)
  await click(failing, button(failing.mini.tree, '重试'))
  assert.ok(findAll(failing.mini.tree, (node) => node.props?.className === 'dshhw-graph-svg')[0], '重试后画出 SVG')
})

/* ────────────────────────────── Horon 维护页 ────────────────────────────── */

/** 维护页假接口：记录每次 /maintenance/run，默认成功。 */
function maintenanceRuntime(overrides = {}) {
  const runs = []
  const runtime = makeRuntime({
    'GET /status': json({ local: { ready: true, python: '/py' } }),
    'GET /maintenance/manual?name=horon-cli': json({ path: '/src/.agents/skills/horon-cli/SKILL.md', content: '# horon-cli' }),
    'GET /maintenance/manual?name=horon-circuit': json({ path: '/src/.agents/skills/horon-circuit/SKILL.md', content: '# horon-circuit' }),
    'GET /maintenance/manual?name=horon-plugin': json({ path: '/src/.agents/skills/horon-plugin/SKILL.md', content: '# horon-plugin' }),
    'POST /maintenance/run': (input) => {
      runs.push(input.body)
      const command = input.body?.command
      if (overrides[command] !== undefined) return overrides[command](input)
      if (command === 'list_tags') return json({ ok: true, code: 0, stdout: 'TAG: T\n' })
      return json({ ok: true, code: 0, stdout: `${command} ok` })
    },
  })
  return { runtime, runs }
}

test('维护页：默认节点浏览 + 操作分组与说明书切换 + 只读命令（历史/结果）+ 写操作二次确认（创建 Tag）', async (t) => {
  const { runtime, runs } = maintenanceRuntime()
  const handle = await mountPage(runtime, 'client.MaintenancePage.js', 'MaintenancePage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dsh-ds')[0]
  assert.ok(root, '维护页根元素是 .dshhw-page.dsh-ds')
  assert.equal(root.props['data-harness-page'], 'memory:horon-maintenance')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Horon 维护')
  const tabs = findAll(tree(runtime), (node) => node.props?.role === 'tab')
  assert.deepEqual(tabs.map(textOf), [
    '节点浏览', '编辑与删除', 'Tag 管理', '电路与推荐边',
    '只读维护命令', '最近维护操作', '说明书',
  ])
  assert.equal(tabs[0].props['aria-selected'], true)
  const panel = findAll(tree(runtime), (node) => node.props?.role === 'tabpanel' && !node.props.hidden)[0]
  assert.equal(panel.props.id, tabs[0].props['aria-controls'])
  assert.ok(button(panel, '列出节点'))
  assert.ok(button(panel, '读取详情'))
  assert.equal(findAll(panel, (node) => hasClass(node, 'ds-btn--primary')).length, 1)
  assert.equal(findAll(tree(runtime), (node) => node.type === 'pre').length, 0)
  assert.equal(apiCalls(runtime).some((call) => call.path.startsWith('/maintenance/manual')), false)
  assert.ok(runs.some((run) => run.command === 'list_tags'), 'ready 后自动 POST list_tags')
  await change(runtime, control(tree(runtime), 'Tag 表达式（可选）'), 'T')
  const form = findAll(tree(runtime), (node) => node.type === 'form')[0]
  form.props.onSubmit({ preventDefault() {} })
  await settleMore(runtime)
  assert.deepEqual(runs.find((run) => run.command === 'list_concepts').args, ['--tag', 'T'])

  await click(runtime, button(tree(runtime), '说明书'))
  assert.match(textOf(findAll(tree(runtime), (node) => node.type === 'pre')[0]), /# horon-cli/)
  // 说明书切换：点 horon-plugin → 重新拉对应 SKILL.md。
  await click(runtime, button(tree(runtime), 'horon-plugin'))
  assert.ok(
    apiCalls(runtime).some((call) => call.path === '/maintenance/manual?name=horon-plugin'),
    '切说明书 → GET maintenance/manual?name=horon-plugin',
  )
  assert.match(textOf(findAll(tree(runtime), (node) => node.type === 'pre')[0]), /# horon-plugin/)

  // 只读命令：默认 audit，空参数 → 预览 `horon audit`；点执行 → POST + 历史一条。
  await click(runtime, button(tree(runtime), '只读维护命令'))
  assert.match(textOf(tree(runtime)), /将执行: horon audit/)
  await click(runtime, button(tree(runtime), '执行'))
  const auditRun = runs.find((run) => run.command === 'audit')
  assert.ok(auditRun, '点执行 → POST maintenance/run audit')
  assert.deepEqual(auditRun.args, [])
  assert.match(textOf(tree(runtime)), /命令完成（exit 0）/)
  await click(runtime, button(tree(runtime), '最近维护操作'))
  const historyItem = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-history-item')
    .find((node) => textOf(node).includes('horon audit'))
  assert.ok(historyItem, '最近维护操作记下这一条')
  assert.match(textOf(historyItem), /horon audit/)
  assert.match(textOf(historyItem), /成功/)
  assert.match(textOf(historyItem), /exit 0/)

  // 换命令 compile：填 target → 预览带 --target。
  await click(runtime, button(tree(runtime), '只读维护命令'))
  const commandSelect = findAll(field(tree(runtime), '命令'), (node) => node.type === 'select')[0]
  await change(runtime, commandSelect, 'compile')
  await change(runtime, control(tree(runtime), '目标 target（必填）'), 'goal')
  assert.match(textOf(tree(runtime)), /将执行: horon compile --target goal/)
  await click(runtime, button(tree(runtime), '执行'))
  const compileRun = runs.find((run) => run.command === 'compile')
  assert.ok(compileRun)
  assert.deepEqual(compileRun.args, ['--target', 'goal'])

  await click(runtime, button(tree(runtime), '节点浏览'))
  assert.equal(control(tree(runtime), 'Tag 表达式（可选）').props.value, 'T', '切换分组保留表单')
  // 写操作：填 Tag 名 → 点「创建 Tag」→ 只出现确认面板（不执行）；点确认才 POST；成功后刷新 list_tags。
  await click(runtime, button(tree(runtime), 'Tag 管理'))
  assert.match(textOf(tree(runtime)), /TAG: T/)
  await change(runtime, control(tree(runtime), '创建 Tag（名称必须是已有概念的正式名称）'), 'alpha')
  const listTagsBefore = runs.filter((run) => run.command === 'list_tags').length
  await click(runtime, button(tree(runtime), '创建 Tag'))
  assert.equal(runs.filter((run) => run.command === 'create_tag').length, 0, '先确认，不直接执行')
  const preview = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview')[0]
  assert.equal(textOf(preview), 'horon create_tag alpha', '确认面板显示将执行的完整命令')
  await click(runtime, button(tree(runtime), '确认执行'))
  const createRun = runs.find((run) => run.command === 'create_tag')
  assert.ok(createRun, '确认后 POST maintenance/run create_tag')
  assert.deepEqual(createRun.args, ['alpha'])
  await settleMore(runtime)
  assert.ok(
    runs.filter((run) => run.command === 'list_tags').length > listTagsBefore,
    'create_tag 成功后刷新 Tag 列表（record:false 再拉 list_tags）',
  )
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview').length, 0, '确认面板已关')
})

test('维护页：写操作取消不执行、危险提示、参数校验、删除流程与失败反馈', async (t) => {
  const { runtime, runs } = maintenanceRuntime({
    delete: () => json({ error: 'delete boom' }, 500),
  })
  const handle = await mountPage(runtime, 'client.MaintenancePage.js', 'MaintenancePage')
  t.after(() => handle.dispose())

  // 取消：填 Tag → 点创建 → 点取消 → 无 POST、面板消失。
  await click(runtime, button(tree(runtime), 'Tag 管理'))
  await change(runtime, control(tree(runtime), '创建 Tag（名称必须是已有概念的正式名称）'), 'beta')
  await click(runtime, button(tree(runtime), '创建 Tag'))
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview').length, 1)
  await click(runtime, button(tree(runtime), '取消'))
  assert.equal(runs.filter((run) => run.command === 'create_tag').length, 0, '取消后没有执行写操作')
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview').length, 0)

  // 参数校验：update 的目标以 '-' 开头 → 「参数无效，请检查后重试。」，不弹确认面板。
  await click(runtime, button(tree(runtime), '编辑与删除'))
  await change(runtime, control(tree(runtime), '目标节点（名称 / 别名 / ID）'), '-bad')
  await change(runtime, control(tree(runtime), '追加内容', 'textarea'), 'text')
  await click(runtime, button(tree(runtime), '编辑内容'))
  assert.match(textOf(tree(runtime)), /参数无效，请检查后重试。/)
  assert.equal(runs.filter((run) => run.command === 'update').length, 0)
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview').length, 0)

  // 删除：目标 alpha + 范围 tag + 值 T → 确认面板带危险提示；确认后请求失败显示错误并保留。
  const deleteSection = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-section' && textOf(node).includes('删除节点 / 部分（delete）'))[0]
  const target = findAll(field(deleteSection, '目标节点（名称 / 别名 / ID）'), (node) => node.type === 'input')[0]
  await change(runtime, target, 'alpha')
  const kind = findAll(field(deleteSection, '删除范围'), (node) => node.type === 'select')[0]
  await change(runtime, kind, 'tag')
  const value = findAll(field(tree(runtime), '值（name / tag / inhibition 必填）'), (node) => node.type === 'input')[0]
  await change(runtime, value, 'T')
  const deleteSectionNow = findAll(
    tree(runtime),
    (node) => node.props?.className === 'dshhw-section' && textOf(node).includes('删除节点 / 部分（delete）'),
  )[0]
  await click(runtime, button(deleteSectionNow, '删除'))
  const deletePreview = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-preview')[0]
  assert.equal(textOf(deletePreview), 'horon delete alpha tag T')
  assert.match(textOf(tree(runtime)), /危险操作：删除或改写后无法自动撤销/)
  const confirmDelete = button(tree(runtime), '确认执行')
  assert.ok(hasClass(confirmDelete, 'ds-btn--danger'))
  await click(runtime, confirmDelete)
  const deleteRun = runs.find((run) => run.command === 'delete')
  assert.ok(deleteRun)
  assert.deepEqual(deleteRun.args, ['alpha', 'tag', 'T'])
  assert.match(textOf(tree(runtime)), /操作失败：delete boom/, '写失败时错误显示在页面上')
})

/* ─────────────────── 三模型服务开关 / 已关闭提示（G1：embedding / namer / jev）─────────────────── */

test('配置页：起名 / 语义判定两个外发下拉、三服务状态行与 degraded 提示', async (t) => {
  const config = {
    ...SETTINGS_CONFIG,
    config: {
      ...SETTINGS_CONFIG.config,
      namerMode: 'remote',
      HORON_NAMER_BASE_URL: 'https://namer.example/v1',
    },
  }
  const runtime = makeRuntime({
    'GET /config': json(config),
    'GET /status': json({
      local: { ready: true, python: '/py' },
      outbound: {
        embedding: { mode: 'off', configured: false, degraded: false, lastError: null, suppressed: 0 },
        namer: { mode: 'remote', configured: true, degraded: true, lastError: 'namer boom', suppressed: 0 },
        jev: { mode: 'remote', configured: false, degraded: false, lastError: null, suppressed: 0 },
      },
    }),
    'POST /config': json({ ok: true }),
  })
  const handle = await mountPage(runtime, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle.dispose())

  const namerGroup = button(tree(runtime), '起名（Namer）外发')
  assert.equal(namerGroup.props['aria-expanded'], false)
  const region = findAll(tree(runtime), (node) => node.props?.id === namerGroup.props['aria-controls'])[0]
  assert.equal(region.props.hidden, true)
  assert.equal(region.props['aria-labelledby'], namerGroup.props.id)
  await click(runtime, namerGroup)
  assert.equal(button(tree(runtime), '起名（Namer）外发').props['aria-expanded'], true)
  await click(runtime, button(tree(runtime), '语义判定（Jev）外发'))

  // 两个新下拉的当前值（草稿里没写 jevMode → 默认 off；namerMode 来自 config）。
  assert.equal(settingsControl(tree(runtime), '起名（Namer）外发', 'select').props.value, 'remote')
  assert.equal(settingsControl(tree(runtime), '语义判定（Jev）外发', 'select').props.value, 'off')

  // 状态行：namer remote+configured 显示 baseUrl；jev remote 没 key 显示 noKey；embedding off。
  assert.match(textOf(tree(runtime)), /当前：远程 https:\/\/namer\.example\/v1/, '起名状态行显示配置的 baseUrl')
  assert.match(
    textOf(tree(runtime)),
    /当前：远程已开但没拿到 key（Jev 调用会失败）/,
    '语义判定 remote 但没 key 显示 noKey 状态',
  )
  assert.match(textOf(tree(runtime)), /当前：已关闭（不发嵌入请求）/, '嵌入未开启时显示 off 状态')
  // degraded + lastError → warn 行（文案是「起名失败：{message}」）。
  assert.match(textOf(tree(runtime)), /起名失败：namer boom/, '起名 degraded 且 lastError 显示 warn 行')

  // 改语义判定为 remote → 保存，请求体带 namerMode / jevMode（旧字段照常提交）。
  await change(runtime, settingsControl(tree(runtime), '语义判定（Jev）外发', 'select'), 'remote')
  await click(runtime, button(tree(runtime), '语义判定（Jev）外发'))
  assert.equal(button(tree(runtime), '语义判定（Jev）外发').props['aria-expanded'], false)
  await click(runtime, button(tree(runtime), '保存'))
  const saveCall = apiCalls(runtime).find((call) => call.path === '/config' && call.method === 'POST')
  assert.ok(saveCall, '点保存 → POST /config')
  assert.equal(saveCall.body?.config?.namerMode, 'remote', '保存提交 namerMode')
  assert.equal(saveCall.body?.config?.jevMode, 'remote', '保存提交 jevMode')
})

test('维护页：模型服务外发行 + 服务关闭时显示「已关闭，未发送」与 notice', async (t) => {
  const runtime = makeRuntime({
    'GET /status': json({
      local: { ready: true, python: '/py' },
      outbound: {
        embedding: { mode: 'off', configured: false, degraded: false, lastError: null, suppressed: 0 },
        namer: { mode: 'remote', configured: true, degraded: false, lastError: null, suppressed: 0 },
        jev: { mode: 'off', configured: false, degraded: false, lastError: null, suppressed: 0 },
      },
    }),
    'GET /maintenance/manual?name=horon-cli': json({ path: '/src/.agents/skills/horon-cli/SKILL.md', content: '# horon-cli' }),
    'GET /maintenance/manual?name=horon-circuit': json({ path: '/src/.agents/skills/horon-circuit/SKILL.md', content: '# horon-circuit' }),
    'GET /maintenance/manual?name=horon-plugin': json({ path: '/src/.agents/skills/horon-plugin/SKILL.md', content: '# horon-plugin' }),
    'POST /maintenance/run': (input) => {
      const command = input.body?.command
      if (command === 'list_tags') return json({ ok: true, code: 0, stdout: 'TAG: T\n' })
      if (command === 'suggest_name') {
        return json({
          ok: true,
          code: 0,
          stdout: '',
          stderr: '',
          skipped: true,
          notice: 'Namer（起名）已关闭（默认）：未发送。suggest_name 需要 Namer。',
        })
      }
      return json({ ok: true, code: 0, stdout: `${command} ok` })
    },
  })
  const handle = await mountPage(runtime, 'client.MaintenancePage.js', 'MaintenancePage')
  t.after(() => handle.dispose())

  // `/status.outbound` 存在时，页面显示三个模型服务的外发状态。
  assert.match(
    textOf(tree(runtime)),
    /模型服务外发：嵌入 已关闭（默认） · 起名 已开启 · 语义判定 已关闭（默认）/,
    '维护页显示三个模型服务的 on/off 状态',
  )

  // 切到 suggest_name（需要 Namer）并执行：服务关闭时不 spawn，结果显示「已关闭，未发送」+ notice。
  await click(runtime, button(tree(runtime), '只读维护命令'))
  const commandSelect = findAll(field(tree(runtime), '命令'), (node) => node.type === 'select')[0]
  await change(runtime, commandSelect, 'suggest_name')
  await change(runtime, control(tree(runtime), '概念（必填）'), 'alpha')
  await click(runtime, button(tree(runtime), '执行'))
  assert.match(textOf(tree(runtime)), /已关闭，未发送（exit 0）/, 'skipped 结果显示「已关闭，未发送」而不是「命令失败」')
  assert.match(textOf(tree(runtime)), /Namer（起名）已关闭（默认）：未发送。/, 'stdout 位置显示后端 notice')
  assert.doesNotMatch(textOf(tree(runtime)), /命令失败/, '服务关闭不算命令失败')
})
