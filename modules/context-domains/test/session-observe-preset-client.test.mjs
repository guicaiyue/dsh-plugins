// 「预设检查」按钮与弹窗浏览器侧单测（在 node:vm 跑真实构建产物 client.SessionObservePage.js）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession } from './_observe-picker.mjs'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

const SUMMARY = { sessionId: 'session-preset-1', kind: 'main', running: true, title: '预设会话', cwd: '/repo/p', updatedAt: 1000 }

const PRESET_CHECK = {
  sessionId: 'session-preset-1',
  running: true,
  headerPreset: 'standard',
  initialPreset: 'standard',
  initialSource: 'header',
  currentPreset: 'hc-alpha',
  currentSource: 'selection-event',
  livePreset: 'hc-alpha',
  liveSource: 'presetForSession',
  started: true,
  selectable: false,
  changed: true,
  selections: [
    { agentPreset: 'hc-alpha', time: 1500, seq: 3, beforeFirstTurn: true },
    { agentPreset: 'hc-alpha', time: 5000, seq: 20, beforeFirstTurn: false },
  ],
  selectionTotal: 2,
  selectionsTruncated: false,
  globalDefaultPreset: 'standard',
  globalDefaultStatus: 'resolved',
  agentPresetsAvailable: true,
  targets: [
    {
      id: 'standard', roles: ['initial'], registered: true, name: '标准模式', isDefault: true,
      composition: { rowCount: 12, enabledCount: 12, disabledCount: 0 },
    },
    {
      id: 'hc-alpha', roles: ['current'], registered: false,
      custom: { inStore: true, name: 'Alpha 预设', version: 2, presetId: 'hc-alpha' },
    },
  ],
  findings: [
    { tone: 'ok', text: 'FINDING-INIT-已从会话头找到 standard' },
    { tone: 'danger', text: 'FINDING-MISSING-当前预设 hc-alpha 未在宿主注册' },
  ],
  complete: true,
  reasons: [],
  readSource: 'sessionQuery.readSession',
  observedAt: '2026-12-31T03:00:00.000Z',
}

function detailFor(sessionId) {
  const section = { complete: true, reasons: [], items: [] }
  return {
    session: { sessionId, kind: 'main', running: true, preset: 'standard', isSeeded: false, lastEventTime: 5000 },
    inheritedEventCount: 0, eventCount: 2, readSource: 'test', readWarnings: [], observedAt: '2026-12-31T03:00:00.000Z',
    systemPrompt: { ...section, activeCount: 0, activeBytes: 0 },
    injections: { complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 0, notice: 0, unclassified: 0 }, messages: [] },
    userMessages: { complete: true, reasons: [], unrecognizedCount: 0, items: [] },
    tools: { ...section, headerCount: 0 },
    mcp: { complete: true, reasons: [], items: [], resourceServers: [], hostAvailable: false },
    skills: { complete: true, reasons: [], items: [], incomplete: false, unlistedInvocations: [] },
  }
}

async function mountObserve(presetResponder) {
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return { ok: true, status: 200, json: async () => ({ rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }) }
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') return ok({ sessions: [SUMMARY], total: 1, limit: 300, truncated: false, source: 'sessionController.list', degraded: false, warnings: [], observedAt: '2026-12-31T03:00:00.000Z' })
      if (u.startsWith('/context-domains/api/observe/preset?')) return presetResponder(u)
      if (u.startsWith('/context-domains/api/observe/session?')) return ok(detailFor(new URL(u, 'http://test.local').searchParams.get('sessionId')))
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  return runtime
}

const presetButton = (root) => findAll(root, (n) => n.type === 'button' && String(n.props?.className ?? '').includes('cdx-so-preset-check'))[0]

test('预设检查：未选会话禁用，选好后点击才请求接口并渲染初始/当前/时间线/目标核对，可关闭与重试错误', async () => {
  let failNext = false
  const runtime = await mountObserve(async (u) => {
    if (failNext) return { ok: false, status: 500, json: async () => ({ ok: false, error: { code: 'internal', message: '预设服务爆炸' } }) }
    assert.match(u, /sessionId=session-preset-1$/)
    return ok(PRESET_CHECK)
  })
  assert.equal(presetButton(runtime.mini.tree).props.disabled, true, '未选会话时按钮禁用')
  assert.equal(runtime.fetches.filter((f) => f.url.includes('/observe/preset?')).length, 0, '未点击不预拉接口')

  await chooseObservedSession(runtime, SUMMARY.sessionId)
  const btn = presetButton(runtime.mini.tree)
  assert.equal(btn.props.disabled, false)
  assert.equal(runtime.fetches.filter((f) => f.url.includes('/observe/preset?')).length, 0)

  btn.props.onClick(fakeEvent())
  await settle(runtime, 8)
  let body = findAll(runtime.mini.tree, (n) => n.props?.['data-testid'] === 'preset-check-body')[0]
  assert.ok(body, '点击后打开预设检查弹窗')
  assert.equal(runtime.fetches.filter((f) => f.url.includes('/observe/preset?')).length, 1)
  const text = textOf(body)
  for (const expected of ['最开始预设', '会话头记录', 'hc-alpha', '当前记录预设', '已锁定（首轮已开始，不能再切换）', '首轮前', '首轮后', 'FINDING-INIT-已从会话头找到 standard', 'FINDING-MISSING-当前预设 hc-alpha 未在宿主注册', 'Alpha 预设', '宿主未注册']) {
    assert.ok(text.includes(expected), `弹窗应包含：${expected}`)
  }

  // 已打开弹窗点「重新检查」遇到 500：显示错误条与后端 message（保留旧数据不闪空）
  failNext = true
  const refreshBtn = findAll(runtime.mini.tree, (n) => n.type === 'button' && textOf(n).includes('重新检查'))[0]
  refreshBtn.props.onClick(fakeEvent())
  await settle(runtime, 8)
  assert.match(textOf(runtime.mini.tree), /预设检查读取失败/)
  assert.match(textOf(runtime.mini.tree), /预设服务爆炸/)
  assert.equal(runtime.fetches.filter((f) => f.url.includes('/observe/preset?')).length, 2)

  // 关闭弹窗
  const closeBtn = findAll(runtime.mini.tree, (n) => n.type === 'button' && textOf(n) === '关闭').pop()
  closeBtn.props.onClick(fakeEvent())
  await settle(runtime, 8)
  assert.equal(findAll(runtime.mini.tree, (n) => n.props?.['data-testid'] === 'preset-check-body')[0], undefined)
})

test('预设检查：首次打开接口即失败时展示错误态，不报未捕获异常', async () => {
  const runtime = await mountObserve(async () => ({ ok: false, status: 404, json: async () => ({ ok: false, error: { code: 'not-found', message: '找不到指定会话' } }) }))
  await chooseObservedSession(runtime, SUMMARY.sessionId)
  presetButton(runtime.mini.tree).props.onClick(fakeEvent())
  await settle(runtime, 8)
  const body = findAll(runtime.mini.tree, (n) => n.props?.['data-testid'] === 'preset-check-body')[0]
  assert.ok(body)
  assert.match(textOf(body), /预设检查读取失败/)
  assert.match(textOf(body), /找不到指定会话/)
})
