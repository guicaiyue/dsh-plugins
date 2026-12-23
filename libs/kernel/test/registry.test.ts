import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createModuleRegistry,
  createModulesRoute,
  fiberStateLabel,
  getActiveModules,
  isRowDisabled,
  MODULES_ROUTE_PATH,
  type ActiveModulesSnapshot,
  type LoaderRow,
  type ModuleDescriptor,
} from '../src/registry.ts'

const MODULES: readonly ModuleDescriptor[] = [
  { id: 'cockpit', name: '驾驶舱', rows: ['harness-cockpit'], pages: ['cockpit'] },
  { id: 'updater', name: '插件更新', rows: ['harness-updater'], pages: ['plugin-updater'] },
]

function loaderOf(rows: readonly LoaderRow[]): { entries: () => Iterable<LoaderRow> } {
  return { entries: () => rows }
}

interface FakeRes {
  statusCode: number
  headersSent: boolean
  headers: Record<string, string>
  body: string
  ended: boolean
  writeHead(status: number, headers?: Record<string, string>): this
  end(body?: string): this
}

function fakeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 0,
    headersSent: false,
    headers: {},
    body: '',
    ended: false,
    writeHead(status: number, headers?: Record<string, string>) {
      this.statusCode = status
      this.headers = headers ?? {}
      this.headersSent = true
      return this
    },
    end(body?: string) {
      this.ended = true
      this.body = body ?? ''
      return this
    },
  }
  return res
}

void test('createModuleRegistry：id / 行 token / 页面 key 唯一，至少声明一行', () => {
  const registry = createModuleRegistry(MODULES)
  assert.deepEqual(registry.rows(), ['harness-cockpit', 'harness-updater'])
  assert.deepEqual(registry.pages(), ['cockpit', 'plugin-updater'])
  assert.equal(registry.find('cockpit')?.name, '驾驶舱')
  assert.equal(registry.find('missing'), undefined)

  assert.throws(() => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, id: 'cockpit' }]), /duplicate module id/)
  assert.throws(
    () => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, rows: ['harness-cockpit'] }]),
    /more than one module/,
  )
  assert.throws(
    () => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, pages: ['cockpit'] }]),
    /more than one module/,
  )
  assert.throws(() => createModuleRegistry([{ id: 'x', name: 'X', rows: [], pages: [] }]), /at least one loader row/)
  assert.throws(() => createModuleRegistry([{ id: '', name: 'X', rows: ['r'], pages: [] }]), /module id/)
  assert.throws(() => createModuleRegistry([{ id: 'x', name: '', rows: ['r'], pages: [] }]), /non-empty name/)
  assert.throws(
    () => createModuleRegistry([{ id: 'x', name: 'X', rows: ['r', 'r'], pages: [] }]),
    /declares row "r" twice/,
  )
})

void test('getActiveModules：三行都在 → 模块活跃，行状态来自 disabled / fiber.state', () => {
  const registry = createModuleRegistry([
    { id: 'harness', name: 'dsh-harness', rows: ['harness-root', 'harness-kernel'], pages: ['cockpit'] },
  ])
  const loader = loaderOf([
    { id: 'harness-root', options: { id: 'harness-root', name: 'dsh-harness' }, disabled: false, fiber: { state: 2 } },
    { id: 'harness-kernel', options: { id: 'harness-kernel', name: 'dsh-harness/kernel' }, disabled: false, fiber: { state: 2 } },
  ])
  const snapshot = getActiveModules(loader, registry)
  assert.equal(snapshot.loaderAvailable, true)
  assert.equal(snapshot.modules.length, 1)
  assert.equal(snapshot.inactive.length, 0)
  const view = snapshot.modules[0]!
  assert.equal(view.id, 'harness')
  assert.deepEqual(view.activeRows, ['harness-root', 'harness-kernel'])
  assert.equal(view.rootRow, 'harness-root')
  assert.equal(view.rootActive, true)
  assert.equal(view.pages[0], 'cockpit')
  assert.deepEqual(
    view.rows.map((row) => [row.declared, row.present, row.disabled, row.fiberState, row.active]),
    [
      ['harness-root', true, false, 'ACTIVE', true],
      ['harness-kernel', true, false, 'ACTIVE', true],
    ],
  )
})

void test('getActiveModules：禁用行 / 非 ACTIVE fiber / 缺行 → 模块进 inactive', () => {
  const registry = createModuleRegistry(MODULES)

  // 关掉 cockpit 行
  const disabled = getActiveModules(
    loaderOf([{ id: 'harness-cockpit', disabled: true, fiber: { state: 2 } }, { id: 'harness-updater', disabled: false, fiber: { state: 2 } }]),
    registry,
  )
  assert.deepEqual(disabled.modules.map((module) => module.id), ['updater'])
  assert.deepEqual(disabled.inactive.map((module) => module.id), ['cockpit'])
  assert.equal(disabled.inactive[0]!.rows[0]!.disabled, true)
  assert.equal(disabled.inactive[0]!.rows[0]!.active, false)

  // fiber 还在 PENDING（0）/ 没有 fiber
  const pending = getActiveModules(
    loaderOf([{ id: 'harness-cockpit', disabled: false, fiber: { state: 0 } }, { id: 'harness-updater', disabled: false, fiber: null }]),
    registry,
  )
  assert.deepEqual(pending.modules.map((module) => module.id), [])
  assert.deepEqual(pending.inactive.map((module) => module.id), ['cockpit', 'updater'])
  assert.equal(pending.inactive[0]!.rows[0]!.fiberState, 'PENDING')
  assert.equal(pending.inactive[1]!.rows[0]!.fiberState, 'NO_FIBER')
  assert.equal(pending.inactive[1]!.rows[0]!.present, true)

  // 整行缺失
  const missing = getActiveModules(loaderOf([]), registry)
  assert.equal(missing.loaderAvailable, true)
  assert.equal(missing.modules.length, 0)
  assert.equal(missing.inactive[0]!.rows[0]!.present, false)
  assert.equal(missing.inactive[0]!.rows[0]!.fiberState, 'NO_FIBER')
})

void test('getActiveModules：子行关掉不影响模块存在；根行状态单独给出 rootActive', () => {
  const registry = createModuleRegistry([
    { id: 'harness', name: 'dsh-harness', rows: ['harness-root', 'harness-kernel'], pages: ['cockpit'] },
  ])
  // 子行关、根行开 → 活跃（V1：子行开关不影响浏览器模块）
  const childOff = getActiveModules(
    loaderOf([
      { id: 'harness-root', fiber: { state: 2 } },
      { id: 'harness-kernel', disabled: true, fiber: { state: 2 } },
    ]),
    registry,
  )
  assert.equal(childOff.modules.length, 1)
  assert.deepEqual(childOff.modules[0]!.activeRows, ['harness-root'])
  assert.equal(childOff.modules[0]!.rootActive, true)

  // 根行关、子行开 → 模块算不活跃（第一行是模块级开关：页面/浏览器端登记跟着它走），
  // 所以不进出 getActiveModules 的结果；子行开着也不顶替根行。
  const rootOff = getActiveModules(
    loaderOf([
      { id: 'harness-root', disabled: true, fiber: { state: 2 } },
      { id: 'harness-kernel', fiber: { state: 2 } },
    ]),
    registry,
  )
  assert.equal(rootOff.modules.length, 0)
  // 单靠 modules 路查看时，行级明细仍能从 modules 里读到（不在这里，走 createModulesRoute）
})

void test('getActiveModules：按 id / options.id / options.name / name 任一 token 匹配行', () => {
  const registry = createModuleRegistry([
    { id: 'a', name: 'A', rows: ['row-by-name'], pages: [] },
    { id: 'b', name: 'B', rows: ['row-by-options-id'], pages: [] },
  ])
  const snapshot = getActiveModules(
    loaderOf([
      { id: 'some-generated-id', options: { id: 'some-generated-id', name: 'row-by-name' }, fiber: { state: 2 } },
      { options: { id: 'row-by-options-id', name: 'other' }, fiber: { state: 2 } },
    ]),
    registry,
  )
  assert.deepEqual(snapshot.modules.map((module) => module.id), ['a', 'b'])
  assert.equal(snapshot.modules[0]!.rows[0]!.rowId, 'some-generated-id')
  assert.equal(snapshot.modules[0]!.rows[0]!.rowName, 'row-by-name')
})

void test('getActiveModules：没有 loader / loader 抛错 → loaderAvailable=false，全部 inactive', () => {
  const registry = createModuleRegistry(MODULES)
  for (const loader of [undefined, null]) {
    const snapshot = getActiveModules(loader, registry)
    assert.equal(snapshot.loaderAvailable, false)
    assert.equal(snapshot.modules.length, 0)
    assert.deepEqual(snapshot.inactive.map((module) => module.id), ['cockpit', 'updater'])
  }
  const throwing = { entries: () => { throw new Error('loader not ready') } }
  const snapshot = getActiveModules(throwing, registry)
  assert.equal(snapshot.loaderAvailable, false)
  assert.equal(snapshot.inactive.length, 2)
})

void test('fiberStateLabel / isRowDisabled：数值与字符串状态、options.disabled 回退', () => {
  assert.equal(fiberStateLabel({ fiber: { state: 2 } }), 'ACTIVE')
  assert.equal(fiberStateLabel({ fiber: { state: 5 } }), 'UNLOADING')
  assert.equal(fiberStateLabel({ fiber: { state: 99 } }), 'STATE_99')
  assert.equal(fiberStateLabel({ fiber: { state: 'active' } }), 'ACTIVE')
  assert.equal(fiberStateLabel({ fiber: { state: 'weird' } }), 'WEIRD')
  assert.equal(fiberStateLabel({ fiber: null }), 'NO_FIBER')
  assert.equal(fiberStateLabel({}), 'NO_FIBER')
  assert.equal(isRowDisabled({ disabled: true }), true)
  assert.equal(isRowDisabled({ disabled: false, options: { disabled: true } }), false)
  assert.equal(isRowDisabled({ options: { disabled: true } }), true)
  assert.equal(isRowDisabled({ options: { disabled: null } }), false)
})

void test('createModulesRoute：匿名路由，GET 返回 {ok,value}，非 GET 405', async () => {
  const registry = createModuleRegistry(MODULES)
  const route = createModulesRoute({
    registry,
    getLoader: () =>
      loaderOf([
        { id: 'harness-cockpit', fiber: { state: 2 } },
        { id: 'harness-updater', disabled: true, fiber: { state: 2 } },
      ]),
  })
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, MODULES_ROUTE_PATH)
  assert.equal(route.path, '/api/harness/modules')
  assert.equal(route.auth, 'anonymous')

  const res = fakeRes()
  await route.handler({ method: 'GET', url: MODULES_ROUTE_PATH, headers: {} }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.ended, true)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  const payload = JSON.parse(res.body) as { ok: boolean; value: ActiveModulesSnapshot }
  assert.equal(payload.ok, true)
  assert.equal(payload.value.loaderAvailable, true)
  assert.deepEqual(payload.value.modules.map((module) => module.id), ['cockpit'])
  assert.deepEqual(payload.value.inactive.map((module) => module.id), ['updater'])

  // 方法缺省按 GET
  const noMethod = fakeRes()
  await route.handler({ url: MODULES_ROUTE_PATH }, noMethod)
  assert.equal(noMethod.statusCode, 200)

  const post = fakeRes()
  await route.handler({ method: 'POST', url: MODULES_ROUTE_PATH }, post)
  assert.equal(post.statusCode, 405)
  assert.deepEqual(JSON.parse(post.body), {
    ok: false,
    error: { code: 'method-not-allowed', message: 'GET only' },
  })
})

void test('createModulesRoute：fetch 入口与 node 入口返回同一份快照', async () => {
  const registry = createModuleRegistry(MODULES)
  const route = createModulesRoute({
    registry,
    getLoader: () => loaderOf([{ id: 'harness-cockpit', fiber: { state: 2 } }]),
  })
  const response = await route.fetch(new Request(`http://dsh.invalid${MODULES_ROUTE_PATH}`))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  const payload = (await response.json()) as { ok: boolean; value: ActiveModulesSnapshot }
  assert.deepEqual(payload.value.modules.map((module) => module.id), ['cockpit'])
  assert.deepEqual(payload.value.inactive.map((module) => module.id), ['updater'])

  const post = await route.fetch(
    new Request(`http://dsh.invalid${MODULES_ROUTE_PATH}`, { method: 'POST', body: '{}' }),
  )
  assert.equal(post.status, 405)
  assert.deepEqual(await post.json(), {
    ok: false,
    error: { code: 'method-not-allowed', message: 'GET only' },
  })
})

void test('createModulesRoute：getLoader 抛错 → 500 明确错误，不吞', async () => {
  const registry = createModuleRegistry(MODULES)
  const route = createModulesRoute({
    registry,
    getLoader: () => {
      throw new Error('loader exploded')
    },
  })
  const res = fakeRes()
  await route.handler({ method: 'GET' }, res)
  assert.equal(res.statusCode, 500)
  assert.deepEqual(JSON.parse(res.body), {
    ok: false,
    error: { code: 'modules-failed', message: 'loader exploded' },
  })
})
