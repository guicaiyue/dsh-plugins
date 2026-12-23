// 根行宿主行为测试（建在 build 产物上，build 后才可跑）：
//   - apply 提供 kernel 服务并注册匿名注册表路由；
//   - 注册表读 Loader 的行状态：行在不在、开没开、ACTIVE 与否；
//   - 关掉某个模块行 → activeModules 少一个（浏览器据此不登记它的页面）；
//   - 根行关掉 → 其它模块行照常，kernel 自检报根行不在活跃行里；
//   - 每个模块宿主行的匿名信息路由真的注册出来。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, inject, name } from '../lib/index.js'
import * as shellHost from '../lib/modules/shell/shell.js'
import * as memoryHost from '../lib/modules/memory/memory.js'

const ROOT = { options: { id: 'dsh-harness', name: 'dsh-harness' }, disabled: false, fiber: { state: 2 } }
const SHELL = { options: { id: 'harness-shell', name: 'dsh-harness/shell' }, disabled: false, fiber: { state: 2 } }
const MEMORY = { options: { id: 'harness-memory', name: 'dsh-harness/memory' }, disabled: false, fiber: { state: 2 } }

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

test('根行导出与注册：提供 harness kernel，注册匿名只读注册表路由', () => {
  assert.equal(name, 'dsh-harness')
  assert.deepEqual(inject, ['webServer'])
  const { ctx, routes, provided } = makeCtx([ROOT, SHELL, MEMORY])
  apply(ctx)
  assert.equal(routes.length, 1)
  const route = routes[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/api/harness/registry')
  assert.equal(route.auth, 'anonymous')
  const kernel = provided.get('harness')
  assert.ok(kernel, 'ctx.provide("harness", kernel) 必须提供 kernel')
  assert.equal(kernel.package, 'dsh-harness')
  assert.equal(kernel.registryPath, '/api/harness/registry')
  assert.equal(typeof kernel.getActiveModules, 'function')
  assert.equal(typeof kernel.selfCheck, 'function')
})

test('行状态：全部活跃 → 三个行都在、两个模块都活跃；路由响应是 no-store JSON', () => {
  const { ctx, routes } = makeCtx([ROOT, SHELL, MEMORY])
  apply(ctx)
  const { res, captured } = jsonResponse()
  routes[0].handler({ method: 'GET' }, res)
  assert.equal(captured.status, 200)
  assert.match(captured.headers['content-type'], /application\/json/)
  assert.equal(captured.headers['cache-control'], 'no-store', '页面缓存不能留旧状态')
  const registry = JSON.parse(captured.body)
  assert.equal(registry.package, 'dsh-harness')
  assert.equal(registry.loaderAvailable, true)
  assert.deepEqual(registry.activeRowNames.sort(), ['dsh-harness', 'dsh-harness/memory', 'dsh-harness/shell'])
  assert.deepEqual(registry.activeModules, ['memory', 'shell'])
  assert.deepEqual(registry.missingRowNames, [])
  const shellRow = registry.rows.find((row) => row.id === 'harness-shell')
  assert.equal(shellRow.moduleId, 'shell')
  assert.equal(shellRow.fiberState, 'ACTIVE')
  assert.equal(shellRow.active, true)
})

test('关掉 shell 行：activeModules 只剩 memory；根行与 memory 照常', () => {
  const disabledShell = { ...SHELL, disabled: true, fiber: { state: 4 } }
  const { ctx, routes } = makeCtx([ROOT, disabledShell, MEMORY])
  apply(ctx)
  const { res, captured } = jsonResponse()
  routes[0].handler({ method: 'GET' }, res)
  const registry = JSON.parse(captured.body)
  assert.deepEqual(registry.activeModules, ['memory'])
  assert.deepEqual(registry.activeRowNames.sort(), ['dsh-harness', 'dsh-harness/memory'])
  const shellRow = registry.rows.find((row) => row.id === 'harness-shell')
  assert.equal(shellRow.present, true)
  assert.equal(shellRow.disabled, true)
  assert.equal(shellRow.active, false)
  assert.equal(shellRow.fiberState, 'DISPOSED')
})

test('关掉根行：模块行的 activeModules 照常，但 kernel 自检报根行不在活跃行里', () => {
  const disabledRoot = { ...ROOT, disabled: true }
  const { ctx, routes, provided } = makeCtx([disabledRoot, SHELL, MEMORY])
  apply(ctx)
  const { res, captured } = jsonResponse()
  routes[0].handler({ method: 'GET' }, res)
  const registry = JSON.parse(captured.body)
  assert.deepEqual(registry.activeModules, ['memory', 'shell'])
  assert.ok(!registry.activeRowNames.includes('dsh-harness'))
  const check = provided.get('harness').selfCheck()
  assert.equal(check.ok, false)
  assert.equal(check.items.find((item) => item.name === 'root-row').ok, false)
})

test('行缺失 / 服务缺失 / 非 ACTIVE 状态：adopt 正确的判定', () => {
  const pendingShell = { ...SHELL, fiber: { state: 0 } }
  const { ctx, routes } = makeCtx([ROOT, pendingShell])
  apply(ctx)
  const { res, captured } = jsonResponse()
  routes[0].handler({}, res)
  const registry = JSON.parse(captured.body)
  assert.deepEqual(registry.activeModules, [])
  assert.deepEqual(registry.missingRowNames, ['dsh-harness/memory'])
  const shellRow = registry.rows.find((row) => row.id === 'harness-shell')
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

test('模块宿主行各自注册匿名信息路由（证明补丁行真的装上了宿主入口）', async () => {
  for (const [host, expected] of [
    [shellHost, { module: 'shell', rowId: 'harness-shell', rowName: 'dsh-harness/shell', path: '/api/harness/shell/info' }],
    [memoryHost, { module: 'memory', rowId: 'harness-memory', rowName: 'dsh-harness/memory', path: '/api/harness/memory/info' }],
  ]) {
    const { ctx, routes } = makeCtx([])
    host.apply(ctx)
    assert.equal(routes.length, 1)
    const route = routes[0]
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
