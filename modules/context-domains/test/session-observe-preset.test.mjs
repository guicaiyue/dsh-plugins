// Preset 预设检查：纯折叠、宿主交叉核对与 GET /observe/preset 路由测试（不起 DSH、不读写真实 ~/.dsh）。

import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { foldPresetEvents } from '../src/host/observe/fold-preset.ts'
import { readObservePresetCheck } from '../src/host/observe/preset-check.ts'
import { createObserveHandlers } from '../src/host/http/observe.ts'
import { createAgentStore } from '../src/host/agents/store.ts'
import { AGENT_COMPILER_VERSION } from '../src/host/agents/compiler.ts'
import { newAgentDefinition } from '../src/shared/agents/types.ts'
import { agentsFile } from '../src/host/paths.ts'
import { callRoute, makeHome, makeRoute } from './_http-harness.mjs'

const OWNER = { principal: { kind: 'owner' } }
const sel = (agentPreset, time, seq) => ({ type: 'agent-preset/selected', time, seq, data: { agentPreset } })
const turnStart = (time, seq) => ({ type: 'turn/start', time, seq, data: { turn: 1 } })

async function seedCustomAgent(presetName = '我的 Alpha 预设', version = 2) {
  const file = agentsFile()
  mkdirSync(dirname(file), { recursive: true })
  const definition = { ...newAgentDefinition(), id: 'alpha', name: presetName, persona: { prefix: '你是 Alpha 预设助手', suffix: '' } }
  const current = {
    version,
    presetId: 'hc-alpha',
    definition,
    dependencies: [],
    digest: 'a'.repeat(64),
    createdAt: new Date(1000).toISOString(),
    source: 'human',
    compilerVersion: AGENT_COMPILER_VERSION,
    hostVersion: '0.4.0',
    compaction: true,
    inheritedTools: [],
  }
  await createAgentStore(file).mutate('default', (profile) => {
    profile.entries.push({
      id: 'alpha', revision: version, definition, activeVersion: version, current,
      source: 'human', updatedAt: current.createdAt,
    })
  })
}

test('foldPresetEvents：header.agentPreset 为初始冻结值，selection 事件推进当前值，首轮后事件单独标记', () => {
  const events = [
    sel('hc-a0', 5, 0),
    sel('hc-b', 10, 1),
    turnStart(20, 2),
    sel('hc-c', 30, 3),
  ]
  const folded = foldPresetEvents(events, { agentPreset: 'standard' }, 0)
  assert.equal(folded.initialPreset, 'standard')
  assert.equal(folded.initialSource, 'header')
  assert.equal(folded.currentPreset, 'hc-c')
  assert.equal(folded.currentSource, 'selection-event')
  assert.equal(folded.started, true)
  assert.equal(folded.selectionTotal, 3)
  assert.equal(folded.postTurnSelectionCount, 1)
  assert.deepEqual(folded.selections.map((s) => s.beforeFirstTurn), [true, true, false])
  assert.deepEqual(folded.selections.map((s) => s.agentPreset), ['hc-a0', 'hc-b', 'hc-c'])
})

test('foldPresetEvents：无 header.agentPreset 时回退首条事件；继承前缀的父会话事件不算本会话切换也不触发首轮锁定', () => {
  const events = [
    sel('hc-parent', 1, 0),
    turnStart(2, 1),
    sel('hc-child-first', 10, 2),
    sel('hc-child-now', 12, 3),
    turnStart(20, 4),
  ]
  const folded = foldPresetEvents(events, {}, 2)
  assert.equal(folded.initialPreset, 'hc-child-first')
  assert.equal(folded.initialSource, 'selection-event')
  assert.equal(folded.currentPreset, 'hc-child-now')
  assert.equal(folded.started, true)
  assert.equal(folded.selectionTotal, 2)
  assert.equal(folded.postTurnSelectionCount, 0)
  assert.equal(folded.inheritedSelectionCount, 1)

  const blank = foldPresetEvents([], {}, 0)
  assert.equal(blank.initialSource, 'unrecorded')
  assert.equal(blank.currentSource, 'unrecorded')
  assert.equal(blank.started, false)
})

function presetCtx({ events, header = { id: 's1', agentPreset: 'standard' }, inheritedEventCount = 0, presets, agent } = {}) {
  const services = {
    sessionQuery: {
      readSession: async (id) => {
        if (id === 'missing') {
          const err = new Error(`session "${id}" not found`)
          err.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
          throw err
        }
        return { session: { id, ...header }, events, inheritedEventCount }
      },
    },
    ...(presets !== undefined ? { agentPresets: presets } : {}),
    ...(agent !== undefined ? { agents: { get: (id) => (id === 's1' ? agent : undefined) } } : {}),
  }
  return { get: (name) => services[name] }
}

test('readObservePresetCheck：交叉核对宿主注册、实时挂载与自定义 Preset 稳定/别名 ID', async () => {
  const home = makeHome('cdx-preset-check-')
  try {
    await seedCustomAgent()
    const events = [sel('hc-alpha', 100, 1), turnStart(200, 2)]
    const ctx = presetCtx({
      events,
      header: { id: 's1', agentPreset: 'standard' },
      presets: {
        resolve: async () => ({ id: 'standard' }),
        list: async () => [{ id: 'standard', name: '标准模式' }], // hc-alpha 未在宿主注册
        compositionInventory: async () => [
          { id: 'standard', name: '标准模式', isDefault: true, rows: [{ enabled: true }, { enabled: false }] },
        ],
        presetForSession: () => 'hc-alpha',
      },
      agent: { id: 's1', ctx: {}, session: {} },
    })
    const { found, value } = await readObservePresetCheck(ctx, 's1')
    assert.equal(found, true)
    assert.equal(value.initialPreset, 'standard')
    assert.equal(value.currentPreset, 'hc-alpha')
    assert.equal(value.changed, true)
    assert.equal(value.livePreset, 'hc-alpha')
    assert.equal(value.liveSource, 'presetForSession')
    assert.equal(value.started, true)
    assert.equal(value.selectable, false)
    assert.equal(value.globalDefaultPreset, 'standard')

    const initial = value.targets.find((t) => t.id === 'standard')
    assert.deepEqual(initial.roles, ['initial'])
    assert.equal(initial.registered, true)
    assert.deepEqual(initial.composition, { rowCount: 2, enabledCount: 1, disabledCount: 1 })

    const current = value.targets.find((t) => t.id === 'hc-alpha')
    assert.deepEqual(current.roles, ['current'])
    assert.equal(current.registered, false)
    assert.equal(current.custom.inStore, true)
    assert.equal(current.custom.name, '我的 Alpha 预设')
    assert.equal(current.custom.version, 2)
    assert.ok(value.findings.some((f) => f.tone === 'danger' && f.text.includes('hc-alpha') && f.text.includes('agent-preset/not-found')))
    assert.equal(value.complete, true)

    // 旧版本别名 hc-alpha-v2 能映射到稳定 hc-alpha 并在目标上给出稳定 custom.presetId。
    const aliasValue = (await readObservePresetCheck(presetCtx({
      events: [], header: { id: 's1', agentPreset: 'hc-alpha-v2' },
      presets: { resolve: async () => ({ id: 'standard' }), list: async () => [{ id: 'hc-alpha' }] },
    }), 's1')).value
    const aliasTarget = aliasValue.targets.find((t) => t.id === 'hc-alpha-v2')
    assert.equal(aliasTarget.custom.inStore, true)
    assert.equal(aliasTarget.custom.presetId, 'hc-alpha')
    assert.ok(aliasValue.findings.some((f) => f.text.includes('稳定注册 hc-alpha')))
  } finally {
    home.restore()
  }
})

test('readObservePresetCheck：自定义已删告警、agentPresets 缺失降级、事件不可读时只按会话头并标 complete=false', async () => {
  const home = makeHome('cdx-preset-degraded-')
  try {
    const deleted = await readObservePresetCheck(presetCtx({
      events: [], header: { id: 's1', agentPreset: 'hc-gone' },
    }), 's1')
    assert.equal(deleted.value.targets[0].registered, null)
    assert.equal(deleted.value.targets[0].custom.inStore, false)
    assert.equal(deleted.value.agentPresetsAvailable, false)
    assert.equal(deleted.value.complete, false)
    assert.ok(deleted.value.reasons.some((r) => r.includes('agentPresets')))

    const broken = await readObservePresetCheck(presetCtx({
      events: [], header: { id: 's1', agentPreset: 'standard' },
      presets: {
        resolve: async () => { throw Object.assign(new Error('no default'), { code: 'agent-preset/no-default' }) },
        list: async () => [{ id: 'standard', name: '标准模式', broken: 'plugin load failed' }],
      },
    }), 's1')
    assert.equal(broken.value.globalDefaultStatus, 'not-configured')
    assert.ok(broken.value.findings.some((f) => f.tone === 'danger' && f.text.includes('装配失败')))

    // readSession 抛错 + 无运行中 agent + listSessions 有头 → header-only 降级。
    const ctx = {
      get(name) {
        if (name === 'sessionQuery') {
          return {
            readSession: async () => { throw new Error('corrupt zstd') },
            listSessions: async () => [{ header: { id: 'cold-1', agentPreset: 'minimal' } }],
          }
        }
        if (name === 'agentPresets') return { resolve: async () => ({ id: 'standard' }), list: async () => [{ id: 'minimal' }] }
        return undefined
      },
    }
    const degraded = await readObservePresetCheck(ctx, 'cold-1')
    assert.equal(degraded.found, true)
    assert.equal(degraded.value.readSource, 'listSessions.header-only')
    assert.equal(degraded.value.headerPreset, 'minimal')
    assert.equal(degraded.value.complete, false)
    assert.ok(degraded.value.reasons.some((r) => r.includes('仅拿到会话头')))
  } finally {
    home.restore()
  }
})

test('GET /observe/preset 路由：所有者 200、非所有者 403、非法 sessionId 400、找不到 404、handler 内自验 owner', async () => {
  const home = makeHome('cdx-preset-route-')
  try {
    const route = makeRoute({
      services: {
        sessionQuery: {
          readSession: async (id) => {
            if (id === 'missing') {
              const err = new Error('session not found')
              err.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
              throw err
            }
            return { session: { id, agentPreset: 'standard' }, inheritedEventCount: 0, events: [sel('hc-1', 10, 1)] }
          },
        },
        agentPresets: { resolve: async () => ({ id: 'standard' }), list: async () => [{ id: 'standard' }] },
      },
    })
    const base = '/context-domains/api/observe/preset'
    const okRes = await callRoute(route, { method: 'GET', url: `${base}?sessionId=s-route`, peer: OWNER })
    assert.equal(okRes.status, 200)
    assert.equal(okRes.payload.ok, true)
    assert.equal(okRes.payload.value.sessionId, 's-route')
    assert.equal(okRes.payload.value.initialPreset, 'standard')
    assert.equal(okRes.payload.value.currentPreset, 'hc-1')
    assert.equal(okRes.payload.value.changed, true)

    const anon = await callRoute(route, { method: 'GET', url: `${base}?sessionId=s-route`, peer: { principal: { kind: 'share-viewer' } } })
    assert.equal(anon.status, 403)
    assert.equal(anon.payload.error.code, 'agent-owner-required')

    for (const bad of ['', 'a/b', 'a'.repeat(161), 'a b']) {
      const res = await callRoute(route, { method: 'GET', url: `${base}?sessionId=${encodeURIComponent(bad)}`, peer: OWNER })
      assert.equal(res.status, 400, bad)
    }
    assert.equal((await callRoute(route, { method: 'GET', url: base, peer: OWNER })).status, 400)
    assert.equal((await callRoute(route, { method: 'GET', url: `${base}?sessionId=missing`, peer: OWNER })).status, 404)

    const handlers = createObserveHandlers({ get: () => undefined })
    const res = { headersSent: false, statusCode: 0, writeHead(s) { this.statusCode = s; this.headersSent = true }, end() {} }
    await handlers['GET /observe/preset']({ method: 'GET' }, res, new URL('http://x/context-domains/api/observe/preset?sessionId=abc'), {}, { id: 'not-owner' })
    assert.equal(res.statusCode, 403)
  } finally {
    home.restore()
  }
})

test('readObservePresetCheck：模块内部组合（internal 所有权）显示内部挂载说明，不报未注册 danger', async (t) => {
  const { recordPresetOwner } = await import('@dsh-harness/kernel/host')
  const rootKey = Symbol.for('cordis.root')
  const cordisRoot = {}
  const stop = recordPresetOwner({ [rootKey]: cordisRoot }, 'archify-projects', 'dsh-harness/archify', {
    internal: true,
    name: 'Archify 图谱',
  })
  t.after(stop)
  const base = presetCtx({
    events: [],
    header: { id: 's1', agentPreset: 'archify-projects' },
    presets: {
      resolve: async () => ({ id: 'standard' }),
      list: async () => [{ id: 'standard', name: '标准模式' }],
      composedPreset: () => undefined,
      presetForSession: () => 'archify-projects',
    },
  })
  const ctx = { [rootKey]: cordisRoot, get: base.get }
  const { value } = await readObservePresetCheck(ctx, 's1')
  assert.equal(value.targets[0].registered, false)
  assert.equal(value.targets[0].name, 'Archify 图谱')
  assert.ok(!value.findings.some((f) => f.tone === 'danger' || f.tone === 'warn'), JSON.stringify(value.findings))
  assert.ok(value.findings.some((f) => f.tone === 'info' && f.text.includes('内部执行组合')))
  assert.ok(!value.findings.some((f) => f.text.includes('在宿主中注册正常')))
})
