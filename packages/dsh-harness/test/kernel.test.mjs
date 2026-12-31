// 根行宿主行为测试（建在 build 产物上，build 后才可跑）：
//   - apply 提供 kernel 服务并注册匿名注册表路由；
//   - 注册表读 Loader 的行状态：行在不在、开没开、ACTIVE 与否；
//   - 关掉某个模块行 → activeModules 少一个（浏览器据此不登记它的页面）；
//   - 根行关掉 → 其它模块行照常，kernel 自检报根行不在活跃行里；
//   - 每个模块宿主行的匿名信息路由真的注册出来。
//
// 期望值一律从 `src/generated/modules.ts`（由 `modules/<id>/module.json` 生成）推导，
// **不写死行名与模块清单**：`pnpm nx g tools:add-module <id>` 加一行之后这些用例照样成立，
// 而且新行会被「每一行都要进 activeRowNames」那条真的覆盖到。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, inject, name } from '../lib/index.js'
import * as shellHost from '../lib/modules/shell/shell.js'
import * as memoryHost from '../lib/modules/memory/memory.js'
import { HOST_ROWS, MODULES, ROOT_ROW } from '../src/generated/modules.ts'
import { isRowActive, isRowDisabled, normalizeFiberState } from '@dsh-harness/kernel'

// 根行 apply 会租一份 tracer 把 span 写进 `$DSH_HOME/harness-spans/spans.jsonl`；
// 测试中的 shell apply 也不可读取用户真实的 GitNexus 注册表或监听配置。
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-harness-kernel-test-'))
process.env.DSH_HOME = TMP_HOME
process.env.GITNEXUS_HOME = path.join(TMP_HOME, 'gitnexus')
after(() => {
  fs.rmSync(TMP_HOME, { recursive: true, force: true })
})

const ROOT_NAME = ROOT_ROW.name
const ROOT = { options: { id: ROOT_ROW.id, name: ROOT_NAME }, disabled: false, fiber: { state: 2 } }
const ROW_NAMES = HOST_ROWS.map((row) => row.rowName)
const SHELL_ROW = HOST_ROWS.find((row) => row.moduleId === 'shell')

/** 一条 Loader 行（ACTIVE）；overrides 用来做「关掉 / PENDING」等变体。 */
function rowEntry(row, overrides = {}) {
  return { options: { id: row.rowId, name: row.rowName }, disabled: false, fiber: { state: 2 }, ...overrides }
}

/** 全部生成行都 ACTIVE 的夹具。 */
const ALL_ROWS = HOST_ROWS.map((row) => rowEntry(row))

function makeCtx(entries) {
  const routes = []
  const provided = new Map()
  const effects = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    provide(serviceName, value) {
      provided.set(serviceName, value)
      return () => provided.delete(serviceName)
    },
    get(serviceName) {
      if (serviceName === 'loader') {
        return entries === null ? undefined : { entries: () => entries }
      }
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
  return { ctx, routes, provided, effects }
}

function jsonResponse() {
  const captured = { status: 0, headers: {}, body: '' }
  return {
    captured,
    res: {
      writeHead(status, headers) {
        captured.status = status
        captured.headers = headers
      },
      end(body) {
        captured.body = body ?? ''
      },
    },
  }
}

/** apply 一次并把注册表路由的 JSON 响应解出来。 */
function readRegistry(entries) {
  const { ctx, routes, provided } = makeCtx(entries)
  apply(ctx)
  const { res, captured } = jsonResponse()
  routes[0].handler({ method: 'GET' }, res)
  return { registry: JSON.parse(captured.body), captured, routes, provided }
}

test('根行导出与注册：提供 harness kernel，注册匿名只读注册表路由 + 匿名诊断路由', () => {
  assert.equal(name, 'dsh-harness')
  assert.deepEqual(inject, ['webServer'])
  const { ctx, routes, provided } = makeCtx([ROOT, ...ALL_ROWS])
  apply(ctx)
  assert.equal(routes.length, 2)
  const route = routes[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/api/harness/registry')
  assert.equal(route.auth, 'anonymous')
  const diagnostics = routes[1]
  assert.equal(diagnostics.kind, 'exact')
  assert.equal(diagnostics.path, '/api/harness/diagnostics')
  assert.equal(diagnostics.auth, 'anonymous', '诊断摘要要能被浏览器直接打开')
  const kernel = provided.get('harness')
  assert.ok(kernel, 'ctx.provide("harness", kernel) 必须提供 kernel')
  assert.equal(kernel.package, 'dsh-harness')
  assert.equal(kernel.registryPath, '/api/harness/registry')
  assert.equal(typeof kernel.getActiveModules, 'function')
  assert.equal(typeof kernel.selfCheck, 'function')
})

test('行状态：全部活跃 → 生成表里的行与模块都在；路由响应是 no-store JSON', () => {
  const { registry, captured } = readRegistry([ROOT, ...ALL_ROWS])
  assert.equal(captured.status, 200)
  assert.match(captured.headers['content-type'], /application\/json/)
  assert.equal(captured.headers['cache-control'], 'no-store', '页面缓存不能留旧状态')
  assert.equal(registry.package, 'dsh-harness')
  assert.equal(registry.loaderAvailable, true)
  assert.deepEqual([...registry.activeRowNames].sort(), [ROOT_NAME, ...ROW_NAMES].sort())
  assert.deepEqual(registry.activeModules, MODULES.map((module) => module.id))
  assert.deepEqual(registry.missingRowNames, [])
  assert.ok(SHELL_ROW, '模块清单里必须有 shell 行（M1 示例模块）')
  const shellRow = registry.rows.find((row) => row.id === SHELL_ROW.rowId)
  assert.equal(shellRow.moduleId, 'shell')
  assert.equal(shellRow.fiberState, 'ACTIVE')
  assert.equal(shellRow.active, true)
})

test('关掉 shell 行（模块根行）：shell 模块不活跃，左侧面板那行开着也不顶替', () => {
  const entries = [
    ROOT,
    ...HOST_ROWS.map((row) =>
      row.rowId === SHELL_ROW.rowId ? rowEntry(row, { disabled: true, fiber: { state: 4 } }) : rowEntry(row),
    ),
  ]
  const { registry } = readRegistry(entries)
  // 口径与 libs/kernel 一致：模块的第一行（根行）是模块级开关；子行（leftpanel）只管自己那部分。
  assert.deepEqual(
    registry.activeModules,
    MODULES.filter((module) => module.id !== 'shell').map((module) => module.id),
  )
  assert.deepEqual(
    [...registry.activeRowNames].sort(),
    [ROOT_NAME, ...ROW_NAMES.filter((rowName) => rowName !== SHELL_ROW.rowName)].sort(),
  )
  const shellRow = registry.rows.find((row) => row.id === SHELL_ROW.rowId)
  assert.equal(shellRow.present, true)
  assert.equal(shellRow.disabled, true)
  assert.equal(shellRow.active, false)
  assert.equal(shellRow.fiberState, 'DISPOSED')
})

test('关掉 harness-leftpanel（子行）不影响 shell 模块活跃；只关它不关 shell 行', () => {
  const LEFT = HOST_ROWS.find((row) => row.rowId === 'harness-leftpanel')
  assert.ok(LEFT, '模块清单里应有 harness-leftpanel 行')
  const entries = [
    ROOT,
    ...HOST_ROWS.map((row) =>
      row.rowId === LEFT.rowId ? rowEntry(row, { disabled: true, fiber: { state: 4 } }) : rowEntry(row),
    ),
  ]
  const { registry } = readRegistry(entries)
  assert.deepEqual(registry.activeModules, MODULES.map((module) => module.id))
})

test('关掉根行：模块行的 activeModules 照常，但 kernel 自检报根行不在活跃行里', () => {
  const disabledRoot = { ...ROOT, disabled: true }
  const { registry, provided } = readRegistry([disabledRoot, ...ALL_ROWS])
  assert.deepEqual(registry.activeModules, MODULES.map((module) => module.id))
  assert.ok(!registry.activeRowNames.includes(ROOT_NAME))
  const check = provided.get('harness').selfCheck()
  assert.equal(check.ok, false)
  assert.equal(check.items.find((item) => item.name === 'root-row').ok, false)
})

test('行缺失 / 服务缺失 / 非 ACTIVE 状态：adopt 正确的判定', () => {
  const pendingShell = rowEntry(SHELL_ROW, { fiber: { state: 0 } })
  const { registry } = readRegistry([ROOT, pendingShell])
  assert.deepEqual(registry.activeModules, [])
  assert.deepEqual(
    registry.missingRowNames,
    ROW_NAMES.filter((rowName) => rowName !== SHELL_ROW.rowName),
  )
  const shellRow = registry.rows.find((row) => row.id === SHELL_ROW.rowId)
  assert.equal(shellRow.fiberState, 'PENDING')
  assert.equal(shellRow.active, false)

  const noLoader = makeCtx(null)
  apply(noLoader.ctx)
  const capture2 = jsonResponse()
  noLoader.routes[0].handler({}, capture2.res)
  const registry2 = JSON.parse(capture2.captured.body)
  assert.equal(registry2.loaderAvailable, false)
  assert.deepEqual(registry2.activeModules, [])
  assert.equal(noLoader.provided.get('harness').selfCheck().ok, false)
})

test('生成表里每一行都进 activeRowNames（加一行模块后自动覆盖，不写死清单）', () => {
  const { registry } = readRegistry([ROOT, ...ALL_ROWS])
  for (const row of HOST_ROWS) {
    assert.ok(
      registry.activeRowNames.includes(row.rowName),
      `activeRowNames 缺 ${row.rowName}（生成表共 ${String(HOST_ROWS.length)} 行：${ROW_NAMES.join(', ')}）`,
    )
  }
  // 根行 + 每个模块行各一条，不多不少
  assert.equal(registry.rows.length, HOST_ROWS.length + 1)
  assert.equal(registry.activeRowNames.length, HOST_ROWS.length + 1)

  // 反向：夹具故意漏掉生成表最后一行，missingRowNames 必须点名它——证明期望来自生成表而不是写死的清单
  const lastRow = HOST_ROWS[HOST_ROWS.length - 1]
  const { registry: partial } = readRegistry([ROOT, ...HOST_ROWS.slice(0, -1).map((row) => rowEntry(row))])
  assert.deepEqual(partial.missingRowNames, [lastRow.rowName])
})

test('模块宿主行各自注册匿名信息路由（证明补丁行真的装上了宿主入口）', async () => {
  for (const [host, expected] of [
    [shellHost, { module: 'shell', rowId: 'harness-shell', rowName: 'dsh-harness/shell', path: '/api/harness/shell/info' }],
    [memoryHost, { module: 'memory', rowId: 'harness-memory', rowName: 'dsh-harness/memory', path: '/api/harness/memory/info' }],
  ]) {
    const { ctx, routes } = makeCtx([])
    host.apply(ctx)
    // 一行可以注册不止一条路由（shell 行还注册了设计资料库 prefix 路由 `/api/harness/design-library`，
    // auth: 'required'）；这里按路径挑匿名信息路由，不假设「一行只有一条路由」。
    const route = routes.find((item) => item.path === expected.path)
    assert.ok(route, `缺匿名信息路由 ${expected.path}（实际：${routes.map((item) => item.path).join(', ')}）`)
    assert.equal(route.kind, 'exact')
    assert.equal(route.path, expected.path)
    assert.equal(route.auth, 'anonymous')
    const { res, captured } = jsonResponse()
    await route.handler({ method: 'GET' }, res)
    assert.equal(captured.status, 200)
    assert.match(captured.headers['content-type'], /application\/json/)
    const body = JSON.parse(captured.body)
    assert.equal(body.ok, true)
    assert.equal(body.module, expected.module)
    assert.equal(body.rowId, expected.rowId)
    assert.equal(body.rowName, expected.rowName)
  }
})

/**
 * 根行内核的行状态判定与 `libs/kernel` 的**唯一实现**（`loader-state.ts`）一致：
 * `Entry.disabled` getter / `options.disabled` / 数字 0–5 / 字符串 'ACTIVE'·'active' /
 * 没有 fiber / 行缺失，同一行从两条入口读出的 `disabled`·`fiberState`·`active` 不许有分歧。
 */
test('行状态判定与 libs/kernel 唯一实现一致（getter/options.disabled、0–5、字符串、无 fiber、行缺失）', () => {
  const base = { id: SHELL_ROW.rowId, name: SHELL_ROW.rowName }
  const variant = (over) => ({ options: base, disabled: false, fiber: { state: 2 }, ...over })
  const cases = [
    ['fiber.state=2', variant({})],
    ['disabled getter=true', { options: base, get disabled() { return true } , fiber: { state: 2 } }],
    ['getter=false 压过 options.disabled', { options: { ...base, disabled: true }, get disabled() { return false }, fiber: { state: 2 } }],
    ['options.disabled=true', variant({ options: { ...base, disabled: true }, disabled: undefined })],
    ["字符串 'ACTIVE'", variant({ fiber: { state: 'ACTIVE' } })],
    ["字符串 'active'", variant({ fiber: { state: 'active' } })],
    ['fiber.state=0', variant({ fiber: { state: 0 } })],
    ['fiber.state=1', variant({ fiber: { state: 1 } })],
    ['fiber.state=5', variant({ fiber: { state: 5 } })],
    ['没有 fiber', variant({ fiber: undefined })],
    ['fiber=null', variant({ fiber: null })],
  ]
  for (const [label, row] of cases) {
    const entries = [
      ROOT,
      ...HOST_ROWS.filter((r) => r.rowId !== SHELL_ROW.rowId).map((r) => rowEntry(r)),
      row,
    ]
    const { registry } = readRegistry(entries)
    const shellRow = registry.rows.find((r) => r.id === SHELL_ROW.rowId)
    assert.equal(shellRow.disabled, isRowDisabled(row), `${label}：disabled 一致`)
    assert.equal(shellRow.fiberState, normalizeFiberState(row.fiber?.state), `${label}：fiberState 一致`)
    assert.equal(shellRow.active, isRowActive(row), `${label}：active 一致`)
    assert.equal(registry.activeModules.includes('shell'), isRowActive(row), `${label}：模块活跃一致`)
  }
  // 行缺失：根行内核给 present=false / active=false，与 isRowActive(undefined) 一致
  const { registry } = readRegistry([ROOT])
  const missing = registry.rows.find((r) => r.id === SHELL_ROW.rowId)
  assert.equal(missing.present, false)
  assert.equal(missing.active, isRowActive(undefined))
  assert.equal(registry.activeModules.includes('shell'), false)
})
