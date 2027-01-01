// 自定义 Preset 绑定工作区与默认设置：列表徽标与快捷弹窗、编辑器分组、启动预选。
import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

const prefix = '/context-domains/api/agents/'
const wire = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const fail = (message) => ({ ok: false, status: 422, json: async () => ({ ok: false, error: { code: 'preset-unavailable', message } }) })

const primaryDef = {
  id: 'review', name: '评审助手', description: '审阅代码', usage: ['primary'],
  persona: { prefix: '仔细评审。', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read'], skills: { mode: 'off' }, delegation: { mode: 'off' },
  workspaceIds: ['ws-1'],
}
const summary = {
  id: 'review', name: '评审助手', description: '审阅代码', usage: ['primary'], revision: 2,
  activeVersion: 1, source: 'human', updatedAt: '2027-01-01T00:00:00.000Z',
  status: 'ready', model: primaryDef.model, tools: ['read'], skillsMode: 'off', skillCount: 0,
  childCount: 0, activeUsage: ['primary'], workspaceIds: ['ws-1'],
}
const childDef = { ...primaryDef, id: 'child-only', name: '子助手', usage: ['child'], workspaceIds: undefined, childScope: { mode: 'global' } }
const childSummary = { ...summary, id: 'child-only', name: '子助手', usage: ['child'], workspaceIds: undefined }

const catalogFixture = {
  defaultModel: null, models: [], skills: [], skillPresets: [], presets: [], diagnostics: [],
  tools: [{ name: 'read', category: 'files', source: 'tool-fs', available: true, writes: false }],
  skillsComplete: true, dynamicChildren: [],
  capabilities: { hostVersion: 'fixture', profile: 'web', registration: true, launch: true, inspection: true, trial: 'copy', skillPick: true, fixedChildModel: false, variables: ['model', 'provider'] },
}

const workspacesFixture = (patch = {}) => ({
  available: true,
  workspaces: [
    { workspaceId: 'ws-1', title: '仓库一', directory: '/work/one' },
    { workspaceId: 'ws-2', title: '仓库二', directory: '/work/two' },
  ],
  defaults: { 'ws-1': 'hc-review', 'ws-2': 'standard' },
  presets: [
    { presetId: 'standard', name: '标准模式', group: 'system', ready: true },
    { presetId: 'hc-review', name: '评审助手', group: 'custom', ready: true },
  ],
  ...patch,
})

function makePage(handler) {
  const runtime = createRuntime({ fetch: async (url, init) => {
    if (!url.startsWith(prefix)) return wire({})
    const endpoint = url.slice(prefix.length)
    const body = bodyOf({ init })
    const custom = await handler?.(endpoint, body, init)
    if (custom !== undefined) return custom
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'catalog') return wire(catalogFixture)
    if (endpoint === 'workspaces') return wire(workspacesFixture())
    if (endpoint === 'preview') return wire({ digest: 'd'.repeat(64), derivedTools: body.definition.tools, sources: [], dependencies: [], diff: [], diagnostics: [] })
    if (endpoint.startsWith('detail?')) return wire({ ...summary, definition: primaryDef, current: { version: 1, presetId: 'hc-review', definition: primaryDef, dependencies: [], digest: 'd'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', source: 'human', status: 'ready' }, references: [], diagnostics: [] })
    if (endpoint === 'save') return wire({ id: body.definition.id, revision: 3, definition: body.definition, diagnostics: [], version: 1, presetId: `hc-${body.definition.id}`, status: 'ready' })
    if (endpoint === 'workspace-preset') return wire({ workspaceId: body.workspaceId, presetId: body.presetId })
    throw new Error(`unexpected endpoint ${endpoint}`)
  } })
  installEntry(runtime)
  runtime.mountPage('client.AgentsPage.js', 'default')
  return runtime
}

const tree = (runtime) => runtime.mini.tree
function find(runtime, predicate) {
  const match = findAll(tree(runtime), predicate)[0]
  assert.ok(match, 'missing expected view element')
  return match
}
function findIn(root, predicate) {
  const match = findAll(root, predicate)[0]
  assert.ok(match, 'missing expected child element')
  return match
}
const buttonsNamed = (runtime, name) => findAll(tree(runtime), (node) => node.type === 'button' && (textOf(node) === name || node.props['aria-label'] === name))
async function click(runtime, name) {
  const target = buttonsNamed(runtime, name)[0]
  assert.ok(target, `missing button ${name}`)
  target.props.onClick(fakeEvent())
  await settle(runtime)
}
const rowOf = (root, workspaceId) => findAll(root, (node) => node.props?.['data-workspace-id'] === workspaceId)[0]
const checkboxesOf = (row) => findAll(row, (node) => node.type === 'input' && node.props.type === 'checkbox')

test('列表显示绑定与默认位置；工作区弹窗保存绑定并串行更新有变化的默认项', async () => {
  const saves = []
  const presets = []
  let active = 0
  let maxActive = 0
  const runtime = makePage(async (endpoint, body) => {
    if (endpoint === 'save') {
      saves.push(body)
      return wire({ id: body.definition.id, revision: 3, definition: body.definition, diagnostics: [], version: 1, status: 'ready' })
    }
    if (endpoint === 'workspace-preset') {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 8))
      active -= 1
      presets.push(body)
      return wire({ workspaceId: body.workspaceId, presetId: body.presetId })
    }
    return undefined
  })
  await settle(runtime)
  assert.match(textOf(tree(runtime)), /绑定：仓库一/)
  assert.match(textOf(tree(runtime)), /默认用于：仓库一/)

  await click(runtime, '工作区')
  const dialog = find(runtime, (node) => node.props?.['data-testid'] === 'preset-workspace-dialog')
  const ws2 = rowOf(dialog, 'ws-2')
  // ws-2 未绑定（checked=false）、默认是 standard（设为默认 checked=false）
  const [bindBox, defaultBox] = checkboxesOf(ws2)
  assert.equal(bindBox.props.checked, false)
  assert.equal(defaultBox.props.checked, false)
  bindBox.props.onChange(fakeEvent({ target: { checked: true } }))
  defaultBox.props.onChange(fakeEvent({ target: { checked: true } }))
  await settle(runtime)
  await click(runtime, '保存')
  await new Promise((resolve) => setTimeout(resolve, 40))
  await settle(runtime)

  assert.equal(saves.length, 1)
  assert.deepEqual(saves[0].definition.workspaceIds, ['ws-1', 'ws-2'])
  assert.deepEqual(presets, [{ workspaceId: 'ws-2', presetId: 'hc-review' }], 'ws-1 默认未变，不重复写')
  assert.equal(maxActive, 1, '默认设置串行写入，不并发抢 state.json 锁')
  assert.match(textOf(tree(runtime)), /Preset 的工作区绑定与默认设置已保存/)
})

test('编辑器「工作区」分组：绑定勾选走自动保存，默认 Switch 即时设置与取消', async () => {
  const saves = []
  const defaults = []
  const runtime = makePage(async (endpoint, body) => {
    if (endpoint === 'save') {
      saves.push(body.definition)
      return wire({ id: body.definition.id, revision: 3, definition: body.definition, diagnostics: [], version: 1, status: 'ready' })
    }
    if (endpoint === 'workspace-preset') {
      defaults.push(body)
      return body.presetId === 'fail' ? fail('不能设为默认') : wire({ workspaceId: body.workspaceId, presetId: body.presetId })
    }
    return undefined
  })
  await settle(runtime)
  await click(runtime, '编辑 评审助手')
  await click(runtime, '工作区')

  assert.match(textOf(tree(runtime)), /绑定与默认/)
  assert.match(textOf(tree(runtime)), /已绑定 1 个工作区 · 1 个以当前 Preset 为默认/)

  const dialogArea = tree(runtime)
  const ws2Before = rowOf(dialogArea, 'ws-2')
  checkboxesOf(ws2Before)[0].props.onChange(fakeEvent({ target: { checked: true } }))
  await settle(runtime)
  await new Promise((resolve) => setTimeout(resolve, 380))
  await settle(runtime)
  assert.ok(saves.some((definition) => JSON.stringify(definition.workspaceIds) === JSON.stringify(['ws-1', 'ws-2'])), '绑定变化触发自动保存并带 workspaceIds')

  const switchOf = () => findIn(rowOf(tree(runtime), 'ws-2'), (node) => node.props?.role === 'switch')
  assert.equal(switchOf().props['aria-checked'], false)
  switchOf().props.onClick()
  await settle(runtime)
  assert.deepEqual(defaults.at(-1), { workspaceId: 'ws-2', presetId: 'hc-review' })
  assert.equal(switchOf().props['aria-checked'], true)

  switchOf().props.onClick()
  await settle(runtime)
  assert.deepEqual(defaults.at(-1), { workspaceId: 'ws-2', presetId: null })
  assert.equal(switchOf().props['aria-checked'], false)
})

test('降级如实显示：workspaces available=false 给原因；子会话用途不显示工作区分组', async () => {
  const runtime = makePage(async (endpoint) => {
    if (endpoint === 'workspaces') return wire(workspacesFixture({ available: false, reason: '宿主未提供工作区注册表' }))
    return undefined
  })
  await settle(runtime)
  await click(runtime, '编辑 评审助手')
  await click(runtime, '工作区')
  assert.match(textOf(tree(runtime)), /宿主未提供工作区注册表/)
  assert.equal(findAll(tree(runtime), (node) => node.props?.role === 'switch').length, 0, '降级时不显示可操作的默认开关')

  await click(runtime, '返回列表')
  // 返回列表若有未保存确认弹窗，确认离开
  const leave = buttonsNamed(runtime, '放弃未保存修改')[0]
  if (leave) { leave.props.onClick(fakeEvent()); await settle(runtime) }
})

test('纯子会话 Preset 编辑器不出现「工作区」分组', async () => {
  const childDetail = {
    ...childSummary, definition: childDef, current: { version: 1, presetId: 'hc-child-only', definition: childDef, dependencies: [], digest: 'd'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', source: 'human', status: 'ready' },
    references: [], diagnostics: [],
  }
  const runtime = makePage(async (endpoint) => {
    if (endpoint === 'list') return wire([childSummary])
    if (endpoint.startsWith('detail?')) return wire(childDetail)
    return undefined
  })
  await settle(runtime)
  await click(runtime, '编辑 子助手')
  assert.equal(buttonsNamed(runtime, '工作区').length, 0, '子会话用途不显示工作区导航')
  assert.equal(buttonsNamed(runtime, '子 Preset').length > 0, true)
})

test('「新建会话」预选绑定的工作区并按 workspaceId 启动', async () => {
  const launches = []
  const boundDef = { ...primaryDef, workspaceIds: ['ws-2'] }
  const runtime = makePage(async (endpoint, body) => {
    if (endpoint === 'detail?id=review') {
      return wire({
        ...summary, definition: boundDef,
        current: { version: 1, presetId: 'hc-review', definition: boundDef, dependencies: [], digest: 'd'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', source: 'human', status: 'ready' },
        references: [], diagnostics: [],
      })
    }
    if (endpoint === 'launch') {
      launches.push(body)
      return wire({ sessionId: 'sess-1', presetId: 'hc-review', status: 'ready', diagnostics: [] })
    }
    return undefined
  })
  await settle(runtime)
  await click(runtime, '新建会话')
  assert.equal(find(runtime, (node) => node.type === 'input' && node.props.type === 'radio' && node.props.value === 'workspaceId').props.checked, true)
  const select = find(runtime, (node) => node.type === 'select' && node.props.value === 'ws-2')
  assert.ok(select, '工作区下拉选中绑定的 ws-2')
  await click(runtime, '创建空会话')
  assert.equal(launches.length, 1)
  assert.equal(launches[0].workspaceId, 'ws-2')
  assert.equal(launches[0].cwd, undefined)
})
