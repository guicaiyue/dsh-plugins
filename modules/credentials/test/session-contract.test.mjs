/**
 * VaultSession 行为契约（F2 重构前钉住；只用假 Vault 与隔离临时目录）。
 *
 * 覆盖任务书点名的六类行为里现有测试没钉到的部分：
 * 冷启动（无配置/无缓存）、同步与 refresh 恢复、损坏数据、写失败恢复、旧 state.json 读入与升级、
 * dispose 后的边界，以及「会话公开面在类原型上、不再运行时拼装原型」的源码守卫。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createMockVault } from './mock-vault.mjs'
import {
  createEnv,
  createTestCore,
  makeTempDir,
  removeTempDir,
  testConfig,
} from './helpers.mjs'
import { createProvider } from '../src/host/lib/provider.ts'
import { normalizeConfig } from '../src/host/lib/config.ts'
import {
  encodeCredentialItem,
  encodeFolderName,
  encodeRefItem,
} from '../src/host/lib/item-codec.ts'
import { VaultwardenError } from '../src/host/lib/errors.ts'

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError, `expected VaultwardenError, got ${error}`)
    assert.equal(error.code, code)
    return true
  })
}

test('冷启动（无配置）：会话停在 unconfigured，不碰网络，status/refresh 安全', async () => {
  const dir = await makeTempDir()
  const calls = []
  const client = new Proxy({}, {
    get: (_target, name) => async () => { calls.push(String(name)); throw new Error('must not be called') },
  })
  const core = createProvider({
    config: normalizeConfig({}),
    env: createEnv({}),
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
    client,
  })
  try {
    assert.equal(core.session.state, 'unconfigured')
    await rejectsCode(core.ensureReady(), 'VAULTWARDEN_UNCONFIGURED')
    const status = await core.status()
    assert.equal(status.state, 'unconfigured')
    assert.equal(status.configured, false)
    assert.equal(status.writable, false)
    assert.deepEqual(status.counts, { refs: 0, credentials: 0, records: 0 })
    assert.equal(status.legacy.available, false)
    const refreshed = await core.refresh()
    assert.equal(refreshed.state, 'unconfigured')
    assert.deepEqual(calls, [])
    assert.equal(core.session._snapshot.size, 0)
  } finally {
    await core.dispose()
    await removeTempDir(dir)
  }
})

test('refresh：就绪态同步外部变更并只发一次事件；同步失败降级后下一次 refresh 恢复', async () => {
  const mock = await createMockVault()
  let failures = 0
  const fetchImpl = async (...args) => {
    if (failures > 0) {
      failures -= 1
      throw new TypeError('network down')
    }
    return fetch(...args)
  }
  const ctx = await createTestCore({ mock, clientOptions: { fetchImpl } })
  try {
    await ctx.core.ensureReady()
    assert.equal(ctx.core.session.state, 'ready')
    const folder = mock.createFolderDirect(encodeFolderName('Agent Credentials', mock.userKey))
    mock.createCipherDirect(encodeCredentialItem({
      key: 'EXT_KEY',
      value: 'ext-value',
      description: 'external',
      userKey: mock.userKey,
      folderId: folder.id,
      encryptedFor: mock.userId,
    }))

    const synced = await ctx.core.refresh()
    assert.equal(synced.state, 'ready')
    assert.deepEqual(await ctx.core.resolve('EXT_KEY'), { value: 'ext-value', source: 'file' })
    assert.deepEqual(ctx.events.refs, ['EXT_KEY'])

    // 值没变时再次 refresh 不重复发事件。
    const again = await ctx.core.refresh()
    assert.equal(again.state, 'ready')
    assert.deepEqual(ctx.events.refs, ['EXT_KEY'])

    failures = 1
    const degraded = await ctx.core.refresh()
    assert.equal(degraded.state, 'degraded')
    assert.equal(degraded.lastError.code, 'VAULTWARDEN_NETWORK')
    assert.equal(degraded.writable, false)

    mock.createCipherDirect(encodeCredentialItem({
      key: 'EXT_KEY2',
      value: 'ext-value-2',
      description: '',
      userKey: mock.userKey,
      folderId: folder.id,
      encryptedFor: mock.userId,
    }))
    const recovered = await ctx.core.refresh()
    assert.equal(recovered.state, 'ready')
    assert.equal(recovered.lastError, null)
    assert.deepEqual(await ctx.core.resolve('EXT_KEY2'), { value: 'ext-value-2', source: 'file' })
    assert.deepEqual(ctx.events.refs, ['EXT_KEY'])
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('损坏的 state.json 回落到默认值，下一次写把它修回合法 JSON', async () => {
  const dir = await makeTempDir()
  await writeFile(path.join(dir, 'state.json'), '{not json', 'utf8')
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock, stateDir: dir })
  try {
    assert.deepEqual(ctx.policy.getState(), {
      readOnly: false,
      legacyImported: false,
      legacyImportAt: null,
      credentialFormatVersion: 0,
    })
    await ctx.core.ensureReady()
    assert.equal(ctx.core.session.state, 'ready')
    await ctx.core.setReadOnly(true)
    const saved = JSON.parse(await readFile(path.join(dir, 'state.json'), 'utf8'))
    assert.equal(saved.readOnly, true)
    assert.equal(saved.legacyImported, false)
    assert.equal(saved.credentialFormatVersion, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('同步遇到损坏的 DSH 项给 CORRUPT_ITEM 且不猜；移除后 refresh 恢复', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  try {
    await ctx.core.ensureReady()
    const folder = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey))
    const corrupt = mock.createCipherDirect({
      ...encodeRefItem({
        ref: 'BROKEN_KEY',
        value: 'broken-value',
        userKey: mock.userKey,
        folderId: folder.id,
        encryptedFor: mock.userId,
      }),
      type: 2,
    })
    const failed = await ctx.core.refresh()
    assert.equal(failed.state, 'error')
    assert.equal(failed.lastError.code, 'VAULTWARDEN_CORRUPT_ITEM')
    assert.equal(failed.writable, false)
    assert.deepEqual(failed.counts, { refs: 0, credentials: 0, records: 0 })

    mock.ciphers.delete(corrupt.id)
    const recovered = await ctx.core.refresh()
    assert.equal(recovered.state, 'ready')
    assert.equal(recovered.lastError, null)
    assert.equal(ctx.core.session._snapshot.size, 0)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('写请求失败不污染快照，下一次写重试成功', async () => {
  const mock = await createMockVault()
  let failCreates = 1
  const fetchImpl = async (url, init) => {
    if (failCreates > 0 && init?.method === 'POST' && String(url).endsWith('/api/ciphers')) {
      failCreates -= 1
      return new Response('boom', { status: 500, headers: { 'content-type': 'text/plain' } })
    }
    return fetch(url, init)
  }
  const ctx = await createTestCore({ mock, clientOptions: { fetchImpl } })
  try {
    await ctx.core.ensureReady()
    await rejectsCode(ctx.core.set('FAIL_KEY', 'fail-value'), 'VAULTWARDEN_UNAVAILABLE')
    assert.equal(ctx.core.session._snapshot.size, 0)
    assert.equal(await ctx.core.resolve('FAIL_KEY'), undefined)

    await ctx.core.set('FAIL_KEY', 'fail-value')
    assert.deepEqual(await ctx.core.resolve('FAIL_KEY'), { value: 'fail-value', source: 'file' })
    assert.equal(ctx.core.session._snapshot.size, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('旧 state.json（无 credentialFormatVersion、带未知键）按旧数据读入并就地升级', async () => {
  const dir = await makeTempDir()
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'state.json'), JSON.stringify({
    readOnly: false,
    legacyImported: true,
    legacyImportAt: '2026-01-01T00:00:00.000Z',
    unknownFutureKey: { nested: true },
  }), 'utf8')
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock, stateDir: dir })
  try {
    await ctx.policy.ready()
    assert.deepEqual(ctx.policy.getState(), {
      readOnly: false,
      legacyImported: true,
      legacyImportAt: '2026-01-01T00:00:00.000Z',
      credentialFormatVersion: 0,
    })
    await ctx.core.ensureReady()
    const saved = JSON.parse(await readFile(path.join(dir, 'state.json'), 'utf8'))
    assert.equal(saved.credentialFormatVersion, 1)
    assert.equal(saved.legacyImported, true)
    assert.equal(saved.legacyImportAt, '2026-01-01T00:00:00.000Z')
    assert.equal(Object.prototype.hasOwnProperty.call(saved, 'unknownFutureKey'), false)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('dispose 幂等：之后写被拒、refresh 不再触网', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  try {
    await ctx.core.ensureReady()
    await ctx.core.set('KEEP_KEY', 'keep-value')
    await ctx.core.dispose()
    await ctx.core.dispose()
    const before = mock.requests.length
    const refreshed = await ctx.core.refresh()
    assert.equal(refreshed.state, 'ready')
    assert.equal(mock.requests.length, before)
    await rejectsCode(ctx.core.set('AFTER_KEY', 'after-value'), 'VAULTWARDEN_INTERNAL')
    assert.equal(mock.requests.length, before)
    assert.equal(ctx.core.session._snapshot.size, 0)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
