// modules/distribution/test/distribution.host.test.mjs —— 宿主行的行为（node --test，不需要启动 DSH）。
// 由生成器 tools/generators/add-module 产出：import 宿主入口本身（Node 26 直接跑 .ts），用假 ctx 断言。
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MODULE_ID = 'distribution'
const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const host = await import(pathToFileURL(path.join(moduleDir, 'src/host/index.ts')).href)

function fakeCtx() {
  const routes = []
  const effects = []
  return {
    routes,
    effects,
    ctx: {
      webServer: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
      effect(fn, label) {
        effects.push({ label, dispose: fn() })
        return () => {}
      },
    },
  }
}

function callHandler(route) {
  const chunks = []
  const response = {
    status: null,
    headers: null,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
    },
    end(body) {
      chunks.push(body ?? '')
    },
  }
  route.handler({ method: 'GET', url: host.INFO_PATH }, response)
  return { status: response.status, headers: response.headers, body: chunks.join('') }
}

test('宿主行声明行名、inject 与信息路由', () => {
  assert.equal(host.name, 'harness-distribution')
  assert.deepEqual(host.inject, ['webServer'])
  assert.equal(host.INFO_PATH, '/api/harness/distribution/info')
})

test('apply 注册一条匿名只读路由，并通过 ctx.effect 可清理', () => {
  const { routes, effects, ctx } = fakeCtx()
  host.apply(ctx)
  assert.equal(routes.length, 1)
  const route = routes[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/api/harness/distribution/info')
  assert.equal(route.auth, 'anonymous')
  assert.equal(effects.length, 1)
  assert.equal(typeof effects[0].dispose, 'function')
  const { status, headers, body } = callHandler(route)
  assert.equal(status, 200)
  assert.equal(headers['content-type'], 'application/json; charset=utf-8')
  assert.deepEqual(JSON.parse(body), {
    ok: true,
    module: 'distribution',
    rowId: 'harness-distribution',
    rowName: 'dsh-harness/distribution',
  })
})
