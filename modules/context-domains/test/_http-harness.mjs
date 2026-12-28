// 共用测试夹具：临时 DSH_HOME、假请求/响应、可注入依赖的 registerHttp 装配。
// 文件名不带 .test.，不会被 node --test 当成测试文件。
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { registerHttp } from '../src/host/http/router.ts'
import { createStore } from '../src/host/store.ts'

/** 建一个临时 DSH_HOME 并设到 process.env；返回 restore 用于测试收尾。 */
export function makeHome(prefix = 'cdx-http-') {
  const home = mkdtempSync(path.join(tmpdir(), prefix))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  return {
    home,
    restore() {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export function makeResponse() {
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

export function makeRequest({ method = 'GET', url = '/context-domains/api/health', body, headers = {} } = {}) {
  const chunks = []
  if (body !== undefined) {
    chunks.push(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
  }
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

export async function callRoute(route, request = {}) {
  const res = makeResponse()
  await route.handler(makeRequest(request), res, request.peer ?? { id: 'test-peer' })
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch {
    payload = undefined
  }
  return { status: res.statusCode, payload, res }
}

export function makeRoute({ services = {}, store, budget, presetMasker } = {}) {
  let route
  const ctx = {
    connection: {},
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
    get(name) {
      return services[name]
    },
  }
  const deps = {
    store,
    config: {},
    budget,
    presetMasker,
    logger: { warn() {}, info() {}, error() {} },
  }
  registerHttp(ctx, deps)
  return route
}

/** 用真实 createStore 建一个可落盘的 store；seed 会先写进 state.json。 */
export async function makeStore(seed, name = 'state.json') {
  const dir = mkdtempSync(path.join(process.env.DSH_HOME, 'store-'))
  const file = path.join(dir, name)
  if (seed !== undefined) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(seed, null, 2))
  }
  const store = createStore({ file })
  await store.load()
  return store
}

export function fakeBudget(statusValue) {
  const value = statusValue ?? {
    budgetTokens: 300000,
    tokens: 3,
    stepTokens: 100000,
    minTokens: 200000,
    maxTokens: 10000000,
    engines: 0,
    targets: [],
    degraded: [],
  }
  const calls = { refresh: 0, status: 0 }
  return {
    calls,
    refresh() {
      calls.refresh += 1
    },
    status() {
      calls.status += 1
      return value
    },
  }
}

export function fakeMasker(statusValue) {
  const value = statusValue ?? { agents: 0, masked: 0, degraded: [] }
  const calls = { applyAll: 0, status: 0 }
  return {
    calls,
    async applyAll() {
      calls.applyAll += 1
    },
    status() {
      calls.status += 1
      return value
    },
  }
}
