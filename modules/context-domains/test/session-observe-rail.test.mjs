// 会话观测轨道进度（无节点）+ 段号与说明气泡 + 工具/Skill/MCP 自适应卡片网格单测。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession } from './_observe-picker.mjs'
import { OBSERVE_CSS } from '../src/client/observe/styles.ts'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

function fixture() {
  return {
    session: { sessionId: 'rail-sess', kind: 'main', running: false, preset: 'standard' },
    inheritedEventCount: 0, eventCount: 9, readSource: 'test', readWarnings: [],
    systemPrompt: {
      complete: true, reasons: [], activeCount: 4, activeBytes: 40,
      items: [
        { name: 'seg:0', source: 'p0', order: 10, bytes: 10, text: 'SYS-SEG-0', state: 'active' },
        { name: 'seg:1', source: 'p1', order: 20, bytes: 10, text: 'SYS-SEG-1', state: 'active' },
        { name: 'seg:2', source: 'p2', order: 30, bytes: 10, text: 'SYS-SEG-2', state: 'retired' },
        { name: 'seg:3', source: 'p3', order: 40, bytes: 10, text: 'SYS-SEG-3', state: 'active' },
      ],
    },
    injections: {
      complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 2, notice: 1, unclassified: 0 },
      messages: [
        { time: 1000, kind: 'ctx', label: '注入甲', category: 'context', sourcePlugin: 'pa', text: 'INJ-0', bytes: 5 },
        { time: 2000, kind: 'notice', label: '注入乙', category: 'notice', sourcePlugin: 'pb', text: 'INJ-1', bytes: 5 },
        { time: 3000, kind: 'ctx', label: '注入丙', category: 'context', sourcePlugin: 'pc', text: 'INJ-2', bytes: 5 },
      ],
    },
    userMessages: {
      complete: true, reasons: [], unrecognizedCount: 0,
      items: [{ index: 1, time: 900, turn: 1, sourceKind: 'user', label: '用户输入', text: 'USER-MSG-1', bytes: 10 }],
    },
    tools: {
      complete: true, reasons: [], headerCount: 1, lastHeaderIndex: 1, reason: 'series', time: 100,
      items: ['t-alpha', 't-beta', 't-gamma', 't-delta', 't-omega'].map((name) => ({ name, description: `desc ${name}`, parametersJson: '{"type":"object"}' })),
    },
    mcp: {
      complete: true, reasons: [], hostAvailable: true,
      resourceServers: ['res-one'], resourceServersText: 'RESOURCE-SERVERS-RAW-TEXT',
      items: [
        {
          server: 'mcp-srv-1', nameBasis: 'host', toolCount: 1, tools: ['mcp__mcp-srv-1__x'], inResourceServers: true,
          promptSection: { text: 'MCP-SECTION-RAW-TEXT', bytes: 20 },
        },
        { server: 'mcp-srv-2', nameBasis: 'host', toolCount: 0, tools: [], inResourceServers: false },
      ],
    },
    skills: {
      complete: true, reasons: [], incomplete: false, publishedAt: 100,
      items: ['sk-one', 'sk-two', 'sk-three'].map((name) => ({ name, description: `skill ${name}`, invokedCount: 0 })),
      unlistedInvocations: [],
    },
  }
}

async function mountPageFixture() {
  const detail = fixture()
  const summary = { sessionId: 'rail-sess', kind: 'main', running: false, title: '轨道会话', updatedAt: 10 }
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return ok({ rows: [], activeModules: ['context-domains'] })
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return ok({ sessions: [summary], total: 1, limit: 300, truncated: false, source: 'sessionController.list', degraded: false, warnings: [] })
      if (u.startsWith('/context-domains/api/observe/session?')) return ok(detail)
      if (u.startsWith('/context-domains/api/observe/skill?')) return ok({ available: true, name: 'sk-two', description: 'skill sk-two', content: 'SK-TWO-FULL-BODY', bytes: 16 })
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 12)
  await chooseObservedSession(runtime, summary.sessionId)
  return runtime
}

const tree = (runtime) => runtime.mini.tree
const paneEl = (runtime, key) => findAll(tree(runtime), (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
async function switchPane(runtime, key) {
  findAll(tree(runtime), (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${key}`)[0].props.onClick(fakeEvent())
  await settle(runtime, 6)
}
const segSpans = (root) => findAll(root, (n) => n.type === 'span' && (n.props?.className === 'cdx-so-seg' || n.props?.className === 'cdx-so-seg cdx-so-seg-retired'))
const symbols = (root) => findAll(root, (n) => String(n.props?.className ?? '').split(' ').includes('cdx-so-explain'))
const bubbles = (runtime) => findAll(tree(runtime), (n) => n.props?.role === 'dialog' && String(n.props?.className ?? '').includes('cdx-so-explain-bubble'))
const drawers = (runtime) => findAll(tree(runtime), (n) => n.props?.role === 'dialog' && String(n.props?.className ?? '').includes('ds-drawer'))
const grids = (sec) => findAll(sec, (n) => n.props?.role === 'list' && String(n.props?.className ?? '').includes('cdx-so-tile-grid'))

test('v5 轨道进度：六个分区只有底轨与进度填充（无圆球节点/脉冲/节点提示），滚动按比例改填充且键盘可滚', async () => {
  const runtime = await mountPageFixture()
  for (const key of ['system', 'injections', 'user', 'tools', 'skills', 'mcp']) {
    await switchPane(runtime, key)
    const sec = paneEl(runtime, key)
    assert.equal(findAll(sec, (n) => n.props?.className === 'cdx-so-rail').length, 1, `${key} 轨道列保留`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'cdx-so-rail-track').length, 1)
    const fills = findAll(sec, (n) => n.props?.className === 'cdx-so-rail-fill')
    assert.equal(fills.length, 1)
    assert.equal(findAll(sec, (n) => String(n.props?.className ?? '').includes('cdx-so-rail-node') || String(n.props?.className ?? '').includes('pulse-ring') || n.props?.['data-tip'] !== undefined).length, 0, `${key} 无任何圆球节点/脉冲/提示`)
    assert.equal(findAll(sec, (n) => n.props?.className === 'cdx-so-pane-scroll').length, 1)
  }

  await switchPane(runtime, 'system')
  let sc = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-pane-scroll')[0]
  sc.clientHeight = 200
  sc.scrollHeight = 1200
  sc.scrollTop = 0
  sc.props.onScroll({ currentTarget: sc })
  await settle(runtime, 8)
  let fill = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-rail-fill')[0]
  assert.equal(parseFloat(fill.props.style['--cdx-rail-fill']), 0, '顶部进度为 0%')

  sc = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-pane-scroll')[0]
  sc.clientHeight = 200
  sc.scrollHeight = 1200
  sc.scrollTop = 500 // 500 / (1200 - 200) = 50%
  sc.props.onScroll({ currentTarget: sc })
  await settle(runtime, 8)
  fill = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-rail-fill')[0]
  assert.ok(Math.abs(parseFloat(fill.props.style['--cdx-rail-fill']) - 50) < 0.05, `滚到一半填充 50%（实测 ${fill.props.style['--cdx-rail-fill']}）`)

  sc = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-pane-scroll')[0]
  sc = findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-pane-scroll')[0]
  sc.clientHeight = 200
  sc.scrollHeight = 1200
  sc.scrollTop = 500
  sc.props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
  assert.equal(sc.scrollTop, 564, '内容区键盘 ArrowDown 可滚 64px')
})

test('标题与段号均不混入段正文，段号触发原有说明气泡', async () => {
  const runtime = await mountPageFixture()
  const sec = paneEl(runtime, 'system')
  const activeTexts = segSpans(sec).filter((n) => n.props.className === 'cdx-so-seg').map(textOf)
  assert.deepEqual(activeTexts, ['SYS-SEG-0', 'SYS-SEG-1', 'SYS-SEG-3'], '段 span 内只有该段原文（退役段样式另计，本列表含全部正文段）')
  const allSegs = segSpans(sec).map(textOf)
  assert.deepEqual(allSegs, ['SYS-SEG-0', 'SYS-SEG-1', 'SYS-SEG-2', 'SYS-SEG-3'], '各正文段文本与原文逐字一致')
  const sysSymbols = symbols(sec)
  assert.deepEqual(sysSymbols.map(textOf), ['1', '2', '3', '4'], '系统可见段落连续编号，包括退役段')
  assert.ok(sysSymbols.every((n) => n.props['aria-haspopup'] === 'dialog'))
  const copyBtn = findAll(sec, (n) => n.type === 'button' && textOf(n) === '复制全部')[0]
  assert.ok(copyBtn, '复制全部按钮存在')

  sysSymbols[0].props.onMouseEnter({})
  await settle(runtime, 4)
  assert.equal(textOf(bubbles(runtime)[0]), 'seg:0 p0 · 顺序 10 · 10 字节 · 生效')
  sysSymbols[0].props.onMouseLeave({})
  await settle(runtime, 4)

  await switchPane(runtime, 'injections')
  const injSec = paneEl(runtime, 'injections')
  assert.deepEqual(symbols(injSec).map(textOf), ['1', '2', '3'], '注入分区编号从 1 重新开始')
  assert.equal(segSpans(injSec).length, 3, '注入 3 个正文段')
  symbols(injSec)[0].props.onClick({ stopPropagation() {} })
  await settle(runtime, 4)
  assert.ok(textOf(bubbles(runtime)[0]).includes('注入甲 ctx') && textOf(bubbles(runtime)[0]).includes('来源插件：pa'), '注入符号气泡显示注入段标题')
  runtime.document.dispatch('keydown', { key: 'Escape' })
  await settle(runtime, 4)
  assert.equal(bubbles(runtime).length, 0)
})

test('工具 / Skill 自适应卡片网格：role=list、卡片数=条目数、无折叠框，点击卡片开原抽屉且过滤可用', async () => {
  const runtime = await mountPageFixture()
  await switchPane(runtime, 'tools')
  const tp = paneEl(runtime, 'tools')
  assert.equal(grids(tp).length, 1)
  assert.equal(findAll(tp, (n) => n.props?.role === 'listitem').length, 5, '5 张工具卡片')
  assert.equal(findAll(tp, (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '工具卡片网格无折叠框')

  const filterInput = findAll(tp, (n) => n.type === 'input' && n.props['aria-label'] === '过滤工具')[0]
  filterInput.props.onChange(fakeEvent({ currentTarget: { value: 'omega' } }))
  await settle(runtime, 4)
  assert.equal(findAll(paneEl(runtime, 'tools'), (n) => n.props?.role === 'listitem').length, 1, '过滤后卡片数同步变少')

  const tile = findAll(paneEl(runtime, 'tools'), (n) => String(n.props?.className ?? '').split(' ').includes('cdx-so-tile'))[0]
  tile.props.onClick(fakeEvent())
  await settle(runtime, 6)
  assert.equal(drawers(runtime).length, 1, '点击工具卡片打开工具抽屉')
  assert.ok(textOf(drawers(runtime)[0]).includes('desc t-omega') && textOf(drawers(runtime)[0]).includes('{"type":"object"}'))
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 6)
  assert.equal(drawers(runtime).length, 0)

  await switchPane(runtime, 'skills')
  assert.equal(findAll(paneEl(runtime, 'skills'), (n) => n.props?.role === 'listitem').length, 3, '3 张 Skill 卡片')
  findAll(paneEl(runtime, 'skills'), (n) => String(n.props?.className ?? '').split(' ').includes('cdx-so-tile'))[1].props.onClick(fakeEvent())
  await settle(runtime, 10)
  assert.equal(drawers(runtime).length, 1, '点击 Skill 卡片打开 Skill 抽屉')
  assert.ok(textOf(drawers(runtime)[0]).includes('SK-TWO-FULL-BODY'))
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 4)
})

test('MCP 自适应卡片网格无折叠框：点开共享 Drawer 含工具名/段落原文/归属/宿主状态，资源服务器原文折叠保留', async () => {
  const runtime = await mountPageFixture()
  await switchPane(runtime, 'mcp')
  const mp = paneEl(runtime, 'mcp')
  assert.equal(grids(mp).length, 1)
  assert.equal(findAll(mp, (n) => n.props?.role === 'listitem').length, 2, '2 张 MCP 服务器卡片')
  // 列表区服务器无折叠框；仅 mcp-resource-servers 原文保留 1 处折叠（默认关闭）
  const triggers = findAll(mp, (n) => n.props?.className === 'ds-collapsible__trigger')
  assert.equal(triggers.length, 1, '只有 mcp-resource-servers 原文那一处折叠保留')
  assert.ok(textOf(triggers[0]).includes('查看 mcp-resource-servers 段落原文'))
  assert.equal(triggers[0].props['aria-expanded'], false)

  const tiles = findAll(mp, (n) => String(n.props?.className ?? '').split(' ').includes('cdx-so-tile'))
  assert.ok(textOf(tiles[0]).includes('mcp-srv-1') && textOf(tiles[0]).includes('声明 1 个工具'), '卡片含服务器名与徽标')
  tiles[0].props.onClick(fakeEvent())
  await settle(runtime, 6)
  assert.equal(drawers(runtime).length, 1, 'MCP 卡片点击打开共享 Drawer')
  const dt = textOf(drawers(runtime)[0])
  assert.ok(dt.includes('mcp__mcp-srv-1__x'), '抽屉含此会话声明的工具名列表')
  assert.ok(dt.includes('系统提示词段落 mcp:mcp-srv-1') && dt.includes('MCP-SECTION-RAW-TEXT'), '抽屉含 mcp: 段落原文')
  assert.ok(dt.includes('资源服务器归属') && dt.includes('属于 mcp-resource-servers'), '抽屉含资源服务器归属')
  assert.ok(dt.includes('服务器名由宿主 mcpManager 当前配置按工具名反查确认'), '抽屉含名称依据说明')
  assert.equal(findAll(drawers(runtime)[0], (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '抽屉内没有折叠框')
  runtime.document.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} })
  await settle(runtime, 6)
  assert.equal(drawers(runtime).length, 0, 'Esc 关闭 MCP 抽屉')

  assert.match(OBSERVE_CSS, /\.cdx-so-tile-grid \{[^}]*repeat\(auto-fill, minmax\(var\(--cdx-tile-min-w, 12rem\), 1fr\)\)/)
  assert.match(OBSERVE_CSS, /\.cdx-so-tile \{[^}]*border: 1px solid var\(--border\);[^}]*border-radius: var\(--r-md\);[^}]*background: var\(--bg-elev\);/)
  assert.match(OBSERVE_CSS, /\.cdx-so-tile:hover \{[^}]*box-shadow: var\(--shadow\);/)
})
