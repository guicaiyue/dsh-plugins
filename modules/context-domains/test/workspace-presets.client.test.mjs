// modules/context-domains/test/workspace-presets.client.test.mjs
// 「环境管理 → 工作区 Preset」分组：真实构建产物里挂 SkillsPage，切到新分组，
// 断言工作区 / 下拉选项 / 当前默认值 / 保存请求体 / 降级与空态（AGENTS.md 第 4 条：
// 降级必须说出来）。接口约定：GET /agents/workspaces、POST /agents/workspace-preset。

import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

const failed = (status, message, code = 'bad-request') => ({
  ok: false,
  status,
  json: async () => ({ ok: false, error: { code, message } }),
})

const COMPACTION = {
  tokens: 4,
  budgetTokens: 400000,
  minTokens: 200000,
  maxTokens: 1000000,
  stepTokens: 100000,
}

const REGISTRY = { rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }

const WORKSPACES = {
  available: true,
  workspaces: [
    { workspaceId: 'ws-1', title: '插件仓库', directory: '/home/u/plugins' },
    { workspaceId: 'ws-2', title: '空工作区' },
  ],
  defaults: { 'ws-1': 'hc-review-v1' },
  presets: [
    { presetId: 'standard', name: '标准模式', group: 'system', ready: true },
    { presetId: 'archify', name: 'Archify 图谱', group: 'system', ready: false },
    { presetId: 'hc-review-v1', name: '评审', group: 'custom', ready: true },
  ],
}

function makeRuntime(handlers) {
  return createRuntime({
    fetch: async (url, init) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      if (path === '/api/harness/registry') return { ok: true, status: 200, json: async () => REGISTRY }
      if (path.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      const suffix = path.replace('/context-domains/api', '')
      const handler = handlers[`${method} ${suffix}`] ?? handlers[suffix]
      if (handler === undefined) throw new Error(`unexpected ${method} ${path}`)
      return typeof handler === 'function' ? handler(init) : handler
    },
  })
}

/** 装入口 → 挂「技能」页 → 切到「工作区 Preset」分组。 */
async function mountWorkspaces(handlers = {}) {
  const runtime = makeRuntime({
    'GET /catalog': ok({ skills: [], compaction: COMPACTION }),
    'GET /agents/catalog': ok({ capabilities: { profile: 'fixture' }, models: [] }),
    'GET /agents/profiles': ok({ currentProfile: 'fixture', targets: [], destinations: [] }),
    ...handlers,
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SkillsPage.js', 'SkillsPage')
  await settle(runtime)
  const tab = findAll(tree(runtime), (node) => node.props.role === 'tab' && textOf(node) === '工作区 Preset')[0]
  assert.ok(tab, '环境管理有「工作区 Preset」分组')
  tab.props.onClick(fakeEvent())
  await settle(runtime)
  return runtime
}

const tree = (runtime) => runtime.mini.tree

const selectsOf = (runtime) => findAll(tree(runtime), (node) => node.type === 'select')

const alertsOf = (runtime, tone) =>
  findAll(tree(runtime), (node) => node.props?.className === `ds-alert ds-alert--${tone}`)

const optionsOf = (select) => findAll(select, (node) => node.type === 'option')

test('工作区 Preset 分组：列出工作区与当前默认，下拉按组列出 Preset 并标记不可用项', async () => {
  const runtime = await mountWorkspaces({ 'GET /agents/workspaces': ok(WORKSPACES) })
  const root = findAll(tree(runtime), (node) => node.props?.className === 'cdx-page dsh-ds')[0]
  assert.ok(root)
  const text = textOf(root)
  assert.match(text, /工作区默认 Preset/)
  assert.match(text, /新建或复用空白会话/)
  assert.match(text, /首轮消息后不再切换/)
  assert.match(text, /沿用 DSH 全局默认 Preset/)
  assert.match(text, /插件仓库/)
  assert.match(text, /空工作区/)

  const codes = findAll(root, (node) => node.type === 'code' && node.props?.className === 'cdx-agent-code')
    .map(textOf)
  assert.deepEqual(codes, ['/home/u/plugins'], '工作区目录用 code 显示，没有目录的行不渲染')

  const selects = selectsOf(runtime)
  assert.equal(selects.length, 2, '每个工作区一个下拉')
  for (const select of selects) {
    assert.ok(String(select.props.className).split(' ').includes('ds-select'), '下拉来自共享 Select')
  }
  assert.equal(selects[0].props.value, 'hc-review-v1', '已保存的默认值被选中')
  assert.equal(selects[1].props.value, '', '没有默认值的工作区显示「不设置」')
  assert.equal(selects[0].props.disabled, false)

  const options = optionsOf(selects[0])
  assert.deepEqual(
    options.map((node) => [node.props.value, textOf(node), node.props.disabled === true]),
    [
      ['', '不设置（用 DSH 默认）', false],
      ['standard', '标准模式', false],
      ['archify', 'Archify 图谱（不可用）', true],
      ['hc-review-v1', '评审', false],
    ],
  )
  const groups = findAll(selects[0], (node) => node.type === 'optgroup')
  assert.deepEqual(groups.map((node) => node.props.label), ['DSH 内置与插件 Preset', '我的 Preset'])
})

test('选择即保存：POST 带 workspaceId 与 presetId，清除传 null；保存中禁用控件', async () => {
  const posts = []
  let release
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok(WORKSPACES),
    'POST /agents/workspace-preset': (init) => {
      const body = JSON.parse(init.body)
      posts.push(body)
      if (posts.length === 1) {
        return new Promise((resolve) => {
          release = () => resolve(ok({ workspaceId: body.workspaceId, presetId: body.presetId }))
        })
      }
      return ok({ workspaceId: body.workspaceId, presetId: body.presetId })
    },
  })
  selectsOf(runtime)[0].props.onChange(fakeEvent({ currentTarget: { value: 'standard' } }))
  await settle(runtime)
  assert.deepEqual(posts[0], { workspaceId: 'ws-1', presetId: 'standard' })
  assert.equal(selectsOf(runtime)[0].props.disabled, true, '保存中禁用该工作区下拉')
  release()
  await settle(runtime)
  assert.equal(selectsOf(runtime)[0].props.disabled, false)
  assert.equal(selectsOf(runtime)[0].props.value, 'standard')

  selectsOf(runtime)[0].props.onChange(fakeEvent({ currentTarget: { value: '' } }))
  await settle(runtime)
  assert.deepEqual(posts[1], { workspaceId: 'ws-1', presetId: null }, '「不设置」清除默认值传 null')
  assert.equal(selectsOf(runtime)[0].props.value, '')
})

test('保存失败：回滚到旧值并用 danger 提示条说明', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok(WORKSPACES),
    'POST /agents/workspace-preset': failed(404, '工作区不存在。', 'not-found'),
  })
  assert.equal(selectsOf(runtime)[0].props.value, 'hc-review-v1')
  selectsOf(runtime)[0].props.onChange(fakeEvent({ currentTarget: { value: 'standard' } }))
  await settle(runtime)
  assert.equal(selectsOf(runtime)[0].props.value, 'hc-review-v1', '失败回滚旧值')
  assert.equal(selectsOf(runtime)[0].props.disabled, false, '失败后控件可再操作')
  const danger = alertsOf(runtime, 'danger')[0]
  assert.ok(danger, '失败用共享 StatusAlert（.ds-alert--danger）')
  assert.equal(danger.props.role, 'alert')
  assert.match(textOf(danger), /工作区不存在。/)
})

test('降级：available=false 时用 warn 提示条说明原因，不显示空的工作区列表', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok({
      available: false,
      reason: '宿主未提供工作区注册表',
      workspaces: WORKSPACES.workspaces,
      defaults: WORKSPACES.defaults,
      presets: WORKSPACES.presets,
    }),
  })
  const warn = alertsOf(runtime, 'warn')[0]
  assert.ok(warn, '降级用共享 StatusAlert（.ds-alert--warn）')
  assert.equal(warn.props.role, 'status')
  assert.match(textOf(warn), /工作区默认 Preset 暂不可读/)
  assert.match(textOf(warn), /宿主未提供工作区注册表/)
  assert.equal(selectsOf(runtime).length, 0, '降级时不显示下拉')
  assert.equal(findAll(tree(runtime), (node) => node.props?.className === 'ds-empty').length, 0, '降级不是空态')
})

test('降级：available=false 且没有 reason 时给出默认原因', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok({ available: false, workspaces: [], defaults: {}, presets: [] }),
  })
  const warn = alertsOf(runtime, 'warn')[0]
  assert.ok(warn)
  assert.match(textOf(warn), /宿主工作区服务或 Preset 服务当前不可读/)
})

test('读取失败：显示可重试的错误，重试成功后渲染工作区', async () => {
  let attempts = 0
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': () => {
      attempts += 1
      return attempts === 1 ? failed(500, '工作区读不出来', 'internal') : ok(WORKSPACES)
    },
  })
  const danger = alertsOf(runtime, 'danger')[0]
  assert.ok(danger)
  assert.equal(danger.props.role, 'alert')
  assert.match(textOf(danger), /工作区读不出来/)
  assert.equal(selectsOf(runtime).length, 0)
  const retry = findAll(danger, (node) => node.type === 'button')[0]
  assert.equal(textOf(retry), '重新读取')
  retry.props.onClick()
  await settle(runtime)
  assert.equal(attempts, 2)
  assert.equal(selectsOf(runtime).length, 2)
})

test('空态：宿主尚未提供工作区时说明原因并给重新读取', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok({ available: true, workspaces: [], defaults: {}, presets: [] }),
  })
  const empty = findAll(tree(runtime), (node) => node.props?.className === 'ds-empty')[0]
  assert.ok(empty)
  assert.match(textOf(empty), /宿主尚未提供工作区/)
  assert.equal(selectsOf(runtime).length, 0)
  assert.equal(findAll(empty, (node) => node.type === 'button')[0] !== undefined, true)
})

test('当前保存值不可用或已不在列表时仍能显示当前值', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok({
      available: true,
      workspaces: [
        { workspaceId: 'ws-1', title: '插件仓库' },
        { workspaceId: 'ws-2', title: '归档项目' },
      ],
      defaults: { 'ws-1': 'archify', 'ws-2': 'gone-preset' },
      presets: WORKSPACES.presets,
    }),
  })
  const selects = selectsOf(runtime)
  assert.equal(selects[0].props.value, 'archify')
  const archify = optionsOf(selects[0]).find((node) => node.props.value === 'archify')
  assert.ok(archify)
  assert.equal(archify.props.disabled, true, '不可用的 Preset 不能被选中保存')
  assert.match(textOf(archify), /（不可用）/)
  assert.equal(selects[1].props.value, 'gone-preset')
  const gone = optionsOf(selects[1]).find((node) => node.props.value === 'gone-preset')
  assert.ok(gone, '列表里没有的当前值也要补一个不可选项来显示')
  assert.equal(gone.props.disabled, true)
  assert.match(textOf(gone), /当前值不可用/)
})

test('目录不可读时工作区分组仍独立读取并显示', async () => {
  const runtime = await mountWorkspaces({
    'GET /catalog': failed(500, '目录读不出来', 'internal'),
    'GET /agents/workspaces': ok(WORKSPACES),
  })
  assert.equal(selectsOf(runtime).length, 2)
  assert.match(textOf(tree(runtime)), /工作区默认 Preset/)
})

test('保存请求体与接口路径：/agents/workspaces 读取、/agents/workspace-preset 写入', async () => {
  const runtime = await mountWorkspaces({
    'GET /agents/workspaces': ok(WORKSPACES),
    'POST /agents/workspace-preset': (init) => {
      const body = JSON.parse(init.body)
      return ok({ workspaceId: body.workspaceId, presetId: body.presetId })
    },
  })
  selectsOf(runtime)[1].props.onChange(fakeEvent({ currentTarget: { value: 'standard' } }))
  await settle(runtime)
  const post = runtime.fetches.find((call) => call.init?.method === 'POST')
  assert.ok(post)
  assert.equal(post.url, '/context-domains/api/agents/workspace-preset')
  assert.deepEqual(bodyOf(post), { workspaceId: 'ws-2', presetId: 'standard' })
  assert.ok(runtime.fetches.some((call) => call.url === '/context-domains/api/agents/workspaces'))
})
