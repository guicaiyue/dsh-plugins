// modules/credentials/test/harness-self-check.test.mjs
// 宿主自检（登记进根行 harness 服务）：row / backend / backend-ready 三条，
// 以及「服务缺失 → skipped」「假 harness 登记」「无 harness 不抛错」「apply 接线」。
// 直接 import .ts 源码，不启动 DSH、不连网络、不读写 ~/.dsh。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createSelfCheckRegistry, registerHarnessSelfCheck } from '@dsh-harness/kernel'
import {
  CREDENTIALS_ROW_ID,
  CREDENTIALS_SELF_CHECK_ID,
  CREDENTIALS_SELF_CHECK_NAME,
  credentialsSelfCheck,
  sanitizeReason,
} from '../src/host/harness-self-check.ts'
import { apply } from '../src/host/index.ts'

/** 行配置里 volatile 字段的形状：Loader 给的是带 `.get()` 的引用。 */
function volatileRef(value) {
  return {
    value,
    get() {
      return this.value
    },
  }
}

function makeConfig(overrides = {}) {
  return {
    backend: volatileRef('local'),
    serverUrl: volatileRef(''),
    account: volatileRef(''),
    password: volatileRef(''),
    ...overrides,
  }
}

/** 假 ctx：按 services 表回答 ctx.get。 */
function makeCtx(services = {}) {
  return {
    get(name) {
      return services[name]
    },
  }
}

function loaderEntry(overrides = {}) {
  return {
    options: { id: CREDENTIALS_ROW_ID, name: 'dsh-harness/credentials' },
    disabled: false,
    fiber: { state: 2 },
    ...overrides,
  }
}

function loaderCtx(entries) {
  return makeCtx({ loader: { entries: () => entries } })
}

function harnessRowsCtx(rows) {
  return makeCtx({ harness: { getRegistry: () => ({ rows }) } })
}

function statusOf(overrides = {}) {
  return () => ({ backend: 'local', backendError: null, unsupportedMethods: [], pendingBackend: null, ...overrides })
}

function assertShape(result) {
  assert.equal(typeof result.ok, 'boolean')
  assert.ok(Array.isArray(result.items), 'items 必须是数组')
  for (const entry of result.items) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0)
    assert.equal(typeof entry.ok, 'boolean')
    assert.equal(typeof entry.detail, 'string')
  }
}

test('正常：行 ACTIVE + backend=local + 后端就绪 → ok:true，三条都过', async () => {
  const ctx = loaderCtx([loaderEntry()])
  const contributor = credentialsSelfCheck(ctx, { config: makeConfig(), status: statusOf() })
  assert.equal(contributor.id, CREDENTIALS_SELF_CHECK_ID)
  assert.equal(contributor.id, 'credentials')
  assert.equal(contributor.name, CREDENTIALS_SELF_CHECK_NAME)
  assert.equal(contributor.name, 'Credentials')

  const result = await contributor.check()
  assertShape(result)
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.items.map((entry) => entry.name),
    ['row', 'backend', 'backend-ready'],
  )
  for (const entry of result.items) {
    assert.equal(entry.ok, true, `${entry.name} 应通过：${entry.detail}`)
    assert.equal(entry.skipped, undefined)
  }
  assert.match(result.items[0].detail, /ACTIVE/)
  assert.equal(result.items[1].detail, 'backend=local')
  assert.match(result.items[2].detail, /local 就绪/)

  // 形状能被 kernel 注册表汇总（不是自造形状）。
  const registry = createSelfCheckRegistry()
  registry.register(contributor)
  const report = await registry.run()
  assert.equal(report.ok, true)
  assert.equal(report.modules[0].id, 'credentials')
  assert.equal(report.modules[0].name, 'Credentials')
})

test('row：disabled / fiber 未 ACTIVE → 失败并给原因；options.name 也认', async () => {
  const disabled = await credentialsSelfCheck(loaderCtx([loaderEntry({ disabled: true })]), {
    config: makeConfig(),
    status: statusOf(),
  }).check()
  assert.equal(disabled.ok, false)
  assert.equal(disabled.items[0].ok, false)
  assert.match(disabled.items[0].detail, /行 harness-credentials 已停用/)

  const loading = await credentialsSelfCheck(
    loaderCtx([loaderEntry({ options: { id: 'other-row', name: CREDENTIALS_ROW_ID }, fiber: { state: 1 } })]),
    { config: makeConfig(), status: statusOf() },
  ).check()
  assert.equal(loading.ok, false)
  assert.equal(loading.items[0].ok, false)
  assert.match(loading.items[0].detail, /未激活/)
  assert.match(loading.items[0].detail, /LOADING/)

  const noFiber = await credentialsSelfCheck(loaderCtx([loaderEntry({ fiber: undefined })]), {
    config: makeConfig(),
    status: statusOf(),
  }).check()
  assert.equal(noFiber.items[0].ok, false)
  assert.match(noFiber.items[0].detail, /无 fiber/)
})

test('row：loader 拿不到时退到 harness 注册表（moduleId=credentials 的 active）', async () => {
  const active = await credentialsSelfCheck(
    harnessRowsCtx([{ moduleId: 'credentials', name: 'dsh-harness/credentials', active: true }]),
    { config: makeConfig(), status: statusOf() },
  ).check()
  assert.equal(active.items[0].ok, true)
  assert.match(active.items[0].detail, /活跃/)

  const inactive = await credentialsSelfCheck(
    harnessRowsCtx([{ moduleId: 'credentials', name: 'dsh-harness/credentials', active: false }]),
    { config: makeConfig(), status: statusOf() },
  ).check()
  assert.equal(inactive.ok, false)
  assert.equal(inactive.items[0].ok, false)
  assert.match(inactive.items[0].detail, /未活跃/)
})

test('row：loader 与 harness 都拿不到 → skipped（不算失败，也不算查过了）', async () => {
  const result = await credentialsSelfCheck(makeCtx({}), { config: makeConfig(), status: statusOf() }).check()
  assert.equal(result.ok, true, 'skipped 不算失败')
  assert.equal(result.items[0].ok, true)
  assert.equal(result.items[0].skipped, true)
  assert.match(result.items[0].detail, /^skipped：/)
  // 其它两条照常跑
  assert.equal(result.items[1].ok, true)
  assert.equal(result.items[2].ok, true)
})

test('backend：非法值 / 缺失 → 失败并给原因', async () => {
  const ctx = loaderCtx([loaderEntry()])
  const bogus = await credentialsSelfCheck(ctx, {
    config: makeConfig({ backend: volatileRef('bogus') }),
    status: statusOf({ backend: null, backendError: 'unknown credentials backend "bogus" (expected "local" or "vaultwarden")' }),
  }).check()
  assert.equal(bogus.ok, false)
  assert.equal(bogus.items[1].ok, false)
  assert.match(bogus.items[1].detail, /backend=bogus 不是合法值/)
  assert.equal(bogus.items[2].ok, false)
  assert.match(bogus.items[2].detail, /bogus 后端不可用/)

  const missing = await credentialsSelfCheck(ctx, {
    config: {},
    status: () => ({ backend: null, backendError: null, unsupportedMethods: [] }),
  }).check()
  assert.equal(missing.ok, false)
  assert.equal(missing.items[1].ok, false)
  assert.match(missing.items[1].detail, /backend 缺失/)

  // 行配置没写 backend，但门面已经激活了 local：按门面当前值算合法。
  const fromFacade = await credentialsSelfCheck(ctx, { config: {}, status: statusOf() }).check()
  assert.equal(fromFacade.items[1].ok, true)
  assert.equal(fromFacade.items[1].detail, 'backend=local')
})

test('后端不可用：vaultwarden 缺字段 → backend-ready 失败、原因脱敏，且不回显 serverUrl/account/password', async () => {
  const secrets = {
    serverUrl: 'https://vault.secret-host.example/api',
    account: 'sentinel-account@example.com',
    password: 'sentinel-password-123',
  }
  const config = makeConfig({
    backend: volatileRef('vaultwarden'),
    serverUrl: volatileRef(secrets.serverUrl),
    account: volatileRef(secrets.account),
    password: volatileRef(secrets.password),
  })
  const result = await credentialsSelfCheck(loaderCtx([loaderEntry()]), {
    config,
    status: statusOf({
      backend: null,
      backendError: 'credentials backend "vaultwarden" needs serverUrl, account and password',
    }),
  }).check()
  assert.equal(result.ok, false)
  assert.equal(result.items[0].ok, true)
  assert.equal(result.items[1].ok, true)
  assert.equal(result.items[1].detail, 'backend=vaultwarden')
  assert.equal(result.items[2].ok, false)
  assert.match(result.items[2].detail, /vaultwarden 后端不可用/)
  assert.match(result.items[2].detail, /needs serverUrl, account and password/)
  const serialized = JSON.stringify(result)
  for (const value of Object.values(secrets)) {
    assert.ok(!serialized.includes(value), `自检 detail 不能回显配置值 ${value}`)
  }
})

test('后端就绪：vaultwarden 已激活 → ok；后端缺接口方法 → 失败', async () => {
  const ctx = loaderCtx([loaderEntry()])
  const ready = await credentialsSelfCheck(ctx, {
    config: makeConfig({ backend: volatileRef('vaultwarden') }),
    status: statusOf({ backend: 'vaultwarden' }),
  }).check()
  assert.equal(ready.ok, true)
  assert.equal(ready.items[1].detail, 'backend=vaultwarden')
  assert.match(ready.items[2].detail, /后端 vaultwarden 就绪/)

  const missing = await credentialsSelfCheck(ctx, {
    config: makeConfig(),
    status: statusOf({ backend: 'local', unsupportedMethods: ['resolve', 'set'] }),
  }).check()
  assert.equal(missing.ok, false)
  assert.equal(missing.items[2].ok, false)
  assert.match(missing.items[2].detail, /缺接口方法：resolve, set/)

  // 切换失败保留旧后端：backendError 非空时就算有生效后端也要失败。
  const kept = await credentialsSelfCheck(ctx, {
    config: makeConfig({ backend: volatileRef('vaultwarden') }),
    status: statusOf({ backend: 'local', backendError: 'vaultwarden unreachable' }),
  }).check()
  assert.equal(kept.ok, false)
  assert.equal(kept.items[2].ok, false)
  assert.match(kept.items[2].detail, /当前生效 local/)
  assert.match(kept.items[2].detail, /vaultwarden unreachable/)
})

test('门面状态拿不到 → backend-ready skipped；门面状态抛错 → 失败', async () => {
  const ctx = loaderCtx([loaderEntry()])
  const skipped = await credentialsSelfCheck(ctx, { config: makeConfig() }).check()
  assert.equal(skipped.ok, true)
  assert.equal(skipped.items[2].ok, true)
  assert.equal(skipped.items[2].skipped, true)
  assert.match(skipped.items[2].detail, /^skipped：/)

  const thrown = await credentialsSelfCheck(ctx, {
    config: makeConfig(),
    status: () => {
      throw new Error('facade exploded')
    },
  }).check()
  assert.equal(thrown.ok, false)
  assert.equal(thrown.items[2].ok, false)
  assert.match(thrown.items[2].detail, /读取门面状态失败：facade exploded/)
})

test('sanitizeReason：URL / password 片段脱敏并截断', () => {
  const text = sanitizeReason('connect https://user:pw@vault.example.com/x password=hunter2 token=abc123')
  assert.ok(!text.includes('user:pw'))
  assert.ok(!text.includes('hunter2'))
  assert.ok(!text.includes('abc123'))
  assert.ok(text.includes('<url>'))
  assert.ok(text.includes('password=<redacted>'))
  assert.ok(sanitizeReason('x'.repeat(500)).length <= 161)
  assert.equal(sanitizeReason(''), '未记录原因')
})

test('登记进假 harness：captured.id === credentials，check() 形状合法', async () => {
  let captured
  const harness = {
    registerSelfCheck(contributor) {
      captured = contributor
      return () => {}
    },
  }
  const ctx = makeCtx({ harness })
  const dispose = registerHarnessSelfCheck(ctx, credentialsSelfCheck(ctx, { config: makeConfig(), status: statusOf() }))
  assert.equal(typeof dispose, 'function')
  assert.ok(captured, '假 harness 应该收到登记')
  assert.equal(captured.id, 'credentials')
  assert.equal(captured.name, 'Credentials')
  assert.equal(typeof captured.check, 'function')

  const result = await captured.check()
  assertShape(result)
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.items.map((entry) => entry.name),
    ['row', 'backend', 'backend-ready'],
  )

  // 走一遍 kernel 注册表：模块 id / name 都来自登记。
  const registry = createSelfCheckRegistry()
  registry.register(captured)
  const report = await registry.run()
  assert.equal(report.modules.length, 1)
  assert.equal(report.modules[0].id, 'credentials')
  assert.equal(report.modules[0].name, 'Credentials')
  assert.equal(report.modules[0].ok, true)

  assert.doesNotThrow(() => dispose())
})

test('无 harness 的 ctx 不抛错：undefined / get 抛错 / 服务形状不对 / inject 不回调', () => {
  const contributor = credentialsSelfCheck(undefined, { config: makeConfig() })
  const ctxGetThrows = {
    get() {
      throw new Error('no services here')
    },
  }
  const ctxNoRegister = makeCtx({ harness: {} })
  const ctxNeverInjects = {
    get() {
      return undefined
    },
    inject() {},
  }
  for (const ctx of [undefined, {}, ctxGetThrows, ctxNoRegister, ctxNeverInjects]) {
    assert.doesNotThrow(() => {
      const dispose = registerHarnessSelfCheck(ctx, contributor)
      assert.equal(typeof dispose, 'function')
      dispose()
    })
    // 自检本身也不抛错：拿不到 loader/harness 就是 skipped。
    assert.doesNotThrow(() => contributor.check())
  }
  const result = contributor.check()
  assert.equal(result.ok, true)
  assert.equal(result.items[0].skipped, true)
  // 即使 ctx.get 抛错，自检也只给 skipped 而不是把诊断入口带崩。
  const throwing = credentialsSelfCheck(ctxGetThrows, { config: makeConfig(), status: statusOf() }).check()
  assert.equal(throwing.ok, true)
  assert.equal(throwing.items[0].skipped, true)
})

test('apply 接线：注册自检 effect，并把 credentials 自检登记进 harness', async () => {
  const captured = []
  const effects = []
  const ctx = {
    provide() {
      return () => {}
    },
    on() {
      return () => {}
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push([label, dispose])
      return () => {}
    },
    get(name) {
      if (name === 'harness') {
        return {
          registerSelfCheck(contributor) {
            captured.push(contributor)
            return () => {}
          },
        }
      }
      if (name === 'loader') return { entries: () => [loaderEntry()] }
      return undefined
    },
    logger: { warn() {} },
  }

  await apply(ctx, makeConfig())

  assert.ok(
    effects.some(([label]) => label === 'harness-credentials: self-check'),
    'apply 应把自检登记挂在 effect 上（标签 harness-credentials: self-check）',
  )
  assert.equal(captured.length, 1, '自检应登记进根行 harness 服务')
  assert.equal(captured[0].id, 'credentials')
  assert.equal(captured[0].name, 'Credentials')
  const result = await captured[0].check()
  assertShape(result)
  assert.deepEqual(
    result.items.map((entry) => entry.name),
    ['row', 'backend', 'backend-ready'],
  )
  // 行与 backend 值在假 ctx 下是确定的；backend-ready 取决于本机能否解析 DSH 内置后端，
  // 这里只要求是合法条目（不钉死通过/失败，避免依赖本机 DSH 安装）。
  assert.equal(result.items[0].ok, true)
  assert.equal(result.items[1].detail, 'backend=local')
  assert.equal(typeof result.items[2].ok, 'boolean')
  assert.ok(result.items[2].detail.length > 0)
  for (const [, dispose] of effects) {
    if (typeof dispose === 'function') dispose()
  }
})
