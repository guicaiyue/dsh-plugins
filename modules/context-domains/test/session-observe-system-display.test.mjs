// 系统提示词分区展示优化单测（跑真实构建块）：默认全展开、退役正文删除线+灰色类、悬停/聚焦提示标题、其他四区仍默认折叠。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { OBSERVE_CSS } from '../src/client/observe/styles.ts'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

function systemFixture() {
  return {
    complete: true, reasons: [], activeCount: 1, activeBytes: 12,
    items: [
      { name: 'tool:bash', source: '@deepseek-ai/dsh-tools', order: 1000, bytes: 92, text: 'ACTIVE-BASH-PROMPT-正文'.repeat(20), state: 'active' },
      { name: 'tool:legacy', source: 'legacy-plugin', order: 2000, bytes: 24, text: 'RETIRED-LEGACY-PROMPT-已退役正文', state: 'retired' },
      { name: 'empty:demo', source: 'demo-plugin', order: 3000, bytes: 0, text: '', state: 'empty' },
      { name: 'broken:demo', source: 'demo-plugin', order: 4000, bytes: 0, text: '', state: 'incomplete', truncated: true },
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
const rowsOf = (runtime) => findAll(sysPane(runtime), (n) => n.type === 'li')

test('系统提示词默认按顺序全展开且标题行/说明/TruncatedNote/复制按钮保留，其他四个分区仍默认折叠', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const rows = rowsOf(runtime)
  assert.equal(rows.length, 4)
  const codes = rows.map((li) => findAll(li, (n) => n.type === 'code')[0].props.children ?? textOf(findAll(li, (n) => n.type === 'code')[0]))
  assert.deepEqual(codes, ['tool:bash', 'tool:legacy', 'empty:demo', 'broken:demo'], '顺序按 order 1000→4000 排列')
  for (const li of rows) {
    const trig = findAll(li, (n) => n.props?.className === 'ds-collapsible__trigger')[0]
    assert.equal(trig.props['aria-expanded'], true, '每段默认展开')
  }
  assert.ok(textOf(rows[0]).includes('ACTIVE-BASH-PROMPT-正文'), '首段正文直接可见')
  assert.ok(textOf(rows[1]).includes('RETIRED-LEGACY-PROMPT-已退役正文'), '退役段正文直接可见')
  assert.ok(textOf(rows[1]).includes('此段落已退役：后续请求不再包含它。'), '退役说明保留')
  assert.ok(textOf(rows[2]).includes('（正文为空）'), '空文本段说明保留且不加删除线')
  assert.ok(textOf(rows[3]).includes('不等于空文本'), 'incomplete 说明保留')
  assert.ok(textOf(rows[3]).includes('模型收到的原文更长'), 'TruncatedNote 保留直接可见')
  assert.ok(findAll(rows[0], (n) => n.type === 'button').some((b) => textOf(b).includes('复制正文')), '复制正文按钮保留')

  // 其他四个分区仍默认折叠（面板默认隐藏 + 行内折叠默认收起）。
  for (const key of ['injections', 'tools', 'mcp', 'skills']) {
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, true, `${key} 分区默认不激活隐藏`)
    const triggers = findAll(sec, (n) => n.props?.className === 'ds-collapsible__trigger')
    for (const t of triggers) assert.equal(t.props['aria-expanded'], false, `${key} 折叠行仍默认收起`)
  }
  assert.ok(!textOf(runtime.mini.tree).includes('INJECT-BODY-不应默认展开'), '注入正文默认未展开')
  assert.ok(!textOf(runtime.mini.tree).includes('第二行说明文字足够长'), '工具详情描述默认未展开')
})

test('退役正文带删除线灰色样式类，empty/incomplete 不带；正文带原生 title 完整标题提示，悬停与聚焦有下划线规则', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const rows = rowsOf(runtime)
  const preActive = findAll(rows[0], (n) => n.type === 'pre')[0]
  const preRetired = findAll(rows[1], (n) => n.type === 'pre')[0]
  assert.ok(preActive.props.className.includes('cdx-so-pre-system'))
  assert.ok(!preActive.props.className.includes('cdx-so-pre-retired'), '生效段不带退役样式')
  assert.ok(preRetired.props.className.includes('cdx-so-pre-retired'), '退役段带删除线样式类')
  assert.equal(findAll(rows[2], (n) => n.type === 'pre').length, 0, '空文本段不渲染 pre（只给说明）')

  // CSS 规则核对：删除线 + 灰色角色变量（非写死颜色）、hover 下划线、退役 hover 双下划线保留。
  assert.match(OBSERVE_CSS, /\.cdx-so-pre-retired \{[^}]*color: var\(--text-3\);[^}]*text-decoration-line: line-through;/)
  assert.doesNotMatch(OBSERVE_CSS.match(/\.cdx-so-pre-retired \{[^}]*\}/)?.[0] ?? '', /#[0-9a-fA-F]{3,}|rgba?\(/)
  assert.match(OBSERVE_CSS, /\.cdx-so-pre-system:hover[^{]*\{[^}]*text-decoration-line: underline;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-pre-retired:hover[^{]*\{[^}]*text-decoration-line: line-through underline;/)

  const expectedTitle = 'tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效'
  // 原生 title：每个非空正文的 <pre> 自带完整折叠框标题（段落名、来源、顺序、字节、状态），悬停/聚焦均有 CSS 下划线。
  assert.equal(preActive.props.title, expectedTitle)
  assert.equal(preActive.props.tabIndex, 0)
  assert.equal(preRetired.props.title, 'tool:legacy legacy-plugin · 顺序 2000 · 24 字节 · 已退役')
  assert.ok(!preActive.props.title.includes('已退役') && !preRetired.props.title.includes('生效'))
  // 删除线样式类只挂在退役段上；incomplete 与 empty 行没有 pre 带退役类。
  assert.equal(rows.filter((li) => findAll(li, (n) => n.type === 'pre' && String(n.props?.className).includes('cdx-so-pre-retired')).length > 0).length, 1)
})

test('P3 回归：system:unsectioned 段默认展开时行内「未带 sections 分段」说明直接可见', async () => {
  const sys = systemFixture()
  sys.items.unshift({
    name: 'system:unsectioned', source: '来源未确认', order: -100000, bytes: 18,
    text: 'UNSECTIONED-BODY-TEXT', state: 'active',
  })
  const runtime = await mountWithFixture(sys)
  const firstRow = rowsOf(runtime)[0]
  const trig = findAll(firstRow, (n) => n.props?.className === 'ds-collapsible__trigger')[0]
  assert.equal(trig.props['aria-expanded'], true, 'unsectioned 段同样默认展开')
  assert.ok(textOf(firstRow).includes('该消息未带 sections 分段，已把整条消息正文放入 system:unsectioned，具体来源插件未确认。'), '行内说明在默认展开态直接可见')
  assert.ok(textOf(firstRow).includes('UNSECTIONED-BODY-TEXT'), '正文也一并可见')
})
