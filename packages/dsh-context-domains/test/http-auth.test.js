// 前缀 HTTP 路由的准入栅栏要同时支持 DSH 0.2 和 0.3：
//   0.2：handler(req, res)，connection.requestRejection(req) 返回 undefined 或拒绝状态码；
//   0.3：WebServer 先按默认 required auth 准入，handler(req, res, peer) 带 peer；
//        connection.requestRejection 已移除。
// 两者都没有时必须 fail-closed（401），不能静默放行。
import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHttp } from '../lib/http.js'

function makeRoute(connection) {
  let route
  const ctx = {
    connection,
    webServer: {
      register(value) {
        route = value
        return () => {}
      },
    },
    effect(run) {
      const dispose = run()
      return typeof dispose === 'function' ? dispose : () => {}
    },
  }
  const deps = {
    store: { file: 'test-state.json', document: () => ({ domains: [], sessions: {} }) },
    config: { skillGate: 'shadow', tokenEstimate: 1 },
    applier: {
      entries: new Map(),
      statusOf: async () => ({ live: false, effective: { skills: [], tools: [] } }),
    },
    logger: { warn() {}, info() {}, error() {} },
  }
  registerHttp(ctx, deps)
  return route
}

function makeResponse() {
  return {
    statusCode: 200,
    headersSent: false,
    headers: {},
    body: '',
    ended: false,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers ?? {}
      this.headersSent = true
    },
    end(body = '') {
      this.ended = true
      this.body = String(body ?? '')
    },
  }
}

function makeRequest() {
  return {
    method: 'GET',
    url: '/context-domains/api/health',
    headers: {},
    async *[Symbol.asyncIterator]() {},
  }
}

const peer = { id: 'test-peer' }

test('DSH 0.3：没有 requestRejection、有 peer，请求放行', async () => {
  const route = makeRoute({})
  const res = makeResponse()
  await route.handler(makeRequest(), res, peer)
  assert.equal(res.statusCode, 200)
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.value.plugin, 'context-domains')
})

test('DSH 0.3：没有 requestRejection、没有 peer，fail-closed 401', async () => {
  const route = makeRoute({})
  const res = makeResponse()
  await route.handler(makeRequest(), res)
  assert.equal(res.statusCode, 401)
  assert.equal(res.ended, true)
})

test('DSH 0.3：connection 服务不存在、有 peer，仍放行', async () => {
  const route = makeRoute(undefined)
  const res = makeResponse()
  await route.handler(makeRequest(), res, peer)
  assert.equal(res.statusCode, 200)
})

test('DSH 0.2：requestRejection 返回状态码，拒绝请求', async () => {
  const route = makeRoute({ requestRejection: () => 403 })
  const res = makeResponse()
  await route.handler(makeRequest(), res)
  assert.equal(res.statusCode, 403)
  assert.equal(res.ended, true)
})

test('DSH 0.2：requestRejection 返回 undefined，放行', async () => {
  const route = makeRoute({ requestRejection: () => undefined })
  const res = makeResponse()
  await route.handler(makeRequest(), res)
  assert.equal(res.statusCode, 200)
})

test('requestRejection 抛错时 fail-closed 503', async () => {
  const route = makeRoute({
    requestRejection: () => {
      throw new Error('boom')
    },
  })
  const res = makeResponse()
  await route.handler(makeRequest(), res)
  assert.equal(res.statusCode, 503)
  assert.equal(res.ended, true)
})
