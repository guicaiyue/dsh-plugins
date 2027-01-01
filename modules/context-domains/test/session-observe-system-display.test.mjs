// 系统提示词连续正文：顺序单换行、圆形段号说明、退役样式与聚合提示。

import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { createRuntime, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession } from './_observe-picker.mjs'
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
    userMessages: {
      complete: true, reasons: [], unrecognizedCount: 0,
      items: [{ index: 1, time: 900, turn: 1, sourceKind: 'unlabeled', label: '任务输入', text: 'USER-BODY-任务正文', bytes: 20 }],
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
  await chooseObservedSession(runtime, summary.sessionId)
  return runtime
}

const sysPane = (runtime) => findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-system')[0]
const flowOf = (runtime) => findAll(sysPane(runtime), (n) => n.type === 'div' && n.props?.className === 'cdx-so-flow')[0]

const segSpansOf = (root) => findAll(root, (n) => n.type === 'span' && (n.props?.className === 'cdx-so-seg' || n.props?.className === 'cdx-so-seg cdx-so-seg-retired'))
const symbolsOf = (root) => findAll(root, (n) => typeof n.props?.className === 'string' && n.props.className.split(' ').includes('cdx-so-explain'))

test('连续正文容器：按顺序用单个换行拼接，无折叠框/边框容器/段标题行/段复制按钮；empty 与 incomplete 不并入正文', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const flow = flowOf(runtime)
  assert.ok(flow, '存在 .cdx-so-flow 连续正文容器')
  const expectedTexts = [
    'SEG-ONE-PURGE-正文'.repeat(6), 'SEG-TWO-BASH-第二段正文', 'SEG-THREE-RETIRED-退役段正文',
  ]
  const segSpans = segSpansOf(flow)
  assert.equal(segSpans.map(textOf).join('\n'), expectedTexts.join('\n'), '各段正文精确拼接为一个换行间隔（符号不在正文 span 内）')
  assert.equal(textOf(flow), expectedTexts.map((text, index) => `${index + 1}${text}`).join('\n'), '段号在原文外显示，段间仍只有单个换行')
  assert.ok(!textOf(flow).includes('\n\n'), '没有空行分隔')
  assert.ok(!textOf(flow).includes('MUST-NOT-RENDER'), 'empty / incomplete 段不并入正文')

  assert.equal(segSpans.length, 3, '3 个可并入段各对应一个正文 span（empty/incomplete 不产生 span）')
  assert.deepEqual(segSpans.map((s) => textOf(s)), expectedTexts, '每个正文 span 只承载该段正文文字')
  assert.deepEqual(symbolsOf(flow).map(textOf), ['1', '2', '3'], '只给实际渲染的段落编号')

  const pane = sysPane(runtime)
  assert.equal(findAll(pane, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '系统提示词分区没有任何折叠框')
  assert.ok(symbolsOf(pane).every((n) => n.props['aria-haspopup'] === 'dialog'), '段前符号带 aria-haspopup=dialog')
  assert.equal(findAll(flow, (n) => n.type === 'pre' || n.type === 'li' || n.type === 'code').length, 0, '正文容器内无 pre 框、li 列表项或标题 code')
  assert.equal(findAll(flow, (n) => n.type === 'button').length, 0, '正文容器内无按钮')
  assert.equal(findAll(pane, (n) => n.type === 'button' && textOf(n).includes('复制正文')).length, 0, '没有段级「复制正文」按钮')

  // 上方保留标题行计数、复制全部与说明行。
  const paneText = textOf(pane)
  assert.ok(paneText.includes('系统提示词') && paneText.includes('复制全部') && paneText.includes('共 5 段'))
  assert.ok(paneText.includes('悬停、聚焦或点击段号可查看来源'))
  // 复制全部按钮存在，且系统分区其他部分除聚合提示外无 StatusAlert（本夹具无截断，只有退役 1 条）。
  assert.ok(paneText.includes('有 1 段已退役，不在后续请求中，正文中以灰色删除线显示'))
  assert.ok(!paneText.includes('超过 256 KiB'), '无截断段时不出现截断聚合提示')
  assert.ok(!paneText.includes('system:unsectioned'), '不再出现旧格式回退段')
})

test('正文段无 data-tip/title/tabIndex；段号按钮的可访问名称保留段号与标题，五区保留无节点细轨', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const flow = flowOf(runtime)
  for (const s of segSpansOf(flow)) {
    assert.equal(s.props['data-tip'], undefined, '正文段不写 data-tip')
    assert.equal(s.props.title, undefined, '正文段不写原生 title 属性')
    assert.equal(s.props.tabIndex, undefined, '正文段不挂 tabIndex')
  }
  const syms = symbolsOf(flow)
  assert.equal(syms.length, 3, '系统每段正文前恰好一个符号按钮')
  assert.deepEqual(syms.map((n) => n.props['aria-label']), [
    '第 1 段：dsh-purge 来源未确认 · 顺序 -100000 · 37,203 字节 · 生效',
    '第 2 段：tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效',
    '第 3 段：tool:legacy legacy-plugin · 顺序 2000 · 24 字节 · 已退役',
  ], '段号与原段标题均可读取')
  assert.ok(syms.every((n) => textOf(n) !== '?'), '符号不使用问号')

  const expectedRail = { injections: 1, user: 1, tools: 1, skills: 1, mcp: 1 }
  for (const key of Object.keys(expectedRail)) {
    const btn = findAll(treeOf(runtime), (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${key}`)[0]
    btn.props.onClick({ preventDefault() {}, stopPropagation() {} })
    await settle(runtime, 6)
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, false)
    assert.ok(findAll(sec, (n) => n.props?.className === 'cdx-so-rail').length >= 1, `${key} 轨道渲染`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'cdx-so-rail-track').length, 1, `${key} 保留底轨`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'cdx-so-rail-fill').length, 1, `${key} 保留填充线`)
    assert.equal(findAll(sec, (n) => String(n.props?.className ?? '').includes('cdx-so-rail-node') || n.props?.['data-tip'] !== undefined).length, 0, `${key} 轨道无圆球节点与提示`)
  }
})

function treeOf(runtime) {
  return runtime.mini.tree
}

test('说明气泡（dmw6udp7ku4pt）：符号悬停/聚焦/点击出 role=dialog 气泡，Esc 与点外部关闭，文案与样式合规', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const symOf = () => symbolsOf(sysPane(runtime))[1]
  const titleText = symOf().props['aria-label'].replace(/^第 2 段：/, '')
  const bubble = () => findAll(treeOf(runtime), (n) => n.props?.role === 'dialog' && String(n.props?.className ?? '').includes('cdx-so-explain-bubble'))

  symOf().props.onMouseEnter({})
  await settle(runtime, 4)
  assert.equal(symOf().props['aria-expanded'], true)
  assert.equal(bubble().length, 1, '悬停符号立即显示说明气泡')
  assert.equal(textOf(bubble()[0]), titleText, '气泡文本等于该段标题')
  assert.match(bubble()[0].props.className, /cdx-so-explain-bubble/)
  symOf().props.onMouseLeave({})
  await settle(runtime, 4)
  assert.equal(bubble().length, 0, '移开鼠标收起气泡')
  assert.equal(symOf().props['aria-expanded'], false)

  symOf().props.onFocus({})
  await settle(runtime, 4)
  assert.equal(bubble().length, 1, '键盘聚焦显示气泡')
  symOf().props.onBlur({})
  await settle(runtime, 4)
  assert.equal(bubble().length, 0, '失焦收起气泡')

  // 点击钉住：移开鼠标保持打开，Escape 关闭
  symOf().props.onClick({ stopPropagation() {} })
  await settle(runtime, 4)
  assert.equal(bubble().length, 1, '点击符号打开气泡')
  symOf().props.onMouseLeave({})
  await settle(runtime, 4)
  assert.equal(bubble().length, 1, '点击钉住后移开鼠标保持打开')
  runtime.document.dispatch('keydown', { key: 'Escape' })
  await settle(runtime, 4)
  assert.equal(bubble().length, 0, 'Escape 关闭说明气泡')
  assert.equal(symOf().props['aria-expanded'], false)

  // 再点开，点外部 mousedown 关闭
  symOf().props.onClick({ stopPropagation() {} })
  await settle(runtime, 4)
  assert.equal(bubble().length, 1)
  const outsideH3 = findAll(sysPane(runtime), (n) => n.type === 'h3')[0]
  runtime.document.dispatch('mousedown', { target: outsideH3 })
  await settle(runtime, 4)
  assert.equal(bubble().length, 0, '点气泡外部关闭')

  // 注入区符号 aria-label 与气泡文本沿用注入标题文案（含来源插件）
  const injBtn = findAll(treeOf(runtime), (n) => n.type === 'button' && n.props?.['aria-controls'] === 'cdx-so-pane-injections')[0]
  injBtn.props.onClick({ preventDefault() {}, stopPropagation() {} })
  await settle(runtime, 6)
  const injSym = symbolsOf(findAll(treeOf(runtime), (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-injections')[0])[0]
  assert.ok(injSym.props['aria-label'].includes('来源插件：plugin-time'))
  injSym.props.onMouseEnter({})
  await settle(runtime, 4)
  assert.equal(textOf(bubble()[0]), injSym.props['aria-label'].replace(/^第 1 段：/, ''), '注入气泡文本等于注入段标题')
  injSym.props.onMouseLeave({})
  await settle(runtime, 4)

  const expSource = fs.readFileSync(new URL('../src/client/observe/ObserveExplainBubble.tsx', import.meta.url), 'utf8')
  assert.ok(expSource.includes('duration: 180') && expSource.includes("easing: 'ease-out'"), '打开动画 0.18s ease-out')
  assert.ok(expSource.includes('prefers-reduced-motion: reduce'), 'JS 动画判断 prefers-reduced-motion')
  assert.ok(expSource.includes('aria-haspopup="dialog"') && expSource.includes("role: 'dialog'"), 'aria-haspopup 与气泡 role=dialog')

  assert.doesNotMatch(OBSERVE_CSS, /\.cdx-so-rail-node|\.cdx-so-rail-dot|cdx-so-rail-pulse|cdx-so-tip-pop/)
  assert.match(OBSERVE_CSS, /\.cdx-so-root \{[^}]*overflow: hidden;/)
  assert.doesNotMatch(OBSERVE_CSS.match(/\.cdx-so-root \{[^}]*\}/)?.[0] ?? '', /overflow-y: auto/)
  assert.match(OBSERVE_CSS, /\.cdx-so-pane-scroll \{[^}]*overflow-y: auto;[^}]*scrollbar-width: none;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-rail-track \{[^}]*background: var\(--border\);/)
  assert.match(OBSERVE_CSS, /\.cdx-so-rail-fill \{[^}]*background: var\(--accent\);[^}]*transition: height 0\.16s ease-out;/)
  assert.match(OBSERVE_CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.cdx-so-rail-fill[^{]*\{ transition: none; \}/)
  const reduceIdx = OBSERVE_CSS.indexOf('@media (prefers-reduced-motion: reduce)')
  assert.ok(reduceIdx > OBSERVE_CSS.indexOf('.cdx-so-explain {') && reduceIdx > OBSERVE_CSS.indexOf('.cdx-so-tile {'), 'reduce-motion 媒体块放在符号与卡片基础规则之后，同特异性下覆盖生效')
  const reduceBlock = OBSERVE_CSS.slice(reduceIdx)
  assert.ok(reduceBlock.includes('.cdx-so-rail-fill') && reduceBlock.includes('.cdx-so-explain') && reduceBlock.includes('.cdx-so-tile'), 'reduce 块同时关掉轨道填充、符号与卡片过渡')
  const bubbleRule = OBSERVE_CSS.match(/\.cdx-so-explain-bubble \{[^}]*\}/)?.[0] ?? ''
  for (const part of ['background: var(--bg-elev)', 'border: 1px solid var(--border)', 'box-shadow: var(--shadow)', 'width: min(13.25rem']) {
    assert.ok(bubbleRule.includes(part), `说明气泡规则包含 ${part}`)
  }
  assert.match(OBSERVE_CSS, /\.cdx-so-explain-arrow \{[^}]*width: 0\.5625rem; height: 0\.5625rem;[^}]*rotate\(45deg\)/)
  assert.match(OBSERVE_CSS, /\.cdx-so-explain-text \{[^}]*font-size: var\(--fs-2xs\)/)
  assert.match(OBSERVE_CSS, /@media \(max-width: 760px\) \{[\s\S]*?\.cdx-so-tile-grid \{ grid-template-columns: minmax\(0, 1fr\); \}/)
})

test('退役段灰色删除线保留、正文悬停不再有下划线，CSS 含 pre-wrap、无硬编码颜色与死样式', async () => {
  const runtime = await mountWithFixture(systemFixture())
  const spans = segSpansOf(flowOf(runtime))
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
  assert.ok(!sourceText.includes('TipSegment') && !sourceText.includes('ObserveTip'), '正文分区不再引用旧提示组件')
})

test('四个清单分区列表区均无折叠框（卡片网格与连续正文直接渲染）', async () => {
  const runtime = await mountWithFixture(systemFixture())
  for (const key of ['injections', 'tools', 'skills', 'mcp']) {
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(sec.props.hidden, true, `${key} 非当前分区 hidden`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, `${key} 列表区无折叠框`)
  }
  for (const key of ['tools', 'skills', 'mcp']) {
    const sec = findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
    assert.equal(findAll(sec, (n) => n.props?.role === 'list' && String(n.props?.className ?? '').includes('cdx-so-tile-grid')).length, 1, `${key} 为自适应卡片网格`)
  }
})

test('聚合提示（退役 / 截断）在正文上方各显示一条且文案准确，正文本身仍连续不被打断', async () => {
  const sys = {
    complete: false, reasons: ['部分段未读全示例原因'], activeCount: 1, activeBytes: 300000,
    items: [
      { name: 'tool:legacy-a', source: 'p', order: 2, bytes: 10, text: 'RET-A', state: 'retired' },
      { name: 'tool:legacy-b', source: 'p', order: 3, bytes: 10, text: 'RET-B', state: 'retired' },
      { name: 'tool:big', source: 'p', order: 4, bytes: 300000, text: 'BIG-SEG', state: 'active', truncated: true },
    ],
  }
  const runtime = await mountWithFixture(sys)
  const paneText = textOf(sysPane(runtime))
  assert.ok(!paneText.includes('system:unsectioned'), '旧格式回退段已移除')
  assert.ok(paneText.includes('有 2 段已退役，不在后续请求中，正文中以灰色删除线显示'))
  assert.ok(paneText.includes('有 1 段正文超过 256 KiB，正文中只显示每段前 256 KiB；模型收到的原文更长'))
  assert.ok(paneText.includes('系统提示词未读全') && paneText.includes('部分段未读全示例原因'))
  // 连续容器里只有正文与单个 \n，聚合提示文本不在正文容器内打断正文。
  assert.equal(segSpansOf(flowOf(runtime)).map(textOf).join('\n'), 'RET-A\nRET-B\nBIG-SEG')
  const allPaneText = textOf(sysPane(runtime))
  assert.ok(allPaneText.indexOf('有 2 段已退役') < allPaneText.indexOf('RET-A'), '聚合提示在正文上方')
})

test('旧格式无 sections 的系统消息不再回退展示，空态明确说明已忽略', async () => {
  const runtime = await mountWithFixture({
    complete: false,
    reasons: ['1 条 system/message 缺少 sections 分段，旧格式不再支持，已忽略。'],
    activeCount: 0, activeBytes: 0, items: [],
  })
  const paneText = textOf(sysPane(runtime))
  assert.ok(paneText.includes('系统提示词未读全'))
  assert.ok(paneText.includes('旧格式系统提示词已忽略'))
  assert.ok(paneText.includes('不再展示'))
  assert.ok(!paneText.includes('system:unsectioned'))
  assert.equal(flowOf(runtime), undefined, '不渲染旧格式回退正文')
})
