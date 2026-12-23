// K4 检查·探测：模块注册表与匿名列表路由（libs/kernel/src/registry.ts）（只读，不改任何文件）
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const { createModuleRegistry, createModulesRoute, FIBER_STATE_NAMES, getActiveModules, isRowDisabled, MODULES_ROUTE_PATH } = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/registry.ts')).href)


let fails = 0
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}  actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`)
}

function fakeRes() {
  return {
    statusCode: 0,
    headersSent: false as boolean,
    headers: {} as Record<string, string>,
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
}
const loaderOf = (rows: readonly LoaderRow[]) => ({ entries: () => rows })

const MODULES: readonly ModuleDescriptor[] = [
  { id: 'cockpit', name: '驾驶舱', rows: ['r-cockpit'], pages: ['cockpit'] },
  { id: 'updater', name: '插件更新', rows: ['r-updater'], pages: ['plugin-updater'] },
]

console.log('===== FiberState 枚举与 DSH 实际一致（对照上游 cordis src/fiber.ts）=====')
check('FIBER_STATE_NAMES', [...FIBER_STATE_NAMES], ['PENDING', 'LOADING', 'ACTIVE', 'FAILED', 'DISPOSED', 'UNLOADING'])
check('ACTIVE 在索引 2', FIBER_STATE_NAMES.indexOf('ACTIVE'), 2)

console.log('===== getActiveModules 的各种行状态 =====')
{
  const registry = createModuleRegistry(MODULES)
  // disabled: true（fiber 仍 ACTIVE，但行被关）
  const disabled = getActiveModules(loaderOf([
    { id: 'r-cockpit', disabled: true, fiber: { state: 2 } },
    { id: 'r-updater', disabled: false, fiber: { state: 2 } },
  ]), registry)
  check('disabled:true → 进 inactive', [disabled.modules.map((m) => m.id), disabled.inactive.map((m) => m.id)], [['updater'], ['cockpit']])
  // fiber.state 非 ACTIVE 的五个值
  for (const state of [0, 1, 3, 4, 5]) {
    const s = getActiveModules(loaderOf([{ id: 'r-cockpit', fiber: { state } }, { id: 'r-updater', fiber: { state } }]), registry)
    check(`fiber.state=${state} → 全 inactive`, s.modules.length, 0)
  }
  // 没有 fiber / fiber=null
  const noFiber = getActiveModules(loaderOf([{ id: 'r-cockpit' }]), registry)
  check('缺 fiber → inactive 且标 NO_FIBER', [noFiber.modules.length, noFiber.inactive[0]?.rows[0]?.fiberState], [0, 'NO_FIBER'])
  // 行完全缺失
  const missing = getActiveModules(loaderOf([]), registry)
  check('行缺失 → inactive 且 present=false', [missing.modules.length, missing.inactive[0]?.rows[0]?.present], [0, false])
  // loader 为 undefined / null
  for (const l of [undefined, null]) {
    const s = getActiveModules(l as never, registry)
    check(`loader=${String(l)} → loaderAvailable=false，全部 inactive`, [s.loaderAvailable, s.modules.length, s.inactive.length], [false, 0, 2])
  }
  // loader.entries() 抛错（是否被吞？）
  const throwing = getActiveModules({ entries: () => { throw new Error('boom') } }, registry)
  check('entries() 抛错 → loaderAvailable=false（被吞，不抛）', [throwing.loaderAvailable, throwing.modules.length], [false, 0])
  // loader.entries() 返回真正的生成器（DSH 真实形状：*entries()）
  function* gen(): Generator<LoaderRow> {
    yield { id: 'r-cockpit', fiber: { state: 2 } }
    yield { id: 'r-updater', fiber: { state: 1 } }
  }
  const viaGen = getActiveModules({ entries: gen }, registry)
  check('生成器形状的 entries() 也认', [viaGen.loaderAvailable, viaGen.modules.map((m) => m.id)], [true, ['cockpit']])
  // 真实 Entry 形状：id/disabled 是 getter（含父行传播）
  const entry = {
    options: { id: 'r-cockpit', name: 'dsh-harness' },
    get id() { return 'r-cockpit' },
    get disabled() { return true },
    fiber: { state: 2 },
  }
  const withGetter = getActiveModules(loaderOf([entry as LoaderRow]), registry)
  check('getter 形状的 disabled 被读到', withGetter.inactive.some((m) => m.id === 'cockpit'), true)
}

console.log('===== rows[0] 根行语义（对照 M0 的 V1 结论）=====')
{
  const registry = createModuleRegistry([
    { id: 'harness', name: 'dsh-harness', rows: ['root', 'child'], pages: ['cockpit'] },
  ])
  // 根行关、子行开
  const rootOff = getActiveModules(loaderOf([
    { id: 'root', disabled: true, fiber: { state: 2 } },
    { id: 'child', fiber: { state: 2 } },
  ]), registry)
  check('根行关、子行开 → modules 仍含该模块（active=true）、rootActive=false',
    [rootOff.modules.map((m) => m.id), rootOff.modules[0]?.rootActive, rootOff.modules[0]?.rootRow], [['harness'], false, 'root'])
  // 子行关、根行开
  const childOff = getActiveModules(loaderOf([
    { id: 'root', fiber: { state: 2 } },
    { id: 'child', disabled: true, fiber: { state: 2 } },
  ]), registry)
  check('子行关、根行开 → active=true、rootActive=true',
    [childOff.modules[0]?.rootActive, childOff.modules[0]?.activeRows], [true, ['root']])
  // 两行都关
  const bothOff = getActiveModules(loaderOf([
    { id: 'root', disabled: true, fiber: { state: 2 } },
    { id: 'child', disabled: true, fiber: { state: 2 } },
  ]), registry)
  check('两行都关 → inactive', [bothOff.modules.length, bothOff.inactive.map((m) => m.id)], [0, ['harness']])
  // 真实 DSH 的 disabled getter 会把父行状态传播给子行（loader Entry.disabled 实现）
  // 这里模拟「根行关 → 子行 disabled 也返回 true」的真实形状
  const propagate = {
    entries: () => [
      { id: 'root', get disabled() { return true }, fiber: { state: 2 } },
      { id: 'child', get disabled() { return true }, fiber: { state: 2 } },
    ],
  }
  const s = getActiveModules(propagate, registry)
  check('父行 disabled 传播到子行（真实 getter 语义）→ 整模块 inactive', [s.modules.length, s.inactive.length], [0, 1])
}

console.log('===== 模块列表路由：形状 / 身份 / 方法 =====')
{
  const registry = createModuleRegistry(MODULES)
  const route = createModulesRoute({
    registry,
    getLoader: () => loaderOf([{ id: 'r-cockpit', fiber: { state: 2 } }, { id: 'r-updater', disabled: true, fiber: { state: 2 } }]),
  })
  check('路由常量', [route.kind, route.path, route.auth], ['exact', MODULES_ROUTE_PATH, 'anonymous'])
  check('路由路径字面量', MODULES_ROUTE_PATH, '/api/harness/modules')

  const res = fakeRes()
  await route.handler({ method: 'GET', url: MODULES_ROUTE_PATH, headers: {} }, res)
  check('GET 状态码', res.statusCode, 200)
  check('GET content-type', res.headers['content-type'], 'application/json; charset=utf-8')
  check('GET cache-control', res.headers['cache-control'], 'no-store')
  const payload = JSON.parse(res.body) as { ok: boolean; value: { loaderAvailable: boolean; modules: { id: string }[]; inactive: { id: string }[] } }
  check('信封形状 {ok, value}', [Object.keys(payload).sort(), payload.ok], [['ok', 'value'], true])
  check('value 里模块划分', [payload.value.modules.map((m) => m.id), payload.value.inactive.map((m) => m.id)], [['cockpit'], ['updater']])
  console.log(`    响应体顶层字段：${Object.keys(payload.value).join(', ')}`)
  console.log(`    单个模块字段：${Object.keys(payload.value.modules[0] ?? {}).join(', ')}`)

  // 非 GET
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    const r = fakeRes()
    await route.handler({ method, url: MODULES_ROUTE_PATH, headers: {} }, r)
    check(`method=${method} → 405`, r.statusCode, 405)
  }
  // method 缺省
  const noMethod = fakeRes()
  await route.handler({ url: MODULES_ROUTE_PATH }, noMethod)
  check('method 缺省按 GET', noMethod.statusCode, 200)

  // fetch 入口与 node 入口同快照
  const f = await route.fetch(new Request(`http://dsh.invalid${MODULES_ROUTE_PATH}`))
  check('fetch 入口状态', f.status, 200)
  check('fetch 入口与 node 入口同一快照', await f.json(), payload)

  // getLoader 抛错 → 500 modules-failed
  const broken = createModulesRoute({ registry, getLoader: () => { throw new Error('loader exploded') } })
  const bres = fakeRes()
  await broken.handler({ method: 'GET', url: MODULES_ROUTE_PATH }, bres)
  check('getLoader 抛错 → 500', bres.statusCode, 500)
  check('getLoader 抛错响应体', JSON.parse(bres.body), { ok: false, error: { code: 'modules-failed', message: 'loader exploded' } })
  // entries() 抛错（loader 拿到了但读不出行）→ 200 还是 500？
  const entriesThrow = createModulesRoute({ registry, getLoader: () => ({ entries: () => { throw new Error('entries exploded') } }) })
  const eres = fakeRes()
  await entriesThrow.handler({ method: 'GET', url: MODULES_ROUTE_PATH }, eres)
  console.log(`    entries() 抛错时：状态码 ${eres.statusCode}，body=${eres.body}`)
}

console.log('===== 注册表声明校验 =====')
{
  const throws = (fn: () => unknown): string => { try { fn(); return 'no-throw' } catch (e) { return (e as Error).message.slice(0, 60) } }
  check('id 重复被拒', throws(() => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, id: 'cockpit' }])).startsWith('kernel: duplicate'), true)
  check('行 token 跨模块重复被拒', throws(() => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, rows: ['r-cockpit'] }])).startsWith('kernel: loader row'), true)
  check('页面 key 跨模块重复被拒', throws(() => createModuleRegistry([MODULES[0]!, { ...MODULES[1]!, pages: ['cockpit'] }])).startsWith('kernel: page key'), true)
  check('rows 为空被拒', throws(() => createModuleRegistry([{ id: 'x', name: 'X', rows: [], pages: [] }])).startsWith('kernel: module'), true)
  check('pages 为空允许（模块可以没有页面）', throws(() => createModuleRegistry([{ id: 'x', name: 'X', rows: ['r'], pages: [] }])), 'no-throw')
  // 冻结是否可绕过
  const reg = createModuleRegistry(MODULES)
  let mutate = 'no-throw'
  try {
    ;(reg.modules[0] as { name: string }).name = '改了'
  } catch {
    mutate = 'throw'
  }
  check('registry.modules 冻结（赋值抛 TypeError）', [mutate, reg.modules[0]?.name], ['throw', '驾驶舱'])
}

console.log(`\n===== 汇总：fails=${fails} =====`)
process.exitCode = fails === 0 ? 0 : 1
