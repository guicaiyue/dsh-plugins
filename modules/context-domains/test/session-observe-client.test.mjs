// 「会话观测」浏览器侧单测：在 node:vm 里跑真实构建产物 client.SessionObservePage.js（经 _client-harness）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession, observeFilter, observePicker, observeSelect } from './_observe-picker.mjs'
import { formatDate } from '../src/client/observe/api.ts'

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
      groupMessageCounts: { context: 2, notice: 0, unclassified: 0 },
      messages: [
        { time: 1000, kind: 'time-context', sectionName: 'time-context', label: '时间上下文', category: 'context', sourcePlugin: '@deepseek-ai/dsh-time-context', text: '更早时间正文', bytes: 6 },
        { time: 4000, kind: 'time-context', sectionName: 'time-context', label: '时间上下文', category: 'context', sourcePlugin: '@deepseek-ai/dsh-time-context', text: '最新时间正文', bytes: 6 },
      ],
    },
    userMessages: {
      complete: true, reasons: [], unrecognizedCount: 0,
      items: [{ index: 1, time: 900, turn: 1, sourceKind: 'unlabeled', label: '任务输入', text: '任务正文', bytes: 12 }],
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

function makeRuntime({ list = listPayload(), details = {}, listFails = false, skillResult } = {}) {
  return createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return { ok: true, status: 200, json: async () => ({ rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }) }
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u.startsWith('/context-domains/api/observe/skill?')) {
        const val = typeof skillResult === 'function' ? await skillResult(u) : skillResult
        return ok(val ?? { available: true, name: 'dsh-design', description: '宿主描述', content: 'SKILL-FULL-BODY', bytes: 14 })
      }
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

async function mountObserve({ choose = true, ...options } = {}) {
  const runtime = makeRuntime(options)
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  if (choose) await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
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

test('页面挂载先开弹窗、确认前不读详情；确认后只显示四项元信息，带图标的五个分区常驻', async () => {
  const runtime = await mountObserve({ choose: false })
  const root = findAll(tree(runtime), (node) => String(node.props?.className ?? '').includes('dsh-ds'))[0]
  assert.ok(root.className.includes('cdx-so-root') && root.className.includes('dsh-ds'))
  assert.equal(root.props['data-harness-page'], 'context-domains:session-observe')
  assert.doesNotMatch(textOf(tree(runtime)), /检查器/)

  const sessionSelect = observeSelect(runtime)
  assert.ok(sessionSelect)
  assert.equal(sessionSelect.props.value, '')
  const optionTexts = findAll(sessionSelect, (node) => node.type === 'option' && node.props.value !== '').map(textOf)
  assert.deepEqual(optionTexts, [
    `主会话 · 主会话标题 · 运行中 · alpha · 最后修改 ${formatDate(SUMMARIES[0].updatedAt)}`,
    `子会话 · ${'abcdef1234567890'.slice(-12)} · beta · 最后修改 ${formatDate(SUMMARIES[1].updatedAt)}`,
  ], '选项文字：主会话/子会话 · 标题（或 ID 尾 12 位）· 运行中 · 目录最后一级 · 最后修改时间')

  assert.equal(runtime.fetches.filter((call) => call.url.includes('/observe/session?')).length, 0)
  await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
  assert.equal(observePicker(runtime), undefined)
  assert.ok(runtime.fetches.some((call) => call.url === '/context-domains/api/observe/session?sessionId=session-main-0001'))
  const metadata = findAll(tree(runtime), (n) => n.type === 'dl' && n.props['aria-label'] === '会话信息')[0]
  assert.deepEqual(findAll(metadata, (n) => n.type === 'dt').map(textOf), ['模型', '工作区', '会话类型', '最后事件时间'])
  assert.deepEqual(findAll(metadata, (n) => n.type === 'dd').map(textOf), ['prov/model-x', '/repo', '主会话', formatDate(5000)])
  const pageText = textOf(tree(runtime))
  assert.doesNotMatch(pageText, /复制会话 ID|清单读取路径/)
  // J5-2 系统提示词为连续正文（无折叠框、正文直接可见）；其他分区仍默认折叠
  assert.match(pageText, /bash prompt/)
  assert.equal(findAll(paneByKey(tree(runtime), 'system'), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '系统提示词无折叠框')
  assert.match(textOf(paneByKey(tree(runtime), 'injections')), /最新时间正文/, '注入连续正文直接渲染')
  assert.equal(findAll(paneByKey(tree(runtime), 'injections'), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0)
  assert.match(pageText, /复制全部/)

  const keys = ['system', 'injections', 'user', 'tools', 'mcp', 'skills']
  const icons = findAll(tree(runtime), (n) => n.type === 'svg' && n.props.className === 'cdx-so-nav-icon')
  assert.equal(icons.length, keys.length)
  assert.ok(icons.every((n) => n.props['aria-hidden'] === 'true'))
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
  const injText = textOf(paneByKey(tree(runtime), 'injections'))
  assert.match(injText, /共 2 条注入消息 · 上下文注入 2 条 · 运行通知 0 条 · 未分类 0 条/)
  assert.equal(findAll(paneByKey(tree(runtime), 'injections'), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '注入分区无折叠框')
  const injFlow = findAll(paneByKey(tree(runtime), 'injections'), (n) => n.props?.className === 'cdx-so-flow')[0]
  const injSegs = findAll(injFlow, (n) => n.type === 'span' && n.props?.className === 'cdx-so-seg')
  assert.equal(injSegs.map(textOf).join('\n'), `${formatDate(1000)}\n更早时间正文\n${formatDate(4000)}\n最新时间正文`, '每条注入正文最前面是注入时间、条间单个换行')
  assert.equal(injSegs.length, 2)
  for (const sp of injSegs) {
    assert.equal(sp.props['data-tip'], undefined, '正文段不再挂悬停提示 data-tip')
    assert.equal(sp.props.title, undefined, '注入正文不写原生 title')
  }
  const injSymbols = findAll(paneByKey(tree(runtime), 'injections'), (n) => typeof n.props?.className === 'string' && n.props.className.split(' ').includes('cdx-so-explain'))
  assert.deepEqual(injSymbols.map(textOf), ['1', '2'], '注入每段由 1 起连续编号')
  assert.equal(injSymbols[0].props['aria-haspopup'], 'dialog')
  assert.ok(injSymbols[0].props['aria-label'].includes('来源插件'), '符号 aria-label 带来源插件段标题')

  buttonByText(tree(runtime), 'MCP 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /来自宿主当前状态/)
  assert.match(textOf(paneByKey(tree(runtime), 'mcp')), /资源服务器/)

  buttonByText(tree(runtime), 'Skill 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.match(textOf(paneByKey(tree(runtime), 'skills')), /dsh-design/)
  assert.doesNotMatch(textOf(paneByKey(tree(runtime), 'skills')), /已调用 2 次/, '列表只显示名字，已调用次数移入抽屉')
  assert.doesNotMatch(textOf(paneByKey(tree(runtime), 'skills')), /设计规范技能/, '列表不显示描述列')
})

test('筛选与取消不切换，确认另一会话才发新请求并渲染新详情', async () => {
  const runtime = await mountObserve()
  buttonByText(tree(runtime), '切换会话').props.onClick(fakeEvent())
  await settle(runtime, 4)
  observeFilter(runtime).props.onChange(fakeEvent({ currentTarget: { value: '/repo/beta' } }))
  await settle(runtime, 4)
  const narrowed = observeSelect(runtime)
  assert.equal(findAll(narrowed, (node) => node.type === 'option' && node.props.value !== '').length, 1, '按目录过滤后下拉只剩 1 项')
  assert.equal(narrowed.props.value, '', '筛掉已选会话时不自动选结果')
  assert.equal(runtime.fetches.filter((call) => call.url.includes('/observe/session?')).length, 1)
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 4)
  assert.equal(observePicker(runtime), undefined)
  assert.equal(runtime.fetches.filter((call) => call.url.includes('/observe/session?')).length, 1)
  buttonByText(tree(runtime), '切换会话').props.onClick(fakeEvent())
  await settle(runtime, 4)
  await chooseObservedSession(runtime, SUMMARIES[1].sessionId)
  assert.ok(runtime.fetches.some((call) => call.url === '/context-domains/api/observe/session?sessionId=abcdef1234567890'))
  assert.match(textOf(tree(runtime)), /会话类型子会话/)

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
  const emptyList = await mountObserve({ choose: false, list: listPayload({ sessions: [], total: 0 }) })
  assert.match(textOf(tree(emptyList)), /暂无可观测的会话/)
  assert.equal(observeSelect(emptyList).props.disabled, true)

  const blankDetail = detailFor('session-main-0001', {
    systemPrompt: { complete: true, reasons: [], activeCount: 0, activeBytes: 0, items: [] },
    injections: { complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 0, notice: 0, unclassified: 0 }, messages: [] },
    userMessages: { complete: true, reasons: [], unrecognizedCount: 0, items: [] },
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
  const failedList = await mountObserve({ choose: false, listFails: true })
  assert.match(textOf(tree(failedList)), /会话清单读取失败/)
  assert.match(textOf(tree(failedList)), /清单服务不可用/)
  buttonByText(tree(failedList), '刷新列表').props.onClick(fakeEvent())
  await settle(failedList, 4)
  assert.equal(failedList.fetches.filter((call) => call.url.endsWith('/observe/sessions')).length, 2)

  const partial = detailFor('session-main-0001', {
    systemPrompt: {
      complete: false, reasons: ['会话事件部分不可读'], activeCount: 1, activeBytes: 300000,
      items: [{ name: 'big', source: 'DSH 宿主', bytes: 300000, text: '前半段', truncated: true, state: 'active' }],
    },
  })
  const runtime = await mountObserve({
    choose: false,
    list: listPayload({ degraded: true, source: 'sessionQuery.listSessions+readTitleSnapshots', warnings: ['退回 listSessions'], truncated: true, total: 450 }),
    details: { 'session-main-0001': partial },
  })
  const text = textOf(tree(runtime))
  assert.match(text, /会话清单读取已降级/)
  assert.match(text, /退回 listSessions/)
  assert.match(text, /只列出最近活动的 300 条，更早的会话暂时不能在这里选择/)
  assert.doesNotMatch(text, /搜索后刷新/)
  await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
  assert.match(textOf(tree(runtime)), /系统提示词未读全/)
  assert.match(textOf(tree(runtime)), /会话事件部分不可读/)
  assert.equal(findAll(paneByKey(tree(runtime), 'system'), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0)
  assert.match(textOf(paneByKey(tree(runtime), 'system')), /有 1 段正文超过 256 KiB/)
  assert.match(textOf(paneByKey(tree(runtime), 'system')), /模型收到的原文更长/)
})

test('工具列表卡片网格只显示名字（无折叠框/描述/MCP徽标），点击卡片开右侧 lg Drawer 含描述与 JSON Schema，Esc 关闭', async () => {
  const runtime = await mountObserve()
  buttonByText(tree(runtime), '工具列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  const tp = paneByKey(tree(runtime), 'tools')
  const grid = findAll(tp, (n) => n.props?.role === 'list' && String(n.props?.className ?? '').includes('cdx-so-tile-grid'))[0]
  assert.ok(grid, '工具使用 role=list 自适应卡片网格')
  const lis = findAll(tp, (n) => n.type === 'li')
  assert.deepEqual(lis.map(textOf), ['bash', 'mcp__gitnexus__query'], '每张卡片只显示工具名')
  assert.equal(findAll(tp, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0)
  assert.equal(findAll(tp, (n) => String(n.props?.className ?? '').includes('ds-badge')).length, 1, '只有顶部工具总数 Badge，行内无徽标')
  assert.doesNotMatch(textOf(tp), /执行 shell 命令/, '列表不显示描述')

  findAll(tp, (n) => n.props?.role === 'button' && String(n.props?.className ?? '').includes('cdx-so-tile') && textOf(n) === 'mcp__gitnexus__query')[0].props.onClick(fakeEvent())
  await settle(runtime, 6)
  const dialogs = findAll(tree(runtime), (n) => n.props?.role === 'dialog')
  assert.equal(dialogs.length, 1, '点击工具名打开 Drawer')
  assert.ok(dialogs[0].props.className.includes('ds-drawer--right') && dialogs[0].props.className.includes('ds-drawer--lg'))
  const dtext = textOf(dialogs[0])
  assert.ok(dtext.includes('mcp__gitnexus__query') && dtext.includes('描述') && dtext.includes('图谱查询'))
  assert.ok(dtext.includes('参数 JSON Schema') && dtext.includes('{}') && dtext.includes('MCP 服务器：gitnexus'))

  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 6)
  assert.equal(findAll(tree(runtime), (n) => n.props?.role === 'dialog').length, 0, 'Esc 关闭抽屉')

  // 非 MCP 工具 Drawer 显示描述与 Schema
  findAll(paneByKey(tree(runtime), 'tools'), (n) => n.props?.role === 'button' && String(n.props?.className ?? '').includes('cdx-so-tile') && textOf(n) === 'bash')[0].props.onClick(fakeEvent())
  await settle(runtime, 6)
  const d2 = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(textOf(d2).includes('执行 shell 命令') && textOf(d2).includes('{"type":"object"}'))
  const closeBtn = findAll(d2, (n) => n.type === 'button' && (n.props['aria-label'] === '关闭' || textOf(n).includes('×')))[0]
  closeBtn.props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.equal(findAll(tree(runtime), (n) => n.props?.role === 'dialog').length, 0, '关闭按钮关掉抽屉')
})

test('Skill 抽屉：顶部触发内容（description/whenToUse/次数）+ 下方完整内容；available:false 与抛错显示原因和重试，cwd 透传', async () => {
  let mode = 'fail'
  let calls = 0
  const runtime = await mountObserve({
    skillResult: () => {
      calls += 1
      if (mode === 'fail') return { available: false, reason: '宿主当前技能目录里找不到该技能（测试原因）' }
      return { available: true, name: 'dsh-design', description: '宿主D', whenToUse: '宿主触发建议WHEN', content: 'COMPLETE-SKILL-MARKDOWN', bytes: 20 }
    },
  })
  buttonByText(tree(runtime), 'Skill 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  findAll(paneByKey(tree(runtime), 'skills'), (n) => n.props?.role === 'button' && String(n.props?.className ?? '').includes('cdx-so-tile') && textOf(n) === 'dsh-design')[0].props.onClick(fakeEvent())
  await settle(runtime, 10)
  let dlg = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(textOf(dlg).includes('设计规范技能'), '触发内容含会话目录 description')
  assert.ok(textOf(dlg).includes('已调用 2 次'), '次数在抽屉顶部')
  assert.ok(textOf(dlg).includes('找不到该技能（测试原因）') && textOf(dlg).includes('重试'), 'available:false 显示原因与重试')
  assert.ok(runtime.fetches.some((c) => c.url.includes('/observe/skill?name=dsh-design&cwd=%2Frepo')), '请求带 name 与 cwd=' + runtime.fetches.map((f) => f.url).filter((u) => u.includes('skill')).join(','))

  mode = 'ok'
  findAll(dlg, (n) => n.type === 'button' && textOf(n) === '重试')[0].props.onClick(fakeEvent())
  await settle(runtime, 10)
  dlg = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(textOf(dlg).includes('WHEN-TO-USE-') === false && textOf(dlg).includes('宿主触发建议WHEN'), 'whenToUse 不同则附上')
  assert.ok(textOf(dlg).includes('COMPLETE-SKILL-MARKDOWN'), '重试成功后显示完整 skill 内容')
  assert.equal(calls, 2)
})

test('Skill 抽屉网络抛错与 loading 状态如实显示（骨架/状态提示）', async () => {
  let rejectFetch
  const runtime = await mountObserve({
    skillResult: () => new Promise((_, rej) => { rejectFetch = rej }),
  })
  buttonByText(tree(runtime), 'Skill 列表').props.onClick(fakeEvent())
  await settle(runtime, 4)
  findAll(paneByKey(tree(runtime), 'skills'), (n) => n.props?.role === 'button' && String(n.props?.className ?? '').includes('cdx-so-tile') && textOf(n) === 'dsh-design')[0].props.onClick(fakeEvent())
  await settle(runtime, 4)
  let dlg = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(textOf(dlg).includes('正在读取完整 skill 内容'), '请求未完成时显示 loading 状态')
  rejectFetch(new Error('HTTP 502 network down'))
  await settle(runtime, 10)
  dlg = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(textOf(dlg).includes('HTTP 502 network down') && textOf(dlg).includes('重试'), '请求 reject 显示错误信息与重试')
})

test('注入头部计数：段数与消息条数不同时写「N 段正文」，相同时保持原写法', async () => {
  const sysInj = {
    complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 1, notice: 0, unclassified: 0 },
    messages: [
      { time: 1000, kind: 'runtime-context', sectionName: 'cwd', label: '运行上下文', category: 'context', sourcePlugin: 'p', text: 'S1', bytes: 2 },
      { time: 1000, kind: 'runtime-context', sectionName: 'env', label: '运行上下文', category: 'context', sourcePlugin: 'p', text: 'S2', bytes: 2 },
    ],
  }
  const runtime = await mountObserve({ details: { 'session-main-0001': detailFor('session-main-0001', { injections: sysInj }) } })
  buttonByText(tree(runtime), '自动注入提示词').props.onClick(fakeEvent())
  await settle(runtime, 4)
  const t = textOf(paneByKey(tree(runtime), 'injections'))
  assert.ok(/共 1 条注入消息（2 段正文）\s*· 上下文注入 1 条/.test(t), '多段消息条数与段数不一致时明确标注段数：' + t.slice(0, 120))
})
