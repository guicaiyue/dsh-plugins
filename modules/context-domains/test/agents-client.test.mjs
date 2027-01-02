import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyOf, createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

const prefix = '/context-domains/api/agents/'
const wire = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const rejected = (status, code, message) => ({ ok: false, status, json: async () => ({ ok: false, error: { code, message } }) })
const tools = [
  { name: 'read', category: 'files', source: 'tool-fs', available: true, writes: false },
  { name: 'write', category: 'files', source: 'tool-fs', available: true, writes: true },
  { name: 'glob', category: 'search', source: 'tool-fs-search', available: true, writes: false },
  { name: 'grep', category: 'search', source: 'tool-fs-search', available: true, writes: false },
]
const fixture = {
  defaultModel: null, models: [], skills: [], skillPresets: [], presets: [], diagnostics: [],
  tools, skillsComplete: true,
  capabilities: { hostVersion: 'fixture', profile: 'web', registration: true, launch: true, inspection: true, trial: 'copy', skillPick: true, fixedChildModel: false, variables: ['model', 'provider'] },
}
/** 弹窗里用户看得见的文字：跳过内联 <style>。 */
function visibleText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(visibleText).join('')
  return node.type === 'style' ? '' : visibleText(node.children)
}

function snapshotFixture(presetId, patch = {}) {
  const base = {
    presetId, observedAt: '2026-12-31T08:00:00.000Z', complete: true, reasons: [],
    sessions: [{ sessionId: 'session-snap-1', main: true, running: false, lastRequestAt: 1798760000000 }],
    session: {
      sessionId: 'session-snap-1', main: true, running: false, presetId,
      lastRequestAt: 1798760000000, cwd: '/workspace/proj', model: { provider: 'self', model: 'deepseek/deepseek-v4.1-flash' },
    },
    detail: {
      session: { sessionId: 'session-snap-1', kind: 'main', running: false, cwd: '/workspace/proj', model: { provider: 'self', model: 'deepseek/deepseek-v4.1-flash' }, isSeeded: false, lastEventTime: 1798760000000 },
      inheritedEventCount: 0, eventCount: 1, readSource: 'preset-session-snapshot', readWarnings: [], observedAt: '2026-12-31T08:00:00.000Z',
      systemPrompt: { complete: true, reasons: [], items: [], activeCount: 0, activeBytes: 0 },
      injections: { complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 0, notice: 0, unclassified: 0 }, messages: [] },
      userMessages: { complete: true, reasons: [], unrecognizedCount: 0, items: [] },
      tools: { complete: true, reasons: [], headerCount: 1, items: [] },
      mcp: { complete: true, reasons: [], hostAvailable: true, resourceServers: [], items: [] },
      skills: { complete: true, reasons: [], incomplete: false, items: [] },
    },
  }
  return {
    ...base, ...patch,
    detail: { ...base.detail, ...(patch.detail ?? {}) },
  }
}

const example = {
  id: 'code-review', name: '代码评审', description: '检查给定变更，按严重度报告问题与依据。', usage: ['child'],
  persona: { prefix: '<b>文本</b>', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read'], skills: { mode: 'off' }, delegation: { mode: 'off' },
}
const summary = {
  id: example.id, name: example.name, description: example.description, usage: example.usage, revision: 5,
  activeVersion: 1, source: 'human', updatedAt: '2026-12-27T00:00:00.000Z',
  status: 'ready', model: example.model, tools: example.tools, skillsMode: 'off', skillCount: 0, childCount: 0, activeUsage: [],
}

function makePage(handler, catalog = fixture) {
  const runtime = createRuntime({ fetch: async (url, init) => {
    if (!url.startsWith(prefix)) return wire({})
    const endpoint = url.slice(prefix.length)
    const body = bodyOf({ init })
    const custom = await handler?.(endpoint, body, init)
    if (custom !== undefined) return custom
    if (endpoint === 'list') return wire([])
    if (endpoint === 'catalog') return wire(catalog)
    if (endpoint === 'preview') return wire({ digest: 'd'.repeat(64), derivedTools: body.definition.tools, sources: [], dependencies: [], diff: [], diagnostics: [] })
    if (endpoint.startsWith('detail?')) return wire({ ...summary, definition: example, current: null, references: [], diagnostics: [] })
    throw new Error(`unexpected endpoint ${endpoint}`)
  } })
  installEntry(runtime)
  runtime.mountPage('client.AgentsPage.js', 'default')
  return runtime
}
function find(runtime, predicate) {
  const match = findAll(runtime.mini.tree, predicate)[0]
  assert.ok(match, 'missing expected view element')
  return match
}
function button(runtime, name) {
  return find(runtime, (node) => node.type === 'button' && (textOf(node) === name || node.props['aria-label'] === name || node.props['aria-label']?.startsWith(name + '（')))
}
async function click(runtime, name) {
  button(runtime, name).props.onClick(fakeEvent())
  await settle(runtime)
}
async function input(runtime, id, value) {
  find(runtime, (node) => node.props.id === id || node.props['aria-label'] === id).props.onChange(fakeEvent({ target: { value } }))
  await settle(runtime)
}

async function chooseGlobal(runtime) {
  await click(runtime, '子 Preset')
  find(runtime, (node) => node.type === 'input' && node.props.value === 'global').props.onChange(fakeEvent())
  await settle(runtime)
}

async function autosave(runtime) {
  await new Promise((resolve) => setTimeout(resolve, 350))
  await settle(runtime)
}

test('有效 Preset 自动保存，单次请求生效', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'save') {
      saved = body.definition
      return wire({ id: saved.id, revision: 1, definition: saved, diagnostics: [] })
    }
  })
  await settle(runtime)
  assert.match(textOf(runtime.mini.tree), /还没有自定义 Preset/)
  assert.match(textOf(runtime.mini.tree), /当前 DSH Profile：web/)
  find(runtime, (node) => node.type === 'button' && textOf(node).endsWith('新建 Preset'))
  const selected = []
  const environment = find(runtime, (node) => node.props['data-profile-view'] === 'context-domains')
  environment.props.onClick(fakeEvent({ currentTarget: { dispatchEvent: (event) => {
    selected.push({ type: event.type, bubbles: event.bubbles, key: event.detail })
  } } }))
  assert.deepEqual(selected, [{ type: 'dsh-cockpit:profile-view', bubbles: true, key: 'context-domains' }])
  assert.equal(findAll(runtime.mini.tree, (node) => node.props['data-profile-view'] === 'context-domains-presets').length, 0)
  assert.doesNotMatch(textOf(runtime.mini.tree), /迁移旧技能名单/)
  await click(runtime, '创建一个只读评审示例')
  await chooseGlobal(runtime)
  assert.equal(findAll(runtime.mini.tree, (node) => node.props['data-preset-management'] === true).length, 0)
  await autosave(runtime)
  assert.equal(bodyOf(runtime.fetches.find((call) => call.url === prefix + 'save')).expectedRevision, 0)
  assert.equal(runtime.fetches.some((call) => call.url === prefix + 'activate'), false)
  assert.match(textOf(runtime.mini.tree), /已保存/)
  assert.doesNotMatch(textOf(runtime.mini.tree), /草稿|归档|预览并启用|版本记录/)
})

test('无效输入不提交；慢请求期间继续编辑，下一次保存使用最新值和修订', async () => {
  let finish
  const writes = []
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint !== 'save') return
    writes.push(body)
    const result = wire({ ...body, revision: body.expectedRevision + 1, diagnostics: [] })
    if (writes.length === 1) return new Promise((resolve) => { finish = () => resolve(result) })
    return result
  })
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  const name = 'cdx-agent-field-name'
  await input(runtime, name, '')
  await autosave(runtime)
  assert.equal(writes.length, 0)
  await input(runtime, name, '首次')
  await autosave(runtime)
  await input(runtime, name, '中间')
  await input(runtime, name, '最新')
  await autosave(runtime)
  assert.equal(writes.length, 1)
  finish()
  await settle(runtime)
  assert.equal(find(runtime, (node) => node.props.id === name).props.value, '最新')
  await autosave(runtime)
  assert.deepEqual(writes.map(({ definition, expectedRevision }) => [definition.name, expectedRevision]), [['首次', 5], ['最新', 6]])
  assert.match(textOf(runtime.mini.tree), /已保存/)
})

test('按名称筛选后的工具勾选仅修改命中项，保留隐藏的已选项', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'save') {
      saved = body
      return wire({ id: example.id, revision: 6, definition: body.definition, diagnostics: [] })
    }
  })
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await click(runtime, '工具')
  await input(runtime, '搜索工具', 'grep')
  const label = find(runtime, (node) => node.type === 'label' && textOf(node) === '搜索：选中当前筛选的 1 项')
  const checkbox = findAll(label, (node) => node.type === 'input')[0]
  checkbox.props.onChange(fakeEvent({ target: { checked: true } }))
  await settle(runtime)
  await autosave(runtime)
  assert.equal(saved.expectedRevision, 5)
  assert.deepEqual(saved.definition.tools, ['grep', 'read'])
})

test('原生委派通过工具名单选择模型，关闭委派同时撤销选模工具', async () => {
  const name = 'list_subagent_models'
  const definition = { ...example, usage: ['primary'], delegation: { mode: 'native', maxDepth: 1 } }
  const row = { ...summary, usage: definition.usage }
  const saves = []
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([row])
    if (endpoint.startsWith('detail?')) return wire({ ...row, definition, current: null, references: [], diagnostics: [] })
    if (endpoint === 'save') {
      saves.push(body.definition)
      return wire({ id: row.id, revision: body.expectedRevision + 1, definition: body.definition, diagnostics: [] })
    }
  }, { ...fixture, tools: [...tools, { name, category: 'other', source: 'tool-subagent', control: 'assemble', sourceKind: 'native', available: true, writes: false }] })
  const toggle = async (label, checked) => {
    const item = find(runtime, node => node.type === 'label' && textOf(node) === label)
    findAll(item, node => node.type === 'input')[0].props.onChange(fakeEvent({ target: { checked } }))
    await settle(runtime)
    await autosave(runtime)
  }
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await click(runtime, '工具')
  await toggle(name, true)
  assert.deepEqual(saves.at(-1).tools, [name, 'read'])
  await click(runtime, '子 Preset')
  await toggle('启用 DSH 默认子代理', false)
  assert.deepEqual(saves.at(-1).tools, ['read'])
  assert.equal(saves.at(-1).delegation.mode, 'off')
})

test('新 Preset 先选插件来源，单独选择的 MCP 工具与技能保留', async () => {
  const skill = { modelInvocable: true, userInvocable: true, hidden: false, description: '', observedIn: ['profile'] }
  const catalog = {
    ...fixture,
    plugins: [
      { entryId: 'memory', moduleName: 'dsh-harness/memory', status: 'enabled', selectable: true },
      { entryId: 'shell', moduleName: 'dsh-harness/shell', status: 'enabled', selectable: true },
      { entryId: 'context', moduleName: 'dsh-harness/context', status: 'enabled', selectable: true },
      { entryId: 'distribution', moduleName: 'dsh-harness/distribution', status: 'enabled', selectable: false },
      { entryId: 'inactive-test-source', moduleName: 'inactive-package', status: 'disabled', selectable: false, reason: '当前 Profile 已停用。' },
    ],
    skills: [
      { ...skill, name: 'memory-skill', level: 'plugin', source: 'dsh-harness/memory', entryId: 'memory' },
      { ...skill, name: 'other-skill', level: 'user', source: 'user-dsh' },
    ],
    tools: [
      { name: 'design_library', category: 'other', source: 'dsh-harness/shell', sourceKind: 'plugin', control: 'allow', entryId: 'shell', available: true, writes: true, reason: '可创建、修改和删除用户资料。' },
      { name: 'agent_config', category: 'other', source: 'dsh-harness/context', sourceKind: 'plugin', control: 'allow', entryId: 'context', available: true, writes: false, reason: '可以生成配置提案。' },
      { name: 'plugin_updater', category: 'other', source: 'dsh-harness/distribution', sourceKind: 'plugin', control: 'observe', entryId: 'distribution', available: false, writes: false, reason: '仅供观察。' },
      { name: 'horon', category: 'other', source: 'dsh-harness/memory', sourceKind: 'plugin', control: 'allow', entryId: 'memory', available: true, writes: false },
      { name: 'mcp__desk__Query', category: 'other', source: 'desk', sourceKind: 'mcp', control: 'allow', mcpServer: 'desk', available: true, writes: false },
      { name: 'mcp__other__Query', category: 'other', source: 'other', sourceKind: 'mcp', control: 'allow', mcpServer: 'other', available: true, writes: false },
    ],
    toolInventory: {
      complete: true, observedCount: 3, scopes: [], mcpAvailable: true, contributions: [],
      mcpServers: ['desk', 'other'].map((name) => ({ name, state: 'connected', configured: true, tools: ['mcp__' + name + '__Query'] })),
    },
  }
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint !== 'save') return undefined
    saved = body.definition
    return wire({ id: saved.id, revision: 1, definition: saved, diagnostics: [] })
  }, catalog)
  const matching = (label) => findAll(runtime.mini.tree, (node) => node.type === 'label' && textOf(node) === label)
  const checkbox = (label) => {
    const container = matching(label)[0]
    assert.ok(container, 'Expected checkbox ' + label)
    return findAll(container, (element) => element.type === 'input')[0]
  }
  const check = async (label, checked) => {
    checkbox(label).props.onChange(fakeEvent({ target: { checked } }))
    await settle(runtime)
  }
  await settle(runtime)
  await click(runtime, '新建自定义 Preset')
  await click(runtime, '继续编辑')
  assert.match(textOf(runtime.mini.tree), /design_library · 可写入/)
  assert.match(textOf(runtime.mini.tree), /agent_config/)
  assert.doesNotMatch(textOf(runtime.mini.tree), /首次勾选时加入的技能|可创建、修改和删除用户资料|可以生成配置提案|plugin_updater/)
  await input(runtime, 'cdx-agent-field-plugins', '可创建、修改和删除用户资料')
  assert.match(textOf(runtime.mini.tree), /design_library · 可创建、修改和删除用户资料/)
  assert.doesNotMatch(textOf(runtime.mini.tree), /agent_config/)
  await input(runtime, 'cdx-agent-field-plugins', 'inactive-test-source')
  assert.match(textOf(runtime.mini.tree), /inactive-packageProfile 已停用.*inactive-test-source · 当前 Profile 已停用。/)
  await input(runtime, 'cdx-agent-field-plugins', 'plugin_updater')
  assert.match(textOf(runtime.mini.tree), /plugin_updater · 仅供观察/)
  await input(runtime, 'cdx-agent-field-plugins', '')
  await check('dsh-harness/shell', true)
  await check('dsh-harness/context', true)
  await click(runtime, '选择技能')
  assert.equal(matching('memory-skill').length, 0)
  await check('other-skill', true)
  await click(runtime, '插件')
  await click(runtime, '选择宿主与 MCP 工具')
  assert.equal(matching('horon').length, 0)
  await input(runtime, '工具来源类型', 'mcp')
  await input(runtime, 'MCP 服务', 'desk')
  assert.equal(matching('mcp__other__Query').length, 0)
  await check('mcp__desk__Query', true)
  await click(runtime, '插件')
  await check('dsh-harness/memory', true)
  await click(runtime, '技能')
  assert.equal(checkbox('memory-skill').props.checked, true)
  await check('other-skill', true)
  await click(runtime, '工具')
  assert.equal(checkbox('horon').props.checked, true)
  assert.equal(checkbox('design_library').props.checked, true)
  assert.equal(checkbox('agent_config').props.checked, true)
  await check('design_library', false)
  await check('horon', false)
  await click(runtime, '插件')
  await check('dsh-harness/memory', false)
  await click(runtime, '技能')
  assert.equal(matching('memory-skill').length, 0)
  assert.equal(checkbox('other-skill').props.checked, true)
  await click(runtime, '插件')
  await check('dsh-harness/memory', true)
  await click(runtime, '基本信息')
  await input(runtime, 'cdx-agent-field-name', 'Plugin test')
  await click(runtime, '系统提示词')
  await input(runtime, 'cdx-agent-field-persona-prefix', 'Use selected capabilities.')
  await autosave(runtime)
  assert.deepEqual(saved.plugins, [
    { entryId: 'context', enabled: true, skills: [], tools: ['agent_config'] },
    { entryId: 'memory', enabled: true, skills: ['memory-skill'], tools: [] },
    { entryId: 'shell', enabled: true, skills: [], tools: [] },
  ])
  assert.deepEqual(saved.skills, { mode: 'pick', keep: ['memory-skill', 'other-skill'] })
  assert.deepEqual(saved.tools, ['agent_config', 'mcp__desk__Query'])
})

test('编辑基础能力时可折叠、搜索、跨分组修改并恢复推荐项', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint !== 'save') return undefined
    saved = body.definition
    return wire({ id: saved.id, revision: 1, definition: saved, diagnostics: [] })
  }, {
    ...fixture,
    tools: [
      ...tools.map((tool) => ({ ...tool, sourceKind: 'native', control: 'assemble' })),
      { name: 'unreviewed', source: 'fixture', sourceKind: 'plugin', entryId: 'observed', control: 'observe', category: 'other', available: false, writes: false },
    ],
    plugins: [{ entryId: 'observed', moduleName: 'observed-package', status: 'enabled', selectable: false }],
    capabilities: { ...fixture.capabilities, compaction: true, directoryInstructions: true, timeContext: true },
  })
  const checkbox = (name) => {
    const label = find(runtime, (node) => node.type === 'label' && textOf(node) === name)
    return findAll(label, (node) => node.type === 'input')[0]
  }
  const check = async (name, checked) => {
    checkbox(name).props.onChange(fakeEvent({ target: { checked } }))
    await settle(runtime)
  }
  await settle(runtime)
  await click(runtime, '新建自定义 Preset')
  await click(runtime, '继续编辑')
  assert.equal(button(runtime, 'DSH 会话基础能力').props['aria-expanded'], false)
  assert.match(textOf(runtime.mini.tree), /read、glob、grep/)
  assert.doesNotMatch(textOf(runtime.mini.tree), /observed-package|unreviewed/)
  await input(runtime, 'cdx-agent-field-plugins', '没有匹配的来源')
  assert.match(textOf(runtime.mini.tree), /没有匹配的插件来源/)
  await input(runtime, 'cdx-agent-field-plugins', 'tool-fs-search')
  assert.equal(button(runtime, 'DSH 会话基础能力').props['aria-expanded'], true)
  assert.equal(checkbox('glob').props.checked, true)
  await click(runtime, 'DSH 会话基础能力')
  assert.equal(button(runtime, 'DSH 会话基础能力').props['aria-expanded'], false)
  await input(runtime, 'cdx-agent-field-plugins', '')
  await click(runtime, 'DSH 会话基础能力')
  assert.equal(findAll(runtime.mini.tree, (node) => node.type === 'label' && /persona|tool-registry-native/.test(textOf(node))).length, 0)
  await check('read', false)
  await check('会话压缩', false)
  assert.match(textOf(runtime.mini.tree), /已调整：读取文件、会话压缩/)
  await click(runtime, '上下文')
  assert.equal(checkbox('启用会话压缩').props.checked, false)
  await click(runtime, '工具')
  assert.equal(button(runtime, '基础只读工具').props['aria-expanded'], false)
  await check('write', true)
  await input(runtime, '搜索工具', 'read')
  assert.equal(checkbox('read').props.checked, false)
  await input(runtime, '搜索工具', 'unreviewed')
  assert.match(textOf(runtime.mini.tree), /unreviewed/)
  assert.equal(findAll(runtime.mini.tree, (node) => node.type === 'label' && textOf(node) === 'unreviewed').length, 0)
  await click(runtime, '插件')
  await click(runtime, 'DSH 会话基础能力')
  await click(runtime, '恢复推荐基础')
  assert.equal(checkbox('read').props.checked, true)
  assert.equal(checkbox('会话压缩').props.checked, true)
  await click(runtime, '基本信息')
  await input(runtime, 'cdx-agent-field-name', 'Session basics')
  await click(runtime, '系统提示词')
  await input(runtime, 'cdx-agent-field-persona-prefix', 'Review the session defaults.')
  await autosave(runtime)
  assert.deepEqual(saved.tools, ['glob', 'grep', 'read', 'write'])
  assert.deepEqual(saved.context, { instructions: true, time: false, optionalRuntime: true, compaction: true })
})

test('目标宿主缺少组件时可以取消已有的基础能力', async () => {
  const previous = { ...example, context: { ...example.context, time: true, optionalRuntime: false, compaction: true } }
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint.startsWith('detail?')) return wire({ ...summary, definition: previous, current: null, references: [], diagnostics: [] })
    if (endpoint === 'save') {
      saved = body.definition
      return wire({ id: example.id, revision: 6, definition: saved, diagnostics: [] })
    }
  }, {
    ...fixture,
    tools: [{ ...tools[0], available: false, sourceKind: 'native', control: 'assemble' }],
    capabilities: { ...fixture.capabilities, compaction: false, directoryInstructions: false, timeContext: false },
  })
  const checkbox = (name) => {
    const label = find(runtime, (node) => node.type === 'label' && textOf(node) === name)
    return findAll(label, (node) => node.type === 'input')[0]
  }
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await click(runtime, '插件')
  await click(runtime, 'DSH 会话基础能力')
  await click(runtime, '恢复推荐基础')
  assert.equal(checkbox('时间信息').props.checked, true)
  assert.equal(checkbox('可选运行时上下文').props.checked, true)
  for (const name of ['read', '用户与目录指令', '时间信息', '会话压缩']) {
    assert.equal(checkbox(name).props.checked, true)
    assert.equal(checkbox(name).props.disabled, false)
    checkbox(name).props.onChange(fakeEvent({ target: { checked: false } }))
    await settle(runtime)
    assert.equal(checkbox(name).props.checked, false)
    assert.equal(checkbox(name).props.disabled, true)
  }
  await click(runtime, '上下文')
  assert.equal(checkbox('启用会话压缩').props.disabled, true)
  await autosave(runtime)
  assert.deepEqual(saved.tools, [])
  assert.deepEqual(saved.context, { instructions: false, time: false, optionalRuntime: true, compaction: false })
})

test('DSH Preset 组成显示插件行状态，并区分已知为空和登记异常', async () => {
  const presets = [
    {
      id: 'standard', name: '标准', source: 'builtin', status: 'ready', importable: true, isDefault: true, description: '',
      composition: {
        skills: [
          { name: 'user-skill', level: 'user', source: 'filesystem', state: 'listed', userInvocable: true },
          { name: 'hidden-skill', level: 'preset', source: 'filesystem', state: 'hidden', userInvocable: false },
        ],
        skillsComplete: false, toolsComplete: true, mcpAvailable: true,
        tools: [
          { name: 'mcp__desk__Query', source: 'desk', mcpServer: 'desk', sourceKind: 'mcp', sourceEvidence: 'inferred' },
          { name: 'read', source: '@deepseek-ai/dsh-tool-fs', sourceKind: 'native', sourceEvidence: 'inferred' },
          { name: 'grep', source: 'community-search', sourceKind: 'plugin' },
        ],
        mcpServers: [{ name: 'desk', state: 'connected', configured: true, tools: ['mcp__desk__Query'] }],
      },
      childPresets: [{ presetId: 'hc-test-v1', name: '评审子配置', version: 1, scope: 'local' }],
      childPresetAvailability: 'available',
      components: [
        { name: '@deepseek-ai/dsh-tool-fs', entryId: 'tool-fs', status: 'ready' },
        { name: 'optional-tool', status: 'disabled' },
        { name: '@deepseek-ai/dsh-tool-web', status: 'ready' },
        { name: '@deepseek-ai/dsh-tool-present', status: 'ready' },
        { name: '@deepseek-ai/dsh-persona', status: 'declared' },
        { name: '@deepseek-ai/dsh-compaction-basic', status: 'failed' },
        { name: '@elsewhere/dsh-time-context', status: 'ready' },
      ],
    },
    {
      id: 'mixed', name: '含写入工具', source: 'builtin', status: 'ready', importable: true, description: '',
      components: [{ name: '@deepseek-ai/dsh-tool-fs', status: 'ready' }],
      composition: {
        skills: [], skillsComplete: true, toolsComplete: true, mcpAvailable: true, mcpServers: [],
        tools: [
          { name: 'read', source: '@deepseek-ai/dsh-tool-fs', sourceKind: 'native' },
          { name: 'write', source: '@deepseek-ai/dsh-tool-fs', sourceKind: 'native' },
        ],
      },
    },
    { id: 'empty', name: '空组成', source: 'external', status: 'ready', importable: false, description: '', components: [] },
    { id: 'broken', name: '异常组成', source: 'external', status: 'broken', importable: false, description: '' },
  ]
  const snapshots = {
    standard: snapshotFixture('standard', {
      detail: {
        skills: { complete: true, reasons: [], incomplete: false, items: [
          { name: 'user-skill', description: '用户技能', invokedCount: 0 },
          { name: 'session-skill', description: '会话技能', invokedCount: 0 },
        ] },
        tools: { complete: true, reasons: [], headerCount: 1, items: [
          { name: 'mcp__desk__Query', description: '查表', parametersJson: '{}', mcpServer: 'desk' },
          { name: 'read', description: '读文件', parametersJson: '{}' },
          { name: 'preset_subagent', description: '子 Preset', parametersJson: '{}' },
          { name: 'web_fetch', description: '抓网页', parametersJson: '{}' },
        ] },
        mcp: { complete: true, reasons: [], hostAvailable: true, resourceServers: [], items: [
          { server: 'desk', nameBasis: 'host', serverInferred: false, toolCount: 1, tools: ['mcp__desk__Query'], host: { status: 'connected', toolCount: 1 }, inResourceServers: false },
        ] },
      },
    }),
  }
  const askedSnapshots = []
  const runtime = makePage((endpoint) => {
    if (endpoint.startsWith('session-snapshot?')) {
      askedSnapshots.push(endpoint)
      const pid = new URLSearchParams(endpoint.split('?')[1]).get('presetId')
      return wire(snapshots[pid] ?? snapshotFixture(pid))
    }
    return undefined
  }, { ...fixture, presets, tools: [
    ...fixture.tools,
    { name: 'web_search', source: 'tool-web', category: 'search', available: false, writes: false },
    { name: 'present', source: 'tool-present', category: 'files', available: true, writes: false },
  ] })
  await settle(runtime)
  await click(runtime, 'DSH 系统与其它插件')
  const open = async (name, check) => {
    const article = find(runtime, (node) => node.props.role === 'article' && node.props['aria-label'] === name)
    findAll(article, (node) => node.type === 'button' && textOf(node) === '查看组成')[0].props.onClick(fakeEvent())
    await settle(runtime)
    const dialog = find(runtime, (node) => node.props.role === 'dialog')
    const content = visibleText(dialog)
    await check?.(dialog)
    findAll(find(runtime, (node) => node.props.role === 'dialog'), (node) => node.type === 'button' && textOf(node) === '关闭')[0].props.onClick(fakeEvent())
    await settle(runtime)
    return content
  }
  const dialogText = () => visibleText(find(runtime, (node) => node.props.role === 'dialog'))
  assert.match(textOf(runtime.mini.tree), /7 项插件/)
  assert.doesNotMatch(textOf(find(runtime, (node) => node.props.role === 'article' && node.props['aria-label'] === '标准')), /2 项技能|3 个工具/)
  const select = async (section) => {
    find(runtime, (node) => node.type === 'button' && node.props['aria-controls'] !== undefined && textOf(node).startsWith(section)).props.onClick(fakeEvent())
    await settle(runtime)
    return dialogText()
  }
  const standardComposition = await open('标准', async () => {
    const nav = findAll(find(runtime, (node) => node.props['aria-label'] === '观测分区'), (node) => node.type === 'button').map(textOf)
    assert.deepEqual(nav, ['系统提示词0', '自动注入提示词0', '用户消息0', '工具列表4', 'MCP 列表1', 'Skill 列表2', '插件7', '子 Preset1'])
    assert.match(dialogText(), /模型self\/deepseek\/deepseek-v4\.1-flash.*工作区\/workspace\/proj.*会话类型主会话/)
    assert.match(await select('工具列表'), /4 个工具.*mcp__desk__Query.*preset_subagent.*web_fetch/)
    assert.match(await select('Skill 列表'), /2 项技能.*user-skill.*session-skill/)
    assert.match(await select('MCP 列表'), /desk.*声明 1 个工具/)
    assert.match(await select('子 Preset'), /评审子配置.*hc-test-v1.*局部/)
    assert.equal(askedSnapshots.length, 1)
    await select('插件')
    const plugins = visibleText(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(plugins, /DSH 内置.*指令与上下文.*系统提示词.*@deepseek-ai\/dsh-persona.*已声明.*原生工具.*网页搜索与获取.*当前不可选.*交付文件.*到副本设置.*上下文压缩.*加载失败.*其他插件.*基础会话插件 · 已加载 1 项/)
    assert.doesNotMatch(plugins, /@deepseek-ai\/dsh-tool-fs/)
    assert.equal(button(runtime, '基础会话插件 · 已加载 1 项').props['aria-expanded'], false)
    await click(runtime, '基础会话插件 · 已加载 1 项')
    assert.match(dialogText(), /文件工具.*@deepseek-ai\/dsh-tool-fs.*已加载.*可提取设置/)
    await click(runtime, '基础会话插件 · 已加载 1 项')
    await input(runtime, '搜索插件组成', 'dsh-time-context')
    assert.match(dialogText(), /显示 1 \/ 7 项.*@elsewhere\/dsh-time-context/)
    assert.doesNotMatch(dialogText(), /基础会话插件/)
    await input(runtime, '搜索插件组成', '原生 工具 tool-fs')
    let content = visibleText(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /显示 1 \/ 7 项.*文件工具.*已加载/)
    assert.equal(button(runtime, '基础会话插件 · 已加载 1 项').props['aria-expanded'], true)
    assert.doesNotMatch(content, /optional-tool|@deepseek-ai\/dsh-persona/)
    await input(runtime, '插件行状态', 'disabled')
    content = visibleText(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /没有匹配的插件行/)
    await input(runtime, '搜索插件组成', '')
    content = visibleText(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /显示 1 \/ 7 项.*optional-tool.*已停用/)
    await input(runtime, '插件行状态', '')
    assert.match(dialogText(), /实际工具及权限由宿主在运行时决定/)
    const composition = find(runtime, (node) => node.props.role === 'dialog')
    const copy = findAll(composition, (node) => node.type === 'button' && textOf(node) === '复制支持项')[0]
    assert.ok(copy)
    copy.props.onClick(fakeEvent())
    await settle(runtime)
    assert.match(visibleText(find(runtime, (node) => node.props.role === 'dialog')), /用副本调整配置.*提取只读工具/)
  })
  assert.match(standardComposition, /7 项插件 · 1 个子 Preset/)
  await open('含写入工具', async () => {
    await select('插件')
    assert.match(dialogText(), /原生工具.*文件工具/)
    assert.doesNotMatch(dialogText(), /基础会话插件/)
  })
  await open('空组成', async () => assert.match(await select('插件'), /此 Preset 没有插件行/))
  await open('异常组成', async () => assert.match(await select('插件'), /宿主登记异常，无法读取插件组成/))
})

test('三个 Preset 标签页独立筛选，定制来源在卡片与弹窗中一致', async () => {
  const presets = [
    { id: 'standard', name: '标准', source: 'builtin', category: 'system', status: 'ready', importable: true, description: '', components: [] },
    { id: 'external-tools', name: '外部工具', source: 'external', category: 'system', status: 'pending', importable: false, description: '', components: [] },
    { id: 'archify-projects', name: 'Archify 图谱', source: 'external', category: 'plugin', owner: 'dsh-harness/archify', status: 'ready', importable: true, description: '', components: [] },
    { id: 'archify-ask', name: 'Archify 问答', source: 'plugin', owner: 'dsh-harness/archify', status: 'broken', importable: false, description: '', components: [] },
    { id: 'hc-code-review-v1', name: '已注册评审', source: 'harness', category: 'custom', status: 'ready', importable: true, description: '' },
  ]
  const runtime = makePage((endpoint) => endpoint === 'list' ? wire([summary]) : undefined, { ...fixture, presets })
  const page = () => textOf(runtime.mini.tree)
  const cards = () => findAll(runtime.mini.tree, (node) => node.props.role === 'article')
  const names = () => cards().map((node) => node.props['aria-label'])
  const count = () => textOf(find(runtime, (node) => node.props.role === 'status'))
  await settle(runtime)
  assert.deepEqual(findAll(runtime.mini.tree, (node) => node.props.role === 'tab').map(textOf), ['我的 Preset', 'DSH 系统与其它插件', '定制'])
  assert.match(page(), /代码评审/)
  assert.doesNotMatch(page(), /已注册评审/)
  assert.match(count(), /1 项/)

  await click(runtime, 'DSH 系统与其它插件')
  assert.deepEqual(names(), ['标准', '外部工具'])
  assert.match(textOf(cards()[1]), /外部插件/)
  assert.match(count(), /2 项/)
  await input(runtime, '状态筛选', 'pending')
  assert.deepEqual(names(), ['外部工具'])
  assert.match(count(), /1 项符合筛选/)

  await click(runtime, '定制')
  assert.deepEqual(names(), ['Archify 图谱', 'Archify 问答'])
  assert.match(count(), /2 项/)
  for (const card of cards()) {
    assert.match(textOf(card), /dsh-harness\/archify.*定制/)
    assert.doesNotMatch(textOf(card), /外部插件/)
  }
  const dialog = () => visibleText(find(runtime, (node) => node.props.role === 'dialog'))
  const open = findAll(cards()[0], (node) => node.type === 'button' && textOf(node) === '查看组成')[0]
  open.props.onClick(fakeEvent())
  await settle(runtime)
  assert.match(dialog(), /dsh-harness\/archify.*定制/)
  assert.doesNotMatch(dialog(), /外部插件/)
  const copy = findAll(find(runtime, (node) => node.props.role === 'dialog'), (node) => node.type === 'button' && textOf(node) === '复制支持项')[0]
  copy.props.onClick(fakeEvent())
  await settle(runtime)
  assert.match(dialog(), /dsh-harness\/archify.*定制.*用副本调整配置/)
  assert.doesNotMatch(dialog(), /外部插件/)
  await click(runtime, '关闭')

  await input(runtime, '搜索定制', 'dsh-harness/archify')
  assert.deepEqual(names(), ['Archify 图谱', 'Archify 问答'])
  await input(runtime, '状态筛选', 'broken')
  assert.deepEqual(names(), ['Archify 问答'])
  await input(runtime, '搜索定制', '标准')
  assert.match(page(), /没有匹配的结果/)
  assert.match(count(), /0 项符合筛选/)
  await click(runtime, '我的 Preset')
  assert.match(page(), /代码评审/)
  assert.match(count(), /1 项/)
})

test('我的 Preset 可展开已注册 Preset，查看组成和复制配置', async () => {
  const runtime = makePage((endpoint) => {
    if (endpoint.startsWith('session-snapshot?')) return wire({ presetId: 'hc-code-review-v1', observedAt: '2026-12-29T03:00:00.000Z', complete: false, reasons: [], sessions: [] })
    return endpoint === 'list' ? wire([{ ...summary, activeVersion: 1, status: 'ready' }]) : undefined
  }, {
    ...fixture,
    presets: [{ id: 'hc-code-review-v1', name: '已注册评审', source: 'harness', category: 'custom', status: 'ready', importable: true, description: '', components: [] }],
  })
  const tree = () => textOf(runtime.mini.tree)
  const dialog = () => visibleText(find(runtime, (node) => node.props.role === 'dialog'))
  await settle(runtime)
  assert.doesNotMatch(tree(), /已注册评审/)
  await click(runtime, '已注册 Preset')
  assert.match(tree(), /1 项配置 · 1 个已注册 Preset.*已注册评审.*Harness 自定义/)
  await click(runtime, '查看组成')
  assert.match(dialog(), /Harness 自定义.*该 Preset 还没有发出过模型请求的会话/)
  find(runtime, (node) => node.type === 'button' && node.props['aria-controls'] === 'cdx-so-pane-plugins').props.onClick(fakeEvent())
  await settle(runtime)
  assert.match(dialog(), /此 Preset 没有插件行/)
  await click(runtime, '复制支持项')
  assert.match(dialog(), /Harness 自定义.*复制当前配置/)
  await click(runtime, '关闭')
  await input(runtime, '用途筛选', 'primary')
  assert.match(tree(), /没有匹配的结果/)
  assert.doesNotMatch(tree(), /已注册 Preset/)
  await input(runtime, '用途筛选', '')
  await input(runtime, '搜索我的 Preset', 'hc-code-review-v1')
  assert.match(tree(), /0 项配置 · 1 个已注册 Preset/)
  if (!button(runtime, '已注册 Preset').props['aria-expanded']) await click(runtime, '已注册 Preset')
  assert.match(tree(), /已注册评审/)
  await input(runtime, '搜索我的 Preset', '无关')
  assert.doesNotMatch(tree(), /已注册 Preset/)
})

test('定制没有注册项时显示单独的空态', async () => {
  const runtime = makePage(undefined, fixture)
  await settle(runtime)
  await click(runtime, '定制')
  assert.match(textOf(runtime.mini.tree), /0 项.*暂无定制 Preset/)
})

test('定制展示模块内置组合与子代理卡片，可查看配置并直达自定义编辑器', async () => {
  let detailRequested = ''
  const catalog = {
    ...fixture,
    modulePresets: [
      {
        id: 'archify-projects', name: 'Archify 图谱', description: '架构建模（archify）', kind: 'internal',
        sourceModule: '架构建模（archify）', owner: 'dsh-harness/archify', status: 'ready',
        invocation: '在架构建模页点击出图时自动挂载', visibility: '内部组合不进新建会话下拉',
        sections: [{ title: '工具白名单', lines: ['read / write / bash'] }],
      },
      {
        id: 'design-system', customId: 'design-system', presetId: 'hc-design-system', name: '设计系统原型',
        description: '设计子代理', kind: 'child', sourceModule: '自定义存储中的模块子 Preset',
        owner: 'dsh-harness/shell', status: 'ready', invocation: '主会话用 preset_subagent 委派',
        visibility: '子会话全局可见', sections: [{ title: '工具白名单', lines: ['read / design_library'] }],
      },
    ],
  }
  const runtime = makePage((endpoint) => {
    if (endpoint.startsWith('detail?')) {
      detailRequested = endpoint
      return undefined
    }
    return undefined
  }, catalog)
  await settle(runtime)
  await click(runtime, '定制')
  const pageText = () => textOf(runtime.mini.tree)
  assert.match(pageText(), /2 项/)
  assert.match(pageText(), /Archify 图谱.*内部组合（不进下拉）/)
  assert.match(pageText(), /设计系统原型.*hc-design-system.*模块贡献子代理（可委派）/)

  await click(runtime, '查看配置')
  assert.match(visibleText(find(runtime, (node) => node.props.role === 'dialog')), /read \/ write \/ bash/)
  await click(runtime, '关闭')

  await click(runtime, '编辑配置')
  assert.match(detailRequested, /design-system/)
  await settle(runtime)
  assert.match(pageText(), /返回列表/)
  assert.match(pageText(), /代码评审/)
})

test('先选子会话用途，再编辑配置，保存时无需父会话 ID', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint !== 'save') return undefined
    saved = body
    return wire({ id: body.definition.id, revision: 1, definition: body.definition, diagnostics: [] })
  })
  await settle(runtime)
  await click(runtime, '新建自定义 Preset')
  assert.match(textOf(runtime.mini.tree), /可选择全局可见或绑定到指定主 Preset/)
  const child = find(runtime, (node) => node.type === 'input' && node.props.type === 'radio' && node.props.value === 'child')
  child.props.onChange(fakeEvent())
  await settle(runtime)
  await click(runtime, '继续编辑')
  assert.equal(find(runtime, (node) => node.props['aria-current'] === 'page' && textOf(node) === '插件').type, 'button')
  await click(runtime, '基本信息')
  await input(runtime, 'cdx-agent-field-name', 'Reviewer')
  find(runtime, (node) => node.type === 'button' && node.props['aria-label']?.startsWith('系统提示词')).props.onClick(fakeEvent())
  await settle(runtime)
  await input(runtime, 'cdx-agent-field-persona-prefix', 'Review the supplied changes.')
  await chooseGlobal(runtime)
  await autosave(runtime)
  assert.deepEqual(saved.definition.usage, ['child'])
  assert.deepEqual(saved.definition.delegation, { mode: 'off' })
  assert.deepEqual(Object.keys(saved).sort(), ['definition', 'expectedRevision'])
})

test('修订冲突展示两份配置，保留编辑中的本地文本', async () => {
  let conflict = false
  const runtime = makePage((endpoint) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'save') {
      conflict = true
      return rejected(409, 'revision-conflict', '此 Preset 配置已变更。')
    }
    if (endpoint.startsWith('detail?') && conflict) {
      return wire({ ...summary, revision: 6, definition: { ...example, name: '远端文本' }, current: null, references: [], diagnostics: [] })
    }
  })
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await input(runtime, 'cdx-agent-field-name', '本地文本')
  await autosave(runtime)
  assert.match(textOf(runtime.mini.tree), /服务器配置有更新/)
  assert.match(textOf(runtime.mini.tree), /远端文本/)
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-name').props.value, '本地文本')
  await click(runtime, '载入服务器配置')
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-name').props.value, '远端文本')
})

test('注册服务降级时保留本地内容并显示失败', async () => {
  const catalog = { ...fixture, capabilities: { ...fixture.capabilities, registration: false } }
  const runtime = makePage((endpoint) => endpoint === 'save' ? rejected(503, 'unavailable', '宿主注册服务尚不可用') : undefined, catalog)
  await settle(runtime)
  await click(runtime, '创建一个只读评审示例')
  await chooseGlobal(runtime)
  await autosave(runtime)
  assert.match(textOf(runtime.mini.tree), /配置保存失败.*宿主注册服务尚不可用/)
  assert.match(textOf(runtime.mini.tree), /未保存/)
})

test('代拟配置导入先在浏览器校验，用户确认后以所有者身份自动保存', async () => {
  let submitted
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'save') {
      submitted = body
      return wire({ id: example.id, revision: 1, definition: body.definition, diagnostics: [] })
    }
  })
  await settle(runtime)
  await click(runtime, '导入配置')
  const textarea = () => find(runtime, (node) => node.type === 'textarea')
  textarea().props.onChange(fakeEvent({ target: { value: JSON.stringify({ ok: true, value: { definition: example, source: 'agent' } }) } }))
  await settle(runtime)
  await click(runtime, '确认导入')
  assert.equal(runtime.fetches.filter((call) => call.url === prefix + 'save').length, 0)
  await click(runtime, '系统提示词')
  assert.match(textOf(runtime.mini.tree), /每步调用模型前/)
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-persona-prefix').props.value, '<b>文本</b>')
  await autosave(runtime)
  assert.equal(submitted.source, undefined)
  assert.equal(submitted.definition.persona.prefix, '<b>文本</b>')
})

test('改变用途会自动保存并清理子 Preset 绑定', async () => {
  const initial = { ...example, childScope: { mode: 'local', parents: ['dsh:standard'] } }
  let saved
  const catalog = {
    ...fixture,
    presets: [{ id: 'standard', name: '标准', category: 'system', status: 'ready' }],
    dynamicChildren: [
      { id: 'global-child', scope: { mode: 'global' } },
      { id: 'unrelated-child', scope: { mode: 'local', parents: ['dsh:standard'] } },
    ],
  }
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint.startsWith('detail?')) return wire({ ...summary, revision: saved ? 6 : summary.revision, definition: saved ?? initial, current: null, references: [], diagnostics: [] })
    if (endpoint === 'save') {
      saved = body.definition
      return wire({ id: initial.id, revision: 6, definition: saved, diagnostics: [] })
    }
  }, catalog)
  const usage = (label) => {
    const node = find(runtime, (node) => node.type === 'label' && textOf(node) === label)
    return findAll(node, (item) => item.type === 'input')[0]
  }
  const setUsage = async (label, checked) => {
    usage(label).props.onChange(fakeEvent({ target: { checked } }))
    await settle(runtime)
  }
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  assert.match(textOf(runtime.mini.tree), /子 Preset 可见范围局部 · 标准/)
  await setUsage('用于直接开启主会话', true)
  assert.match(textOf(runtime.mini.tree), /动态子 Preset1 个可用/)
  await setUsage('用于委派创建子会话', false)
  assert.doesNotMatch(textOf(runtime.mini.tree), /子 Preset 可见范围局部/)
  await autosave(runtime)
  assert.deepEqual(saved.usage, ['primary'])
  assert.equal(saved.childScope, undefined)
})

test('跨 Profile 复制先选目标并确认，完成后展示配置且不创建会话', async () => {
  const runtime = makePage((endpoint) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'profiles') return wire({
      currentProfile: 'web', targets: [{ name: 'desk', status: 'configured' }], destinations: [],
    })
    if (endpoint === 'copy-to-profile') return wire({
      profile: 'desk', id: 'code-review-copy', revision: 1, status: 'ready', diagnostics: [],
    })
  })
  await settle(runtime)
  await click(runtime, '复制到 Profile')
  assert.match(textOf(runtime.mini.tree), /当前 Profile web/)
  assert.equal(button(runtime, '确认复制').props.disabled, true)
  const target = find(runtime, (node) => node.type === 'select' && /选择目标 Profile/.test(textOf(node)))
  target.props.onChange(fakeEvent({ target: { value: 'desk' } }))
  await settle(runtime)
  assert.equal(runtime.fetches.some((call) => call.url === prefix + 'copy-to-profile'), false)
  await click(runtime, '确认复制')
  assert.deepEqual(bodyOf(runtime.fetches.find((call) => call.url === prefix + 'copy-to-profile')), {
    id: example.id, expectedRevision: 5, targetProfile: 'desk',
  })
  assert.match(textOf(runtime.mini.tree), /配置已复制.*code-review-copy/)
  assert.equal(runtime.fetches.some((call) => call.url === prefix + 'launch'), false)
})

test('从关闭技能的配置比较并复制旧名单，只保存快照', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'save') {
      saved = body
      return wire({ id: example.id, revision: 6, definition: body.definition, diagnostics: [] })
    }
  }, { ...fixture, skillPresets: [{ id: 'legacy', name: '旧评审名单', keep: ['doc-check'], digest: 'x' }] })
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await click(runtime, '技能')
  await click(runtime, '迁移旧技能名单')
  await input(runtime, '要迁移的旧技能名单', 'legacy')
  await click(runtime, '比较后复制')
  assert.match(textOf(runtime.mini.tree), /当前目录未发现.*doc-check/)
  await click(runtime, '复制快照')
  assert.equal(saved, undefined)
  await autosave(runtime)
  assert.deepEqual(saved.definition.skills, { mode: 'pick', keep: ['doc-check'] })
})

test('没有会话请求记录时组成弹窗如实说明，插件分区仍可看', async () => {
  const presets = [{
    id: 'hc-review-v1', name: '评审', source: 'builtin', status: 'ready', importable: true, description: '',
    components: [],
  }]
  const runtime = makePage((endpoint) => {
    if (endpoint.startsWith('session-snapshot?')) {
      return wire({ presetId: 'hc-review-v1', observedAt: '2026-12-29T03:00:00.000Z', complete: false, reasons: [], sessions: [] })
    }
  }, { ...fixture, presets })
  await settle(runtime)
  await click(runtime, 'DSH 系统与其它插件')
  const article = find(runtime, (node) => node.props.role === 'article' && node.props['aria-label'] === '评审')
  findAll(article, (node) => node.type === 'button' && textOf(node) === '查看组成')[0].props.onClick(fakeEvent())
  await settle(runtime)
  const dialogText = () => visibleText(find(runtime, (node) => node.props.role === 'dialog'))
  assert.match(dialogText(), /该 Preset 还没有发出过模型请求的会话/)
  assert.equal(button(runtime, '切换会话').props.disabled, true)
  find(runtime, (node) => node.type === 'button' && node.props['aria-controls'] === 'cdx-so-pane-plugins').props.onClick(fakeEvent())
  await settle(runtime)
  assert.match(dialogText(), /此 Preset 没有插件行/)
})

test('查看组成的会话弹窗固定当前预设，说明最多 20 条与跨预设关联去向', async () => {
  const presets = [{
    id: 'standard', name: '标准', source: 'builtin', status: 'ready', importable: true, description: '',
    components: [],
  }]
  const runtime = makePage((endpoint) => {
    if (endpoint.startsWith('session-snapshot?')) return wire(snapshotFixture('standard'))
  }, { ...fixture, presets })
  await settle(runtime)
  await click(runtime, 'DSH 系统与其它插件')
  const article = find(runtime, (node) => node.props.role === 'article' && node.props['aria-label'] === '标准')
  findAll(article, (node) => node.type === 'button' && textOf(node) === '查看组成')[0].props.onClick(fakeEvent())
  await settle(runtime)
  await click(runtime, '切换会话')
  const dialog = find(runtime, (node) => node.props.role === 'dialog' && textOf(node).includes('选择会话'))
  const text = visibleText(dialog)
  assert.match(text, /仅显示当前预设「标准」最多 20 个会话/)
  assert.match(text, /跨预设的父子会话关联，请到「会话观测」查看/)
  assert.equal(findAll(dialog, (node) => node.type === 'label' && textOf(node) === '预设').length, 0)
  assert.match(text, /预设：标准 · session-snap-1/)
  assert.deepEqual(findAll(dialog, (node) => node.type === 'option' && node.props.value).map(textOf), ['主会话 · ssion-snap-1'])
})

test('可用 Preset 需确认后删除，带当前修订并刷新列表', async () => {
  let deleted
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire(deleted ? [] : [summary])
    if (endpoint === 'delete') {
      deleted = body
      return wire({ id: example.id })
    }
  })
  await settle(runtime)
  await click(runtime, '代码评审的更多操作')
  await click(runtime, '删除 Preset')
  assert.equal(deleted, undefined)
  assert.match(textOf(runtime.mini.tree), /无法撤销/)
  await click(runtime, '删除 Preset')
  assert.deepEqual(deleted, { id: example.id, expectedRevision: 5 })
  assert.match(textOf(runtime.mini.tree), /Preset 已删除.*还没有自定义 Preset/)
})


test('首次保存等待稳定 ID 输入结束，不在输入停顿时锁定', async () => {
  let submitted
  const runtime = makePage((endpoint, body) => {
    if (endpoint !== 'save') return
    submitted = body
    return wire({ definition: body.definition, revision: 1, diagnostics: [] })
  })
  await settle(runtime)
  await click(runtime, '创建一个只读评审示例')
  await chooseGlobal(runtime)
  await click(runtime, '基本信息')
  const id = 'cdx-agent-field-id'
  const field = () => find(runtime, (node) => node.props.id === id)
  field().props.onFocus(fakeEvent())
  await input(runtime, id, 'part')
  await autosave(runtime)
  assert.equal(submitted, undefined)
  assert.equal(field().props.readOnly, false)
  await input(runtime, id, 'part-complete')
  field().props.onBlur(fakeEvent())
  await settle(runtime)
  await autosave(runtime)
  assert.equal(submitted.definition.id, 'part-complete')
  assert.equal(field().props.readOnly, true)
})
