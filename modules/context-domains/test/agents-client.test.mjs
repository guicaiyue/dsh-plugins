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
const example = {
  id: 'code-review', name: '代码评审', description: '检查给定变更，按严重度报告问题与依据。', usage: ['child'],
  persona: { prefix: '<b>文本</b>', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read'], skills: { mode: 'off' }, delegation: { mode: 'off' },
}
const summary = {
  id: example.id, name: example.name, description: example.description, usage: example.usage, revision: 5,
  activeVersion: null, nextVersion: 1, archived: false, source: 'human', updatedAt: '2026-12-27T00:00:00.000Z',
  status: 'draft', hasChanges: true, model: example.model, tools: example.tools, skillsMode: 'off', skillCount: 0, childCount: 0, activeUsage: [],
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
    if (endpoint.startsWith('detail?')) return wire({ ...summary, draft: example, versions: [], references: [], diagnostics: [] })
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
  return find(runtime, (node) => node.type === 'button' && (textOf(node) === name || node.props['aria-label'] === name))
}
async function click(runtime, name) {
  button(runtime, name).props.onClick(fakeEvent())
  await settle(runtime)
}
async function input(runtime, id, value) {
  find(runtime, (node) => node.props.id === id || node.props['aria-label'] === id).props.onChange(fakeEvent({ target: { value } }))
  await settle(runtime)
}

test('Preset 页面保存修订后预览启用，以摘要与请求 ID 确认版本', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'save') {
      saved = body.definition
      return wire({ id: saved.id, revision: 1, draft: saved, diagnostics: [] })
    }
    if (endpoint.startsWith('detail?') && saved) return wire({ ...summary, revision: 1, draft: saved, versions: [], references: [], diagnostics: [] })
    if (endpoint === 'activate') return wire({ version: 1, revision: 2, presetId: 'hc-code-review-v1', status: 'ready' })
  })
  await settle(runtime)
  assert.match(textOf(runtime.mini.tree), /还没有自定义 Preset/)
  assert.match(textOf(runtime.mini.tree), /当前 DSH Profile：web/)
  find(runtime, (node) => node.type === 'button' && textOf(node).endsWith('新建 Preset'))
  const selected = []
  for (const [label, key] of [['全局技能与插件', 'context-domains'], ['会话技能名单', 'context-domains-presets']]) {
    await click(runtime, '环境设置')
    const wrapper = find(runtime, (node) => node.props['data-preset-management'] === true)
    find(runtime, (node) => node.props['data-profile-view'] === key)
    wrapper.props.ref.current.dispatchEvent = (event) => {
      selected.push({ type: event.type, bubbles: event.bubbles, key: event.detail })
    }
    await click(runtime, label)
  }
  assert.deepEqual(selected, [
    { type: 'dsh-cockpit:profile-view', bubbles: true, key: 'context-domains' },
    { type: 'dsh-cockpit:profile-view', bubbles: true, key: 'context-domains-presets' },
  ])
  await click(runtime, '环境设置')
  await click(runtime, '工具与来源目录')
  find(runtime, (node) => node.props.role === 'dialog')
  assert.match(textOf(runtime.mini.tree), /无宿主注册表证据/)
  await click(runtime, '关闭')
  await click(runtime, '创建一个只读评审示例')
  assert.equal(findAll(runtime.mini.tree, (node) => node.props['data-preset-management'] === true).length, 0)
  await click(runtime, '预览并启用')
  assert.equal(bodyOf(runtime.fetches.find((call) => call.url === prefix + 'save')).expectedRevision, 0)
  find(runtime, (node) => node.props['data-testid'] === 'agents-review')
  await click(runtime, '启用 v1')
  const request = bodyOf(runtime.fetches.find((call) => call.url === prefix + 'activate'))
  assert.equal(request.id, 'code-review')
  assert.equal(request.expectedRevision, 1)
  assert.equal(request.digest, 'd'.repeat(64))
  assert.match(request.requestId, /^[a-f\d-]{32,36}$/)
  assert.match(textOf(runtime.mini.tree), /v1 已启用/)
})

test('按名称筛选后的工具勾选仅修改命中项，保留隐藏的已选项', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'save') {
      saved = body
      return wire({ id: example.id, revision: 6, draft: body.definition, diagnostics: [] })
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
  await click(runtime, '保存草稿')
  assert.equal(saved.expectedRevision, 5)
  assert.deepEqual(saved.definition.tools, ['grep', 'read'])
})

test('DSH Preset 组成显示插件行状态，并区分已知为空和登记异常', async () => {
  const presets = [
    {
      id: 'standard', name: '标准', source: 'builtin', status: 'ready', importable: true, isDefault: true, description: '',
      components: [
        { name: '@deepseek-ai/dsh-tool-fs', entryId: 'tool-fs', status: 'ready' },
        { name: 'optional-tool', status: 'disabled' },
        { name: '@deepseek-ai/dsh-tool-web', status: 'ready' },
        { name: '@deepseek-ai/dsh-tool-present', status: 'ready' },
        { name: '@deepseek-ai/dsh-persona', status: 'declared' },
      ],
    },
    { id: 'empty', name: '空组成', source: 'external', status: 'ready', importable: false, description: '', components: [] },
    { id: 'broken', name: '异常组成', source: 'external', status: 'broken', importable: false, description: '' },
  ]
  const runtime = makePage(undefined, { ...fixture, presets, tools: [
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
    const content = textOf(dialog)
    await check?.(dialog)
    findAll(find(runtime, (node) => node.props.role === 'dialog'), (node) => node.type === 'button' && textOf(node) === '关闭')[0].props.onClick(fakeEvent())
    await settle(runtime)
    return content
  }
  assert.match(textOf(runtime.mini.tree), /5 项插件 · 已加载 3 项 · 已停用 1 项 · 已声明 1 项/)
  const standardComposition = await open('标准', async () => {
    await input(runtime, '搜索插件组成', '原生 工具 tool-fs')
    let content = textOf(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /显示 1 \/ 5 项.*文件工具.*已加载/)
    assert.doesNotMatch(content, /optional-tool|@deepseek-ai\/dsh-persona/)
    await input(runtime, '插件行状态', 'disabled')
    content = textOf(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /没有匹配的插件行/)
    await input(runtime, '搜索插件组成', '')
    content = textOf(find(runtime, (node) => node.props.role === 'dialog'))
    assert.match(content, /显示 1 \/ 5 项.*optional-tool.*已停用/)
    const composition = find(runtime, (node) => node.props.role === 'dialog')
    const copy = findAll(composition, (node) => node.type === 'button' && textOf(node) === '复制支持项')[0]
    assert.ok(copy)
    copy.props.onClick(fakeEvent())
    await settle(runtime)
    assert.match(textOf(find(runtime, (node) => node.props.role === 'dialog')), /用副本调整配置.*提取只读工具/)
  })
  assert.match(standardComposition, /DSH 内置.*指令与上下文.*系统提示词.*@deepseek-ai\/dsh-persona.*已声明.*原生工具.*文件工具.*@deepseek-ai\/dsh-tool-fs.*tool-fs.*已加载.*可提取设置.*网页搜索与获取.*当前不可选.*交付文件.*到副本设置.*其他插件/)
  assert.match(standardComposition, /实际工具及权限由宿主在运行时决定/)
  assert.match(await open('空组成'), /此 Preset 没有插件行/)
  assert.match(await open('异常组成'), /宿主登记异常，无法读取插件组成/)
})

test('三个 Preset 标签页独立筛选，定制来源在卡片与弹窗中一致', async () => {
  const presets = [
    { id: 'standard', name: '标准', source: 'builtin', category: 'system', status: 'ready', importable: true, description: '', components: [] },
    { id: 'external-tools', name: '外部工具', source: 'external', category: 'system', status: 'pending', importable: false, description: '', components: [] },
    { id: 'archify-projects', name: 'Archify 图谱', source: 'external', category: 'plugin', owner: 'dsh-harness/archify', status: 'ready', importable: true, description: '', components: [] },
    { id: 'archify-ask', name: 'Archify 问答', source: 'plugin', owner: 'dsh-harness/archify', status: 'broken', importable: false, description: '', components: [] },
    { id: 'hc-code-review-v1', name: '评审注册版本', source: 'harness', category: 'custom', status: 'ready', importable: true, description: '' },
  ]
  const runtime = makePage((endpoint) => endpoint === 'list' ? wire([summary]) : undefined, { ...fixture, presets })
  const page = () => textOf(runtime.mini.tree)
  const cards = () => findAll(runtime.mini.tree, (node) => node.props.role === 'article')
  const names = () => cards().map((node) => node.props['aria-label'])
  const count = () => textOf(find(runtime, (node) => node.props.role === 'status'))
  await settle(runtime)
  assert.deepEqual(findAll(runtime.mini.tree, (node) => node.props.role === 'tab').map(textOf), ['我的 Preset', 'DSH 系统与其它插件', '定制'])
  assert.match(page(), /代码评审/)
  assert.doesNotMatch(page(), /评审注册版本/)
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
  const dialog = () => textOf(find(runtime, (node) => node.props.role === 'dialog'))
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

test('我的 Preset 可展开已注册版本，查看组成和复制版本配置', async () => {
  const runtime = makePage((endpoint) => endpoint === 'list' ? wire([{ ...summary, activeVersion: 1, status: 'ready' }]) : undefined, {
    ...fixture,
    presets: [{ id: 'hc-code-review-v1', name: '评审注册版本', source: 'harness', category: 'custom', status: 'ready', importable: true, description: '', components: [] }],
  })
  const tree = () => textOf(runtime.mini.tree)
  const dialog = () => textOf(find(runtime, (node) => node.props.role === 'dialog'))
  await settle(runtime)
  assert.doesNotMatch(tree(), /评审注册版本/)
  await click(runtime, '已注册版本')
  assert.match(tree(), /1 项配置 · 1 个已注册版本.*评审注册版本.*Harness 已启用版本/)
  await click(runtime, '查看组成')
  assert.match(dialog(), /Harness 已启用版本.*此 Preset 没有插件行/)
  await click(runtime, '复制支持项')
  assert.match(dialog(), /Harness 已启用版本.*复制已启用版本的配置/)
  await click(runtime, '关闭')
  await input(runtime, '用途筛选', 'primary')
  assert.match(tree(), /没有匹配的结果/)
  assert.doesNotMatch(tree(), /已注册版本/)
  await input(runtime, '用途筛选', '')
  await input(runtime, '搜索我的 Preset', 'hc-code-review-v1')
  assert.match(tree(), /0 项配置 · 1 个已注册版本/)
  if (!button(runtime, '已注册版本').props['aria-expanded']) await click(runtime, '已注册版本')
  assert.match(tree(), /评审注册版本/)
  await input(runtime, '搜索我的 Preset', '无关')
  assert.doesNotMatch(tree(), /已注册版本/)
})

test('定制没有注册项时显示单独的空态', async () => {
  const runtime = makePage(undefined, fixture)
  await settle(runtime)
  await click(runtime, '定制')
  assert.match(textOf(runtime.mini.tree), /0 项.*暂无定制 Preset/)
})

test('先选子会话用途，再编辑草稿，保存时无需父会话 ID', async () => {
  let saved
  const runtime = makePage((endpoint, body) => {
    if (endpoint !== 'save') return undefined
    saved = body
    return wire({ id: body.definition.id, revision: 1, draft: body.definition, diagnostics: [] })
  })
  await settle(runtime)
  await click(runtime, '从空白开始')
  assert.match(textOf(runtime.mini.tree), /可先独立启用子版本，再添加到一个或多个主会话 Preset 的委派名单/)
  const child = find(runtime, (node) => node.type === 'input' && node.props.type === 'radio' && node.props.value === 'child')
  child.props.onChange(fakeEvent())
  await settle(runtime)
  await click(runtime, '继续编辑')
  await input(runtime, 'cdx-agent-field-name', 'Reviewer')
  find(runtime, (node) => node.type === 'button' && node.props['aria-label']?.startsWith('系统提示词')).props.onClick(fakeEvent())
  await settle(runtime)
  await input(runtime, 'cdx-agent-field-persona-prefix', 'Review the supplied changes.')
  await click(runtime, '保存草稿')
  assert.deepEqual(saved.definition.usage, ['child'])
  assert.deepEqual(saved.definition.delegation, { mode: 'off' })
  assert.deepEqual(Object.keys(saved).sort(), ['definition', 'expectedRevision'])
})

test('修订冲突展示两份草稿，保留编辑中的本地文本', async () => {
  let conflict = false
  const runtime = makePage((endpoint) => {
    if (endpoint === 'list') return wire([summary])
    if (endpoint === 'save') {
      conflict = true
      return rejected(409, 'revision-conflict', '此 Preset 草稿已变更。')
    }
    if (endpoint.startsWith('detail?') && conflict) {
      return wire({ ...summary, revision: 6, draft: { ...example, name: '远端文本' }, versions: [], references: [], diagnostics: [] })
    }
  })
  await settle(runtime)
  await click(runtime, '编辑 代码评审')
  await input(runtime, 'cdx-agent-field-name', '本地文本')
  await click(runtime, '保存草稿')
  assert.match(textOf(runtime.mini.tree), /服务器草稿有更新/)
  assert.match(textOf(runtime.mini.tree), /远端文本/)
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-name').props.value, '本地文本')
  await click(runtime, '载入服务器草稿')
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-name').props.value, '远端文本')
})

test('注册服务降级时草稿仍可保存，启用审查不提供启用动作', async () => {
  let saved
  const catalog = { ...fixture, capabilities: { ...fixture.capabilities, registration: false } }
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'save') {
      saved = body.definition
      return wire({ id: saved.id, revision: 1, draft: saved, diagnostics: [] })
    }
    if (endpoint.startsWith('detail?') && saved) return wire({ ...summary, revision: 1, draft: saved, versions: [], references: [], diagnostics: [] })
  }, catalog)
  await settle(runtime)
  await click(runtime, '创建一个只读评审示例')
  await click(runtime, '预览并启用')
  assert.ok(saved)
  assert.match(textOf(runtime.mini.tree), /宿主注册服务尚不可用/)
  assert.equal(findAll(runtime.mini.tree, (node) => node.type === 'button' && textOf(node) === '启用 v1').length, 0)
})

test('代拟草稿导入先在浏览器校验，显式保存才写入模型代拟的来源字段', async () => {
  let submitted
  const runtime = makePage((endpoint, body) => {
    if (endpoint === 'save') {
      submitted = body
      return wire({ id: example.id, revision: 1, draft: body.definition, diagnostics: [] })
    }
  })
  await settle(runtime)
  await click(runtime, '导入草稿')
  const textarea = () => find(runtime, (node) => node.type === 'textarea')
  textarea().props.onChange(fakeEvent({ target: { value: JSON.stringify({ ok: true, value: { definition: example, source: 'agent' } }) } }))
  await settle(runtime)
  await click(runtime, '打开导入草稿')
  assert.equal(runtime.fetches.filter((call) => call.url === prefix + 'save').length, 0)
  await click(runtime, '系统提示词')
  assert.match(textOf(runtime.mini.tree), /每步调用模型前/)
  assert.equal(find(runtime, (node) => node.props.id === 'cdx-agent-field-persona-prefix').props.value, '<b>文本</b>')
  await click(runtime, '保存草稿')
  assert.equal(submitted.source, 'agent')
  assert.equal(submitted.definition.persona.prefix, '<b>文本</b>')
})
