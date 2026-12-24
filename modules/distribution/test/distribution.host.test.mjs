// modules/distribution/test/distribution.host.test.mjs —— 宿主行行为（不启动 DSH，直接 import TS）
// 断言 name/inject/VERSION、三处可选接入（pluginManager / connection / tools）、
// 两条认证路由与冻结的 plugin_updater 工具定义、可重入清理。
import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { VERSION, apply, inject, name } from '../src/host/index.ts'
import { STATE_PATH, UPDATE_PATH } from '../src/host/http.ts'

function makePluginManager() {
  const installs = []
  return {
    installs,
    async listBundles({ names } = {}) {
      return names.includes('dsh-harness')
        ? [
            {
              name: 'dsh-harness',
              installed: true,
              version: '0.1.2',
              availability: 'profile',
              source: 'dsh-harness@0.1.2',
              enabled: true,
            },
          ]
        : []
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      return { application: 'applied', enabled: true }
    },
  }
}

function makeCtx({ pluginManager, connection, tools } = {}) {
  const calls = { inject: [], routes: [], tools: [], disposers: [], warnings: [] }
  const ctx = {
    logger: {
      warn: (message) => {
        calls.warnings.push(message)
      },
    },
    inject(names, callback) {
      calls.inject.push([...names])
      const scope = {
        effect(run) {
          const dispose = run()
          if (typeof dispose === 'function') calls.disposers.push(dispose)
          return dispose
        },
      }
      if (names.includes('pluginManager')) scope.pluginManager = pluginManager
      if (names.includes('connection')) scope.connection = connection
      if (names.includes('tools')) scope.tools = tools
      callback(scope)
      return () => {}
    },
  }
  return { ctx, calls }
}

function makeConnection(calls) {
  return {
    fetch: {
      register(options) {
        calls.routes.push(options)
        return () => {}
      },
    },
  }
}

function makeTools(calls) {
  return {
    register(definition) {
      calls.tools.push(definition)
      return () => {}
    },
  }
}

test('宿主行：name/inject/VERSION 不变；接上 pluginManager、两条路由与 plugin_updater 工具', () => {
  assert.equal(name, 'harness-distribution')
  assert.deepEqual([...inject], [], '不强制任何服务：路由/工具/pluginManager 都是可选接入')
  assert.equal(VERSION, '0.1.2')

  const shared = { routes: [], tools: [] }
  const connection = makeConnection(shared)
  const tools = makeTools(shared)
  const pluginManager = makePluginManager()
  const { ctx, calls: wired } = makeCtx({ pluginManager, connection, tools })
  apply(ctx, { repo: 'guicaiyue/dsh-plugins' })

  assert.deepEqual(wired.inject, [['pluginManager'], ['harness'], ['connection'], ['tools']])
  assert.equal(shared.routes.length, 2)
  assert.deepEqual(shared.routes.map((route) => route.path), [STATE_PATH, UPDATE_PATH])
  assert.deepEqual(shared.routes.map((route) => route.methods), [
    ['GET', 'POST'],
    ['POST'],
  ])
  assert.deepEqual(shared.routes.map((route) => route.requestBody), ['buffered', 'buffered'])
  for (const route of shared.routes) assert.equal(typeof route.fetch, 'function')

  assert.equal(shared.tools.length, 1)
  const tool = shared.tools[0]
  assert.equal(tool.name, 'plugin_updater', '工具名冻结')
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['action', 'all', 'name', 'refresh'])
  assert.deepEqual(tool.parameters.required, ['action'])
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.properties.action.enum, ['check', 'update'])
  assert.equal(tool.parameters.properties.name.type, 'string')
  assert.equal(tool.parameters.properties.all.type, 'boolean')
  assert.equal(tool.parameters.properties.refresh.type, 'boolean')
  assert.equal(tool.output.schema.type, 'string')
  assert.deepEqual(tool.output.render({}, 'hello'), [{ type: 'text', text: 'hello' }])

  assert.equal(wired.warnings.length, 0)
  assert.equal(wired.disposers.length >= 2, true, 'pluginManager 与工具注册都经 effect 挂上清理器')
  for (const dispose of wired.disposers) dispose()
})

test('宿主行：缺 connection/tools/pluginManager 时 apply 不抛错、不注册任何东西', () => {
  const { ctx, calls } = makeCtx({ connection: undefined, tools: undefined, pluginManager: undefined })
  assert.doesNotThrow(() => apply(ctx))
  assert.deepEqual(calls.inject, [['pluginManager'], ['harness'], ['connection'], ['tools']])
  assert.equal(calls.routes.length, 0)
  assert.equal(calls.tools.length, 0)
  assert.equal(calls.warnings.length, 0)
})

test('宿主行：state 路由真的用上注入的 pluginManager；清理 pluginManager 后如实降级为不可用', async () => {
  let origin = ''
  const server = http.createServer((request, response) => {
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'x-ratelimit-remaining': '3',
    })
    response.end('[]')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  const connection = {
    fetch: {
      register(options) {
        routes.push(options)
        return () => {}
      },
    },
  }
  const routes = []
  const tools = []
  const pluginManager = makePluginManager()
  const { ctx, calls } = makeCtx({
    pluginManager,
    connection,
    tools: {
      register(definition) {
        tools.push(definition)
        return () => {}
      },
    },
  })
  try {
    apply(ctx, { apiBase: origin })
    assert.equal(routes.length, 2)
    const stateRoute = routes.find((route) => route.path === STATE_PATH)
    const first = await stateRoute.fetch(
      new Request('http://localhost/api/plugin-updater/state?refresh=1'),
    )
    assert.equal(first.status, 200)
    const firstPayload = await first.json()
    assert.equal(firstPayload.ok, true)
    assert.equal(firstPayload.value.repo, 'guicaiyue/dsh-plugins')
    assert.deepEqual(firstPayload.value.manager, { available: true, error: null })
    assert.equal(firstPayload.value.packages.length, 1)
    assert.equal(firstPayload.value.packages[0].name, 'dsh-harness')

    // 工具与界面共用同一个 updater：check 走同一份状态
    const check = JSON.parse(await tools[0].execute({ action: 'check', refresh: true }))
    assert.equal(check.ok, true)
    assert.equal(check.status.repo, 'guicaiyue/dsh-plugins')

    // pluginManager 注入被清理后，managerRef 清空 → 状态里如实报告不可用
    assert.equal(calls.disposers.length >= 2, true)
    for (const dispose of calls.disposers) dispose()
    const second = await stateRoute.fetch(
      new Request('http://localhost/api/plugin-updater/state?refresh=1'),
    )
    const secondPayload = await second.json()
    assert.equal(secondPayload.ok, true)
    assert.equal(secondPayload.value.manager.available, false)
    assert.equal(secondPayload.value.manager.error, 'pluginManager service unavailable')
    assert.equal(secondPayload.value.packages[0].action, null)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
