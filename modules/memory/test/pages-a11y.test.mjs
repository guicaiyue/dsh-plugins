// modules/memory/test/pages-a11y.test.mjs
// 六页迁移到 `@dsh-harness/ui-react` 之后的可访问性 / 交互状态回归（真实构建产物）。
//
// 覆盖（按页面实际有的交互面）：
//   - 表单字段：ui-react `Field` 的 label ↔ 控件 id 关联、hint 的 `aria-describedby`；
//   - 提交中：按钮 `disabled` + `aria-busy`，失败后 `role="alert"` 错误条并恢复可点；
//   - 成功/处理中备注：`role="status"`（非紧急播报）；
//   - reduced-motion：模块样式表带 `prefers-reduced-motion` 块，关掉图谱节点形状过渡。
//
// 工作台窄屏导航用共享 Drawer，真实浏览器切换覆盖在 K13。
//
// 前提：先跑过 `dsh-harness:build`（mod-memory:test dependsOn 它）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

const REGISTRY = { rows: [{ moduleId: null, active: true }], activeModules: ['memory'] }

const json = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
})

/** 按 `METHOD <完整 path>` 路由假 fetch；登记表与未知路径回安全默认。 */
function makeRuntime(handlers) {
  return createRuntime({
    fetch: async (url, init) => {
      const path = String(url).split('?')[0]
      const method = init?.method ?? 'GET'
      if (path === '/api/harness/registry') return json(REGISTRY)
      const handler = handlers[`${method} ${path}`]
      if (handler === undefined) return json({})
      return typeof handler === 'function' ? handler({ path, method, body: bodyOf({ init }) }) : handler
    },
  })
}

const tree = (runtime) => runtime.mini.tree
const settleMore = (runtime) => settle(runtime, 10)

function hasClass(node, token) {
  return String(node.props?.className ?? '').split(/\s+/).includes(token)
}

async function mountPage(runtime, chunk, exportName) {
  const handle = installEntry(runtime)
  await settleMore(runtime)
  runtime.mountPage(chunk, exportName)
  await settleMore(runtime)
  return handle
}

function button(node, text) {
  const found = findAll(node, (item) => item.type === 'button' && textOf(item).includes(text))[0]
  assert.ok(found, `找不到按钮：${text}`)
  return found
}

function control(node, labelText, tag = 'input') {
  const field = findAll(
    node,
    (item) =>
      hasClass(item, 'ds-field') &&
      findAll(item, (inner) => inner.type === 'label' && textOf(inner).includes(labelText)).length > 0,
  )[0]
  assert.ok(field, `找不到字段：${labelText}`)
  const inner = findAll(field, (item) => item.type === tag)[0]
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

/** 带默认值的 Settings 配置（/config 响应）。 */
const SETTINGS_CONFIG = {
  config: {
    dataDir: '/data/old',
    proxy: '',
    embeddingMode: 'off',
    HORON_EMBEDDING_BASE_URL: '',
    HORON_EMBEDDING_MODEL: 'embed-model',
    HORON_EMBEDDING_API_KEY: '',
    HORON_NAMER_MODE: 'off',
    HORON_NAMER_BASE_URL: '',
    HORON_NAMER_MODEL: '',
    HORON_NAMER_API_KEY: '',
    HORON_JEV_MODE: 'off',
    HORON_JEV_BASE_URL: '',
    HORON_JEV_MODEL: '',
  },
  resolved: { dataDir: '/data/old', dbFile: '/data/old/horon.db', envFile: '/data/old/.env', root: '/src' },
  editable: true,
  defaultDataDir: '~/.horon',
  defaultProxy: 'https://gh-proxy.com',
}

const REVIEWS = [
  {
    concept_id: 1,
    concept_name: 'alpha',
    role: 'plain',
    is_creation: true,
    created_at: '2026-12-22T01:00:00+00:00',
    changes: [{ field: 'content', original_value: null, current_value: 'new body' }],
  },
]

test('表单字段：label htmlFor 与控件 id 关联，hint 走 aria-describedby，无错误时不标 aria-invalid', async (t) => {
  const runtime = makeRuntime({
    'GET /dsh-horon/_dsh/config': json(SETTINGS_CONFIG),
    'GET /dsh-horon/_dsh/status': json({ local: { ready: true, python: '/py' } }),
  })
  const handle = await mountPage(runtime, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle.dispose())

  const fieldNode = findAll(
    tree(runtime),
    (node) =>
      hasClass(node, 'ds-settings-row') &&
      findAll(node, (inner) => inner.type === 'label' && textOf(inner).includes('数据目录')).length > 0,
  )[0]
  assert.ok(fieldNode, '数据目录字段存在')
  const label = findAll(fieldNode, (node) => node.type === 'label')[0]
  const input = findAll(fieldNode, (node) => node.type === 'input')[0]
  assert.ok(label && input, '字段里有 label 与 input')
  assert.ok(input.props.id, '设置行控件有 id')
  assert.equal(label.props.htmlFor, input.props.id, 'label htmlFor 指向控件 id')
  assert.equal(
    input.props['aria-describedby'],
    `${input.props.id}-hint`,
    'hint 通过 aria-describedby 关联到控件',
  )
  const hint = findAll(fieldNode, (node) => node.props?.id === `${input.props.id}-hint`)[0]
  assert.ok(hint, 'hint 节点带派生 id')
  assert.match(textOf(hint), /默认：/, 'hint 文案在字段里')
  assert.equal(input.props['aria-invalid'], undefined, '没有错误时不标 aria-invalid')

  // 无 hint 的字段（图谱搜索）只做 label 关联，不挂 aria-describedby。
  runtime.unmountPage()
  const graph = makeRuntime({
    'GET /dsh-horon/_dsh/graph': json({ nodes: [], links: [], stats: {} }),
  })
  const graphHandle = await mountPage(graph, 'client.GraphPage.js', 'GraphPage')
  t.after(() => graphHandle.dispose())
  const searchField = findAll(
    tree(graph),
    (node) =>
      hasClass(node, 'ds-field') &&
      findAll(node, (inner) => inner.type === 'label' && textOf(inner).includes('搜索')).length > 0,
  )[0]
  const searchLabel = findAll(searchField, (node) => node.type === 'label')[0]
  const searchInput = findAll(searchField, (node) => node.type === 'input')[0]
  assert.equal(searchLabel.props.htmlFor, searchInput.props.id)
  assert.equal(searchInput.props['aria-describedby'], undefined, '没有 hint/error 时不挂 aria-describedby')
})

test('配置页：保存中按钮 disabled + aria-busy，失败显示 role="alert" 并恢复可点；成功提示是 role="status"', async (t) => {
  let resolveSave
  const pendingSave = new Promise((resolve) => {
    resolveSave = resolve
  })
  const runtime = makeRuntime({
    'GET /dsh-horon/_dsh/config': json(SETTINGS_CONFIG),
    'GET /dsh-horon/_dsh/status': json({ local: { ready: true, python: '/py' } }),
    'POST /dsh-horon/_dsh/config': () => pendingSave,
  })
  const handle = await mountPage(runtime, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => handle.dispose())

  await click(runtime, button(tree(runtime), '保存'))
  const busyButton = button(tree(runtime), '保存中')
  assert.equal(busyButton.props.disabled, true, '提交中按钮禁用（防重复提交）')
  assert.equal(busyButton.props['aria-busy'], true, '提交中按钮标 aria-busy')

  resolveSave(json({ error: 'save boom' }, 500))
  await settleMore(runtime)
  const alert = findAll(tree(runtime), (node) => node.props?.role === 'alert')[0]
  assert.ok(alert, '保存失败显示 role="alert" 错误条')
  assert.match(textOf(alert), /save boom/, '错误条带后端消息')
  assert.equal(button(tree(runtime), '保存').props.disabled, false, '失败后按钮恢复可点')

  // 成功路径：ok 语气提示默认 role="status"（非紧急播报）。
  runtime.unmountPage()
  const ok = makeRuntime({
    'GET /dsh-horon/_dsh/config': json(SETTINGS_CONFIG),
    'GET /dsh-horon/_dsh/status': json({ local: { ready: true, python: '/py' } }),
    'POST /dsh-horon/_dsh/config': json({ ok: true }),
  })
  const okHandle = await mountPage(ok, 'client.SettingsPage.js', 'SettingsPage')
  t.after(() => okHandle.dispose())
  await click(ok, button(tree(ok), '保存'))
  const status = findAll(tree(ok), (node) => node.props?.role === 'status').map(textOf)
  assert.ok(status.some((text) => /已保存，插件正在重载/.test(text)), '成功提示是 role="status"')
})

test('审核页：同意中按钮 disabled + aria-busy，备注先「处理中」后 role="status" 成功文案', async (t) => {
  let resolveApprove
  const pendingApprove = new Promise((resolve) => {
    resolveApprove = resolve
  })
  const runtime = makeRuntime({
    'GET /dsh-horon/api/reviews': json(REVIEWS),
    'POST /dsh-horon/api/reviews/1/approve': () => pendingApprove,
  })
  const handle = await mountPage(runtime, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => handle.dispose())

  const card = findAll(tree(runtime), (node) => hasClass(node, 'dshhw-review-item'))[0]
  assert.ok(card, '待审卡片在')
  await click(runtime, button(card, '同意'))
  const busyButton = button(tree(runtime), '同意')
  assert.equal(busyButton.props.disabled, true, '处理中「同意」禁用')
  assert.equal(busyButton.props['aria-busy'], true, '处理中「同意」标 aria-busy')
  assert.equal(button(tree(runtime), '回滚').props.disabled, true, '同意处理中不能回滚同一项')
  const busyNote = findAll(tree(runtime), (node) => node.props?.role === 'status').map(textOf)
  assert.ok(busyNote.some((text) => text.includes('处理中')), '处理中备注在 role="status" 里')

  resolveApprove(json({ message: '已同意' }))
  await settleMore(runtime)
  const doneNote = findAll(tree(runtime), (node) => node.props?.role === 'status').map(textOf)
  assert.ok(doneNote.some((text) => text.includes('已同意')), '成功后备注换成返回 message')
  assert.equal(button(tree(runtime), '同意').props.disabled, false, '完成后按钮恢复可点')
})

test('维护页：确认写操作提交中 确认/取消 disabled + aria-busy，失败 role="alert" 并恢复可点', async (t) => {
  let resolveCreate
  const pendingCreate = new Promise((resolve) => {
    resolveCreate = resolve
  })
  const runtime = makeRuntime({
    'GET /dsh-horon/_dsh/status': json({ local: { ready: true, python: '/py' } }),
    'GET /dsh-horon/_dsh/maintenance/manual': json({
      path: '/src/.agents/skills/horon-cli/SKILL.md',
      content: '# horon-cli',
    }),
    'POST /dsh-horon/_dsh/maintenance/run': (input) => {
      const command = input.body?.command
      if (command === 'list_tags') return json({ ok: true, code: 0, stdout: 'TAG: T' })
      if (command === 'create_tag') return pendingCreate
      return json({ ok: true, code: 0, stdout: `${String(command)} ok` })
    },
  })
  const handle = await mountPage(runtime, 'client.MaintenancePage.js', 'MaintenancePage')
  t.after(() => handle.dispose())

  await click(runtime, button(tree(runtime), 'Tag 管理'))
  await change(
    runtime,
    control(tree(runtime), '创建 Tag（名称必须是已有概念的正式名称）'),
    'alpha',
  )
  await click(runtime, button(tree(runtime), '创建 Tag'))
  const preview = findAll(tree(runtime), (node) => hasClass(node, 'dshhw-preview'))[0]
  assert.equal(textOf(preview), 'horon create_tag alpha', '确认面板显示将执行的完整命令')

  await click(runtime, button(tree(runtime), '确认执行'))
  const busyButton = button(tree(runtime), '执行中')
  assert.equal(busyButton.props.disabled, true, '提交中「确认执行」禁用（防重复写库）')
  assert.equal(busyButton.props['aria-busy'], true, '提交中「确认执行」标 aria-busy')
  assert.equal(button(tree(runtime), '取消').props.disabled, true, '提交中「取消」禁用')

  resolveCreate(json({ error: 'create boom' }, 500))
  await settleMore(runtime)
  const alert = findAll(tree(runtime), (node) => node.props?.role === 'alert')[0]
  assert.ok(alert, '写操作失败显示 role="alert" 错误条')
  assert.match(textOf(alert), /create boom/, '错误条带后端消息')
  assert.equal(
    findAll(tree(runtime), (node) => hasClass(node, 'dshhw-preview')).length,
    0,
    '失败后确认面板关闭（反馈区显示错误）',
  )
  assert.equal(button(tree(runtime), '创建 Tag').props.disabled, false, '失败后写操作恢复可点')
})

test('reduced-motion：模块样式表带 prefers-reduced-motion 块，关掉图谱节点形状过渡', async (t) => {
  const runtime = makeRuntime({})
  const handle = installEntry(runtime)
  await settleMore(runtime)
  t.after(() => handle.dispose())

  const style = runtime.document.styles.find(
    (node) => node.attributes['data-plugin-css'] === 'dsh-horon/plugin.css',
  )
  assert.ok(style, '入口注入模块样式')
  assert.match(
    style.textContent,
    /@media \(prefers-reduced-motion: reduce\)\{\.dshhw-graph-shape\{transition:none;\}\}/,
    '模块自身动效在 reduced-motion 下关闭',
  )
  assert.match(style.textContent, /\.dshhw-graph-shape\{transition:fill \.12s,stroke \.12s,opacity \.12s;\}/)
})
