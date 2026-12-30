// 「会话观测」第二轮修复的浏览器单测（跑真实构建产物，覆盖 Y1–Y5、J1–J3、J6 缺口）。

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
  { sessionId: 'sess-first-main', kind: 'side', origin: 'side', running: false, title: '侧会话标题', cwd: '/ws/a', updatedAt: 20 },
  { sessionId: 'sess-second-sub', kind: 'subagent', origin: 'subagent', running: false, cwd: '/ws/b', updatedAt: 10 },
]

function detailFor(sessionId, extra = {}) {
  const isSecond = sessionId === 'sess-second-sub'
  return {
    session: {
      sessionId, kind: isSecond ? 'subagent' : 'side', origin: isSecond ? 'subagent' : 'side', running: false,
      isSeeded: false, lastEventTime: 5000, preset: 'standard',
    },
    inheritedEventCount: 0, eventCount: 9, readSource: 'sessionQuery.readSession', readWarnings: [],
    observedAt: '2026-12-30T00:00:00.000Z',
    systemPrompt: {
      complete: true, reasons: [], activeCount: 1, activeBytes: 6,
      items: [{ name: isSecond ? 'sub:sec' : 'main:sec', source: '来源未确认', bytes: 6, text: isSecond ? 'SUB_SYS_BODY' : 'MAIN_SYS_BODY', state: 'active' }],
    },
    injections: {
      complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 1, notice: 0, unclassified: 0 },
      items: [{
        key: `${sessionId}-inj`, kind: isSecond ? 'sub-kind' : 'main-kind', label: isSecond ? 'SUB_INJ_LABEL' : 'MAIN_INJ_LABEL',
        category: 'context', sourcePlugin: 'p', count: 1, latest: { text: 'inj-body', bytes: 4 }, earlier: [],
      }],
    },
    tools: {
      complete: true, reasons: [], headerCount: 1,
      items: [{ name: isSecond ? 'sub_tool_x' : 'main_tool_y', description: '工具说明', parametersJson: '{}' }],
    },
    mcp: {
      complete: true, reasons: [], hostAvailable: true, resourceServers: ['rea'],
      items: [
        { server: 'rea', nameBasis: 'prompt', serverInferred: false, toolCount: 0, tools: [], inResourceServers: true, promptSection: { text: 'rea section body', bytes: 15 } },
        { server: 'prefix_srv', nameBasis: 'tool-prefix', serverInferred: true, toolCount: 1, tools: ['mcp__prefix_srv__run'], inResourceServers: false },
      ],
    },
    skills: {
      complete: true, reasons: [], incomplete: false,
      items: [{ name: isSecond ? 'sub-skill-only' : 'main-skill-only', description: '技能说明', invokedCount: 0 }],
      unlistedInvocations: [],
    },
    ...extra,
  }
}

async function mountPage({ listExtra = {}, details = {}, failDetailFor = [] } = {}) {
  const list = {
    sessions: SUMMARIES, total: 2, limit: 300, truncated: false,
    source: 'sessionController.list', degraded: false, warnings: [], observedAt: '2026-12-30T00:00:00.000Z',
    ...listExtra,
  }
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return { ok: true, status: 200, json: async () => ({ rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }) }
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return ok(list)
      if (u.startsWith('/context-domains/api/observe/session?')) {
        const id = new URL(u, 'http://t.local').searchParams.get('sessionId')
        if (failDetailFor.includes(id)) return failed(500, `读取会话 ${id} 的日志损坏`, 'io-error')
        return ok(details[id] ?? detailFor(id))
      }
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  return runtime
}

const tree = (runtime) => runtime.mini.tree

function pane(root, key) {
  return findAll(root, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
}

function clickNav(root, label) {
  const btn = findAll(root, (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${label}`)[0]
  assert.ok(btn, `找不到分区导航按钮 ${label}`)
  btn.props.onClick(fakeEvent())
}

test('Y1 目录不放在会被 kit <600px 隐藏的 .ds-split__side 侧栏里：自有 nav 常驻五个分区按钮', async () => {
  const runtime = await mountPage()
  const root = tree(runtime)
  assert.equal(findAll(root, (n) => String(n.props?.className ?? '').includes('ds-split')).length, 0, '页面不再使用会被隐藏侧栏的 ds-split')
  const navs = findAll(root, (n) => n.type === 'nav' && n.props?.['aria-label'] === '观测分区')
  assert.equal(navs.length, 1)
  const navBtns = findAll(navs[0], (n) => n.type === 'button')
  assert.equal(navBtns.length, 5, '自有 nav 内 5 个分区按钮齐全')
  // 在 390/720 宽度下由自有 grid 媒体查询控制布局，真机点击 390px 五个分区验证见隔离截图记录。
  for (const key of ['injections', 'tools', 'mcp', 'skills']) {
    clickNav(root, key)
    await settle(runtime, 3)
    assert.equal(pane(tree(runtime), key).props.hidden, false)
  }
})

test('J1/J2 下拉无空值选项、侧会话按 origin 显示「侧会话」，有会话时不渲染空 placeholder 选项', async () => {
  const runtime = await mountPage()
  const select = findAll(tree(runtime), (n) => n.type === 'select' && n.props['aria-label'] === '会话')[0]
  const allOptions = findAll(select, (n) => n.type === 'option')
  assert.equal(allOptions.filter((o) => o.props.value === '').length, 0, '没有 value="" 的选项')
  assert.deepEqual(allOptions.map(textOf), [`侧会话 · 侧会话标题 · a`, `子会话 · ${SUMMARIES[1].sessionId.slice(-12)} · b`])

  // 空清单时不渲染多余选项，直接显示空态。
  const emptyRuntime = await mountPage({ listExtra: { sessions: [], total: 0 } })
  const emptySelect = findAll(tree(emptyRuntime), (n) => n.type === 'select' && n.props['aria-label'] === '会话')[0]
  assert.equal(findAll(emptySelect, (n) => n.type === 'option').length, 0)
  assert.match(textOf(tree(emptyRuntime)), /暂无可观测的会话/)
})

test('Y2 首个未确认空白会话存在时，默认选中第一个已确认非空白会话，并显示未能确认提示', async () => {
  const unverified = { sessionId: 'unverified-first', kind: 'main', running: false, blankUnverified: true, updatedAt: 999 }
  const confirmed = { sessionId: 'confirmed-main', kind: 'main', running: false, updatedAt: 10 }
  const runtime = await mountPage({
    listExtra: {
      sessions: [unverified, confirmed],
      total: 2,
      warnings: ['缺空白元数据的会话共 5 个，本次已核实 2 个，还有 3 个未核实，照常列出。'],
    },
    details: { 'confirmed-main': detailFor('confirmed-main') },
  })
  const select = findAll(tree(runtime), (n) => n.type === 'select' && n.props['aria-label'] === '会话')[0]
  assert.equal(select.props.value, 'confirmed-main', '默认选中已确认非空白的会话而非排第一的未确认项')
  assert.match(textOf(tree(runtime)), /部分会话未能确认是否为空白/)
  assert.match(textOf(tree(runtime)), /再次刷新会继续核实/)
})

test('Y4/J7 MCP 三种名称依据徽标与说明分开，0 工具行不显示按名称推定；无宿主状态时隐藏顶部说明', async () => {
  const runtime = await mountPage()
  clickNav(tree(runtime), 'mcp')
  await settle(runtime, 3)
  const text = textOf(pane(tree(runtime), 'mcp'))
  assert.match(text, /来自段落\/资源服务器/)
  assert.match(text, /按名称推定/)
  assert.match(text, /prefix_srv/)
  // rea 行默认折叠不显示正文解释；点开后按依据说明对应文本。
  const reaBtn = findAll(pane(tree(runtime), 'mcp'), (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  reaBtn.props.onClick()
  await settle(runtime, 3)
  const afterExpand = textOf(pane(tree(runtime), 'mcp'))
  assert.match(afterExpand, /不是按工具名推定/)
  assert.doesNotMatch(afterExpand.split('prefix_srv')[0].slice(afterExpand.indexOf('rea')), /服务器名按工具名 `mcp__` 前缀后的第一个/)
  // 测试环境所有行都无 host 字段，J7 顶部「宿主当前状态」info 条不显示。
  assert.doesNotMatch(textOf(pane(tree(runtime), 'mcp')), /各行「宿主当前」徽标的连接状态/)
})

test('J6-1 详情接口失败显示 danger StatusAlert 与原因，J6-2 切会话后五个分区内容与徽标同步更新', async () => {
  const failRuntime = await mountPage({ failDetailFor: SUMMARIES.map((s) => s.sessionId) })
  const failText = textOf(tree(failRuntime))
  assert.match(failText, /会话详情读取失败/)
  assert.match(failText, /日志损坏/)

  const runtime = await mountPage()
  const mainTextBefore = textOf(pane(tree(runtime), 'system'))
  assert.match(mainTextBefore, /main:sec/)
  assert.doesNotMatch(mainTextBefore, /sub:sec/)

  const select = findAll(tree(runtime), (n) => n.type === 'select' && n.props['aria-label'] === '会话')[0]
  select.props.onChange(fakeEvent({ currentTarget: { value: 'sess-second-sub' } }))
  await settle(runtime, 8)

  const expectedCounts = { system: 1, injections: 1, tools: 1, mcp: 2, skills: 1 }
  const markers = {
    system: ['sub:sec', 'main:sec'],
    injections: ['SUB_INJ_LABEL', 'MAIN_INJ_LABEL'],
    tools: ['sub_tool_x', 'main_tool_y'],
    mcp: ['rea', 'nonexistent-server'],
    skills: ['sub-skill-only', 'main-skill-only'],
  }
  for (const [key, count] of Object.entries(expectedCounts)) {
    const navBtn = findAll(tree(runtime), (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${key}`)[0]
    assert.ok(textOf(navBtn).includes(String(count)), `${key} 导航徽标更新为 ${count}（实得 ${textOf(navBtn)}）`)
    clickNav(tree(runtime), key)
    await settle(runtime, 3)
    const visibleText = textOf(pane(tree(runtime), key))
    assert.match(visibleText, new RegExp(markers[key][0]))
    assert.doesNotMatch(visibleText, new RegExp(markers[key][1]))
  }
})

test('Y5 分段形状异常时页面显示「读取不完整」徽标与未读全 StatusAlert，注入异常显示未读全提示', async () => {
  const partial = detailFor('sess-first-main', {
    systemPrompt: {
      complete: false, reasons: ['1 个非退役段落按 contentIndex 取不到正文块，已标为读取不完整而非空文本。'], activeCount: 0, activeBytes: 0,
      items: [{ name: 'oob-sec', source: '来源未确认', bytes: 0, text: '', state: 'incomplete' }],
    },
    injections: {
      complete: false, unrecognizedCount: 2, groupMessageCounts: { context: 0, notice: 0, unclassified: 0 },
      reasons: ['2 条非 user 的 user/message 无法识别（source.kind 不是字符串或 content 既不是数组也不是字符串），已计入无法识别的事件数并跳过正文折叠。'],
      items: [],
    },
  })
  const runtime = await mountPage({ details: { 'sess-first-main': partial } })
  assert.match(textOf(pane(tree(runtime), 'system')), /系统提示词未读全/)
  assert.match(textOf(pane(tree(runtime), 'system')), /读取不完整/)
  assert.ok(!textOf(pane(tree(runtime), 'system')).includes('空文本 ·'), '越界段不挂「空文本」徽标')
  // N2：incomplete 行默认已展开（系统提示词分区默认全展开），显示原因说明，但不再渲染空正文块与复制按钮。
  const row = findAll(pane(tree(runtime), 'system'), (n) => n.type === 'li')[0]
  const trigger = findAll(row, (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  assert.equal(trigger.props['aria-expanded'], true, '系统提示词行默认展开')
  const expandedRow = findAll(pane(tree(runtime), 'system'), (n) => n.type === 'li')[0]
  const bodyDiv = findAll(expandedRow, (n) => n.type === 'div' && n.props?.className === 'cdx-so-body')[0]
  const bodyText = textOf(expandedRow)
  assert.match(bodyText, /不等于空文本/)
  assert.doesNotMatch(bodyText, /（正文为空）/)
  assert.equal(findAll(bodyDiv, (n) => n.type === 'pre').length, 0, 'incomplete 展开体不渲染 pre 正文块')
  assert.equal(findAll(bodyDiv, (n) => n.type === 'button').length, 0, 'incomplete 展开体不渲染复制按钮')
  clickNav(tree(runtime), 'injections')
  await settle(runtime, 3)
  assert.match(textOf(pane(tree(runtime), 'injections')), /自动注入提示词未读全/)
  assert.match(textOf(pane(tree(runtime), 'injections')), /无法识别的事件数/)
})

test('N3 与工具徽标：非 MCP 工具不显示类别徽标、MCP 工具只显示服务器名徽标、统计句与嵌套折叠标题左对齐结构', async () => {
  const rich = detailFor('sess-first-main')
  rich.injections.items[0].earlier = [{ text: 'earlier text', time: 4000, bytes: 11 }]
  rich.tools = {
    complete: true, reasons: [], headerCount: 1,
    items: [
      { name: 'plain_tool', description: '普通工具说明', parametersJson: '{}' },
      { name: 'mcp__prefix_srv__run', description: 'MCP 工具说明', parametersJson: '{}', mcpServer: 'prefix_srv', mcpServerInferred: true },
    ],
  }
  const runtime = await mountPage({ details: { 'sess-first-main': rich } })

  clickNav(tree(runtime), 'tools')
  await settle(runtime, 3)
  const toolsPane = pane(tree(runtime), 'tools')
  assert.doesNotMatch(textOf(toolsPane), /非 MCP/)
  assert.match(textOf(toolsPane), /其中 MCP 工具 1 个，来自 1 个服务器/)
  const mcpToolRow = findAll(toolsPane, (n) => n.type === 'li').find((li) => textOf(li).includes('mcp__prefix_srv__run'))
  assert.ok(mcpToolRow)
  // MCP 徽标只写服务器名本身（name-cell 里只有 code 与服务器名徽标）。
  const nameCell = findAll(mcpToolRow, (n) => n.props?.className === 'cdx-so-name-cell')[0]
  assert.equal(textOf(nameCell), 'mcp__prefix_srv__runprefix_srv')
  const plainRow = findAll(toolsPane, (n) => n.type === 'li').find((li) => textOf(li).includes('plain_tool'))
  assert.equal(textOf(findAll(plainRow, (n) => n.props?.className === 'cdx-so-name-cell')[0]), 'plain_tool')

  clickNav(tree(runtime), 'mcp')
  await settle(runtime, 3)
  const mcpPane = pane(tree(runtime), 'mcp')
  const reaRow = findAll(mcpPane, (n) => n.type === 'li').find((li) => textOf(li).includes('声明 0 个工具') && textOf(li).includes('rea'))
  assert.ok(reaRow)
  // nameBasis=prompt 时不再额外叠一个同义的「资源服务器」中性徽标（数独立徽标文本）。
  const badgeTexts = findAll(reaRow, (n) => String(n.props?.className ?? '').includes('ds-badge')).map(textOf)
  assert.ok(badgeTexts.includes('来自段落/资源服务器'))
  assert.ok(!badgeTexts.includes('资源服务器'), `不应再叠「资源服务器」徽标，实际徽标：${badgeTexts.join(' | ')}`)

  // 展开 rea 行内的嵌套「系统提示词段落 mcp:…」折叠，标题包在 cdx-so-title 布局容器内。
  const outerTrigger = findAll(reaRow, (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  outerTrigger.props.onClick()
  await settle(runtime, 4)
  const reaRow2 = findAll(pane(tree(runtime), 'mcp'), (n) => n.type === 'li').find((li) => textOf(li).includes('声明 0 个工具') && textOf(li).includes('rea'))
  const nested = findAll(reaRow2, (n) => n.props?.className === 'ds-collapsible__trigger').find((t) => textOf(t).includes('系统提示词段落 mcp:rea'))
  assert.ok(nested, '嵌套折叠触发器存在')
  const firstSpan = findAll(nested, (n) => n.type === 'span')[0]
  assert.equal(findAll(firstSpan, (n) => n.props?.className === 'cdx-so-title').length, 1, '嵌套折叠标题使用 cdx-so-title 左对齐布局')

  // 注入分区的「更早的记录」嵌套折叠同样包 cdx-so-title。
  clickNav(tree(runtime), 'injections')
  await settle(runtime, 3)
  const injTrigger = findAll(pane(tree(runtime), 'injections'), (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  injTrigger.props.onClick()
  await settle(runtime, 4)
  const earlier = findAll(pane(tree(runtime), 'injections'), (n) => n.props?.className === 'ds-collapsible__trigger').find((t) => textOf(t).includes('更早的记录'))
  assert.ok(earlier)
  const earlierFirstSpan = findAll(earlier, (n) => n.type === 'span')[0]
  assert.equal(findAll(earlierFirstSpan, (n) => n.props?.className === 'cdx-so-title').length, 1, '更早的记录标题使用 cdx-so-title 左对齐布局')
})

test('P1 前端提示分语气：只有读取失败用 info 且不出现「再次刷新会继续核实」，混有未核实用 warn', async () => {
  const failWarn = '有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'
  const onlyFail = await mountPage({ listExtra: { warnings: [failWarn] } })
  const infoAlerts = findAll(tree(onlyFail), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--info'))
  assert.equal(infoAlerts.length, 1, '只有读取失败时用 StatusAlert info 档')
  assert.equal(findAll(tree(onlyFail), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--warn')).length, 0, '不出现常驻警告色')
  const infoText = textOf(infoAlerts[0])
  assert.ok(infoText.includes('有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'))
  assert.ok(!infoText.includes('再次刷新会继续核实'))

  const both = await mountPage({ listExtra: { warnings: ['缺空白元数据的会话共 4 个，本次已核实 1 个，还有 3 个未核实，照常列出。', failWarn] } })
  const warnAlerts = findAll(tree(both), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--warn'))
  assert.equal(warnAlerts.length, 1)
  assert.ok(textOf(warnAlerts[0]).includes('再次刷新会继续核实'))
  assert.ok(textOf(warnAlerts[0]).includes('有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'))
})

test('P3 大会话详情骨架屏补「事件很多的会话可能需要几秒」提示', async () => {
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return { ok: true, status: 200, json: async () => ({ rows: [], activeModules: ['context-domains'] }) }
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return ok({ sessions: SUMMARIES, total: 2, limit: 300, truncated: false, source: 'sessionController.list', degraded: false, warnings: [] })
      if (u.startsWith('/context-domains/api/observe/session?')) return new Promise(() => {})
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  const text = textOf(tree(runtime))
  assert.ok(text.includes('正在读取所选会话的事件并折叠'))
  assert.ok(text.includes('事件很多的会话可能需要几秒'))
})

test('P4 下拉选项末尾附工作目录最后一级名（无 cwd 不加，支持末尾斜杠）', async () => {
  const runtime = await mountPage({
    listExtra: {
      total: 3,
      sessions: [
        { sessionId: 's-one', kind: 'main', running: false, title: '标题一', cwd: '/home/me/dsh-plugins' },
        { sessionId: 's-two', kind: 'subagent', running: false, title: '标题二', cwd: '/work/path/project/' },
        { sessionId: 's-nocwd', kind: 'main', running: false, title: '无目录' },
      ],
    },
  })
  const select = findAll(tree(runtime), (n) => n.type === 'select' && n.props['aria-label'] === '会话')[0]
  const labels = findAll(select, (n) => n.type === 'option' && n.props.value !== '').map(textOf)
  assert.deepEqual(labels, ['主会话 · 标题一 · dsh-plugins', '子会话 · 标题二 · project', '主会话 · 无目录'])
})
