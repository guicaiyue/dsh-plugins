import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contributeChildPreset,
  listChildPresetContributions,
  onChildPresetContributions,
} from '../src/child-presets.ts'

const CORDIS_ROOT = Symbol.for('cordis.root')

void test('child-preset bridge: shares contributions across plugin contexts on same cordis root', () => {
  const root = {}
  const shellCtx = { [CORDIS_ROOT]: root }
  const contextRowCtx = { [CORDIS_ROOT]: root }
  const otherRootCtx = { [CORDIS_ROOT]: {} }

  assert.deepEqual(listChildPresetContributions(contextRowCtx), [])
  let calls = 0
  const off = onChildPresetContributions(contextRowCtx, () => {
    calls += 1
  })

  const retract = contributeChildPreset(shellCtx, {
    id: 'design-system',
    owner: 'dsh-harness/shell',
    definition: { name: '设计系统原型' },
  })
  assert.equal(calls, 1)
  assert.deepEqual(listChildPresetContributions(contextRowCtx).map((item) => [item.id, item.owner]), [
    ['design-system', 'dsh-harness/shell'],
  ])
  assert.deepEqual(listChildPresetContributions(otherRootCtx), [], '不同宿主根互不可见')

  retract()
  retract() // 幂等
  assert.equal(calls, 2)
  assert.deepEqual(listChildPresetContributions(contextRowCtx), [])
  off()
})

void test('child-preset bridge: same id under different owners stays distinct and bad input throws', () => {
  const ctx = { [CORDIS_ROOT]: {} }
  const offA = contributeChildPreset(ctx, { id: 'design-system', owner: 'owner-a', definition: {} })
  const offB = contributeChildPreset(ctx, { id: 'design-system', owner: 'owner-b', definition: {} })
  assert.equal(listChildPresetContributions(ctx).length, 2)
  offA()
  assert.deepEqual(listChildPresetContributions(ctx).map((row) => row.owner), ['owner-b'])
  offB()

  assert.throws(() => contributeChildPreset(ctx, { id: '', owner: 'a', definition: {} }), TypeError)
  assert.throws(() => contributeChildPreset(ctx, { id: 'x', owner: '', definition: {} }), TypeError)
})
