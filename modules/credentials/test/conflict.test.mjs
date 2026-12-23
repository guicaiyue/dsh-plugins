import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, utimes, unlink, writeFile } from 'node:fs/promises'
import { createMockVault } from './mock-vault.mjs'
import {
  createTestCore,
  makeTempDir,
  removeTempDir,
} from './helpers.mjs'
import { createPolicy } from '../src/host/lib/policy.mjs'
import { encodeRecordItem } from '../src/host/lib/item-codec.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('concurrent writers on one identity are serialized by the in-process queue', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const key = 'queue/serialized'
  try {
    let releaseFirst
    const firstStarted = new Promise(resolve => { releaseFirst = resolve })
    const first = ctx.core.modifyRecord(key, async () => {
      releaseFirst()
      await delay(80)
      return { kind: 'grant', payload: { steps: [1] } }
    })
    await firstStarted
    let observed
    const second = ctx.core.modifyRecord(key, async current => {
      observed = current
      return { kind: 'grant', payload: { steps: [...(current?.payload?.steps ?? []), 2] } }
    })
    await Promise.all([first, second])
    assert.deepEqual(observed, { kind: 'grant', payload: { steps: [1] } })
    assert.deepEqual(await ctx.core.readRecord(key), { kind: 'grant', payload: { steps: [1, 2] } })
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 1)
    assert.equal(ctx.events.records.filter(item => item === key).length, 2)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a mutate longer than 5s holding a live-PID lock is waited on, never preempted', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const policyOptions = { lockWaitMs: 9000, lockPollMs: 25, lockStaleMs: 1000 }
  const a = await createTestCore({ mock, stateDir: dir, policyOptions })
  const b = await createTestCore({ mock, stateDir: dir, policyOptions })
  const key = 'queue/slow-mutate'
  try {
    await a.core.ensureReady()
    await b.core.ensureReady()
    let releaseStarted
    const started = new Promise(resolve => { releaseStarted = resolve })
    const first = a.core.modifyRecord(key, async () => {
      releaseStarted()
      await delay(5200) // >5s and far beyond lockStaleMs; the live lock must still be respected
      return { kind: 'grant', payload: { steps: [1] } }
    })
    await started
    await delay(80)
    let observedBySecond
    const second = b.core.modifyRecord(key, async current => {
      observedBySecond = current
      return { kind: 'grant', payload: { steps: [...(current?.payload?.steps ?? []), 2] } }
    })
    await Promise.all([first, second])
    assert.deepEqual(observedBySecond, { kind: 'grant', payload: { steps: [1] } })
    // Each provider keeps its own snapshot; the second provider saw [1] and committed [1,2].
    assert.deepEqual(await b.core.readRecord(key), { kind: 'grant', payload: { steps: [1, 2] } })
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 1)
  } finally {
    await a.core.dispose()
    await b.core.dispose()
    await removeTempDir(dir)
    await mock.close()
  }
})

test('locks: a dead PID is reclaimed, while a live PID with old mtime is never preempted', async () => {
  const dir = await makeTempDir()
  const policy = createPolicy({ stateDir: dir, lockWaitMs: 80, lockPollMs: 5, lockStaleMs: 20 })
  try {
    await policy.ready()
    await mkdir(policy.lockDir, { recursive: true })
    const old = new Date(0)

    const dead = policy._lockPath('ref:DEAD_WRITER')
    await writeFile(dead, JSON.stringify({ pid: 999999999, at: 0, token: 'dead' }), { mode: 0o600 })
    await utimes(dead, old, old)
    let entered = false
    await policy.withIdentityLock('ref:DEAD_WRITER', async () => { entered = true })
    assert.equal(entered, true)

    const live = policy._lockPath('ref:LIVE_WRITER')
    await writeFile(live, JSON.stringify({ pid: process.pid, at: 0, token: 'someone-else' }), { mode: 0o600 })
    await utimes(live, old, old)
    let acquired = false
    await assert.rejects(
      policy.withIdentityLock('ref:LIVE_WRITER', async () => { acquired = true }),
      error => {
        assert.ok(error instanceof VaultwardenError)
        assert.equal(error.code, 'VAULTWARDEN_LOCK_TIMEOUT')
        return true
      },
    )
    assert.equal(acquired, false)
    await unlink(live)
  } finally {
    await removeTempDir(dir)
  }
})

test('a stale revision returns CONFLICT, re-GETs, reruns mutate, and succeeds', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const key = 'conflict/retry'
  try {
    await ctx.core.modifyRecord(key, () => ({ kind: 'grant', payload: { steps: [] } }))
    mock.setConflictWrites(1)
    let calls = 0
    const result = await ctx.core.modifyRecord(key, current => {
      calls += 1
      return { kind: 'grant', payload: { steps: [...current.payload.steps, calls] } }
    })
    assert.equal(calls, 2)
    // The failed first attempt is not applied; mutate re-runs on the latest committed record.
    assert.deepEqual(result.payload.steps, [2])
    assert.deepEqual(await ctx.core.readRecord(key), { kind: 'grant', payload: { steps: [2] } })
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('conflict retries are bounded and exhausted attempts never overwrite', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const key = 'conflict/exhausted'
  try {
    await ctx.core.modifyRecord(key, () => ({ kind: 'grant', payload: { marker: 'original' } }))
    mock.setConflictWrites(10)
    let calls = 0
    await assert.rejects(
      ctx.core.modifyRecord(key, current => {
        calls += 1
        return { kind: 'grant', payload: { marker: `new-${calls}`, previous: current.payload.marker } }
      }),
      error => {
        assert.ok(error instanceof VaultwardenError)
        assert.equal(error.code, 'VAULTWARDEN_CONFLICT')
        return true
      },
    )
    assert.equal(calls, 4) // initial + three conflict retries
    assert.deepEqual(await ctx.core.readRecord(key), {
      kind: 'grant',
      payload: { marker: 'original' },
    })
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('the write path reconciles the latest revision and lets mutate see external changes', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const key = 'conflict/external-visible'
  try {
    await ctx.core.modifyRecord(key, () => ({ kind: 'grant', payload: { steps: [] } }))
    const live = [...mock.ciphers.values()].find(cipher => !cipher.deletedDate)
    assert.ok(live)
    const externalRecord = { kind: 'grant', payload: { steps: ['external'] } }
    mock.updateCipherDirect(live.id, encodeRecordItem({
      key,
      record: externalRecord,
      userKey: mock.userKey,
      folderId: live.folderId,
      encryptedFor: mock.userId,
    }))
    const result = await ctx.core.modifyRecord(key, current => ({
      kind: 'grant',
      payload: { steps: [...current.payload.steps, 'local'] },
    }))
    assert.deepEqual(result.payload.steps, ['external', 'local'])
    assert.deepEqual(await ctx.core.readRecord(key), {
      kind: 'grant',
      payload: { steps: ['external', 'local'] },
    })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a delayed sync cannot roll back a write committed while it was in flight', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  try {
    await ctx.core.set('RACE_KEY', 'v1')
    assert.deepEqual(events.refs, ['RACE_KEY'])
    const gate = mock.holdNextSync()
    const refresh = ctx.core.refresh()
    await gate.started
    await ctx.core.set('RACE_KEY', 'v2')
    assert.deepEqual(await ctx.core.resolve('RACE_KEY'), { value: 'v2', source: 'file' })
    gate.release()
    await refresh
    assert.deepEqual(await ctx.core.resolve('RACE_KEY'), { value: 'v2', source: 'file' })
    assert.deepEqual(events.refs, ['RACE_KEY', 'RACE_KEY'])
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a delayed sync cannot resurrect an item deleted while it was in flight', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  try {
    await ctx.core.set('RACE_DELETE', 'v1')
    const gate = mock.holdNextSync()
    const refresh = ctx.core.refresh()
    await gate.started
    await ctx.core.unset('RACE_DELETE')
    assert.equal(await ctx.core.resolve('RACE_DELETE'), undefined)
    gate.release()
    await refresh
    assert.equal(await ctx.core.resolve('RACE_DELETE'), undefined)
    assert.deepEqual(events.refs, ['RACE_DELETE', 'RACE_DELETE'])
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 0)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
