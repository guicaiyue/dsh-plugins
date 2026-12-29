import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { isAgentOwner, isAgentSameOrigin, resolveAgentDirectory } from '../src/host/agents/access.ts'
import { catalogCwd } from '../src/host/agents/catalog.ts'

test('Agent 管理只接受宿主认证的 owner Peer', () => {
  assert.equal(isAgentOwner({ principal: { kind: 'owner' } }), true)
  for (const peer of [undefined, null, true, 'owner', {}, { kind: 'owner' }, { principal: { kind: 'share-viewer' } }]) {
    assert.equal(isAgentOwner(peer), false)
  }
})

test('Agent 写请求检查来源，拒绝跨站、同站异源和 null origin', () => {
  const accepted = { host: 'localhost:13299' }
  assert.equal(isAgentSameOrigin({ headers: { ...accepted, origin: 'http://localhost:13299' } }), true)
  assert.equal(isAgentSameOrigin({ headers: accepted }), true)
  assert.equal(isAgentSameOrigin({ headers: { host: '[::1]:13299', origin: 'http://[::1]:13299' } }), true)
  assert.equal(isAgentSameOrigin({
    headers: { host: 'tunnel.invalid', origin: 'https://tunnel.invalid', 'sec-fetch-site': 'same-origin' },
  }), true)
  for (const origin of ['null', 'http://localhost:13300', 'https://localhost:13299', 'http://example.invalid', 'http://localhost:13299/path']) {
    assert.equal(isAgentSameOrigin({ headers: { ...accepted, origin } }), false)
  }
  for (const site of ['cross-site', 'same-site']) {
    assert.equal(isAgentSameOrigin({ headers: { ...accepted, 'sec-fetch-site': site } }), false)
  }
})

test('Agent 启动验证本地目录或宿主工作区，错误中省略输入路径', async t => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'agent-directory-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const fixtureFile = path.join(cwd, 'fixture.txt')
  const link = path.join(cwd, 'linked')
  await writeFile(fixtureFile, '')
  if (process.platform !== 'win32') {
    await symlink(cwd, link, 'dir')
    assert.deepEqual(await resolveAgentDirectory({}, { cwd: link }), { cwd: await realpath(cwd) })
  }
  const ctx = {
    get(name) {
      assert.equal(name, 'workspaceRegistry')
      return {
        get(id) {
          if (id === 'usable') return { status: async () => 'ok' }
          if (id === 'unavailable') return { status: async () => 'missing-dir' }
        },
      }
    },
  }
  assert.deepEqual(await resolveAgentDirectory(ctx, { workspaceId: 'usable' }), { workspaceId: 'usable' })
  await assert.rejects(resolveAgentDirectory(ctx, { workspaceId: 'absent' }), { status: 404 })
  await assert.rejects(resolveAgentDirectory(ctx, { workspaceId: 'unavailable' }), { status: 422 })
  await assert.rejects(resolveAgentDirectory({}, { workspaceId: 'usable' }), { status: 503 })
  await assert.rejects(resolveAgentDirectory(ctx, { cwd, workspaceId: 'usable' }), { status: 400 })
  await assert.rejects(resolveAgentDirectory(ctx, { cwd: 'relative' }), { status: 400 })
  await assert.rejects(resolveAgentDirectory(ctx, { cwd: fixtureFile }), error => error.status === 422 && !error.message.includes(cwd))
})

test('Agent 启动在 0.4 形状工作区上按 environments.mainDirectory 判目录可用', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'agent-workspace-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const fixtureFile = path.join(root, 'fixture.txt')
  await writeFile(fixtureFile, '')
  const registryFor = (directory) => ({
    get(id) {
      return id === 'workspace' ? { defaultEnvironmentId: 'env-1' } : undefined
    },
    environments: {
      mainDirectory(id) {
        assert.equal(id, 'env-1')
        if (directory === 'throw') throw new Error('ENVIRONMENT_UNKNOWN')
        return directory
      },
    },
  })
  const ctxOf = (registry) => ({
    get(name) {
      assert.equal(name, 'workspaceRegistry')
      return registry
    },
  })
  assert.deepEqual(await resolveAgentDirectory(ctxOf(registryFor(root)), { workspaceId: 'workspace' }), { workspaceId: 'workspace' })
  for (const directory of [path.join(root, 'missing'), fixtureFile, 'throw']) {
    await assert.rejects(resolveAgentDirectory(ctxOf(registryFor(directory)), { workspaceId: 'workspace' }),
      { status: 422, code: 'directory-unavailable' })
  }
  await assert.rejects(resolveAgentDirectory(ctxOf(registryFor(root)), { workspaceId: 'absent' }), { status: 404 })
  const legacy = { get: (id) => id === 'workspace' ? { status: async () => 'ok' } : undefined }
  assert.deepEqual(await resolveAgentDirectory(ctxOf(legacy), { workspaceId: 'workspace' }), { workspaceId: 'workspace' })
})

test('catalogCwd 在 0.4 形状工作区取 mainDirectory，旧形状取 path', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'agent-cwd-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctxOf = (registry) => ({
    get(name) {
      assert.equal(name, 'workspaceRegistry')
      return registry
    },
  })
  const legacy = { get: (id) => id === 'workspace' ? { path: root, status: async () => 'ok' } : undefined }
  const modern = {
    get: (id) => id === 'workspace' ? { defaultEnvironmentId: 'env-1' } : undefined,
    environments: { mainDirectory: () => root },
  }
  assert.equal(await catalogCwd(ctxOf(legacy), { workspaceId: 'workspace' }), root)
  assert.equal(await catalogCwd(ctxOf(modern), { workspaceId: 'workspace' }), root)
  assert.equal(await catalogCwd(ctxOf(modern), { workspaceId: 'absent' }), undefined)
  assert.equal(await catalogCwd(ctxOf({ get: () => ({ defaultEnvironmentId: 'env-1' }), environments: { mainDirectory: () => path.join(root, 'missing') } }), { workspaceId: 'workspace' }), undefined)
  assert.equal(await catalogCwd(ctxOf(modern), { cwd: root }), root)
  assert.equal(await catalogCwd(ctxOf(modern), undefined), undefined)
})
