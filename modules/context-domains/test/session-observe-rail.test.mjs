// 会话观测 v4「滚动脉冲轨道」单测：纯函数（当前节点/位置/填充/脉冲 seen 与 reduce-motion）+ 五个分区轨道节点数、节点提示、点击滚动与键盘滚动。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import {
  computeNodeLayout,
  computeCurrentIndex,
  computeRailFillRatio,
  computeRailPositions,
  relaxNodePositions,
  stepRail,
  targetScrollTop,
} from '../src/client/observe/rail-state.ts'
import { OBSERVE_CSS } from '../src/client/observe/styles.ts'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

test('轨道纯函数：当前节点取最后一个中心 ≤ 视口中心的节点，位置比例与填充高度正确 clamp', () => {
  const centers = [100, 300, 500, 700, 900]
  // 视口中心 = scrollTop + clientHeight/2：clientHeight=200，scrollTop=0 时中心=100 → 节点 0 命中
  assert.equal(computeCurrentIndex(centers, 0, 200), 0)
  assert.equal(computeCurrentIndex(centers, 450, 200), 2, '视口中心 550 → 最后一个 ≤550 的是 index 2')
  assert.equal(computeCurrentIndex(centers, 900, 200), 4)
  assert.equal(computeCurrentIndex([500, 600], 0, 100), 0, '都未越中线时默认节点 0')
  assert.equal(computeCurrentIndex([], 0, 100), -1)

  assert.deepEqual(computeRailPositions([100, 500, 1500], 1000), [0.1, 0.5, 1], '位置按中心/内容总高并 clamp 在 [0,1]')
  assert.equal(computeRailFillRatio(1, [0.1, 0.5, 1]), 0.5)
  assert.equal(computeRailFillRatio(-1, [0.1]), 0)

  // 点击目标 scrollTop：条目中心 - clientHeight/2，并夹在 [0, scrollHeight-clientHeight]
  assert.equal(targetScrollTop(1250, 200, 2000), 1150)
  assert.equal(targetScrollTop(30, 200, 2000), 0)
  assert.equal(targetScrollTop(1990, 200, 2000), 1800)
})

test('脉冲纯函数：中心进 45%–55% 区间只脉冲一次，滚出复位区再回来重新触发，reduce-motion 只换色不脉冲', () => {
  // clientHeight = 200 → 45%–55% 是视口 y∈[90,110]；复位区外是 y<50 或 y>150。
  const centers = [200, 300, 400] // 固定内容坐标
  let state = stepRail({ centers, scrollTop: 120, clientHeight: 200, reduceMotion: false }) // 节点0 y=80 未到，节点1 y=180 不在
  assert.deepEqual(state.pulseIndices, [])
  assert.equal(state.currentIndex, 0, '视口中心=220 时最后一个 ≤220 的中心为节点 0')

  // 滚到节点1中心进入区间：y = 300 - 210 = 90
  state = stepRail({ centers, scrollTop: 210, clientHeight: 200, seen: state.seen, reduceMotion: false })
  assert.deepEqual(state.pulseIndices, [1], '节点1中心进入 45% 边界触发一次脉冲')
  assert.equal(state.currentIndex, 1, '视口中心 310 → 当前节点 1')

  // 同一帧区间停留不再重复脉冲
  state = stepRail({ centers, scrollTop: 200, clientHeight: 200, seen: state.seen, reduceMotion: false })
  assert.deepEqual(state.pulseIndices, [], '仍在区间内不重复触发')

  // 继续往下滚远（节点1中心跑到视口上方 y < 50），seen 清除
  state = stepRail({ centers, scrollTop: 400, clientHeight: 200, seen: state.seen, reduceMotion: false })
  assert.deepEqual(state.pulseIndices, [])
  assert.ok(!state.seen.includes(1), '移出复位区后清除 seen')

  // 滚回去再滚下来 → 节点1再次进 45%–55% 会重新触发脉冲
  state = stepRail({ centers, scrollTop: 200, clientHeight: 200, seen: state.seen, reduceMotion: false })
  assert.deepEqual(state.pulseIndices, [1], '滚回再滚下重新触发脉冲')
  assert.equal(state.currentIndex, 1)

  // reduce-motion：跨新区间也不产生脉冲，但 currentIndex 与 seen 照常推进
  let reduced = stepRail({ centers, scrollTop: 200, clientHeight: 200, reduceMotion: true })
  assert.deepEqual(reduced.pulseIndices, [])
  assert.ok(reduced.seen.includes(1))
  reduced = stepRail({ centers, scrollTop: 300, clientHeight: 200, seen: reduced.seen, reduceMotion: true })
  assert.deepEqual(reduced.pulseIndices, [])
  assert.equal(reduced.currentIndex, 2, '视口中心 400 → 中心 400 的节点 2 也计入 ≤ 中线')
})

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
    tools: {
      complete: true, reasons: [], headerCount: 1, lastHeaderIndex: 1, reason: 'series', time: 100,
      items: ['t-alpha', 't-beta', 't-gamma', 't-delta', 't-omega'].map((name) => ({ name, description: `desc ${name}`, parametersJson: '{}' })),
    },
    mcp: {
      complete: true, reasons: [], hostAvailable: true, resourceServers: [],
      items: [
        { server: 'mcp-srv-1', nameBasis: 'host', toolCount: 1, tools: ['mcp__mcp-srv-1__x'], inResourceServers: false },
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
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 12)
  return runtime
}

const paneEl = (runtime, key) => findAll(runtime.mini.tree, (n) => n.type === 'section' && n.props?.id === `cdx-so-pane-${key}`)[0]
const railNodes = (sec) => findAll(sec, (n) => n.props?.role === 'button' && typeof n.props?.['data-tip'] === 'string' && String(n.props?.className ?? '').includes('cdx-so-rail-node'))
const scrollerOf = (sec) => findAll(sec, (n) => n.props?.className === 'cdx-so-pane-scroll')[0]

async function switchPane(runtime, key) {
  const navBtn = findAll(runtime.mini.tree, (n) => n.type === 'button' && n.props?.['aria-controls'] === `cdx-so-pane-${key}`)[0]
  assert.ok(navBtn, `找到 ${key} 的导航按钮`)
  navBtn.props.onClick(fakeEvent())
  await settle(runtime, 8)
}

test('布局与五个分区轨道：根不滚动、分区内容区滚动，每个分区轨道节点数等于条目数（含 MCP 不溢出也有轨道）', async () => {
  const runtime = await mountPageFixture()
  assert.match(OBSERVE_CSS, /\.cdx-so-root \{[^}]*overflow: hidden;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-body-grid \{[^}]*min-height: 0;/)
  assert.match(OBSERVE_CSS, /\.cdx-so-pane-scroll \{[^}]*overflow-y: auto;/)

  await switchPane(runtime, 'system')
  const sysNodes = railNodes(paneEl(runtime, 'system'))
  assert.equal(sysNodes.length, 4, '系统轨道节点数 = 正文段（cdx-so-seg）数 4')
  assert.equal(findAll(paneEl(runtime, 'system'), (n) => n.props?.className === 'cdx-so-seg' || n.props?.className === 'cdx-so-seg cdx-so-seg-retired').length, 4)
  assert.ok(sysNodes[0].props['data-tip'].includes('seg:0 p0'))

  const cases = [
    ['自动注入提示词', 'injections', 3],
    ['工具列表', 'tools', 5],
    ['Skill 列表', 'skills', 3],
    ['MCP 列表', 'mcp', 2],
  ]
  for (const [label, key, expected] of cases) {
    await switchPane(runtime, key)
    const sec = paneEl(runtime, key)
    assert.equal(sec.props.hidden, false)
    assert.ok(scrollerOf(sec), `${key} 有自己的 .cdx-so-pane-scroll 滚动容器`)
    assert.equal(railNodes(sec).length, expected, `${key} 轨道节点数等于条目数 ${expected}`)
  }
})

test('轨道节点交互：聚焦/悬停显示对应标题提示；点击节点把条目滚到视口内；滚动区键盘上下与 Page 键可滚', async () => {
  const runtime = await mountPageFixture()
  await switchPane(runtime, 'tools')
  const sec = paneEl(runtime, 'tools')
  const nodes = railNodes(sec)
  assert.equal(nodes.length, 5)

  // focus 立即显示节点提示（文本 = 工具名），blur 收起
  nodes[1].props.onFocus({})
  await settle(runtime, 4)
  const tips = findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip')
  assert.equal(tips.length, 1)
  assert.equal(textOf(tips[0]), 't-beta', '工具轨道节点提示文本为工具名')
  findAll(paneEl(runtime, 'tools'), (n) => n.props?.role === 'button' && n.props?.['data-tip'] === 't-beta')[0].props.onBlur({})
  await settle(runtime, 4)
  assert.equal(findAll(runtime.mini.tree, (n) => n.props?.role === 'tooltip').length, 0)

  // 构造确定性 DOM 尺寸：clientHeight=200, scrollHeight=2000，每项中心内容坐标 = index*300 + 50
  const scroller = scrollerOf(paneEl(runtime, 'tools'))
  scroller.clientHeight = 200
  scroller.scrollHeight = 2000
  const itemEls = findAll(scroller, (n) => n.props?.['data-so-item'] !== undefined)
  // 假 DOM 自带的 querySelectorAll 只覆盖弹层子集选择器，这里按 [data-so-item] 真实 DOM 语义补齐给组件查询使用。
  scroller.querySelectorAll = (sel) => sel === '[data-so-item]' ? itemEls : []
  assert.equal(itemEls.length, 5)
  itemEls.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: i * 300 + 50 - scroller.scrollTop - 50, bottom: i * 300 + 50 - scroller.scrollTop + 50, height: 100, left: 0, right: 100, width: 100 })
  })
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200, left: 0, right: 500, width: 500 })
  scroller.scrollTop = 0

  const node4 = railNodes(paneEl(runtime, 'tools'))[4]
  node4.props.onClick(fakeEvent())
  await settle(runtime, 8)
  // 第 4 个工具中心 = 4*300+50 = 1250，目标 scrollTop = 1250 - 100 = 1150
  assert.equal(scroller.scrollTop, 1150, '点击第 5 个轨道节点后该条目滚到视口中心')

  // 键盘 ArrowUp / PageDown（处理器同步改 scrollRef.current.scrollTop，立即断言避免 mini-React 重建 host node）
  scroller.props.onKeyDown({ key: 'ArrowUp', preventDefault() {} })
  assert.ok(scroller.scrollTop < 1150, 'ArrowUp 使内容区 scrollTop 减小')
  const freshScroller = () => scrollerOf(paneEl(runtime, 'tools'))
  const curNode = freshScroller()
  curNode.scrollTop = 600
  const beforePage = curNode.scrollTop
  curNode.props.onKeyDown({ key: 'PageDown', preventDefault() {} })
  assert.equal(freshScroller().scrollTop, beforePage + 200, 'PageDown 使内容区 scrollTop 增加一屏 clientHeight（200）')
})

test('位置重排纯函数：开头密集小段的节点被拉开、相邻中心距 ≥ 命中高度+2、不越界且单调递增', () => {
  // 模拟 20 段系统提示词：开头几段极短挤在内容最前 2%，后面稀疏分布
  const n = 20
  const centersContent = [30, 70, 120, 200, 260, 320, ...Array.from({ length: 14 }, (_, i) => 1200 + i * 1200)]
  const trackHeight = 600
  const layout = computeNodeLayout(centersContent, 20000, trackHeight)
  assert.equal(layout.centersPx.length, n)
  assert.equal(layout.hitHeight, 12, '轨道空间充足时保持 12px 命中高度')
  for (let i = 0; i < n; i += 1) {
    const y = layout.centersPx[i]
    assert.ok(y >= layout.hitHeight / 2 - 1e-6 && y <= trackHeight - layout.hitHeight / 2 + 1e-6, `节点 ${i} 在轨道内`)
    if (i > 0) {
      const dist = y - layout.centersPx[i - 1]
      assert.ok(dist >= layout.hitHeight + 2 - 1e-6, `相邻节点 ${i - 1}/${i} 中心距 ${dist} ≥ 命中高度+2`)
      assert.ok(y > layout.centersPx[i - 1], '位置严格单调递增')
    }
  }
  const rawY0 = centersContent[1] / 20000 * trackHeight
  assert.ok(layout.centersPx[1] > rawY0, '原本挤在一起的第 2 个节点被向后拉开')

  // 直接测 relaxNodePositions 边界投影：密集 5 点夹在轨道内且间距 ≥ 14
  const relaxed = relaxNodePositions([0, 2, 5, 8, 290], 300, 14, 7)
  assert.equal(relaxed.length, 5)
  for (let i = 1; i < relaxed.length; i += 1) assert.ok(relaxed[i] - relaxed[i - 1] >= 14 - 1e-9)
  assert.ok(relaxed[0] >= 7 - 1e-9 && relaxed[4] <= 293 + 1e-9)
})

test('自适应尺寸纯函数：100 项 / 700px 命中框约 5px 且间距 ≥ 命中+2；100 项 / 520px 命中框不低于 4px 且不重叠', () => {
  const centers = Array.from({ length: 100 }, (_, i) => (i + 0.5) * 100)
  const layout700 = computeNodeLayout(centers, 10000, 700)
  assert.ok(layout700.hitHeight >= 4.9 && layout700.hitHeight <= 5, `700px 下命中高度约 5px（实测 ${layout700.hitHeight}）`)
  assert.ok(layout700.nodeSize <= layout700.hitHeight)
  for (let i = 1; i < 100; i += 1) {
    const dist = layout700.centersPx[i] - layout700.centersPx[i - 1]
    assert.ok(dist >= layout700.hitHeight + 2 - 1e-6, `700px 相邻中心距 ${dist} ≥ ${layout700.hitHeight + 2}`)
  }

  const layout520 = computeNodeLayout(centers, 10000, 520)
  assert.equal(layout520.hitHeight, 4, '槽位 5.2px 时命中高度落到下限 4px')
  for (let i = 1; i < 100; i += 1) {
    const dist = layout520.centersPx[i] - layout520.centersPx[i - 1]
    assert.ok(dist >= layout520.hitHeight - 1e-6, '极密轨道下相邻中心距也不小于命中高度（不重叠）')
  }
  assert.ok(layout520.centersPx[0] >= layout520.hitHeight / 2 - 1e-6 && layout520.centersPx[99] <= 520 - layout520.hitHeight / 2 + 1e-6)
})

test('密集 100 工具 DOM：轨道渲染 100 个不重叠节点像素位置，命中高度与圆球尺寸走自适应 CSS 变量', async () => {
  const detail = fixture()
  detail.tools.items = Array.from({ length: 100 }, (_, i) => ({ name: `tool-${i}`, description: `d${i}`, parametersJson: '{}' }))
  const summary = { sessionId: 'rail-sess', kind: 'main', running: false, title: '密集工具', updatedAt: 10 }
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
  await settle(runtime, 12)
  await switchPane(runtime, 'tools')
  await settle(runtime, 12)
  const sec = paneEl(runtime, 'tools')
  const nodes = railNodes(sec)
  assert.equal(nodes.length, 100, '100 个工具各有一个轨道节点')
  const lane = findAll(sec, (n) => n.props?.className === 'cdx-so-rail-lane')[0]
  assert.ok(typeof lane.props.style?.['--cdx-hit-h'] === 'string' && lane.props.style['--cdx-hit-h'].endsWith('px'))
  assert.ok(typeof lane.props.style?.['--cdx-dot-size'] === 'string')
  const tops = nodes.map((n) => parseFloat(n.props.style?.['--cdx-node-top'] ?? 'NaN'))
  assert.ok(tops.every(Number.isFinite), '节点位置使用轨道像素 top')
  for (let i = 1; i < tops.length; i += 1) assert.ok(tops[i] > tops[i - 1], '重排后 100 个节点像素 top 严格递增互不重叠')
})
