// 「会话观测」浏览器侧单测：在 node:vm 里跑真实构建产物 client.SessionObservePage.js（经 _client-harness）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const failed = (status, message, code = 'internal') => ({
  ok: false,
  status,
  json: async () => ({ ok: false, error: { code, message } }),
})

const SUMMARIES = [
  { sessionId: 'session-main-0001', kind: 'main', running: true, title: '主会话标题', cwd: '/repo/alpha', updatedAt: 1000 },
  { sessionId: 'abcdef1234567890', kind: 'subagent', running: false, cwd: '/repo/beta', parentSessionId: 'session-main-0001', updatedAt: 900 },
]

function detailFor(sessionId, overrides = {}) {
  return {
    session: {
      sessionId,
      kind: sessionId === 'abcdef1234567890' ? 'subagent' : 'main',
      running: sessionId === 'session-main-0001',
      title: sessionId === 'session-main-0001' ? '主会话标题' : undefined,
      preset: 'standard',
      cwd: '/repo',
      model: { provider: 'prov', model: 'model-x' },
      isSeeded: false,
      lastEventTime: 5000,
    },
    inheritedEventCount: 0,
    eventCount: 12,
    readSource: 'sessionQuery.readSession',
    readWarnings: [],
    observedAt: '2026-12-29T00:00:00.000Z',
    systemPrompt: {
      complete: true, reasons: [], activeCount: 1, activeBytes: 11,
      items: [{ name: 'tool:bash', source: '@deepseek-ai/dsh-tools', order: 1, bytes: 11, text: 'bash prompt', state: 'active' }],
    },
    injections: {
      complete: true, reasons: [], unrecognizedCount: 0,
      groupMessageCounts: { context: 1, notice: 0, unclassified: 0 },
      items: [{
        key: 'time-context\u0000time-context', kind: 'time-context', sectionName: 'time-context', label: '时间上下文',
        category: 'context', sourcePlugin: '@deepseek-ai/dsh-time-context', count: 3,
        lastTime: 4000, latest: { text: '最新时间正文', bytes: 6 }, earlier: [{ text: '更早时间正文', bytes: 6 }],
      }],
    },
    tools: {
      complete: true, reasons: [], headerCount: 2, lastHeaderIndex: 2, reason: 'change', time: 4500,
      items: [
        { name: 'bash', description: '执行 shell 命令\n详细说明', parametersJson: '{"type":"object"}' },
        { name: 'mcp__gitnexus__query', description: '图谱查询', parametersJson: '{}', mcpServer: 'gitnexus', mcpServerInferred: false },
      ],
    },
    mcp: {
      complete: true, reasons: [], hostAvailable: true, resourceServers: ['gitnexus'],
      items: [{
        server: 'gitnexus', nameBasis: 'host', serverInferred: false, toolCount: 1, tools: ['mcp__gitnexus__query'],
        host: { status: 'connected', toolCount: 5 }, inResourceServers: true,
      }],
    },
    skills: {
      complete: true, reasons: [], incomplete: false, publishedAt: 3000,
      items: [{ name: 'dsh-design', description: '设计规范技能', invokedCount: 2 }],
      unlistedInvocations: [],
    },
    ...overrides,
  }
}

function listPayload(overrides = {}) {
  return {
    sessions: SUMMARIES, total: 2, limit: 300, truncated: false,
    source: 'sessionController.list', degraded: false, warnings: [],
    observedAt: '2026-12-29T00:00:00.000Z',
    ...overrides,
  }
}

function makeRuntime({ list = listPayload(), details = {}, listFails = false } = {}) {
  return createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return { ok: true, status: 200, json: async () => ({ rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }) }
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return listFails ? failed(500, '清单服务不可用') : ok(list)
      if (u.startsWith('/context-domains/api/observe/session?')) {
        const id = new URL(u, 'http://test.local').searchParams.get('sessionId')
        if (details[id] === 'error') return failed(404, `找不到会话 ${id}`, 'not-found')
        if (details[id]) return ok(details[id])
        return ok(detailFor(id))
      }
      throw new Error(`unexpected fetch ${u}`)
    },
  })
}

async function mountObserve(options = {}) {
  const runtime = makeRuntime(options)
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  return runtime
}

const tree = (runtime) => runtime.mini.tree

function buttonByText(root, label) {
  const found = findAll(root, (node) => node.type === 'button' && textOf(node).includes(label))
  assert.ok(found.length > 0, `找不到按钮 ${label}`)
  return found[0]
}

function paneByKey(root, key) {
  const node = findAll(root, (item) => item.type === 'section' && item.props?.id === `cdx-so-pane-${key}`)[0]
  assert.ok(node, `缺少分区 ${key}`)
  return node
}

test('页面挂载：根标记、默认选中第一项、下拉选项格式与会话信息行、五个分区常驻只切显隐', async () => {
  const runtime = await mountObserve()
  const root = findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('dsh-ds'))[0]
  assert.ok(root.className.includes('cdx-so-root') && root.className.includes('dsh-ds'))
  assert.equal(root.props['data-harness-page'], 'context-domains:session-observe')
  assert.doesNotMatch(textOf(tree(runtime)), /检查器/)

  const sessionSelect = findAll(tree(runtime), (node) => node.type === 'select' && node.props['aria-label'] === '会话')[0]
  assert.ok(sessionSelect)
  assert.equal(sessionSelect.props.value, 'session-main-0001')
  const optionTexts = findAll(sessionSelect, (node) => node.type === 'option' && node.props.value !== '').map(textOf)
  assert.deepEqual(optionTexts, [
    '主会话 · 主会话标题 · 运行中 · alpha',
    `子会话 · ${'abcdef1234567890'.slice(-12)} · beta`,
  ], '选项文字：主会话/子会话 · 标题（或 ID 尾 12 位）· 运行中 · 目录最后一级')

  assert.ok(runtime.fetches.some((call) => call.url === '/context-domains/api/observe/session?sessionId=session-main-0001'))
  const pageText = textOf(tree(runtime))
  assert.match(pageText, /standard/)
  assert.match(pageText, /prov\/model-x/)
  assert.match(pageText, /sessionQuery\.readSession/)
  assert.match(pageText, /未加载|运行中/)
  // J5-2 系统提示词默认展开：正文直接可见、可点击折叠再展开；其他分区仍默认折叠
  assert.match(pageText, /bash prompt/)
  assert.doesNotMatch(textOf(paneByKey(tree(runtime), 'injections')), /最新时间正文/)
  assert.match(pageText, /复制全部/)

  const sysTrigger = findAll(paneByKey(tree(runtime), 'system'), (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  assert.equal(sysTrigger.props['aria-expanded'], true)
  sysTrigger.props.onClick()
  await settle(runtime, 4)
  assert.doesNotMatch(textOf(paneByKey(tree(runtime), 'system')), /bash prompt/)
  findAll(paneByKey(tree(runtime), 'system'), (n) => n.props?.className === 'ds-collapsible__trigger')[0].props.onClick()
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'system')), /bash prompt/)

  const keys = ['system', 'injections', 'tools', 'mcp', 'skills']
  assert.deepEqual(keys.filter((key) => paneByKey(tree(runtime), key).props.hidden === false), ['system'])
  for (const key of keys) assert.ok(findAll(tree(runtime), (n) => n.props?.id === `cdx-so-pane-${key}`).length === 1, `${key} 常驻`)

  // 切到工具列表：五个 section 仍在 DOM，只切 hidden。
  buttonByText(tree(runtime), '工具列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.equal(paneByKey(tree(runtime), 'system').props.hidden, true)
  assert.equal(paneByKey(tree(runtime), 'tools').props.hidden, false)
  const toolsText = textOf(paneByKey(tree(runtime), 'tools'))
  assert.match(toolsText, /2 个工具/)
  assert.match(toolsText, /第 2 次请求头（共 2 次）/)
  assert.match(toolsText, /原因 change/)
  assert.doesNotMatch(toolsText, /非 MCP/)
  assert.match(toolsText, /其中 MCP 工具 1 个，来自 1 个服务器/)

  buttonByText(tree(runtime), '自动注入提示词').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.equal(paneByKey(tree(runtime), 'injections').props.hidden, false)
  assert.match(textOf(paneByKey(tree(runtime), 'injections')), /该段出现 3 次/)
  assert.doesNotMatch(textOf(paneByKey(tree(runtime), 'injections')), /时间上下文 · time-context/)
  const injTrigger = findAll(paneByKey(tree(runtime), 'injections'), (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  injTrigger.props.onClick()
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'injections')), /最新时间正文/)

  buttonByText(tree(runtime), 'MCP 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /来自宿主当前状态/)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /资源服务器/)

  buttonByText(tree(runtime), 'Skill 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'skills')), /已调用 2 次/)
})

test('下拉切会话发新请求并渲染新会话；标题/ID/目录过滤输入筛选下拉选项', async () => {
  const runtime = await mountObserve()
  const select = findAll(tree(runtime), (node) => node.type === 'select' && node.props['aria-label'] === '会话')[0]
  select.props.onChange(fakeEvent({ currentTarget: { value: 'abcdef1234567890' } }))
  await settle(runtime, 8)
  assert.ok(runtime.fetches.some((call) => call.url === '/context-domains/api/observe/session?sessionId=abcdef1234567890'))
  assert.match(textOf(tree(runtime)), /读取 sessionQuery\.readSession/)

  const filterInput = findAll(tree(runtime), (node) => node.type === 'input' && node.props['aria-label'] === '按标题、ID 或目录过滤会话')[0]
  filterInput.props.onChange(fakeEvent({ currentTarget: { value: '/repo/beta' } }))
  await settle(runtime, 4)
  const narrowed = findAll(tree(runtime), (node) => node.type === 'select' && node.props['aria-label'] === '会话')[0]
  assert.equal(findAll(narrowed, (node) => node.type === 'option' && node.props.value !== '').length, 1, '按目录过滤后下拉只剩 1 项')

  // 切到工具分区测试工具过滤 Input。
  buttonByText(tree(runtime), '工具列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  const toolInput = findAll(tree(runtime), (node) => node.type === 'input' && node.props['aria-label'] === '过滤工具')[0]
  toolInput.props.onChange(fakeEvent({ currentTarget: { value: 'gitnexus' } }))
  await settle(runtime, 4)
  const pane = paneByKey(tree(runtime), 'tools')
  assert.match(textOf(pane), /mcp__gitnexus__query/)
  assert.doesNotMatch(textOf(pane), /执行 shell 命令/)
})

test('空态：空清单与无请求头的空会话详情都给出原因明确的 EmptyState', async () => {
  const emptyList = await mountObserve({ list: listPayload({ sessions: [], total: 0 }) })
  assert.match(textOf(tree(emptyList)), /暂无可观测的会话/)

  const blankDetail = detailFor('session-main-0001', {
    systemPrompt: { complete: true, reasons: [], activeCount: 0, activeBytes: 0, items: [] },
    injections: { complete: true, reasons: [], items: [] },
    tools: { complete: true, reasons: [], headerCount: 0, items: [] },
    mcp: { complete: false, reasons: ['测试无 mcpManager'], hostAvailable: false, items: [], resourceServers: [] },
    skills: { complete: true, reasons: [], incomplete: false, items: [], unlistedInvocations: [] },
  })
  const runtime = await mountObserve({ details: { 'session-main-0001': blankDetail } })
  assert.match(textOf(paneByKey(tree(runtime), 'system')), /此会话还没有系统提示词段落/)
  buttonByText(tree(runtime), '工具列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'tools')), /此会话还没有发出过模型请求/)
  buttonByText(tree(runtime), 'MCP 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /宿主 MCP 状态降级/)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /测试无 mcpManager/)
})

test('读取失败与未读全/截断/清单降级与 300 条上限提示都在页面如实显示', async () => {
  const failedList = await mountObserve({ listFails: true })
  assert.match(textOf(tree(failedList)), /会话清单读取失败/)
  assert.match(textOf(tree(failedList)), /清单服务不可用/)
  assert.ok(buttonByText(tree(failedList), '重试'))

  const partial = detailFor('session-main-0001', {
    systemPrompt: {
      complete: false, reasons: ['会话事件部分不可读'], activeCount: 1, activeBytes: 300000,
      items: [{ name: 'big', source: 'DSH 宿主', bytes: 300000, text: '前半段', truncated: true, state: 'active' }],
    },
  })
  const runtime = await mountObserve({
    list: listPayload({ degraded: true, source: 'sessionQuery.listSessions+readTitleSnapshots', warnings: ['退回 listSessions'], truncated: true, total: 450 }),
    details: { 'session-main-0001': partial },
  })
  const text = textOf(tree(runtime))
  assert.match(text, /会话清单读取已降级/)
  assert.match(text, /退回 listSessions/)
  assert.match(text, /只列出最近活动的 300 条，更早的会话暂时不能在这里选择/)
  assert.doesNotMatch(text, /搜索后刷新/)
  assert.match(text, /系统提示词未读全/)
  assert.match(text, /会话事件部分不可读/)
  const bigTrigger = findAll(paneByKey(tree(runtime), 'system'), (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  assert.equal(bigTrigger.props['aria-expanded'], true, '截断段默认展开，TruncatedNote 直接可见')
  assert.match(textOf(paneByKey(tree(runtime), 'system')), /模型收到的原文更长/)
})
