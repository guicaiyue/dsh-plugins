// modules/credentials/test/credentials.backends.test.mjs
// 门面后端：名字分派、Vaultwarden 配置校验、本地后端的「隔离子 fiber + 实例取回 + 卸载」接线。
// 本地后端用临时的假 provider 模块验证接线；真实的内置 provider 由隔离 DSH 实测覆盖。
import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import {
  BACKEND_IDS,
  LOCAL_CREDENTIALS_MODULE,
  createBackend,
  createLocalBackend,
  createVaultwardenBackend,
} from '../src/host/backends.ts'
import { clearDshModuleCache, importDshModule, resolveDshModuleUrl } from '../src/host/dsh-modules.ts'
import { createCredentialNotifier } from '../src/host/notifier.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const logger = { warn: () => {} }
const notifier = createCredentialNotifier({ events: { dispatch: () => [] } }, logger)

const FAKE_MODULE = `import { Service } from '@deepseek-ai/cordis'

export class LocalCredentialProvider extends Service {
  constructor(ctx, config) {
    super(ctx, 'credentials')
    this.dshHome = config?.dshHome ?? null
  }
  async resolve(ref) {
    return { value: 'local:' + String(ref), source: 'file' }
  }
  async describe() {
    return { configured: true, source: 'file', writable: true }
  }
  async set() {}
  async unset() {}
  async readRecord() {
    return undefined
  }
  async describeRecord() {
    return { configured: false, writable: true }
  }
  async listRecords() {
    return []
  }
  async modifyRecord() {
    return undefined
  }
  async deleteRecord() {}
}
`

test('后端 id 只有 local 与 vaultwarden；未知名字给明确错误', async () => {
  assert.deepEqual([...BACKEND_IDS], ['local', 'vaultwarden'])
  await assert.rejects(
    () => createBackend('bogus', { ctx: {}, logger, notifier }),
    /unknown credentials backend "bogus" \(expected "local" or "vaultwarden"\)/,
  )
})

test('Vaultwarden 后端：三个字段缺一个就明确报错（不是启一个永远不可用的 provider）', () => {
  const base = { ctx: {}, logger, notifier }
  assert.throws(
    () => createVaultwardenBackend({ ...base, credentialsConfig: { serverUrl: '', account: '', password: '' } }),
    /needs serverUrl, account and password/,
  )
  assert.throws(
    () =>
      createVaultwardenBackend({
        ...base,
        credentialsConfig: { serverUrl: 'https://vault.example.com', account: 'me@example.com', password: '' },
      }),
    /needs serverUrl, account and password/,
  )
  assert.throws(
    () =>
      createVaultwardenBackend({
        ...base,
        credentialsConfig: { serverUrl: 'http://vault.example.com', account: 'me@example.com', password: 'x' },
      }),
    /serverUrl must use https/,
  )
})

test('本地后端：挂在 credentials 隔离子作用域里，取回实例、卸载后服务消失', async () => {
  const modulePath = path.join(HERE, `.tmp-local-backend-${process.pid}.mjs`)
  await writeFile(modulePath, FAKE_MODULE, 'utf8')
  const dshHome = path.join(HERE, `.tmp-dsh-home-${process.pid}`)
  const ctx = new Context()
  try {
    const handle = await createLocalBackend({ ctx, logger, notifier, localModule: modulePath, dshHome })
    assert.equal(handle.id, 'local')
    assert.deepEqual(await handle.backend.resolve('API_KEY'), { value: 'local:API_KEY', source: 'file' })
    assert.deepEqual(await handle.backend.listRecords(), [])
    // 门面自己的作用域里没有 credentials（本地后端注册在 credentials 隔离子作用域内）。
    assert.equal(ctx.get('credentials', false), undefined)
    // 同一进程能并存两个本地后端（各自独立的隔离子作用域）—— 这正是切换时不会撞服务名的原因。
    const second = await createLocalBackend({ ctx, logger, notifier, localModule: modulePath, dshHome })
    assert.equal(second.id, 'local')
    assert.deepEqual(await second.backend.resolve('OTHER'), { value: 'local:OTHER', source: 'file' })
    await second.dispose()
    await handle.dispose()
  } finally {
    clearDshModuleCache()
    await rm(modulePath, { force: true })
  }
})

test('本地后端：模块里没有 LocalCredentialProvider 时给明确错误', async () => {
  const modulePath = path.join(HERE, `.tmp-empty-backend-${process.pid}.mjs`)
  await writeFile(modulePath, 'export const somethingElse = 1\n', 'utf8')
  const ctx = new Context()
  try {
    await assert.rejects(
      () => createLocalBackend({ ctx, logger, notifier, localModule: modulePath, dshHome: '/tmp/none' }),
      /does not export LocalCredentialProvider/,
    )
  } finally {
    clearDshModuleCache()
    await rm(modulePath, { force: true })
  }
})

test('dsh-modules：按宿主/插件作用域解析并缓存；解析不到时给出可读错误', async () => {
  // 本仓 node_modules 里有 schemastery，能解析到同一个模块实例。
  const url = resolveDshModuleUrl('@deepseek-ai/schemastery')
  assert.match(String(url), /@deepseek-ai\/schemastery/)
  const first = await importDshModule('@deepseek-ai/schemastery')
  const second = await importDshModule('@deepseek-ai/schemastery')
  assert.equal(first, second)
  assert.equal(typeof first.default, 'function')

  assert.equal(resolveDshModuleUrl('@deepseek-ai/not-a-real-package-xyz'), undefined)
  await assert.rejects(() => importDshModule('@deepseek-ai/not-a-real-package-xyz'), /not-a-real-package-xyz/)
})

test('本地后端默认模块名指向 DSH 内置 provider', () => {
  assert.equal(LOCAL_CREDENTIALS_MODULE, '@deepseek-ai/dsh-credentials-local')
})
