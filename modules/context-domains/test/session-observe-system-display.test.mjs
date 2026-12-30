// 系统提示词分区 v2「一整篇连续正文」单测（跑真实构建块）：顺序单换行拼接、无框/段标题/段按钮、每段 span 原生 title、退役样式、聚合提示、其他四区仍折叠。

import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { createRuntime, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { OBSERVE_CSS } from '../src/client/observe/styles.ts'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

function systemFixture() {
  return {
    complete: true, reasons: [], activeCount: 2, activeBytes: 120,
    items: [
      { name: 'dsh-purge', source: '来源未确认', order: -100000, bytes: 37203, text: 'SEG-ONE-PURGE-正文'.repeat(6), state: 'active' },
      { name: 'tool:bash', source: '@deepseek-ai/dsh-tools', order: 1000, bytes: 92, text: 'SEG-TWO-BASH-第二段正文', state: 'active' },
      { name: 'tool:legacy', source: 'legacy-plugin', order: 2000, bytes: 24, text: 'SEG-THREE-RETIRED-退役段正文', state: 'retired' },
      { name: 'empty:demo', source: 'demo-plugin', order: 3000, bytes: 0, text: 'MUST-NOT-RENDER-EMPTY-STATE', state: 'empty' },
      { name: 'broken:demo', source: 'demo-plugin', order: 4000, bytes: 0, text: 'MUST-NOT-RENDER-INCOMPLETE', state: 'incomplete' },
    ],
  }
}

async function mountWithFixture(systemPrompt) {
  const summary = { sessionId: 'sess-sys-1', kind: 'main', running: false, title: '提示词测试会话', updatedAt: 10 }
  const detail = {
    session: { ...summary, preset: 'standard', isSeeded: false, lastEventTime: 10 },
    inheritedEventCount: 0, eventCount: 20, readSource: 'sessionQuery.readSession', readWarnings: [], observedAt: '2026-12-30T00:00:00.000Z',
    systemPrompt,
    injections: {
      complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 1, notice: 0, unclassified: 0 },
      messages: [{ time: 1000, kind: 'time-context', label: '时间上下文', category: 'context', sourcePlugin: 'plugin-time', text: 'INJECT-BODY-注入正文', bytes: 18 }],
    },
    tools: { complete: true, reasons: [], headerCount: 1, lastHeaderIndex: 1, reason: 'series', time: 1, items: [{ name: 'bash', description: 'TOOL-DESC-不应默认展开详细说明\n第二行说明文字足够长以验证折叠隐藏', parametersJson: '{}' }] },
    mcp: { complete: true, reasons: [], hostAvailable: true, resourceServers: [], items: [{ server: 'srv-a', nameBasis: 'host', serverInferred: false, toolCount: 0, tools: [], inResourceServers: false, host: { status: 'connected', toolCount: 1 } }] },
    skills: { complete: true, reasons: [], incomplete: false, items: [{ name: 'skill-x', description: 'SKILL-DESC-不应默认展开技能描述详情', invokedCount: 1 }], unlistedInvocations: [] },
  }
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return ok({ rows: [], activeModules: ['context-domains'] })
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return ok({ sessions: [summary], total: 1, limit: 300, truncated: false, source: 'sessionController.list', degraded: false, warnings: [] })
      if (u.startsWith('/context-domains/api/observe/session?')) return ok(detail)
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  return runtime
}

const sysPane = (runtime) => findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-system')[0]
const flowOf = (runtime) => findAll(sysPane(runtime), (n) => n.type === 'div' && n.props?.className === 'cdx-so-flow')[0]

test('连续正文容器：按顺序用单个换行拼接，无折叠框/边框容器/段标题行/段复制按钮；empty 与 incomplete 不并入正文', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const flow = flowOf(runtime)
  assert.ok(flow, '存在 .cdx-so-flow 连续正文容器')
  const expectedTexts = [
    'SEG-ONE-PURGE-正文'.repeat(6), 'SEG-TWO-BASH-第二段正文', 'SEG-THREE-RETIRED-退役段正文',
  ]
  assert.equal(textOf(flow), expectedTexts.join('\n'), '段间只有一个换行、无空行无多余字符，顺序与 order 一致')
  assert.ok(!textOf(flow).includes('\n\n'), '没有空行分隔')
  assert.ok(!textOf(flow).includes('MUST-NOT-RENDER'), 'empty / incomplete 段不并入正文')

  const spans = findAll(flow, (n) => n.type === 'span')
  assert.equal(spans.length, 3, '3 个可并入段各对应一个行内 span（empty/incomplete 不产生 span）')
  assert.deepEqual(spans.map((s) => textOf(s)), expectedTexts, '每个 span 只承载该段正文文字')

  const pane = sysPane(runtime)
  assert.equal(findAll(pane, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '系统提示词分区没有任何折叠框')
  assert.equal(findAll(pane, (n) => n.props?.['aria-expanded'] !== undefined).length, 0, '没有任何 aria-expanded 折叠触发器')
  assert.equal(findAll(flow, (n) => n.type === 'pre' || n.type === 'li' || n.type === 'code').length, 0, '正文容器内无 pre 框、li 列表项或标题 code')
  assert.equal(findAll(flow, (n) => n.type === 'button').length, 0, '正文容器内无按钮')
  assert.equal(findAll(pane, (n) => n.type === 'button' && textOf(n).includes('复制正文')).length, 0, '没有段级「复制正文」按钮')

  // 上方保留标题行计数、复制全部与说明行。
  const paneText = textOf(pane)
  assert.ok(paneText.includes('系统提示词') && paneText.includes('复制全部') && paneText.includes('共 5 段'))
  assert.ok(paneText.includes('一整篇连续正文'))
  // 复制全部按钮存在，且系统分区其他部分除聚合提示外无 StatusAlert（本夹具无 unsectioned/截断，只有退役 1 条）。
  assert.ok(paneText.includes('有 1 段已退役，不在后续请求中，正文中以灰色删除线显示'))
  assert.ok(!paneText.includes('超过 256 KiB'), '无截断段时不出现截断聚合提示')
  assert.ok(!paneText.includes('该消息未带 sections 分段'), '无 unsectioned 段时不出现该提示')
})

test('正文段不再挂 data-tip/title/tabIndex；每个分区轨道节点数等于条目数且节点带原条目标题', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const spans = findAll(flowOf(runtime), (n) => n.type === 'span')
  assert.equal(spans.length, 3)
  for (const s of spans) {
    assert.equal(s.props['data-tip'], undefined, '正文段不写 data-tip')
    assert.equal(s.props.title, undefined, '正文段不写原生 title 属性')
    assert.equal(s.props.tabIndex, undefined, '正文段不再作为提示聚焦点挂 tabIndex')
  }
  const railNodes = findAll(sysPane(runtime), (n) => n.props?.role === 'button' && typeof n.props?.['data-tip'] === 'string')
  assert.equal(railNodes.length, 3, '系统轨道节点数等于正文段数（cdx-so-seg 数）')
  assert.deepEqual(railNodes.map((n) => n.props['data-tip']), [
    'dsh-purge 来源未确认 · 顺序 -100000 · 37,203 字节 · 生效',
    'tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效',
    'tool:legacy legacy-plugin · 顺序 2000 · 24 字节 · 已退役',
  ], '轨道节点提示沿用系统段标题文案')

  // 其余分区切过去后轨道同样存在且节点数等于条目数
  const expectedRail = { injections: 1, tools: 1, skills: 1, mcp: 1 }
  for (const [key, count] of Object.entries(expectedRail)) {
    const btn = findAll(treeOf(runtime), (n) => n.type === 'button' && n.props?.className?.includes('cdx-so-nav-item') && n.props['aria-controls'] === `cdx-so-pane-${key}`)[0]
      ?? findAll(treeOf(runtime), (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${key}`)[0]
    btn.props.onClick({ preventDefault() {}, stopPropagation() {} })
    await settle(runtime, 6)
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, false)
    assert.ok(findAll(sec, (n) => typeof n.props?.className === 'string' && n.props.className.split(' ').includes('cdx-so-rail')).length >= 1, `${key} 轨道渲染`)
    const nodes = findAll(sec, (n) => n.props?.role === 'button' && typeof n.props?.['data-tip'] === 'string')
    assert.equal(nodes.length, count, `${key} 轨道节点数等于条目数`)
  }
})

function treeOf(runtime) {
  return runtime.mini.tree
}

test('轨道节点悬停提示（dmw7y89qghvh3）：400ms 出 role=tooltip、aria-describedby、window Escape 与 focus/blur、CSS 规则符合要求', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const nodeOf = () => findAll(sysPane(runtime), (n) => n.props?.role === 'button' && n.props?.['data-tip']?.startsWith('tool:bash'))[0]
  const tipText = nodeOf().props['data-tip']
  const origSet = runtime.sandbox.setTimeout
  const origClear = runtime.sandbox.clearTimeout
  const delays = []
  const pending = new Map()
  let nextId = 1
  runtime.sandbox.setTimeout = (fn, ms) => { delays.push(ms); const id = nextId++; pending.set(id, fn); return id }
  runtime.sandbox.clearTimeout = (id) => { pending.delete(id) }
  try {
    nodeOf().props.onMouseEnter({ clientX: 320, clientY: 240 })
    await settle(runtime, 2)
    assert.deepEqual(delays, [400], '鼠标进入节点起 400ms 计时器')
    assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 0, '未到 400ms 不显示气泡')
    for (const fn of [...pending.values()]) fn()
    await settle(runtime, 4)
    const tips = findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip')
    assert.equal(tips.length, 1, '到点出现唯一提示气泡')
    assert.ok(tips[0].props.className.includes('cdx-so-tip-pop'))
    assert.equal(textOf(tips[0]), tipText, '提示文本等于该段标题')
    assert.equal(nodeOf().props['aria-describedby'], tips[0].props.id, '节点 aria-describedby 指向气泡 id')

    curHide: {
      nodeOf().props.onMouseLeave({})
      await settle(runtime, 4)
      assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 0, 'mouseleave 即收')
    }
    const keyListenersBefore = runtime.listenerCount('keydown')
    nodeOf().props.onMouseEnter({ clientX: 320, clientY: 240 })
    for (const fn of [...pending.values()]) fn()
    await settle(runtime, 4)
    assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 1)
    assert.equal(runtime.listenerCount('keydown'), keyListenersBefore + 1)
    runtime.dispatch('keydown', { key: 'Escape' })
    await settle(runtime, 4)
    assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 0, 'Escape 收起节点提示')
    assert.equal(runtime.listenerCount('keydown'), keyListenersBefore, '收起后 window keydown 监听移除')

    nodeOf().props.onFocus({})
    await settle(runtime, 4)
    assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 1, 'focus 立即显示')
    assert.equal(textOf(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip')[0]), tipText)
    nodeOf().props.onBlur({})
    await settle(runtime, 4)
    assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 0, 'blur 收起')
  } finally {
    runtime.sandbox.setTimeout = origSet
    runtime.sandbox.clearTimeout = origClear
  }
  assert.match(OBSERVE_CSS, /\.cdx-so-tip-pop \{[^}]*position: fixed;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-tip-pop \{[^}]*color-mix\(in srgb, var\(--text\) 92%, transparent\)/)
  assert.match(OBSERVE_CSS, /\.cdx-so-root \{[^}]*overflow: hidden;/)
  assert.doesNotMatch(OBSERVE_CSS.match(/\.cdx-so-root \{[^}]*\}/)?.[0] ?? '', /overflow-y: auto/)
  assert.match(OBSERVE_CSS, /\.cdx-so-pane-scroll \{[^}]*overflow-y: auto;[^}]*scrollbar-width: none;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-rail-track \{[^}]*background: var\(--border\);/)
  assert.match(OBSERVE_CSS, /\.cdx-so-rail-fill \{[^}]*background: var\(--accent\);[^}]*transition: height 0\.16s ease-out;/)
  assert.match(OBSERVE_CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.cdx-so-rail-fill, \.cdx-so-rail-dot \{ transition: none; \}/)
  assert.match(OBSERVE_CSS, /@media \(max-width: 760px\) \{[\s\S]*?\.cdx-so-desc-note \{ display: none; \}[\s\S]*?grid-template-rows: auto minmax\(0, 1fr\)/, '窄屏压缩顶部说明行并让内容区占剩余高度')
})

test('退役段灰色删除线保留、正文悬停不再有下划线，CSS 含 pre-wrap、无硬编码颜色与死样式', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const spans = findAll(flowOf(runtime), (n) => n.type === 'span')
  assert.equal(spans[0].props.className, 'cdx-so-seg')
  assert.equal(spans[1].props.className, 'cdx-so-seg')
  assert.equal(spans[2].props.className, 'cdx-so-seg cdx-so-seg-retired')

  assert.match(OBSERVE_CSS, /\.cdx-so-flow \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/)
  assert.doesNotMatch(OBSERVE_CSS.match(/\.cdx-so-flow \{[^}]*\}/)?.[0] ?? '', /border|box-shadow|#/)
  assert.doesNotMatch(OBSERVE_CSS, /\.cdx-so-seg[^\{]*:hover[^\{]*\{[^}]*underline/, 'CSS 中不再有正文段 hover underline 规则')
  assert.doesNotMatch(OBSERVE_CSS, /\.cdx-so-seg[^\{]*:focus[^\{]*\{[^}]*underline/, 'CSS 中不再有正文段 focus underline 规则')
  assert.match(OBSERVE_CSS, /\.cdx-so-seg-retired \{ color: var\(--text-3\); text-decoration-line: line-through; \}/)
  assert.doesNotMatch(OBSERVE_CSS, /#(?:[0-9a-fA-F]{3}){1,2}\b|rgba?\(/)
  assert.ok(!OBSERVE_CSS.includes('cdx-so-pre-system') && !OBSERVE_CSS.includes('cdx-so-pre-retired'))
  const sourceText = fs.readFileSync(new URL('../src/client/observe/ObservePromptPanes.tsx', import.meta.url), 'utf8')
  assert.ok(!sourceText.includes('function SystemRow') && !sourceText.includes('cdx-so-pre-system'))
  assert.ok(!sourceText.includes('TipSegment'), '正文分区不再 import 段提示组件')
})

test('自动注入/工具/Skill 分区不再用折叠框（直接按新形态渲染），MCP 分区保持默认折叠（aria-expanded === false）', async () => {
  const runtime = await mountWithFixture(systemFixture())
  for (const key of ['injections', 'tools', 'skills']) {
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, true, `${key} 非当前分区 hidden`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, `${key} 无折叠框`)
  }
  const mcp = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-mcp')[0]
  assert.equal(mcp.props.hidden, true)
  const mcpTriggers = findAll(mcp, (n) => n.props?.className === 'ds-collapsible__trigger')
  assert.ok(mcpTriggers.length > 0, 'MCP 保留折叠框')
  for (const t of mcpTriggers) assert.equal(t.props['aria-expanded'], false, 'MCP 默认折叠')
})

test('三种聚合提示（unsectioned / 退役 / 截断）在正文上方各显示一条且文案准确，正文本身仍连续不被打断', async () => {
  const sys = {
    complete: false, reasons: ['部分段未读全示例原因'], activeCount: 2, activeBytes: 30,
    items: [
      { name: 'system:unsectioned', source: '来源未确认', order: 1, bytes: 20, text: 'UNSECTIONED-MERGED-BODY', state: 'active' },
      { name: 'tool:legacy-a', source: 'p', order: 2, bytes: 10, text: 'RET-A', state: 'retired' },
      { name: 'tool:legacy-b', source: 'p', order: 3, bytes: 10, text: 'RET-B', state: 'retired' },
      { name: 'tool:big', source: 'p', order: 4, bytes: 300000, text: 'BIG-SEG', state: 'active', truncated: true },
    ],
  }
  const runtime = await mountWithFixture(sys)
  const paneText = textOf(sysPane(runtime))
  assert.ok(paneText.includes('该消息未带 sections 分段，已把整条消息正文放入 system:unsectioned，具体来源插件未确认；该段已并入下方连续正文。'))
  assert.ok(paneText.includes('有 2 段已退役，不在后续请求中，正文中以灰色删除线显示'))
  assert.ok(paneText.includes('有 1 段正文超过 256 KiB，正文中只显示每段前 256 KiB；模型收到的原文更长'))
  assert.ok(paneText.includes('系统提示词未读全') && paneText.includes('部分段未读全示例原因'))
  // 连续容器里只有正文与单个 \n，聚合提示文本不在正文容器内打断正文。
  assert.equal(textOf(flowOf(runtime)), 'UNSECTIONED-MERGED-BODY\nRET-A\nRET-B\nBIG-SEG')
  const allPaneText = textOf(sysPane(runtime))
  assert.ok(allPaneText.indexOf('有 2 段已退役') < allPaneText.indexOf('UNSECTIONED-MERGED-BODY'), '聚合提示在正文上方')
})
