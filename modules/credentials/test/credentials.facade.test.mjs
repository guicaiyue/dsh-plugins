// modules/credentials/test/credentials.facade.test.mjs
// 凭证门面（V6 方案）的行为：9 方法转发、backend 切换、失败保留旧后端、写串行化与排空、
// 事件扇出、自检、行入口 apply 的 provide/volatile 接线。不需要启动 DSH。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { apply, Config, name as rowName, inject, DEFAULT_BACKEND } from '../src/host/index.ts'
import {
  configFieldValue,
  createCredentialFacade,
  FACADE_CONFIG_FIELDS,
  NO_BACKEND_CODE,
  touchesFacadeConfig,
} from '../src/host/facade.ts'
import { createCredentialNotifier } from '../src/host/notifier.ts'
import { CREDENTIAL_METHODS, CREDENTIAL_WRITE_METHODS } from '../src/host/types.ts'
import { missingCredentialMethods } from '../src/host/self-check.ts'

/** 行配置里 volatile 字段的形状：Loader 给的是带 `.get()` 的引用。 */
function volatileRef(value) {
  return {
    value,
    get() {
      return this.value
    },
    set(next) {
      this.value = next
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

/** 假后端：记录每个方法的调用，返回值带后端记号。 */
function makeBackend(id, { missing = [], onDispose, writeGate } = {}) {
  const calls = []
  const backend = {}
  for (const method of CREDENTIAL_METHODS) {
    if (missing.includes(method)) continue
    backend[method] = async (...args) => {
      calls.push([method, ...args])
      if (writeGate !== undefined && CREDENTIAL_WRITE_METHODS.includes(method)) await writeGate
      return `${id}:${method}${args.length > 0 && typeof args[0] === 'string' ? `:${args[0]}` : ''}`
    }
  }
  const handle = {
    id,
    backend,
    dispose: async () => {
      calls.push(['dispose'])
      onDispose?.()
    },
  }
  return { handle, calls }
}

/** 假事件总线：只实现 notifier 用到的 `events.dispatch('emit', [event, subject])`。 */
function makeEventBus() {
  const listeners = new Map()
  return {
    add(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    events: {
      dispatch(type, args) {
        if (type !== 'emit') return []
        return [...(listeners.get(args[0]) ?? [])]
      },
    },
  }
}

function makeCtx(bus) {
  return { events: bus.events }
}

test('9 个接口方法都转发给当前后端，事件由门面扇出', async () => {
  const bus = makeEventBus()
  const local = makeBackend('local')
  const facade = createCredentialFacade({
    ctx: makeCtx(bus),
    config: makeConfig(),
    createBackend: async () => local.handle,
  })
  await facade.ready()
  assert.equal(facade.backendId(), 'local')

  assert.equal(await facade.service.resolve('API_KEY'), 'local:resolve:API_KEY')
  assert.equal(await facade.service.describe('API_KEY'), 'local:describe:API_KEY')
  assert.equal(await facade.service.set('API_KEY', 'v'), 'local:set:API_KEY')
  assert.equal(await facade.service.unset('API_KEY'), 'local:unset:API_KEY')
  assert.equal(await facade.service.readRecord('scope/id'), 'local:readRecord:scope/id')
  assert.equal(await facade.service.describeRecord('scope/id'), 'local:describeRecord:scope/id')
  assert.equal(await facade.service.listRecords(), 'local:listRecords')
  assert.equal(await facade.service.modifyRecord('scope/id', async () => undefined), 'local:modifyRecord:scope/id')
  assert.equal(await facade.service.deleteRecord('scope/id'), 'local:deleteRecord:scope/id')

  assert.deepEqual(local.calls.map((call) => call[0]), [...CREDENTIAL_METHODS])
  assert.equal(facade.service.harnessStatus().forwarded, CREDENTIAL_METHODS.length)

  const seen = []
  bus.add('credentials/reference-updated', (ref) => seen.push(['ref', ref]))
  bus.add('credentials/record-updated', (key) => seen.push(['record', key]))
  facade.service.notifyUpdated('API_KEY')
  facade.service.notifyRecordUpdated('scope/id')
  assert.deepEqual(seen, [['ref', 'API_KEY'], ['record', 'scope/id']])
})

test('配置字段四个都是 volatile，行名与默认后端取自入口', () => {
  assert.equal(rowName, 'harness-credentials')
  assert.deepEqual(inject, [])
  assert.equal(DEFAULT_BACKEND, 'local')
  assert.deepEqual(Object.keys(Config.dict), [...FACADE_CONFIG_FIELDS])
  for (const field of FACADE_CONFIG_FIELDS) {
    assert.equal(Config.dict[field].meta?.volatile, true, `${field} 必须是 volatile（否则改配置会重启门面行）`)
  }
  assert.equal(Config.dict.password.meta?.role, 'secret')
  assert.equal(Config.dict.backend.meta?.default, 'local')
})

test('configFieldValue 读 volatile 引用与纯值；touchesFacadeConfig 只认本行字段', () => {
  const config = makeConfig({ backend: volatileRef('vaultwarden') })
  assert.equal(configFieldValue(config, 'backend'), 'vaultwarden')
  assert.equal(configFieldValue({ backend: 'plain' }, 'backend'), 'plain')
  assert.equal(configFieldValue(undefined, 'backend'), '')
  assert.equal(configFieldValue({ backend: 42 }, 'backend'), '')

  assert.equal(touchesFacadeConfig([['backend']]), true)
  assert.equal(touchesFacadeConfig([['serverUrl']]), true)
  assert.equal(touchesFacadeConfig([['unrelated']]), false)
  assert.equal(touchesFacadeConfig([['backend', 'nested']]), false)
  assert.equal(touchesFacadeConfig(undefined), true)
})

test('未知后端：冷启动不抛、服务仍在，调用拿到 CREDENTIALS_NO_BACKEND 明确错误', async () => {
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config: makeConfig({ backend: volatileRef('bogus') }),
    createBackend: async (wanted) => {
      throw new Error(`unknown credentials backend ${JSON.stringify(wanted)} (expected "local" or "vaultwarden")`)
    },
  })
  await facade.ready() // 不 reject：门面行保持 ACTIVE
  assert.equal(facade.backendId(), null)
  const status = facade.service.harnessStatus()
  assert.match(status.backendError, /unknown credentials backend "bogus"/)
  await assert.rejects(
    () => facade.service.resolve('API_KEY'),
    (error) => error.code === NO_BACKEND_CODE && /no backend is active/.test(error.message),
  )
  assert.equal(facade.service.harnessStatus().noBackend, 1)
})

test('切换后端：换指针后拆旧后端，代数递增；失败时保留旧后端且继续可用', async () => {
  const bus = makeEventBus()
  const disposed = []
  const local = makeBackend('local', { onDispose: () => disposed.push('local') })
  const vault = makeBackend('vaultwarden', { onDispose: () => disposed.push('vaultwarden') })
  const config = makeConfig()
  const facade = createCredentialFacade({
    ctx: makeCtx(bus),
    config,
    createBackend: async (wanted) => {
      if (wanted === 'local') return local.handle
      if (wanted === 'vaultwarden') return vault.handle
      throw new Error(`unknown credentials backend ${JSON.stringify(wanted)}`)
    },
  })
  await facade.ready()
  assert.equal(await facade.service.resolve('API_KEY'), 'local:resolve:API_KEY')

  config.backend.set('vaultwarden')
  await facade.switchBackend('volatile-update')
  assert.equal(facade.backendId(), 'vaultwarden')
  assert.equal(await facade.service.resolve('API_KEY'), 'vaultwarden:resolve:API_KEY')
  assert.deepEqual(disposed, ['local'])
  assert.equal(facade.service.harnessStatus().generation, 2)

  // 切到坏后端：保留 vaultwarden，调用不受影响，错误可查。
  config.backend.set('bogus')
  await facade.switchBackend('volatile-update')
  assert.equal(facade.backendId(), 'vaultwarden')
  assert.equal(await facade.service.resolve('API_KEY'), 'vaultwarden:resolve:API_KEY')
  assert.match(facade.service.harnessStatus().backendError, /unknown credentials backend "bogus"/)
  assert.deepEqual(disposed, ['local'])

  // 配置没变时不重复激活。
  const generation = facade.service.harnessStatus().generation
  await facade.switchBackend('volatile-update')
  assert.equal(facade.service.harnessStatus().generation, generation)
})

test('凭据字段变化也触发重建（serverUrl 等与 backend 一起走 volatile 更新）', async () => {
  const config = makeConfig()
  const seen = []
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config,
    createBackend: async (wanted, deps) => {
      seen.push([wanted, deps.credentialsConfig])
      return makeBackend(wanted).handle
    },
  })
  await facade.ready()
  config.serverUrl.set('https://vault.example.com')
  config.account.set('me@example.com')
  config.password.set('sentinel-password')
  await facade.switchBackend('volatile-update')
  assert.equal(seen.length, 2)
  assert.deepEqual(seen[1][1], {
    serverUrl: 'https://vault.example.com',
    account: 'me@example.com',
    password: 'sentinel-password',
  })
})

test('写请求串行化：后一个写等前一个写完，读不排队', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const order = []
  const backend = {
    resolve: async () => 'value',
    describe: async () => ({}),
    set: async (_ref, value) => {
      order.push(`set-start:${value}`)
      if (value === 'first') await gate
      order.push(`set-end:${value}`)
    },
    unset: async () => {},
    readRecord: async () => undefined,
    describeRecord: async () => ({}),
    listRecords: async () => [],
    modifyRecord: async () => undefined,
    deleteRecord: async () => {},
  }
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config: makeConfig(),
    createBackend: async (wanted) => ({ id: wanted, backend }),
  })
  await facade.ready()

  const first = facade.service.set('A', 'first')
  const second = facade.service.set('B', 'second')
  // 读不等写队列。
  assert.equal(await facade.service.resolve('A'), 'value')
  release()
  await Promise.all([first, second])
  assert.deepEqual(order, ['set-start:first', 'set-end:first', 'set-start:second', 'set-end:second'])
})

test('切换后端排在在途写之后：旧后端在写完成后才被 dispose', async () => {
  let releaseWrite
  const writeGate = new Promise((resolve) => {
    releaseWrite = resolve
  })
  const events = []
  const local = makeBackend('local', {
    writeGate,
    onDispose: () => events.push('dispose:local'),
  })
  const vault = makeBackend('vaultwarden')
  const config = makeConfig()
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config,
    createBackend: async (wanted) => {
      if (wanted === 'local') return local.handle
      events.push(`create:${wanted}`)
      return vault.handle
    },
  })
  await facade.ready()

  const write = facade.service.set('API_KEY', 'value')
  config.backend.set('vaultwarden')
  const switching = facade.switchBackend('volatile-update')
  // 写还没放行，切换不能先把旧后端拆了。
  await Promise.resolve()
  assert.deepEqual(events, [])
  releaseWrite()
  await Promise.all([write, switching])
  assert.deepEqual(events, ['create:vaultwarden', 'dispose:local'])
  assert.equal(await facade.service.resolve('API_KEY'), 'vaultwarden:resolve:API_KEY')
})

test('dispose 排空在途写并拆掉当前后端；之后调用给明确错误', async () => {
  let releaseWrite
  const gate = new Promise((resolve) => {
    releaseWrite = resolve
  })
  const events = []
  const local = makeBackend('local', { writeGate: gate, onDispose: () => events.push('dispose') })
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config: makeConfig(),
    createBackend: async () => local.handle,
  })
  await facade.ready()
  const write = facade.service.set('API_KEY', 'value')
  const disposing = facade.dispose()
  releaseWrite()
  await Promise.all([write, disposing])
  assert.deepEqual(events, ['dispose'])
  assert.equal(facade.backendId(), null)
  await assert.rejects(() => facade.service.resolve('API_KEY'), (error) => error.code === NO_BACKEND_CODE)
})

test('自检：后端缺方法时记进 unsupportedMethods，调用时点名而不是 TypeError', async () => {
  const broken = makeBackend('local', { missing: ['set'] })
  const facade = createCredentialFacade({
    ctx: makeCtx(makeEventBus()),
    config: makeConfig(),
    createBackend: async () => broken.handle,
  })
  await facade.ready()
  assert.deepEqual(facade.service.harnessStatus().unsupportedMethods, ['set'])
  assert.deepEqual(missingCredentialMethods(broken.handle.backend), ['set'])
  await assert.rejects(
    () => facade.service.set('API_KEY', 'value'),
    /does not implement set\(\)/,
  )
})

test('notifier：监听者抛错被收容、INVARIANT 重抛、异步失败不改写已提交结果', async () => {
  const bus = makeEventBus()
  const warnings = []
  const notifier = createCredentialNotifier(
    { events: bus.events },
    { warn: (message) => warnings.push(message) },
  )
  bus.add('credentials/reference-updated', () => {
    throw new Error('boom')
  })
  let invariantCalls = 0
  bus.add('credentials/reference-updated', () => {
    invariantCalls += 1
  })
  notifier.notifyUpdated('API_KEY')
  assert.equal(invariantCalls, 1)
  assert.ok(warnings.some((message) => /listener for "API_KEY" failed/.test(message)))

  bus.add('credentials/record-updated', () => {
    const error = new Error('invariant')
    error.code = 'INVARIANT'
    throw error
  })
  assert.throws(() => notifier.notifyRecordUpdated('scope/id'), /invariant/)

  bus.add('credentials/reference-updated', async () => {
    throw new Error('async-boom')
  })
  notifier.notifyUpdated('API_KEY')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(warnings.filter((message) => /async-boom/.test(message)).length, 1)
})

test('行入口 apply：provide credentials、注册 volatile 监听、冷启动失败降级、卸载反注册', async () => {
  const bus = makeEventBus()
  const provided = []
  const listeners = []
  const disposers = []
  const events = []
  const ctx = {
    events: bus.events,
    provide(serviceName, value) {
      provided.push([serviceName, value])
      return async () => {
        events.push(`unprovide:${serviceName}`)
      }
    },
    on(event, handler) {
      listeners.push([event, handler])
      return () => {
        events.push(`off:${event}`)
      }
    },
    effect(fn, label) {
      disposers.push([label, fn()])
      return () => {}
    },
    logger: {
      warn(message) {
        events.push(`warn:${message}`)
      },
    },
  }

  // 冷启动的「依赖缺失」场景必须**可控**：本仓没有 @deepseek-ai/dsh-credentials-local（它在 DSH
  // 安装里），但测试机/CI 上常常装着真 DSH（`DSH_BIN` 有值），真模块是能被解析到的 —— 一旦加载，
  // 假 ctx 没有 `isolate()`，这条用例就会退化成 `deps.ctx.isolate is not a function`（见
  // docs/plan/briefs/E2.md 引用的 cred-exact.log）。把 `DSH_MODULE_ROOT` 钉到一个空桩目录
  // （它是权威根，见 src/host/dsh-modules.ts 文件头第二节），缺依赖就与宿主装了什么 DSH 无关。
  const stubRoot = await mkdtemp(path.join(tmpdir(), 'dsh-module-stub-'))
  const previousRoot = process.env.DSH_MODULE_ROOT
  process.env.DSH_MODULE_ROOT = stubRoot
  try {
    await apply(ctx, makeConfig())
  } finally {
    if (previousRoot === undefined) delete process.env.DSH_MODULE_ROOT
    else process.env.DSH_MODULE_ROOT = previousRoot
    await rm(stubRoot, { recursive: true, force: true })
  }

  // 服务先 provide，且 9 个接口方法齐全。
  assert.equal(provided.length, 1)
  assert.equal(provided[0][0], 'credentials')
  for (const method of CREDENTIAL_METHODS) {
    assert.equal(typeof provided[0][1][method], 'function', `服务缺 ${method}()`)
  }
  // 本仓没有 @deepseek-ai/dsh-credentials-local（它在 DSH 安装里），所以这里走的是「冷启动失败」分支：
  // 门面行仍然 ACTIVE、服务仍在，只是没有后端，并且原因可查（不是静默回退到启动环境）。
  const status = provided[0][1].harnessStatus()
  assert.equal(status.backend, null)
  assert.match(status.backendError, /dsh-credentials-local/)
  // 反向验证「钉住桩根真的生效」：错误消息点名桩根，说明解析只走了 DSH_MODULE_ROOT，没有去
  // path 上的真 DSH 拿真模块（否则这里会是 `ctx.isolate is not a function`）。
  assert.ok(
    status.backendError.includes(stubRoot),
    `backendError 必须点名桩根 ${stubRoot}（否则说明解析走了别的 DSH）：${status.backendError}`,
  )
  await assert.rejects(() => provided[0][1].resolve('API_KEY'), (error) => error.code === NO_BACKEND_CODE)

  // volatile 监听已注册；loader 报的路径命中本行字段时才重建后端。
  assert.deepEqual(listeners.map(([event]) => event), ['loader/volatile-update'])

  // 卸载：provide 的 disposer 先反注册服务，再拆后端。
  assert.equal(disposers.length, 3)
  assert.equal(disposers[2][0], 'harness-credentials: self-check', '宿主自检登记挂在 effect 上')
  for (const [, dispose] of disposers.slice().reverse()) await dispose()
  assert.ok(events.some((event) => event === 'unprovide:credentials'))
  assert.ok(events.some((event) => event === 'off:loader/volatile-update'))
})
