// 「会话观测」第二轮修复的浏览器单测（跑真实构建产物，覆盖 Y1–Y5、J1–J3、J6 缺口）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession, observePicker, observeSelect } from './_observe-picker.mjs'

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
      messages: [{
        time: 2000, kind: isSecond ? 'sub-kind' : 'main-kind', label: isSecond ? 'SUB_INJ_LABEL' : 'MAIN_INJ_LABEL',
        category: 'context', sourcePlugin: 'p', text: isSecond ? 'SUB_INJ_BODY' : 'MAIN_INJ_BODY', bytes: 12,
      }],
    },
    userMessages: {
      complete: true, reasons: [], unrecognizedCount: 0,
      items: [{
        index: 1, time: 1500, sourceKind: 'unlabeled', label: '任务输入',
        text: isSecond ? 'SUB_USER_BODY' : 'MAIN_USER_BODY', bytes: 13,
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

async function mountPage({ listExtra = {}, details = {}, failDetailFor = [], loadDetail, choose = true } = {}) {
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
      if (u.startsWith('/context-domains/api/observe/skill?')) return ok({ available: true, name: 'x', content: 'skill body' })
      if (u.startsWith('/context-domains/api/observe/session?')) {
        const id = new URL(u, 'http://t.local').searchParams.get('sessionId')
        if (failDetailFor.includes(id)) return failed(500, `读取会话 ${id} 的日志损坏`, 'io-error')
        return ok((await loadDetail?.(id)) ?? details[id] ?? detailFor(id))
      }
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  if (choose) await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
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

test('Y1 目录不放在会被 kit <600px 隐藏的 .ds-split__side 侧栏里：自有 nav 常驻六个分区按钮', async () => {
  const runtime = await mountPage()
  const root = tree(runtime)
  assert.equal(findAll(root, (n) => String(n.props?.className ?? '').includes('ds-split')).length, 0, '页面不再使用会被隐藏侧栏的 ds-split')
  const navs = findAll(root, (n) => n.type === 'nav' && n.props?.['aria-label'] === '观测分区')
  assert.equal(navs.length, 1)
  const navBtns = findAll(navs[0], (n) => n.type === 'button')
  assert.equal(navBtns.length, 6, '自有 nav 内 6 个分区按钮齐全')
  // 在 390/720 宽度下由自有 grid 媒体查询控制布局，真机点击 390px 六个分区验证见隔离截图记录。
  for (const key of ['injections', 'user', 'tools', 'mcp', 'skills']) {
    clickNav(root, key)
    await settle(runtime, 3)
    assert.equal(pane(tree(runtime), key).props.hidden, false)
  }
})

test('J1/J2 下拉初始不选会话，侧会话按 origin 显示「侧会话」，空清单只保留空态文案', async () => {
  const runtime = await mountPage({ choose: false })
  const select = observeSelect(runtime)
  const allOptions = findAll(select, (n) => n.type === 'option')
  assert.equal(select.props.value, '')
  assert.deepEqual(allOptions.map(textOf), [
    '请选择会话',
    `子会话 · ${SUMMARIES[1].sessionId.slice(-12)} · b · 最后修改 ${new Date(SUMMARIES[1].updatedAt).toLocaleString()}`,
    `侧会话 · 侧会话标题 · a · 最后修改 ${new Date(SUMMARIES[0].updatedAt).toLocaleString()}`,
  ])

  const emptyRuntime = await mountPage({ choose: false, listExtra: { sessions: [], total: 0 } })
  const emptySelect = observeSelect(emptyRuntime)
  assert.equal(emptySelect.props.disabled, true)
  assert.deepEqual(findAll(emptySelect, (n) => n.type === 'option').map(textOf), ['暂无可观测的会话'])
})

test('Y2 首个未确认空白会话存在时不自动选会话，并保留列表降级提示', async () => {
  const unverified = { sessionId: 'unverified-first', kind: 'main', running: false, blankUnverified: true, updatedAt: 999 }
  const confirmed = { sessionId: 'confirmed-main', kind: 'main', running: false, updatedAt: 10 }
  const runtime = await mountPage({
    choose: false,
    listExtra: {
      sessions: [unverified, confirmed],
      total: 2,
      warnings: ['缺空白元数据的会话共 5 个，本次已核实 2 个，还有 3 个未核实，照常列出。'],
    },
    details: { 'confirmed-main': detailFor('confirmed-main') },
  })
  const select = observeSelect(runtime)
  assert.equal(select.props.value, '')
  assert.equal(runtime.fetches.filter((call) => call.url.includes('/observe/session?')).length, 0)
  assert.equal(findAll(select, (n) => n.type === 'option' && n.props.value === 'confirmed-main').length, 1)
  assert.match(textOf(tree(runtime)), /部分会话未能确认是否为空白/)
  assert.match(textOf(tree(runtime)), /再次刷新列表会继续核实/)
})

test('Y4/J7 MCP 三种名称依据徽标与说明分开，0 工具行不显示按名称推定；无宿主状态时隐藏顶部说明', async () => {
  const runtime = await mountPage()
  clickNav(tree(runtime), 'mcp')
  await settle(runtime, 3)
  const text = textOf(pane(tree(runtime), 'mcp'))
  assert.match(text, /来自段落\/资源服务器/)
  assert.match(text, /按名称推定/)
  assert.match(text, /prefix_srv/)
  // rea 卡片默认只显示名称与徽标；点击卡片在抽屉里按依据显示对应说明。
  assert.equal(findAll(pane(tree(runtime), 'mcp'), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, 'MCP 卡片列表无折叠框')
  const reaCard = findAll(pane(tree(runtime), 'mcp'), (n) => String(n.props?.className ?? '').includes('cdx-so-tile-mcp') && textOf(n).includes('rea'))[0]
  reaCard.props.onClick(fakeEvent())
  await settle(runtime, 4)
  const drawer = findAll(tree(runtime), (n) => String(n.props?.className ?? '').includes('ds-drawer') && n.props?.role === 'dialog')[0]
  assert.ok(drawer, 'MCP 卡片点击后打开抽屉')
  assert.match(textOf(drawer), /不是按工具名推定/)
  assert.doesNotMatch(textOf(drawer), /服务器名按工具名 `mcp__` 前缀后的第一个/)
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 4)
  // 测试环境所有行都无 host 字段，J7 顶部「宿主当前状态」info 条不显示。
  assert.doesNotMatch(textOf(pane(tree(runtime), 'mcp')), /各行「宿主当前」徽标的连接状态/)
})

test('J6-1 详情接口失败显示 danger StatusAlert 与原因，J6-2 切会话后六个分区内容与徽标同步更新', async () => {
  const failRuntime = await mountPage({ failDetailFor: SUMMARIES.map((s) => s.sessionId) })
  const failText = textOf(tree(failRuntime))
  assert.match(failText, /会话详情读取失败/)
  assert.match(failText, /日志损坏/)

  const runtime = await mountPage()
  const mainTextBefore = textOf(pane(tree(runtime), 'system'))
  assert.match(mainTextBefore, /MAIN_SYS_BODY/)
  assert.doesNotMatch(mainTextBefore, /sub:sec/)

  findAll(tree(runtime), (n) => n.type === 'button' && textOf(n) === '切换会话')[0].props.onClick(fakeEvent())
  await settle(runtime, 4)
  await chooseObservedSession(runtime, 'sess-second-sub')

  const expectedCounts = { system: 1, injections: 1, user: 1, tools: 1, mcp: 2, skills: 1 }
  const markers = {
    system: ['SUB_SYS_BODY', 'MAIN_SYS_BODY'],
    injections: ['SUB_INJ_BODY', 'MAIN_INJ_BODY'],
    user: ['SUB_USER_BODY', 'MAIN_USER_BODY'],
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
      messages: [],
    },
  })
  const runtime = await mountPage({ details: { 'sess-first-main': partial } })
  assert.match(textOf(pane(tree(runtime), 'system')), /系统提示词未读全/)
  assert.match(textOf(pane(tree(runtime), 'system')), /读取不完整/)
  // v2：incomplete 段不并入连续正文、无折叠框与段按钮，原因由分区级 IncompleteNote 的 reasons 说明。
  const sysP = pane(tree(runtime), 'system')
  assert.match(textOf(sysP), /已标为读取不完整而非空文本/)
  assert.equal(findAll(sysP, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '系统提示词无折叠框')
  const flow = findAll(sysP, (n) => n.props?.className === 'cdx-so-flow')[0]
  assert.ok(flow, '存在连续正文容器')
  assert.equal(findAll(flow, (n) => n.type === 'span' && n.props?.className?.startsWith('cdx-so-seg')).length, 0, 'incomplete 段不产生正文段 span')
  assert.ok(!textOf(flow).includes('oob-sec'))
  assert.ok(textOf(sysP).includes('系统提示词未读全'), '分区级未读全提示显示')
  clickNav(tree(runtime), 'injections')
  await settle(runtime, 3)
  assert.match(textOf(pane(tree(runtime), 'injections')), /自动注入提示词未读全/)
  assert.match(textOf(pane(tree(runtime), 'injections')), /无法识别的事件数/)
})

test('N3 与工具名字卡片网格：统计句保留、卡片只有名字，点击卡片开抽屉显示 MCP 说明', async () => {
  const rich = detailFor('sess-first-main')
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
  const rows = findAll(toolsPane, (n) => n.type === 'li')
  assert.deepEqual(rows.map(textOf), ['plain_tool', 'mcp__prefix_srv__run'])
  assert.equal(findAll(toolsPane, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0)
  findAll(rows[1], (n) => n.props?.role === 'button')[0].props.onClick(fakeEvent())
  await settle(runtime, 5)
  const dlg = findAll(tree(runtime), (n) => n.props?.role === 'dialog')[0]
  assert.ok(dlg && textOf(dlg).includes('MCP 服务器：prefix_srv') && textOf(dlg).includes('前缀推定'))
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 4)

  clickNav(tree(runtime), 'mcp')
  await settle(runtime, 3)
  const mcpPane = pane(tree(runtime), 'mcp')
  const reaRow = findAll(mcpPane, (n) => n.type === 'li').find((li) => textOf(li).includes('声明 0 个工具') && textOf(li).includes('rea'))
  assert.ok(reaRow)
  // nameBasis=prompt 时不再额外叠一个同义的「资源服务器」中性徽标（数独立徽标文本）。
  const badgeTexts = findAll(reaRow, (n) => String(n.props?.className ?? '').includes('ds-badge')).map(textOf)
  assert.ok(badgeTexts.includes('来自段落/资源服务器'))
  assert.ok(!badgeTexts.includes('资源服务器'), `不应再叠「资源服务器」徽标，实际徽标：${badgeTexts.join(' | ')}`)

  // 点击 rea 卡片打开抽屉：直接展示系统提示词段落 mcp:rea 正文、名称依据与资源服务器归属，抽屉内无嵌套折叠。
  const reaTile = findAll(reaRow, (n) => String(n.props?.className ?? '').includes('cdx-so-tile-mcp'))[0]
  reaTile.props.onClick(fakeEvent())
  await settle(runtime, 5)
  const mcpDrawer = findAll(tree(runtime), (n) => String(n.props?.className ?? '').includes('ds-drawer') && n.props?.role === 'dialog')[0]
  assert.ok(mcpDrawer, 'rea 卡片点击后打开抽屉')
  assert.match(textOf(mcpDrawer), /系统提示词段落 mcp:rea/)
  assert.match(textOf(mcpDrawer), /rea section body/)
  assert.match(textOf(mcpDrawer), /资源服务器归属/)
  assert.equal(findAll(mcpDrawer, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '抽屉内无嵌套折叠')

  // 注入分区已改连续正文，不再有任何分组/「更早的记录」折叠框。
  clickNav(tree(runtime), 'injections')
  await settle(runtime, 3)
  const injPane = pane(tree(runtime), 'injections')
  assert.equal(findAll(injPane, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '注入分区无折叠框')
  assert.match(textOf(findAll(injPane, (n) => n.props?.className === 'cdx-so-flow')[0]), /MAIN_INJ_BODY/)
})

test('P1 前端提示分语气：只有读取失败用 info 且不出现「再次刷新列表会继续核实」，混有未核实用 warn', async () => {
  const failWarn = '有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'
  const onlyFail = await mountPage({ choose: false, listExtra: { warnings: [failWarn] } })
  const infoAlerts = findAll(tree(onlyFail), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--info'))
  assert.equal(infoAlerts.length, 1, '只有读取失败时用 StatusAlert info 档')
  assert.equal(findAll(tree(onlyFail), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--warn')).length, 0, '不出现常驻警告色')
  const infoText = textOf(infoAlerts[0])
  assert.ok(infoText.includes('有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'))
  assert.ok(!infoText.includes('再次刷新列表会继续核实'))

  const both = await mountPage({ choose: false, listExtra: { warnings: ['缺空白元数据的会话共 4 个，本次已核实 1 个，还有 3 个未核实，照常列出。', failWarn] } })
  const warnAlerts = findAll(tree(both), (n) => n.type === 'div' && String(n.props?.className ?? '').includes('ds-alert--warn'))
  assert.equal(warnAlerts.length, 1)
  assert.ok(textOf(warnAlerts[0]).includes('再次刷新列表会继续核实'))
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
  await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
  const text = textOf(tree(runtime))
  assert.ok(text.includes('正在读取所选会话的事件'))
  assert.ok(text.includes('事件很多的会话可能需要几秒'))
})

test('P4 下拉选项末尾附工作目录最后一级名（无 cwd 不加，支持末尾斜杠）', async () => {
  const runtime = await mountPage({
    choose: false,
    listExtra: {
      total: 3,
      sessions: [
        { sessionId: 's-one', kind: 'main', running: false, title: '标题一', cwd: '/home/me/dsh-plugins' },
        { sessionId: 's-two', kind: 'subagent', running: false, title: '标题二', cwd: '/work/path/project/' },
        { sessionId: 's-nocwd', kind: 'main', running: false, title: '无目录' },
      ],
    },
  })
  const select = observeSelect(runtime)
  const labels = findAll(select, (n) => n.type === 'option' && n.props.value !== '').map(textOf)
  assert.deepEqual(labels, ['主会话 · 标题一 · dsh-plugins', '主会话 · 无目录', '子会话 · 标题二 · project'])
})

const detailReads = (runtime) => runtime.fetches.filter((call) => call.url.includes('/observe/session?'))

async function openPicker(runtime, label = '切换会话') {
  const button = findAll(tree(runtime), (n) => n.type === 'button' && textOf(n) === label)[0]
  assert.ok(button)
  button.props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.ok(observePicker(runtime))
}

test('首次取消后保留未选状态，重新打开仍不会预读详情', async () => {
  const runtime = await mountPage({ choose: false })
  observeSelect(runtime).props.onChange(fakeEvent({ currentTarget: { value: SUMMARIES[0].sessionId } }))
  await settle(runtime, 4)
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 4)
  assert.equal(observePicker(runtime), undefined)
  assert.match(textOf(tree(runtime)), /尚未选择会话/)
  await openPicker(runtime, '选择会话')
  assert.equal(findAll(tree(runtime), (n) => n.type === 'dl' && n.props['aria-label'] === '会话信息').length, 0)
  assert.equal(detailReads(runtime).length, 0)
})

test('重新确认当前会话会重读详情，不重读清单或跳回默认分区', async () => {
  const runtime = await mountPage()
  clickNav(tree(runtime), 'tools')
  await settle(runtime, 4)
  await openPicker(runtime)
  assert.equal(observeSelect(runtime).props.value, SUMMARIES[0].sessionId)
  await chooseObservedSession(runtime, SUMMARIES[0].sessionId)
  assert.equal(detailReads(runtime).length, 2)
  assert.equal(detailReads(runtime)[0].url, detailReads(runtime)[1].url)
  assert.equal(runtime.fetches.filter((call) => call.url.endsWith('/observe/sessions')).length, 1)
  assert.equal(pane(tree(runtime), 'tools').props.hidden, false)
})

test('快速切换时，旧会话迟到的详情不会覆盖新会话正文', async () => {
  const [first, second] = SUMMARIES.map(({ sessionId }) => sessionId)
  const late = Promise.withResolvers()
  const runtime = await mountPage({ choose: false, loadDetail: (id) => id === first ? late.promise : detailFor(id) })
  await chooseObservedSession(runtime, first)
  assert.match(textOf(tree(runtime)), /正在读取所选会话的事件/)
  await openPicker(runtime)
  await chooseObservedSession(runtime, second)
  assert.match(textOf(pane(tree(runtime), 'system')), /SUB_SYS_BODY/)
  late.resolve(detailFor(first))
  await settle(runtime, 8)
  const prompt = textOf(pane(tree(runtime), 'system'))
  assert.match(prompt, /SUB_SYS_BODY/)
  assert.doesNotMatch(prompt, /MAIN_SYS_BODY/)
})
