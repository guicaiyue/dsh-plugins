// `modules/credentials/src/host/page-api.ts`（`createPageCore`）的行为测试：
//   - 门面没有可用后端（`pageDelegate()` → null）：状态是 error + `vaultwarden-unavailable`，
//     列表空，写/明文读全部拒绝；
//   - 门面当前是 `local`（默认后端）：页面拿到「未配置 + backend local + 不可写」的空状态，
//     即使 local 后端对象上恰好有同名方法也**不许**转发；写/明文读拒绝；
//   - 门面当前是 `vaultwarden`：10 个页面方法原样转发（参数、返回值、`this` 绑定），
//     `pageDelegate()` 每次现读，所以 volatile 切换后立刻按新后端作答；
//   - `registerStateRoute` 注册 8 条 `/api/credentials-vaultwarden/*` 路由，每条响应都
//     `cache-control: no-store`，并且路由参数按 `http.ts` 的校验规则传给 page core。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPageCore } from '../src/host/page-api.ts'
import { registerStateRoute } from '../src/host/lib/http.ts'

const PAGE_METHODS = [
  'status',
  'refresh',
  'setReadOnly',
  'listCredentials',
  'revealCredential',
  'createCredential',
  'updateCredential',
  'deleteCredential',
  'listPrivateRecords',
  'getPrivateRecord',
]

const ROUTES = [
  '/api/credentials-vaultwarden/state',
  '/api/credentials-vaultwarden/credentials',
  '/api/credentials-vaultwarden/credentials/reveal',
  '/api/credentials-vaultwarden/credentials/create',
  '/api/credentials-vaultwarden/credentials/update',
  '/api/credentials-vaultwarden/credentials/delete',
  '/api/credentials-vaultwarden/private-records',
  '/api/credentials-vaultwarden/private-records/get',
]

const ROUTE_METHODS = new Map([
  ['/api/credentials-vaultwarden/state', ['GET', 'POST']],
  ['/api/credentials-vaultwarden/credentials', ['GET']],
  ['/api/credentials-vaultwarden/credentials/reveal', ['POST']],
  ['/api/credentials-vaultwarden/credentials/create', ['POST']],
  ['/api/credentials-vaultwarden/credentials/update', ['POST']],
  ['/api/credentials-vaultwarden/credentials/delete', ['POST']],
  ['/api/credentials-vaultwarden/private-records', ['GET']],
  ['/api/credentials-vaultwarden/private-records/get', ['POST']],
])

/** 断言一个页面方法以 503 级失败拒绝（`http.ts` 会把它映射成 vaultwarden-unavailable）。 */
async function assertRejectsNeedsVaultwarden(name, invoke) {
  await assert.rejects(invoke, (error) => {
    assert.ok(error !== undefined && error !== null, `${name}: rejects with an error value`)
    assert.ok(error instanceof Error, `${name}: rejects with an Error`)
    assert.match(error.message, /vaultwarden/i, `${name}: message names the vaultwarden backend`)
    assert.match(error.message, new RegExp(name), `${name}: message names the method`)
    return true
  })
}

test('page core: no backend is an explicit error state; lists are empty and writes/plaintext reads are rejected', async () => {
  const core = createPageCore({ facade: { pageDelegate: () => null } })

  const status = await core.status()
  assert.equal(status.state, 'error')
  assert.equal(status.backend, null)
  assert.equal(status.configured, false)
  assert.equal(status.writable, false)
  assert.equal(status.readOnly, false)
  assert.equal(status.lastError.code, 'vaultwarden-unavailable')
  assert.equal(typeof status.lastError.message, 'string')
  assert.deepEqual(status.counts, { refs: 0, credentials: 0, records: 0 })
  assert.deepEqual(status.legacy, { available: false, imported: false, importedAt: null })

  // 状态动作（refresh / setReadOnly）同样落到这个 error 状态，而不是假装成功。
  assert.deepEqual(await core.refresh(), status)
  assert.deepEqual(await core.setReadOnly(true), status)

  // 列表是空数组（不是异常），页面据此按「后端不可用」展示而不是崩溃。
  assert.deepEqual(await core.listCredentials(), [])
  assert.deepEqual(await core.listPrivateRecords(), [])

  await assertRejectsNeedsVaultwarden('revealCredential', () => core.revealCredential('API_TOKEN'))
  await assertRejectsNeedsVaultwarden('createCredential', () => core.createCredential({ key: 'API_TOKEN', value: 'v', description: '' }))
  await assertRejectsNeedsVaultwarden('updateCredential', () => core.updateCredential({ key: 'API_TOKEN', description: 'd' }))
  await assertRejectsNeedsVaultwarden('deleteCredential', () => core.deleteCredential('API_TOKEN'))
  await assertRejectsNeedsVaultwarden('getPrivateRecord', () => core.getPrivateRecord('plugin/record'))
})

test('page core: the default local backend is an unconfigured page state and never forwards, even with same-named methods', async () => {
  const localCalls = []
  const localBackend = {}
  for (const name of PAGE_METHODS) {
    localBackend[name] = (...args) => {
      localCalls.push({ name, args })
      return { sentinel: `local.${name}` }
    }
  }
  const core = createPageCore({ facade: { pageDelegate: () => ({ id: 'local', backend: localBackend }) } })

  const status = await core.status()
  assert.equal(status.state, 'unconfigured')
  assert.equal(status.backend, 'local')
  assert.equal(status.configured, false)
  assert.equal(status.writable, false)
  assert.equal(status.readOnly, false)
  assert.equal(status.lastError, null)
  assert.equal(status.serverUrl, '')
  assert.equal(status.account, '')
  assert.equal(status.lastSyncAt, null)
  assert.deepEqual(status.counts, { refs: 0, credentials: 0, records: 0 })
  assert.deepEqual(status.legacy, { available: false, imported: false, importedAt: null })

  // 默认关时列表为空；refresh / setReadOnly 也只是回这个「未启用」状态。
  assert.deepEqual(await core.listCredentials(), [])
  assert.deepEqual(await core.listPrivateRecords(), [])
  assert.deepEqual(await core.refresh(), status)
  assert.deepEqual(await core.setReadOnly(true), status)

  await assertRejectsNeedsVaultwarden('revealCredential', () => core.revealCredential('API_TOKEN'))
  await assertRejectsNeedsVaultwarden('createCredential', () => core.createCredential({ key: 'API_TOKEN', value: 'v', description: '' }))
  await assertRejectsNeedsVaultwarden('updateCredential', () => core.updateCredential({ key: 'API_TOKEN', description: 'd' }))
  await assertRejectsNeedsVaultwarden('deleteCredential', () => core.deleteCredential('API_TOKEN'))
  await assertRejectsNeedsVaultwarden('getPrivateRecord', () => core.getPrivateRecord('plugin/record'))

  assert.deepEqual(localCalls, [], 'local backend page methods must never be forwarded')
})

test('page core: the vaultwarden backend is forwarded with arguments, return values and this binding; pageDelegate is read per call', async () => {
  const localCalls = []
  const localBackend = {}
  for (const name of PAGE_METHODS) {
    localBackend[name] = (...args) => {
      localCalls.push({ name, args })
      throw new Error(`local backend must not be called: ${name}`)
    }
  }

  // 真实 Vaultwarden 后端（session.status()）的 shape —— 注意：**没有** `backend` 字段（L2）。
  const vwStatus = { state: 'ready', configured: true, writable: true, readOnly: false, lastError: null }
  assert.equal('backend' in vwStatus, false, '真实 vaultwarden status() 不带 backend；page core 负责补')
  const record = []
  const makeVaultwardenBackend = (tag) => {
    const backend = {
      status() { record.push({ tag, name: 'status', args: [], self: this }); return vwStatus },
      refresh() { record.push({ tag, name: 'refresh', args: [], self: this }); return { state: 'ready', tag } },
      setReadOnly(value) { record.push({ tag, name: 'setReadOnly', args: [value], self: this }); return { readOnly: value, tag } },
      listCredentials() { record.push({ tag, name: 'listCredentials', args: [], self: this }); return [{ key: `API_TOKEN_${tag}` }] },
      revealCredential(key) { record.push({ tag, name: 'revealCredential', args: [key], self: this }); return { key, value: 'SECRET-SENTINEL' } },
      createCredential(input) { record.push({ tag, name: 'createCredential', args: [input], self: this }); return { created: input, tag } },
      updateCredential(input) { record.push({ tag, name: 'updateCredential', args: [input], self: this }); return { updated: input, tag } },
      deleteCredential(key) { record.push({ tag, name: 'deleteCredential', args: [key], self: this }); return { deleted: true, tag } },
      listPrivateRecords() { record.push({ tag, name: 'listPrivateRecords', args: [], self: this }); return [{ key: `plugin/record-${tag}` }] },
      getPrivateRecord(key) { record.push({ tag, name: 'getPrivateRecord', args: [key], self: this }); return { key, summary: { hasKey: true, hasEnv: false, envNames: [] }, tag } },
    }
    return backend
  }
  const vw = makeVaultwardenBackend('a')
  const vw2 = makeVaultwardenBackend('b')

  // 可变门面：模拟 volatile 配置切换（先 local，再切到 vaultwarden，之后再切）。
  let active = { id: 'local', backend: localBackend }
  const core = createPageCore({ facade: { pageDelegate: () => active } })

  // 切换前：local（默认后端）——页面拿到 unconfigured/local，不转发。
  const before = await core.status()
  assert.equal(before.state, 'unconfigured')
  assert.equal(before.backend, 'local')
  assert.deepEqual(await core.listCredentials(), [])
  assert.deepEqual(localCalls, [])

  // 切到 vaultwarden：同一个 page core 立刻按新后端作答。
  active = { id: 'vaultwarden', backend: vw }

  // 状态类方法：page core 在转发的返回值上补 `backend: 'vaultwarden'`（L2 修正）。
  assert.deepEqual(await core.status(), { ...vwStatus, backend: 'vaultwarden' })
  assert.deepEqual(await core.refresh(), { state: 'ready', tag: 'a', backend: 'vaultwarden' })
  assert.deepEqual(await core.setReadOnly(false), { readOnly: false, tag: 'a', backend: 'vaultwarden' })
  assert.deepEqual(await core.listCredentials(), [{ key: 'API_TOKEN_a' }])
  assert.deepEqual(await core.revealCredential('API_TOKEN'), { key: 'API_TOKEN', value: 'SECRET-SENTINEL' })
  const createInput = { key: 'NEW_KEY', value: 'v', description: 'd' }
  assert.deepEqual(await core.createCredential(createInput), { created: createInput, tag: 'a' })
  const updateInput = { key: 'API_TOKEN', description: 'd2' }
  assert.deepEqual(await core.updateCredential(updateInput), { updated: updateInput, tag: 'a' })
  assert.deepEqual(await core.deleteCredential('API_TOKEN'), { deleted: true, tag: 'a' })
  assert.deepEqual(await core.listPrivateRecords(), [{ key: 'plugin/record-a' }])
  assert.deepEqual(await core.getPrivateRecord('plugin/record'), {
    key: 'plugin/record',
    summary: { hasKey: true, hasEnv: false, envNames: [] },
    tag: 'a',
  })

  // 参数原样传到后端，且后端方法以自己为 this（delegate 绑定了方法）。
  const expected = [
    ['status', []],
    ['refresh', []],
    ['setReadOnly', [false]],
    ['listCredentials', []],
    ['revealCredential', ['API_TOKEN']],
    ['createCredential', [createInput]],
    ['updateCredential', [updateInput]],
    ['deleteCredential', ['API_TOKEN']],
    ['listPrivateRecords', []],
    ['getPrivateRecord', ['plugin/record']],
  ]
  assert.deepEqual(record.map((entry) => [entry.name, entry.args]), expected)
  for (const entry of record) {
    assert.equal(entry.tag, 'a')
    assert.equal(entry.self, vw, `${entry.name} is called with the backend as this`)
  }

  // 再切回 local：又开始拒绝转发，且不碰 local 后端的方法。
  active = { id: 'local', backend: localBackend }
  const backToLocal = await core.status()
  assert.equal(backToLocal.state, 'unconfigured')
  assert.equal(backToLocal.backend, 'local')
  assert.deepEqual(await core.listCredentials(), [])
  await assertRejectsNeedsVaultwarden('revealCredential', () => core.revealCredential('API_TOKEN'))
  assert.deepEqual(localCalls, [])

  // 换一个 vaultwarden 后端实例后，转发跟着新实例走（pageDelegate 每次现读）。
  active = { id: 'vaultwarden', backend: vw2 }
  assert.deepEqual(await core.listCredentials(), [{ key: 'API_TOKEN_b' }])
  assert.deepEqual(await core.status(), { ...vwStatus, backend: 'vaultwarden' })
  assert.equal(record.at(-1).tag, 'b')
  assert.equal(record.at(-1).self, vw2)
  assert.equal(record.at(-2).tag, 'b')
  assert.equal(record.at(-2).self, vw2)
  assert.deepEqual(localCalls, [])
})

test('page core: every /state response carries backend (real vaultwarden status has no backend field; local/null keep theirs)', async () => {
  const state = { state: 'ready', configured: true, writable: true, readOnly: false, lastError: null }
  assert.equal('backend' in state, false, 'vaultwarden status() 的真实 shape 没有 backend')
  const vw = {
    status() { return { ...state } },
    refresh() { return { ...state, lastSyncAt: null } },
    setReadOnly(value) { return { ...state, readOnly: value } },
    listCredentials() { return [{ key: 'API_TOKEN' }] },
  }
  const core = createPageCore({ facade: { pageDelegate: () => ({ id: 'vaultwarden', backend: vw }) } })
  assert.deepEqual(await core.status(), { ...state, backend: 'vaultwarden' })
  assert.deepEqual(await core.refresh(), { ...state, lastSyncAt: null, backend: 'vaultwarden' })
  assert.deepEqual(await core.setReadOnly(true), { ...state, readOnly: true, backend: 'vaultwarden' })
  // 非状态方法原样转发，不额外加字段。
  assert.deepEqual(await core.listCredentials(), [{ key: 'API_TOKEN' }])
  // local / 无后端 的 state 也各自带 backend（'local' / null）。
  const localCore = createPageCore({ facade: { pageDelegate: () => ({ id: 'local', backend: {} }) } })
  assert.equal((await localCore.status()).backend, 'local')
  const noneCore = createPageCore({ facade: { pageDelegate: () => null } })
  assert.equal((await noneCore.status()).backend, null)
  assert.equal((await noneCore.refresh()).backend, null)
  assert.equal((await noneCore.setReadOnly(true)).backend, null)
})

test('registerStateRoute registers the 8 frozen routes and every response is cache-control: no-store', async () => {
  const registered = []
  const effects = []
  const scoped = {
    connection: {
      fetch: {
        register(spec) {
          registered.push(spec)
          return () => {}
        },
      },
    },
    effect(fn, label) {
      effects.push(label)
      return fn()
    },
  }
  const ctx = {
    inject(services, callback) {
      assert.deepEqual([...services], ['connection'])
      return callback(scoped)
    },
    effect(fn, label) {
      effects.push(label)
      return fn()
    },
  }
  const logger = { warn() {} }
  const core = createRouteCore()
  registerStateRoute(ctx, core, logger)

  assert.equal(registered.length, 8, '8 routes registered')
  assert.deepEqual(registered.map((spec) => spec.path).sort(), [...ROUTES].sort())
  assert.equal(effects.length, 8, 'one effect per route')
  for (const label of effects) {
    assert.match(label, /^credentials-vaultwarden: .+ route$/)
  }
  for (const spec of registered) {
    assert.deepEqual([...spec.methods], ROUTE_METHODS.get(spec.path), `${spec.path} methods are frozen`)
    assert.equal(spec.requestBody, 'buffered')
    assert.equal(typeof spec.fetch, 'function')
  }

  const requests = new Map([
    ['/api/credentials-vaultwarden/state', { method: 'GET' }],
    ['/api/credentials-vaultwarden/credentials', { method: 'GET' }],
    ['/api/credentials-vaultwarden/credentials/reveal', { method: 'POST', body: { key: 'API_TOKEN' } }],
    ['/api/credentials-vaultwarden/credentials/create', { method: 'POST', body: { key: 'API_TOKEN', value: 'secret', description: 'demo' } }],
    ['/api/credentials-vaultwarden/credentials/update', { method: 'POST', body: { key: 'API_TOKEN', description: 'updated' } }],
    ['/api/credentials-vaultwarden/credentials/delete', { method: 'POST', body: { key: 'API_TOKEN' } }],
    ['/api/credentials-vaultwarden/private-records', { method: 'GET' }],
    ['/api/credentials-vaultwarden/private-records/get', { method: 'POST', body: { key: 'plugin/record' } }],
  ])

  for (const spec of registered) {
    const request = requests.get(spec.path)
    assert.ok(request, `unexpected route ${spec.path}`)
    const response = await spec.fetch(makeRequest(request.method, spec.path, request.body))
    assert.equal(response.status, 200, `${spec.path} returns 200`)
    assert.equal(response.headers.get('cache-control'), 'no-store', `${spec.path} is no-store`)
    const payload = await response.json()
    assert.equal(payload.ok, true, `${spec.path} envelope`)
  }

  // 路由把校验/解析后的参数交给 page core。
  assert.deepEqual(
    core.calls.map((entry) => [entry.name, entry.args]),
    [
      ['status', []],
      ['listCredentials', []],
      ['revealCredential', ['API_TOKEN']],
      ['createCredential', [{ key: 'API_TOKEN', value: 'secret', description: 'demo' }]],
      ['updateCredential', [{ key: 'API_TOKEN', description: 'updated' }]],
      ['deleteCredential', ['API_TOKEN']],
      ['listPrivateRecords', []],
      ['getPrivateRecord', ['plugin/record']],
    ],
  )

  // 方法不对 → 405，但响应仍是 no-store（错误路径也不许被缓存）。
  for (const spec of registered) {
    const allowed = ROUTE_METHODS.get(spec.path)
    const wrong = ['GET', 'POST', 'DELETE'].find((method) => !allowed.includes(method))
    assert.ok(wrong, `there is a disallowed method for ${spec.path}`)
    const response = await spec.fetch(makeRequest(wrong, spec.path))
    assert.equal(response.status, 405, `${spec.path} rejects ${wrong}`)
    assert.equal(response.headers.get('cache-control'), 'no-store', `${spec.path} 405 is no-store`)
    const payload = await response.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.error.code, 'method-not-allowed')
  }
  assert.equal(core.calls.length, 8, '405 requests do not reach the page core')
})

/** 供路由测试用的 page core：记录每次调用的方法名与参数。 */
function createRouteCore() {
  const calls = []
  const record = (name, args, value) => {
    calls.push({ name, args })
    return value
  }
  return {
    calls,
    status: async () => record('status', [], { state: 'ready', configured: true, writable: true, readOnly: false, lastError: null }),
    refresh: async () => record('refresh', [], { state: 'ready' }),
    setReadOnly: async (value) => record('setReadOnly', [value], { readOnly: value }),
    listCredentials: async () => record('listCredentials', [], [{ key: 'API_TOKEN' }]),
    revealCredential: async (key) => record('revealCredential', [key], { key, value: 'SECRET-SENTINEL' }),
    createCredential: async (input) => record('createCredential', [input], { key: input.key }),
    updateCredential: async (input) => record('updateCredential', [input], { updated: input }),
    deleteCredential: async (key) => record('deleteCredential', [key], { deleted: true }),
    listPrivateRecords: async () => record('listPrivateRecords', [], [{ key: 'plugin/record' }]),
    getPrivateRecord: async (key) => record('getPrivateRecord', [key], { key, summary: { hasKey: true } }),
  }
}

function makeRequest(method, requestPath, body) {
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return new Request(`http://localhost${requestPath}`, init)
}
