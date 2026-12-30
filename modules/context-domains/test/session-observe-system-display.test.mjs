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
      items: [{ key: 'ctx', kind: 'ctx', sectionName: 'ctx', label: '注入组甲', category: 'context', count: 1, lastTime: 1, latest: { text: 'INJECT-BODY-不应默认展开', bytes: 10 }, earlier: [] }],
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

test('每段 span 带完整原生 title 与 tabIndex，不使用共享 Tooltip 或 role=tooltip', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const spans = findAll(flowOf(runtime), (n) => n.type === 'span')
  assert.deepEqual(spans.map((s) => s.props.title), [
    'dsh-purge 来源未确认 · 顺序 -100000 · 37,203 字节 · 生效',
    'tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效',
    'tool:legacy legacy-plugin · 顺序 2000 · 24 字节 · 已退役',
  ])
  for (const s of spans) assert.equal(s.props.tabIndex, 0)
  assert.equal(findAll(sysPane(runtime), (n) => n.props?.role === 'tooltip').length, 0)
  assert.equal(findAll(sysPane(runtime), (n) => String(n.props?.className ?? '').includes('ds-tooltip')).length, 0)
})

test('退役段 span 带灰色删除线类且 active 不带；CSS 含 pre-wrap 与 hover underline / 退役 line-through underline，无硬编码颜色与死样式', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const spans = findAll(flowOf(runtime), (n) => n.type === 'span')
  assert.equal(spans[0].props.className, 'cdx-so-seg')
  assert.equal(spans[1].props.className, 'cdx-so-seg')
  assert.equal(spans[2].props.className, 'cdx-so-seg cdx-so-seg-retired')

  assert.match(OBSERVE_CSS, /\.cdx-so-flow \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/)
  assert.doesNotMatch(OBSERVE_CSS.match(/\.cdx-so-flow \{[^}]*\}/)?.[0] ?? '', /border|box-shadow|#/)
  assert.match(OBSERVE_CSS, /\.cdx-so-seg:hover, \.cdx-so-seg:focus \{[^}]*text-decoration-line: underline;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-seg-retired \{ color: var\(--text-3\); text-decoration-line: line-through; \}/)
  assert.match(OBSERVE_CSS, /\.cdx-so-seg-retired:hover, \.cdx-so-seg-retired:focus \{[^}]*text-decoration-line: line-through underline;/)
  assert.doesNotMatch(OBSERVE_CSS, /#(?:[0-9a-fA-F]{3}){1,2}\b|rgba?\(/)
  // 死代码清理：旧每段 pre/Fold 样式类与组件名不再存在。
  assert.ok(!OBSERVE_CSS.includes('cdx-so-pre-system') && !OBSERVE_CSS.includes('cdx-so-pre-retired'))
  const sourceText = fs.readFileSync(new URL('../src/client/observe/ObservePromptPanes.tsx', import.meta.url), 'utf8')
  assert.ok(!sourceText.includes('function SystemRow') && !sourceText.includes('cdx-so-pre-system'))
})

test('其他四个分区仍默认折叠（aria-expanded === false，详情正文不渲染）', async () => {
  const runtime = await mountWithFixture(systemFixture())
  assert.ok(!textOf(runtime.mini.tree).includes('INJECT-BODY-不应默认展开'))
  assert.ok(!textOf(runtime.mini.tree).includes('第二行说明文字足够长'))
  for (const key of ['injections', 'tools', 'mcp', 'skills']) {
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, true)
    const triggers = findAll(sec, (n) => n.props?.className === 'ds-collapsible__trigger')
    assert.ok(triggers.length > 0)
    for (const t of triggers) assert.equal(t.props['aria-expanded'], false)
  }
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
