// modules/context-domains/test/context-domains.host.test.mjs
// 宿主行与冻结面的行为（node --test，不起 DSH）：行 id / inject、路由形状与鉴权级别、
// 数据目录落盘位置、响应信封与错误码。
//
// 这些断言是 CT1 的「鉴权级别 / 路由 / 存储键」回归红线：
//   - 把 `auth: 'required'` 改成 `anonymous` → 「路由在认证栅栏里」那条红；
//   - 把前缀或方法键改掉 → 路由与 404 两条红；
//   - 把数据目录改成 `$DSH_HOME/dsh-harness/modules/context-domains/` → 路径那条红。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { apply, inject, name } from '../src/host/index.ts'
import { registerHttp } from '../src/host/http/router.ts'
import { dataDir, stateFile } from '../src/host/paths.ts'
import { createStore, emptyDocument } from '../src/host/store.ts'

const PEER = { id: 'test-peer' }

async function withHome(prefix, run) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    await run(dir)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
}

/** 假 ctx：捕获路由、effect，按 services 表回答 ctx.get。 */
function makeCtx(services = {}) {
  const routes = []
  const effects = []
  const warns = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          route.__disposed = true
        }
      },
    },
    effect(factory, label) {
      effects.push({ label, dispose: factory() })
      return () => {}
    },
    get(serviceName) {
      return services[serviceName]
    },
    logger: { info() {}, warn: (message) => warns.push(message), error() {} },
  }
  return { ctx, routes, effects, warns }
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

/** 发一条请求到捕获到的 prefix 路由；第三参传 peer 表示 DSH 0.3 已准入。 */
async function call(route, { method = 'GET', url = '/context-domains/api/health', body, noPeer = false } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const request = {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
  const res = makeResponse()
  // DSH 0.3 的第三参是准入后的 peer；noPeer 模拟「WebServer 没放行」（第三参 undefined）。
  await route.handler(request, res, noPeer ? undefined : PEER)
  let payload
  try {
    payload = JSON.parse(res.body)
  } catch {
    payload = undefined
  }
  return { status: res.statusCode, payload, res }
}

function makeDeps(store) {
  return {
    store:
      store ?? {
        file: '/tmp/does-not-matter/state.json',
        document: () => ({ ...emptyDocument(), compaction: {} }),
      },
    config: {},
    logger: { info() {}, warn() {}, error() {} },
  }
}

test('行形状：name 是行 id harness-context，inject 只要 webServer（可选服务不进 inject）', () => {
  assert.equal(name, 'harness-context')
  assert.deepEqual(inject, ['webServer'])
  assert.equal(typeof apply, 'function')
})

test('路由冻结面：prefix /context-domains/api，鉴权级别 required，整棵子树在认证栅栏里', () => {
  const { ctx, routes } = makeCtx()
  registerHttp(ctx, makeDeps())
  assert.equal(routes.length, 1, '一条 prefix 路由覆盖整棵 /context-domains/api 子树')
  const route = routes[0]
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/context-domains/api')
  assert.equal(route.auth, 'required', '鉴权级别是冻结面：不能是 anonymous')
})

test('鉴权：没有 peer 一律 401（fail-closed），有 peer 才拿到 JSON 响应', async () => {
  const { ctx, routes } = makeCtx()
  registerHttp(ctx, makeDeps())
  const route = routes[0]

  const denied = await call(route, { noPeer: true })
  assert.equal(denied.status, 401, '没有准入凭据必须 401')
  assert.equal(denied.res.ended, true)

  const allowed = await call(route, {})
  assert.equal(allowed.status, 200)
  assert.equal(allowed.payload.ok, true)
  assert.equal(allowed.payload.value.plugin, 'context-domains')
  assert.equal(allowed.res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(allowed.res.headers['cache-control'], 'no-store')
})

test('响应信封与错误码：未知路由 404 not-found，缺字段 400 bad-request，坏 JSON 400 bad-request', async () => {
  const { ctx, routes } = makeCtx()
  registerHttp(ctx, makeDeps())
  const route = routes[0]

  const missing = await call(route, { method: 'GET', url: '/context-domains/api/nope' })
  assert.equal(missing.status, 404)
  assert.deepEqual(missing.payload, {
    ok: false,
    error: { code: 'not-found', message: 'no route for GET /nope' },
  })

  const noTokens = await call(route, { method: 'POST', url: '/context-domains/api/compaction', body: {} })
  assert.equal(noTokens.status, 400)
  assert.equal(noTokens.payload.ok, false)
  assert.equal(noTokens.payload.error.code, 'bad-request')
  assert.equal(noTokens.payload.error.message, 'tokens or budgetTokens is required')

  // 空体 = {}：同样按缺字段 400（读体逻辑不能把空体当坏 JSON）
  const emptyBody = await call(route, { method: 'POST', url: '/context-domains/api/compaction' })
  assert.equal(emptyBody.status, 400)
  assert.equal(emptyBody.payload.error.code, 'bad-request')

  // 坏 JSON → 400 bad-request（不是 500）
  const badRoute = makeResponse()
  await route.handler(
    {
      method: 'POST',
      url: '/context-domains/api/compaction',
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('{not json')
      },
    },
    badRoute,
    PEER,
  )
  assert.equal(badRoute.statusCode, 400)
  assert.equal(JSON.parse(badRoute.body).error.code, 'bad-request')
})

test('入口可重入：apply 注册路由与 effect，运行时数据落在 $DSH_HOME/context-domains/', async () => {
  await withHome('cdx-host-', async (home) => {
    const { ctx, routes, effects } = makeCtx()
    const handle = await apply(ctx, {})
    assert.equal(routes.length, 1, 'apply 注册了那条 prefix 路由')
    assert.equal(routes[0].path, '/context-domains/api')
    assert.equal(routes[0].auth, 'required')
    const labels = effects.map((effect) => effect.label)
    // 自检 effect 在 `apply` 里同步挂（`createRuntime` 的 effect 排在它之后）：
    // 若把自检挂到 `await createRuntime(...)` 之后，cordis 会记「Invalid effect」整行 FAILED（K5b 实测）。
    assert.deepEqual(labels, [
      'harness-context: self-check',
      'context-domains: observe blank cache',
      'context-domains: Agent presets',
      'context-domains: api routes',
      'context-domains: compaction budget',
      'context-domains: preset mask',
    ])
    assert.equal(typeof effects[0].dispose, 'function')
    assert.equal(typeof effects[1].dispose, 'function', '空白核实缓存挂 ctx.effect 清空')
    assert.equal(typeof effects[4].dispose, 'function', '压缩预算的定时器返回 disposer')
    assert.equal(typeof effects[5].dispose, 'function', '遮罩有 disposeAll')
    assert.equal(handle.store.file, path.join(home, 'context-domains', 'state.json'))
    // 路由 effect 的撤销回调来自假 webServer.register
    assert.equal(typeof effects[3].dispose, 'function')
    // 销毁：还回原生 config、清定时器都不抛
    for (const effect of effects) {
      if (typeof effect.dispose === 'function') effect.dispose()
    }
  })
})

test('数据目录冻结：state.json 在 $DSH_HOME/context-domains/ 下（不是内核给新模块的默认数据目录）', async () => {
  const env = { DSH_HOME: '/tmp/cdx-frozen-home' }
  assert.equal(dataDir(env), path.join('/tmp/cdx-frozen-home', 'context-domains'))
  assert.equal(stateFile(env), path.join('/tmp/cdx-frozen-home', 'context-domains', 'state.json'))
  assert.ok(
    !stateFile(env).includes(path.join('dsh-harness', 'modules')),
    '数据目录不能改到 $DSH_HOME/dsh-harness/modules/<id>/：旧 state.json 与 disabled 目录都在 context-domains/ 下',
  )
  assert.equal(dataDir({}), path.join(homedir(), '.dsh', 'context-domains'), '空 DSH_HOME 回落到 ~/.dsh')
})

test('落盘：state.json 走原子写（0600、2 空格缩进 + 末尾换行），key 与旧包一致', async () => {
  await withHome('cdx-store-shape-', async (home) => {
    const file = path.join(home, 'context-domains', 'state.json')
    const store = createStore({ file })
    await store.load()
    await store.mutate((doc) => {
      doc.compaction = { budgetTokens: 300_000, at: 1 }
      doc.disabledSkills = [{ root: 'dsh', name: 'imgurl', at: 2 }]
      doc.disabledPlugins = [{ provider: 'dsh-horon', entryId: 'e1', at: 3, pending: true }]
      doc.providerPlugins = { 'dsh-office': 'e2' }
      doc.hiddenPresetSkills = ['dsh-doc']
      doc.skillPresets = [{ id: 'p1', name: '精简', keep: ['imgurl'], at: 4 }]
      doc.sessionPresets = { s1: 'p1' }
    }, 'shape')
    const text = await readFile(file, 'utf8')
    assert.ok(text.endsWith('\n'), '末尾有换行')
    const parsed = JSON.parse(text)
    assert.deepEqual(Object.keys(parsed), [
      'version',
      'compaction',
      'disabledSkills',
      'disabledPlugins',
      'providerPlugins',
      'hiddenPresetSkills',
      'skillPresets',
      'sessionPresets',
      'workspacePresets',
      'updatedAt',
    ])
    assert.equal(parsed.version, 8, '文档版本 v8 冻结')
    assert.deepEqual(parsed.skillPresets[0].keep, ['imgurl'])
    assert.equal(parsed.sessionPresets.s1, 'p1')
  })
})
