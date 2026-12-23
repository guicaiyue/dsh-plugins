// modules/memory/test/pages-review-dissection.test.mjs
// 驾驶舱「审核」「解剖」两页的**真实构建产物**测试（node:vm 里跑
// `packages/dsh-harness/dist/client.ReviewPage.js` / `client.DissectionPage.js`，入口先 install）。
//
// 两页搬自旧控制台 `packages/dsh-horon/web/review-view.js` / `dissection-view.js`（+ app.js 的
// 搜索 / 会话口径），数据走旧控制台面的 `/dsh-horon/api/*`（宿主 console.ts + console_api.py）。
// 这里断言：挂载与 K13 类名/页面标记、加载与错误态、审核的同意/回滚/刷新/审计（含失败恢复）、
// 解剖的会话/搜索/按 ID 解剖/详情展示/邻居跳转/返回、以及入口块按需加载与样式卸载。
//
// 前提：先跑过 `dsh-harness:build`（mod-memory:test dependsOn 它）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

/** 旧控制台接口前缀（冻结面 `/dsh-horon/api/*`）。 */
const API = '/dsh-horon/api'

/** 请求层读 `response.text()`：假响应按这个形状造。 */
const json = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
})

/** 登记表载荷（入口读它决定登记哪些页面；只登记 memory）。 */
const REGISTRY = { rows: [{ moduleId: null, active: true }], activeModules: ['memory'] }

/** 按 `METHOD <path>` 路由假 fetch；`/dsh-horon/api` 之外的 `/api/harness/registry` 回登记表。 */
function makeRuntime(handlers) {
  return createRuntime({
    fetch: async (url, init) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      if (path === '/api/harness/registry') return json(REGISTRY)
      if (!path.startsWith(API)) return json({})
      const suffix = path.slice(API.length)
      const pathname = suffix.split('?')[0]
      const handler = handlers[`${method} ${pathname}`]
      if (handler === undefined) throw new Error(`unexpected ${method} ${suffix}`)
      return typeof handler === 'function' ? handler({ path: suffix, method }) : handler
    },
  })
}

/** 旧控制台接口调用（按时间顺序，带 query）。 */
function consoleCalls(runtime) {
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 挂一页：先装入口（发布套件 + 样式），再加载页面块。 */
async function mountPage(runtime, chunk, exportName) {
  const handle = installEntry(runtime)
  await settleMore(runtime)
  runtime.mountPage(chunk, exportName)
  await settleMore(runtime)
  return handle
}

function button(node, text) {
  const found = findAll(
    node,
    (item) => item.type === 'button' && textOf(item).includes(text),
  )[0]
  assert.ok(found, `找不到按钮：${text}`)
  return found
}

/** 按字段 label 文案找 `.dshhw-field`。 */
function field(node, labelText) {
  const found = findAll(
    node,
    (item) =>
      item.props?.className === 'dshhw-field' &&
      findAll(item, (inner) => inner.type === 'label' && textOf(inner).includes(labelText)).length > 0,
  )[0]
  assert.ok(found, `找不到字段：${labelText}`)
  return found
}

/** 取字段里的控件（input / textarea / select）。 */
function control(node, labelText, tag = 'input') {
  const inner = findAll(field(node, labelText), (item) => item.type === tag)[0]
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

/** 输入搜索词 → 等 250ms 防抖 → settle 到渲染。 */
async function typeSearch(runtime, value) {
  const input = control(tree(runtime), '搜索概念')
  await change(runtime, input, value)
  await sleep(320)
  await settleMore(runtime)
}

/* ────────────────────────────── 审核页 ────────────────────────────── */

const REVIEWS = [
  {
    concept_id: 1,
    concept_name: 'alpha',
    role: 'plain',
    is_creation: true,
    created_at: '2026-12-22T01:00:00+00:00',
    changes: [
      {
        field: 'content',
        original_value: null,
        current_value: 'new body',
        created_at: '2026-12-22T01:00:00+00:00',
      },
    ],
  },
  {
    concept_id: 2,
    concept_name: 'beta',
    role: 'guard',
    is_deleted: true,
    changes: [{ field: 'when_to_read', original_value: 'old hint', current_value: '' }],
  },
]

test('审核页：挂载渲染（.dshhw-review-page + 页面标记）、待审列表、差异块与徽标', async (t) => {
  const runtime = makeRuntime({ 'GET /reviews': json(REVIEWS) })
  const handle = await mountPage(runtime, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dshhw-review-page dsh-ds')[0]
  assert.ok(root, '根元素是 .dshhw-page.dshhw-review-page.dsh-ds（设计系统作用域）')
  assert.equal(root.props['data-harness-page'], 'memory:horon-review', '页面标记是「模块 id:页面 key」')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), '审核')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h2')[0]), '待审修改（2）')

  const cards = findAll(tree(runtime), (node) => node.props?.className === 'ds-card dshhw-review-item')
  assert.equal(cards.length, 2, '两条待审快照各一张卡')
  const names = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-review-name').map(textOf)
  assert.deepEqual(names, ['alpha', 'beta'])
  const badges = findAll(tree(runtime), (node) => String(node.props?.className ?? '').startsWith('ds-badge')).map(textOf)
  assert.ok(badges.includes('知识'), 'plain 角色徽标「知识」')
  assert.ok(badges.includes('新增节点'), '新增节点徽标')
  assert.ok(badges.includes('守卫'), 'guard 角色徽标「守卫」')
  assert.ok(badges.includes('删除节点'), '删除节点徽标')

  // 字段差异：正文 / 书腰字段名、修改前 / 修改后、空值显示「（空）」。
  const fields = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-diff-field').map(textOf)
  assert.deepEqual(fields, ['正文', '书腰（when_to_read）'])
  const labels = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-diff-label').map(textOf)
  assert.deepEqual(labels, ['修改前', '修改后', '修改前', '修改后'])
  const preTexts = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-diff-text').map(textOf)
  assert.deepEqual(preTexts, ['new body', 'old hint', ''], '非空值进 <pre>；空串按旧口径也进 <pre>')
  const muted = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-muted').map(textOf)
  assert.deepEqual(muted, ['（空）'], 'null 原文显示「（空）」')
  assert.ok(findAll(cards[0], (node) => node.props?.className === 'dshhw-review-time').length >= 1, '时间显示在卡片里')

  // 每条卡都有「同意」「回滚」两个按钮。
  for (const card of cards) {
    assert.ok(button(card, '同意'))
    assert.ok(button(card, '回滚'))
  }
  assert.equal(consoleCalls(runtime).filter((call) => call.method === 'GET').length, 1, '首屏只 GET 一次 reviews')
})

test('审核页：同意 / 回滚（成功备注与重拉、失败备注与按钮恢复）、刷新、审计', async (t) => {
  let approveCalls = 0
  const runtime = makeRuntime({
    'GET /reviews': json(REVIEWS),
    'POST /reviews/1/approve': () => {
      approveCalls += 1
      return json({ message: '已同意' })
    },
    'POST /reviews/2/rollback': json({ detail: 'rollback boom' }, 500),
    'POST /audit': json({ report: 'audit ok' }),
  })
  const handle = await mountPage(runtime, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => handle.dispose())

  // 同意：POST approve → 备注 message → 重拉列表（旧 refresh）。
  const reviewsBefore = consoleCalls(runtime).filter((call) => call.method === 'GET' && call.path === '/reviews').length
  await click(runtime, button(findAll(tree(runtime), (node) => node.props?.className === 'ds-card dshhw-review-item')[0], '同意'))
  assert.equal(approveCalls, 1, '点「同意」POST /reviews/1/approve')
  const approveCall = consoleCalls(runtime).find((call) => call.method === 'POST')
  assert.equal(approveCall.path, '/reviews/1/approve')
  const reviewsAfter = consoleCalls(runtime).filter((call) => call.method === 'GET' && call.path === '/reviews').length
  assert.ok(reviewsAfter > reviewsBefore, '同意成功后重拉 reviews 列表')
  const okNote = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-review-note dshhw-review-note--ok')[0]
  assert.ok(okNote, '成功后备注带 ok 语气')
  assert.equal(textOf(okNote), '已同意', '备注显示返回的 message')
  const firstCardButtons = findAll(
    findAll(tree(runtime), (node) => node.props?.className === 'ds-card dshhw-review-item')[0],
    (node) => node.type === 'button',
  )
  assert.ok(firstCardButtons.every((item) => item.props?.disabled === false), '完成后按钮恢复可点')

  // 回滚失败：详情错误进备注（error 语气），按钮恢复，且不重拉列表。
  const reviewsAfterApprove = consoleCalls(runtime).filter((call) => call.method === 'GET' && call.path === '/reviews').length
  await click(runtime, button(findAll(tree(runtime), (node) => node.props?.className === 'ds-card dshhw-review-item')[1], '回滚'))
  const failedNote = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-review-note dshhw-review-note--error')[0]
  assert.ok(failedNote, '失败后备注带 error 语气')
  assert.equal(textOf(failedNote), 'rollback boom')
  assert.equal(
    consoleCalls(runtime).filter((call) => call.method === 'GET' && call.path === '/reviews').length,
    reviewsAfterApprove,
    '失败不重拉列表',
  )
  const secondCard = findAll(tree(runtime), (node) => node.props?.className === 'ds-card dshhw-review-item')[1]
  assert.ok(
    findAll(secondCard, (node) => node.type === 'button').every((item) => item.props?.disabled === false),
    '失败后按钮恢复可点',
  )

  // 刷新：GET reviews 再拉一次。
  await click(runtime, button(tree(runtime), '刷新'))
  assert.equal(
    consoleCalls(runtime).filter((call) => call.method === 'GET' && call.path === '/reviews').length,
    reviewsAfterApprove + 1,
    '点「刷新」重拉 reviews',
  )

  // 审计：POST /audit，结果进 <pre>。
  await click(runtime, button(tree(runtime), '审计'))
  const auditCall = consoleCalls(runtime).find((call) => call.path === '/audit')
  assert.ok(auditCall, '点「审计」POST /audit')
  assert.equal(auditCall.method, 'POST')
  const pre = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-pre').map(textOf)
  assert.deepEqual(pre, ['audit ok'], '审计 report 显示在 <pre> 里')
  assert.ok(
    findAll(tree(runtime), (node) => node.type === 'button' && textOf(node) === '审计').every(
      (item) => item.props?.disabled === false,
    ),
    '审计完成后按钮恢复',
  )
})

test('审核页：空列表、读取失败与审计失败', async (t) => {
  const empty = makeRuntime({ 'GET /reviews': json([]) })
  const emptyHandle = await mountPage(empty, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => emptyHandle.dispose())
  assert.match(textOf(tree(empty)), /没有待审修改。/)
  assert.equal(textOf(findAll(tree(empty), (node) => node.type === 'h2')[0]), '待审修改（0）')
  empty.unmountPage()

  const failing = makeRuntime({ 'GET /reviews': json({ detail: 'reviews boom' }, 500) })
  const failHandle = await mountPage(failing, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => failHandle.dispose())
  const errorNode = findAll(failing.mini.tree, (node) => node.props?.className === 'dshhw-placeholder dshhw-placeholder-error')[0]
  assert.ok(errorNode, '读取失败用 .dshhw-placeholder.dshhw-placeholder-error')
  assert.equal(textOf(errorNode), '读取失败：reviews boom')
  assert.equal(findAll(failing.mini.tree, (node) => node.props?.className === 'ds-card dshhw-review-item').length, 0)
  failing.unmountPage()

  const auditFailing = makeRuntime({
    'GET /reviews': json(REVIEWS),
    'POST /audit': json({ detail: 'audit boom' }, 500),
  })
  const auditHandle = await mountPage(auditFailing, 'client.ReviewPage.js', 'ReviewPage')
  t.after(() => auditHandle.dispose())
  await click(auditFailing, button(tree(auditFailing), '审计'))
  const auditError = findAll(
    tree(auditFailing),
    (node) => node.props?.className === 'dshhw-review-note dshhw-review-note--error',
  ).map(textOf)
  assert.ok(auditError.includes('审计失败：audit boom'), `审计失败文案：${JSON.stringify(auditError)}`)
})

/* ────────────────────────────── 解剖页 ────────────────────────────── */

const SESSIONS = [
  { session_id: 'devonly', adapter: null, last_active_at: '2026-12-22T00:00:00+00:00' },
  { session_id: 'session-stub', adapter: 'dsh', last_active_at: '2026-12-22T00:00:00+00:00' },
]

const SEARCH_RESULTS = [
  { id: 1, name: 'alpha', matches: [{ snippet: 'alpha snippet' }] },
  { concept_id: 2, concept_name: 'beta', matches: [] },
]

const NEIGHBORHOOD = {
  focal: {
    id: 1,
    name: 'alpha',
    role: 'sensor',
    is_active: 1,
    lifespan: 'permanent',
    activation_type: 'CHAIN',
    activation_rule: 'rule text',
    on_fire: 'fire text',
    byte_size: 2048,
    tags: ['T', 'U'],
    when_to_read: 'when alpha',
    aliases: ['a1', 'a2'],
    content: 'alpha body',
    members: [{ concept_id: 3, name: 'member', when_to_read: 'member when', role: 'plain', is_active: 0 }],
    sensor_hooks: [
      {
        event_type: 'tool_call',
        tool: 'bash',
        match_pattern: 'git .*',
        jev_questions: ['q1', 'q2'],
      },
    ],
    tool_guards: [{ tool: 'bash', args_pattern: 'rm -rf' }],
    inhibitions: [{ inhibitor_name: 'inhib', inhibitor_concept_id: 9 }],
    inhibiting: [{ target_name: 'target', target_concept_id: 8 }],
    suggested_next: [{ concept_id: 4, name: 'next', when_to_read: 'next when', role: 'logic', is_active: 1, weight: 0.5 }],
  },
  incoming: [{ concept_id: 5, concept_name: 'incoming', role: 'guard', is_active: 0 }],
  neighbors: [{ id: 6, name: 'neighbor', role: 'plain', is_active: 1, weight: 1 }],
}

test('解剖页：挂载渲染（.dshhw-dissection-page + 页面标记）、会话下拉、搜索防抖与结果列表', async (t) => {
  const runtime = makeRuntime({
    'GET /sessions': json(SESSIONS),
    'GET /concepts/search': json(SEARCH_RESULTS),
    'GET /neighborhood/1': json(NEIGHBORHOOD),
  })
  const handle = await mountPage(runtime, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => handle.dispose())

  const root = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-page dshhw-dissection-page dsh-ds')[0]
  assert.ok(root, '根元素是 .dshhw-page.dshhw-dissection-page.dsh-ds')
  assert.equal(root.props['data-harness-page'], 'memory:horon-dissection')
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), '解剖')
  assert.match(textOf(tree(runtime)), /搜索并选择概念，或输入概念 ID 后点「解剖」。/)

  // 会话：GET /sessions，devonly 显示「离线（devonly）」，默认选第一个。
  const sessionSelect = control(tree(runtime), '会话', 'select')
  assert.equal(sessionSelect.props.value, 'devonly')
  const options = findAll(sessionSelect, (node) => node.type === 'option').map(textOf)
  assert.deepEqual(options, ['离线（devonly）', 'session-stub'])
  assert.ok(
    consoleCalls(runtime).some((call) => call.path === '/sessions' && call.method === 'GET'),
    '首屏 GET /sessions',
  )

  // 搜索框是旧顶栏搜索的迁移：防抖 250ms 后 GET concepts/search?q=alpha。
  assert.equal(control(tree(runtime), '搜索概念').props.placeholder, '搜索概念：名字 / 别名 / 书腰 / 正文…')
  await typeSearch(runtime, 'alpha')
  const searchCall = consoleCalls(runtime).find((call) => call.path.startsWith('/concepts/search'))
  assert.ok(searchCall, '输入后 GET /concepts/search')
  assert.match(searchCall.path, /q=alpha/)
  const items = findAll(tree(runtime), (node) => node.props?.className === 'ds-menu__item dshhw-search-item')
  assert.equal(items.length, 2, '两条搜索结果')
  assert.match(textOf(items[0]), /alpha/)
  assert.match(textOf(items[0]), /alpha snippet/)
  assert.match(textOf(items[1]), /beta/)

  // 点第一条结果：GET neighborhood/1?session_id=devonly → 渲染详情。
  await click(runtime, items[0])
  const nbCall = consoleCalls(runtime).find((call) => call.path.startsWith('/neighborhood/1'))
  assert.ok(nbCall, '点搜索结果 GET /neighborhood/1')
  assert.match(nbCall.path, /session_id=devonly/)
  const title = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-concept-title')[0]
  assert.ok(title, '详情头部出现概念名')
  assert.equal(textOf(title), 'alpha')
})

test('解剖页：详情展示（徽标 / 何时该读 / 别名 / 正文 / 元信息 / 成员 / 钩子 / 守卫 / 抑制 / 相关）', async (t) => {
  const runtime = makeRuntime({
    'GET /sessions': json(SESSIONS),
    'GET /neighborhood/1': json(NEIGHBORHOOD),
    'GET /neighborhood/6': json({ focal: { id: 6, name: 'neighbor', role: 'plain', is_active: 1 }, neighbors: [] }),
  })
  const handle = await mountPage(runtime, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => handle.dispose())

  // 按 ID 解剖：填 ID → 按钮可点 → 点「解剖」。
  const idInput = control(tree(runtime), '概念 ID（按 ID 解剖）')
  await change(runtime, idInput, '1')
  const dissectButton = button(tree(runtime), '解剖')
  assert.equal(dissectButton.props.disabled, false, '填了 ID 后「解剖」可点')
  await click(runtime, dissectButton)

  const title = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-concept-title')[0]
  assert.equal(textOf(title), 'alpha')
  const badges = findAll(tree(runtime), (node) => String(node.props?.className ?? '').startsWith('ds-badge')).map(textOf)
  assert.ok(badges.includes('传感器'), 'sensor 角色徽标')
  assert.ok(badges.includes('通电'), 'is_active=1 显示通电')
  assert.ok(badges.includes('# T') && badges.includes('# U'), 'Tag 徽标带 # 前缀')

  // 主区：何时该读、别名、正文、元信息 dl。
  const whenBox = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-when-box')[0]
  assert.ok(whenBox, '何时该读框')
  assert.match(textOf(whenBox), /何时该读/)
  assert.match(textOf(whenBox), /when alpha/)
  assert.match(textOf(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-aliases')[0]), /别名：a1、a2/)
  assert.equal(textOf(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-concept-content')[0]), 'alpha body')
  const metaLabels = findAll(tree(runtime), (node) => node.type === 'dt').map(textOf)
  assert.deepEqual(metaLabels, ['生命周期', '激活类型', '激活规则', '点火', '体积'])
  const metaValues = findAll(tree(runtime), (node) => node.type === 'dd').map(textOf)
  assert.deepEqual(metaValues, ['permanent', 'CHAIN', 'rule text', 'fire text', '2.0 KB'])

  // 小节标题：组合成员 / 传感器钩子 / 工具守卫 / 抑制关系 + 侧栏三类相关。
  const sections = findAll(tree(runtime), (node) => node.type === 'h2').map(textOf)
  assert.deepEqual(sections, [
    '组合成员（1）',
    '传感器钩子（1）',
    '工具守卫（1）',
    '抑制关系',
    '读完常接着读',
    '读完什么常来读它',
    '电路邻居',
  ])

  // 规则内容：事件 + 工具、匹配式、Jev 问题；工具守卫；抑制两条。
  const rules = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-rule-item').map(textOf)
  assert.ok(rules.some((text) => text.includes('事件：tool_call · 工具：bash')), '传感器钩子事件行')
  assert.ok(rules.some((text) => text.includes('git .*') && text.includes('Jev 问题：q1；q2')), '匹配式与 Jev 问题')
  assert.ok(rules.some((text) => text.includes('工具：bash') && text.includes('rm -rf')), '工具守卫行')
  assert.ok(rules.includes('inhib ─⊣ alpha'), '抑制入边')
  assert.ok(rules.includes('alpha ─⊣ target'), '抑制出边')

  // 邻居条目：角色 / 状态 / 权重；成员条目带 when_to_read。
  const allText = textOf(tree(runtime))
  assert.match(allText, /知识 · 熄灭/, '成员 plain + 未激活 = 知识 · 熄灭')
  assert.match(allText, /守卫 · 拦截/, 'incoming guard + 未激活 = 守卫 · 拦截')
  assert.match(allText, /知识 · 通电 · 权重 1\.00/, 'neighbors plain + 激活 + 权重')
  assert.match(allText, /逻辑门 · 通电 · 权重 0\.50/, 'suggested_next logic + 激活 + 权重')
  assert.match(allText, /member when/)

  // 点邻居条目：再解剖（GET neighborhood/6，带当前会话）。
  const neighborButton = findAll(
    tree(runtime),
    (node) => node.type === 'button' && textOf(node).includes('neighbor'),
  )[0]
  assert.ok(neighborButton, '侧栏邻居条目是按钮')
  await click(runtime, neighborButton)
  assert.ok(
    consoleCalls(runtime).some((call) => call.path.startsWith('/neighborhood/6')),
    '点邻居条目 GET /neighborhood/6',
  )
  assert.equal(
    textOf(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-concept-title')[0]),
    'neighbor',
  )

  // 返回：`← 图谱` 回到选择态（详情消失、提示回来）。
  await click(runtime, button(tree(runtime), '← 图谱'))
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'dshhw-concept-title').length, 0)
  assert.match(textOf(tree(runtime)), /搜索并选择概念，或输入概念 ID 后点「解剖」。/)
})

test('解剖页：没有相关时显示关系占位、guard 状态用放行/拦截、加载中与读取失败、会话切换重载', async (t) => {
  let failNeighborhood = false
  const runtime = makeRuntime({
    'GET /sessions': json(SESSIONS),
    'GET /neighborhood/7': () =>
      failNeighborhood
        ? json({ detail: 'nb boom' }, 500)
        : json({ focal: { id: 7, name: 'gamma', role: 'guard', is_active: 0 }, neighbors: [], incoming: [] }),
  })
  const handle = await mountPage(runtime, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => handle.dispose())

  // 加载中：请求未回来时显示「正在读取概念…」。
  let release
  let pendingFirst = true
  const pending = new Promise((resolve) => {
    release = () => resolve(json({ focal: { id: 7, name: 'gamma', role: 'guard', is_active: 0 }, neighbors: [] }))
  })
  const loadingRuntime = makeRuntime({
    'GET /sessions': json(SESSIONS),
    'GET /neighborhood/7': () => {
      if (pendingFirst) {
        pendingFirst = false
        return pending
      }
      return json({ focal: { id: 7, name: 'gamma', role: 'guard', is_active: 0 }, neighbors: [] })
    },
  })
  const loadingHandle = await mountPage(loadingRuntime, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => loadingHandle.dispose())
  await change(loadingRuntime, control(tree(loadingRuntime), '概念 ID（按 ID 解剖）'), '7')
  const dissectLoading = button(tree(loadingRuntime), '解剖')
  dissectLoading.props.onClick(fakeEvent())
  await settleMore(loadingRuntime)
  assert.match(textOf(tree(loadingRuntime)), /正在读取概念…/, '请求中显示「正在读取概念…」')
  release()
  await settleMore(loadingRuntime)
  assert.equal(
    textOf(findAll(tree(loadingRuntime), (node) => node.props?.className === 'dshhw-concept-title')[0]),
    'gamma',
  )
  loadingRuntime.unmountPage()

  // 无相关：关系占位 + guard 未激活 = 拦截；返回后详情消失。
  await change(runtime, control(tree(runtime), '概念 ID（按 ID 解剖）'), '7')
  await click(runtime, button(tree(runtime), '解剖'))
  const rootText = textOf(tree(runtime))
  assert.match(rootText, /拦截/, 'guard 未激活显示拦截')
  assert.match(rootText, /这个节点还没有电路邻居或阅读路径。/)
  assert.ok(findAll(tree(runtime), (node) => node.type === 'h2').map(textOf).includes('关系'))

  // 会话切换：已解剖时重载 neighborhood，带新 session_id。
  await change(runtime, control(tree(runtime), '会话', 'select'), 'session-stub')
  const reloadCall = consoleCalls(runtime).filter((call) => call.path.startsWith('/neighborhood/7')).pop()
  assert.match(reloadCall.path, /session_id=session-stub/, '切会话后用新 session_id 重载')

  // 读取失败：详情区显示「读取失败：{message}」。
  failNeighborhood = true
  await change(runtime, control(tree(runtime), '概念 ID（按 ID 解剖）'), '7')
  await click(runtime, button(tree(runtime), '解剖'))
  const errorNode = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-placeholder dshhw-placeholder-error')[0]
  assert.ok(errorNode, '读取失败占位')
  assert.equal(textOf(errorNode), '读取失败：nb boom')
})

test('解剖页：搜索无匹配 / 搜索失败 / 会话列表失败退回离线，Enter 打开第一条与 Escape 清空', async (t) => {
  let mode = 'empty'
  const runtime = makeRuntime({
    'GET /sessions': json(SESSIONS),
    'GET /concepts/search': () => {
      if (mode === 'empty') return json([])
      if (mode === 'fail') return json({ detail: 'search boom' }, 500)
      return json(SEARCH_RESULTS)
    },
    'GET /neighborhood/1': json({ focal: { id: 1, name: 'alpha' }, neighbors: [] }),
  })
  const handle = await mountPage(runtime, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => handle.dispose())

  await typeSearch(runtime, 'zzz')
  assert.match(textOf(tree(runtime)), /没有匹配的概念/)

  mode = 'fail'
  await typeSearch(runtime, 'boom')
  const searchError = findAll(tree(runtime), (node) => node.props?.className === 'dshhw-search-empty dshhw-search-empty--error')[0]
  assert.ok(searchError, '搜索失败用 error 样式')
  assert.equal(textOf(searchError), '搜索失败：search boom')

  // Enter：用上一次的结果打开第一条；Escape：清空输入与结果。
  mode = 'ok'
  await typeSearch(runtime, 'alpha')
  const searchInput = control(tree(runtime), '搜索概念')
  searchInput.props.onKeyDown(fakeEvent({ key: 'Enter' }))
  await settleMore(runtime)
  assert.ok(
    consoleCalls(runtime).some((call) => call.path.startsWith('/neighborhood/1')),
    'Enter 打开第一条搜索结果',
  )
  await change(runtime, searchInput, 'alpha')
  const inputAgain = control(tree(runtime), '搜索概念')
  inputAgain.props.onKeyDown(fakeEvent({ key: 'Escape' }))
  await settleMore(runtime)
  assert.equal(control(tree(runtime), '搜索概念').props.value, '', 'Escape 清空搜索词')
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'ds-menu__item dshhw-search-item').length, 0)

  // 会话列表失败：提示 + 退回离线 devonly（不阻塞搜索 / 解剖）。
  const noSessions = makeRuntime({
    'GET /sessions': json({ detail: 'sessions boom' }, 500),
    'GET /neighborhood/9': json({ focal: { id: 9, name: 'delta' }, neighbors: [] }),
  })
  const noSessionHandle = await mountPage(noSessions, 'client.DissectionPage.js', 'DissectionPage')
  t.after(() => noSessionHandle.dispose())
  const warn = findAll(tree(noSessions), (node) => node.props?.className === 'dshhw-warn')[0]
  assert.ok(warn, '会话列表失败的 warn 提示')
  assert.equal(textOf(warn), '读取会话列表失败：sessions boom')
  assert.equal(control(tree(noSessions), '会话', 'select').props.value, 'devonly')
  await change(noSessions, control(tree(noSessions), '概念 ID（按 ID 解剖）'), '9')
  await click(noSessions, button(tree(noSessions), '解剖'))
  assert.ok(
    consoleCalls(noSessions).some((call) => call.path === '/neighborhood/9?session_id=devonly'),
    '会话失败仍按 devonly 解剖',
  )
})

/* ───────────────────── 入口：按需块 / 样式 / 卸载 / en 文案 ───────────────────── */

test('入口：两个新块按需加载，样式含两页类族，卸载后套件与样式一起摘掉', async (t) => {
  const runtime = makeRuntime({
    'GET /reviews': json(REVIEWS),
    'GET /sessions': json(SESSIONS),
  })
  const handle = installEntry(runtime)
  await settleMore(runtime)
  t.after(() => handle.dispose())

  assert.deepEqual(runtime.loadedFiles(), ['client.js'], '入口 apply 后只有入口块被 materialize')
  const style = runtime.document.styles.find(
    (node) => node.attributes['data-plugin-css'] === 'dsh-horon/plugin.css',
  )
  assert.ok(style, '入口注入一份样式')
  for (const klass of ['.dshhw-review-page', '.dshhw-review-item', '.dshhw-dissection-page', '.dshhw-concept-head']) {
    assert.ok(style.textContent.includes(klass), `样式表含 ${klass}`)
  }
  assert.ok(!runtime.loadedFiles().includes('client.ReviewPage.js'))
  assert.ok(!runtime.loadedFiles().includes('client.DissectionPage.js'))

  runtime.mountPage('client.ReviewPage.js', 'ReviewPage')
  await settleMore(runtime)
  assert.ok(runtime.loadedFiles().includes('client.ReviewPage.js'), '挂审核页时才按需加载 ReviewPage 块')
  assert.ok(!runtime.loadedFiles().includes('client.DissectionPage.js'), '挂审核页不加载解剖块')
  runtime.unmountPage()

  handle.dispose()
  assert.equal(style.removed, true, '卸载入口时样式整块移除')
  assert.throws(
    () => runtime.mountPage('client.ReviewPage.js', 'ReviewPage'),
    /__dshMemoryKit/,
    '卸载入口后页面块拿不到套件',
  )
})

test('入口：切到英文时两页标题与文案走 en 字典', async (t) => {
  const locale = {
    register() {},
    bind: () => (key) => {
      const table = {
        reviewTitle: 'Review',
        reviewHeading: 'Pending changes ({count})',
        reviewEmpty: 'No pending changes.',
        dissTitle: 'Dissection',
        dissHint: 'Search and pick a concept.',
        dissSearch: 'Search concepts',
        dissSearchPlaceholder: 'Search concepts: name / alias / when-to-read / content…',
        dissSession: 'Session',
        dissConceptId: 'Concept ID (dissect by ID)',
        dissDissect: 'Dissect',
      }
      return table[key] ?? key
    },
  }
  const runtime = makeRuntime({
    'GET /reviews': json([]),
    'GET /sessions': json(SESSIONS),
  })
  const handle = installEntry(runtime, { locale })
  await settleMore(runtime)
  t.after(() => handle.dispose())

  runtime.mountPage('client.ReviewPage.js', 'ReviewPage')
  await settleMore(runtime)
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Review')
  assert.match(textOf(tree(runtime)), /No pending changes\./)
  runtime.unmountPage()

  runtime.mountPage('client.DissectionPage.js', 'DissectionPage')
  await settleMore(runtime)
  assert.equal(textOf(findAll(tree(runtime), (node) => node.type === 'h3')[0]), 'Dissection')
  assert.equal(
    control(tree(runtime), 'Search concepts').props.placeholder,
    'Search concepts: name / alias / when-to-read / content…',
    '英文下搜索框 placeholder 走 en 字典',
  )
  assert.equal(control(tree(runtime), 'Session', 'select').props.value, 'devonly')
})
