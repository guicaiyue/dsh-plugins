// /api/plugin-updater/state 的返回结构、缓存/304、错误降级、manager 异常与路由注册
// （搬自旧包 packages/dsh-plugin-updater/test/state-http.test.mjs 的 8 条行为；
//  受管清单改成只有 dsh-harness 一项，旧的「两包」断言改成「别包被忽略」的更强断言）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VERSION } from '../src/shared/constants.ts'
import { createUpdater } from '../src/host/updater.ts'
import { classifySource } from '../src/shared/sources.ts'
import { handleStateRequest, registerHttp, STATE_PATH, UPDATE_PATH } from '../src/host/http.ts'

const REPO = 'guicaiyue/dsh-plugins'
const ENTRY = { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }
const HORON = { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' }

function asset(tag, name, extra = {}) {
  return {
    name,
    browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
    size: 1234,
    updated_at: '2026-12-18T00:00:00Z',
    ...extra,
  }
}

function release(tag, assets, extra = {}) {
  return {
    id: tag.length,
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
    published_at: '2026-12-18T00:00:00Z',
    assets,
    ...extra,
  }
}

function releaseList() {
  return [
    release('dsh-harness-v0.1.4', [asset('dsh-harness-v0.1.4', 'dsh-harness-0.1.4.tgz')]),
    release('dsh-harness-v0.1.5', [asset('dsh-harness-v0.1.5', 'dsh-harness-0.1.5.tgz')]),
    release('dsh-horon-v1.6.6', [asset('dsh-horon-v1.6.6', 'dsh-horon-1.6.6.tgz')]),
  ]
}

function bundle(overrides = {}) {
  return {
    name: ENTRY.name,
    installed: true,
    version: '0.1.4',
    availability: 'profile',
    source: 'dsh-harness@0.1.4',
    enabled: true,
    ...overrides,
  }
}

function fakeManager({ bundles = [bundle()] } = {}) {
  return {
    async listBundles({ names } = {}) {
      return bundles.filter((item) => names === undefined || names.includes(item.name))
    },
    async installBundle() {
      return { application: 'applied', enabled: true, stage: 'enable' }
    },
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

test('GET /api/plugin-updater/state：返回结构固定且字段齐全', async () => {
  const listCalls = []
  const manager = {
    async listBundles({ names } = {}) {
      listCalls.push(names)
      return [bundle()]
    },
    async installBundle() {
      return { application: 'applied' }
    },
  }
  const calls = []
  let nowMs = Date.parse('2026-12-18T01:00:00Z')
  const updater = createUpdater({
    // 旧配置里还写着 dsh-horon：它必须被忽略并 warn（受管清单只有 dsh-harness）
    config: { managed: [ENTRY, HORON], githubToken: 'secret-token' },
    getManager: () => manager,
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init?.headers })
      return jsonResponse(releaseList(), 200, { etag: '"e1"', 'x-ratelimit-remaining': '42' })
    },
    now: () => nowMs,
  })

  const response = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state?refresh=1'),
    updater,
  )
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const payload = await response.json()
  assert.equal(payload.ok, true)
  const state = payload.value

  assert.deepEqual(Object.keys(state).sort(), [
    'allowPrerelease',
    'checkedAt',
    'errors',
    'fetchedAt',
    'fromCache',
    'manager',
    'packages',
    'rateLimitRemaining',
    'repo',
    'schemaVersion',
    'stale',
  ])
  assert.equal(state.schemaVersion, 1)
  assert.equal(state.repo, REPO)
  assert.equal(state.checkedAt, new Date(nowMs).toISOString())
  assert.equal(state.fetchedAt, new Date(nowMs).toISOString())
  assert.equal(state.fromCache, false)
  assert.equal(state.stale, false)
  assert.equal(state.rateLimitRemaining, 42)
  assert.equal(state.allowPrerelease, false)
  assert.deepEqual(state.manager, { available: true, error: null })
  assert.deepEqual(state.errors, [])
  assert.equal(state.packages.length, 1, '只受管本合包；旧配置里的别包被忽略')
  assert.deepEqual(listCalls, [[ENTRY.name]])

  const [self] = state.packages
  assert.deepEqual(Object.keys(self).sort(), [
    'action',
    'availability',
    'bundleError',
    'dir',
    'enabled',
    'installed',
    'installedVersion',
    'latest',
    'name',
    'pack',
    'source',
    'sourceKind',
    'status',
  ])
  assert.deepEqual(Object.keys(self.latest).sort(), [
    'assetName',
    'assetSize',
    'assetUrl',
    'prerelease',
    'publishedAt',
    'releaseId',
    'releaseUrl',
    'tag',
    'updatedAt',
    'version',
    'versionedTag',
  ])
  assert.equal(self.dir, 'dsh-harness')
  assert.equal(self.name, ENTRY.name)
  assert.equal(self.pack, 'dsh-harness')
  assert.equal(self.installed, true)
  assert.equal(self.installedVersion, '0.1.4')
  assert.equal(self.availability, 'profile')
  assert.equal(self.source, 'dsh-harness@0.1.4')
  assert.equal(self.sourceKind, 'npm')
  assert.equal(self.enabled, true)
  assert.equal(self.bundleError, null)
  assert.equal(self.status, 'update')
  assert.equal(self.action, 'update')
  assert.equal(self.latest.version, '0.1.5')
  assert.equal(self.latest.assetName, 'dsh-harness-0.1.5.tgz')
  assert.equal(self.latest.versionedTag, true)

  // 请求 GitHub 的 URL / 请求头；token 只进 Host 请求，不回给浏览器
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `https://api.github.com/repos/${REPO}/releases?per_page=100`)
  assert.equal(calls[0].headers.accept, 'application/vnd.github+json')
  assert.equal(calls[0].headers['user-agent'], `dsh-plugin-updater/${VERSION}`)
  assert.equal(calls[0].headers['x-github-api-version'], '2022-11-28')
  assert.equal(calls[0].headers.authorization, 'Bearer secret-token')
  assert.equal('if-none-match' in calls[0].headers, false)
  assert.equal(JSON.stringify(payload).includes('secret-token'), false)

  // TTL 内复用缓存；过期重取；?refresh=1 与 POST {refresh:true} 强制刷新
  const cached = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state'),
    updater,
  )
  assert.equal((await cached.json()).value.fromCache, true)
  assert.equal(calls.length, 1)

  nowMs += 30_001
  const fresh = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state'),
    updater,
  )
  assert.equal((await fresh.json()).value.fromCache, false)
  assert.equal(calls.length, 2)

  const forced = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state?refresh=1'),
    updater,
  )
  assert.equal((await forced.json()).value.fromCache, false)
  assert.equal(calls.length, 3)

  const posted = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state', {
      method: 'POST',
      body: JSON.stringify({ refresh: true }),
    }),
    updater,
  )
  assert.equal((await posted.json()).value.fromCache, false)
  assert.equal(calls.length, 4)

  const postedNoForce = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state', { method: 'POST', body: '{}' }),
    updater,
  )
  assert.equal((await postedNoForce.json()).value.fromCache, true)
  assert.equal(calls.length, 4)
})

test('state 缓存：TTL 内复用、过期重取、304 续期且保留旧清单', async () => {
  let nowMs = Date.parse('2026-12-18T01:00:00Z')
  let mode = 'ok'
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init?.headers })
    if (mode === 'ok') return jsonResponse(releaseList(), 200, { etag: '"e1"' })
    if (mode === '304') return new Response(null, { status: 304 })
    throw new Error('unexpected')
  }
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => fakeManager(),
    fetchImpl,
    now: () => nowMs,
  })
  const first = await updater.state({ force: true })
  assert.equal(first.fromCache, false)
  assert.equal(first.stale, false)
  assert.equal(first.fetchedAt, new Date(nowMs).toISOString())

  const cached = await updater.state()
  assert.equal(cached.fromCache, true)
  assert.equal(calls.length, 1)

  nowMs += 30_000
  mode = '304'
  const revalidated = await updater.state()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].headers['if-none-match'], '"e1"')
  assert.equal(revalidated.fromCache, true)
  assert.equal(revalidated.stale, false)
  assert.equal(revalidated.packages[0].latest.version, '0.1.5')
  assert.equal(revalidated.fetchedAt, first.fetchedAt)

  const after = await updater.state()
  assert.equal(after.fromCache, true)
  assert.equal(calls.length, 2)
})

test('state：GitHub 非 2xx / 非数组 / 网络错误 → stale + errors，不抛错', async () => {
  const cases = [
    [
      async () => jsonResponse({ message: 'API rate limit exceeded' }, 403),
      'GitHub API 403: API rate limit exceeded',
    ],
    [async () => new Response('Bad Gateway', { status: 502 }), 'GitHub API 502: Bad Gateway'],
    [
      async () => jsonResponse({ not: 'an array' }, 200),
      'GitHub API returned a non-array release list',
    ],
    [
      async () => {
        throw new Error('network down')
      },
      'network down',
    ],
  ]
  for (const [fetchImpl, expected] of cases) {
    const updater = createUpdater({
      config: { managed: [ENTRY] },
      getManager: () => fakeManager(),
      fetchImpl,
    })
    const state = await updater.state({ force: true })
    assert.equal(state.stale, true)
    assert.equal(state.fromCache, false)
    assert.equal(state.fetchedAt, null)
    assert.equal(state.rateLimitRemaining, null)
    assert.equal(state.errors.length, 1)
    assert.deepEqual(state.errors[0], {
      scope: 'github-releases',
      message: expected,
      stale: true,
    })
    assert.equal(state.packages[0].latest, null)
    assert.equal(state.packages[0].status, 'unavailable')
    assert.equal(state.packages[0].action, null)
  }
})

test('state：刷新失败保留旧缓存并标 stale，错误带 stale=true', async () => {
  let fail = false
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => fakeManager(),
    fetchImpl: async () => {
      if (fail) throw new Error('network down')
      return jsonResponse(releaseList(), 200, { etag: '"e"' })
    },
    now: () => 5000,
  })
  const ok = await updater.state({ force: true })
  fail = true
  const stale = await updater.state({ force: true })
  assert.equal(stale.stale, true)
  assert.equal(stale.fromCache, true)
  assert.equal(stale.fetchedAt, ok.fetchedAt)
  assert.deepEqual(stale.errors[0], {
    scope: 'github-releases',
    message: 'network down',
    stale: true,
  })
  assert.equal(stale.packages[0].latest.version, '0.1.5')
})

test('state：manager 异常/缺方法/缺 installBundle 如实降级，bundle 错误码透出', async () => {
  let manager
  const make = () =>
    createUpdater({
      config: { managed: [ENTRY, HORON] },
      getManager: () => manager,
      fetchImpl: async () => jsonResponse(releaseList()),
      now: () => 1000,
    })

  manager = {
    async listBundles() {
      throw new Error('list broke')
    },
    async installBundle() {},
  }
  let state = await make().state({ force: true })
  assert.equal(state.manager.available, false)
  assert.equal(state.manager.error, 'list broke')
  assert.deepEqual(state.errors, [{ scope: 'plugin-manager', message: 'list broke', stale: false }])
  assert.equal(state.packages[0].status, 'unknown')
  assert.equal(state.packages[0].action, null)

  manager = { async installBundle() {} }
  state = await make().state({ force: true })
  assert.equal(state.manager.available, false)
  assert.equal(state.manager.error, 'pluginManager service unavailable')
  assert.deepEqual(state.errors, [])
  assert.equal(state.packages[0].status, 'unknown')

  manager = { async listBundles() { return [] } }
  state = await make().state({ force: true })
  assert.equal(state.manager.available, false)
  assert.equal(state.manager.error, null)
  assert.equal(state.packages[0].status, 'unknown')
  assert.equal(state.packages[0].action, null)

  manager = {
    async listBundles() {
      return [
        {
          name: ENTRY.name,
          installed: false,
          availability: 'profile',
          source: 'link:/tmp/x',
          enabled: false,
          error: { code: 'broken-link' },
        },
      ]
    },
    async installBundle() {},
  }
  state = await make().state({ force: true })
  assert.equal(state.packages.length, 1)
  assert.equal(state.packages[0].bundleError, 'broken-link')
  assert.equal(state.packages[0].status, 'not-installed')
  assert.equal(state.packages[0].action, 'install')
})

test('classifySource：内置/未知/本地/Release/URL/git/npm 的判定边界', () => {
  assert.equal(classifySource('', 'installation'), 'built-in')
  assert.equal(classifySource(undefined, 'installation'), 'built-in')
  assert.equal(classifySource('', 'profile'), 'unknown')
  assert.equal(classifySource('   ', 'profile'), 'unknown')
  assert.equal(classifySource('link:/tmp/x', 'profile'), 'local')
  assert.equal(classifySource('file:/tmp/x.tgz', 'profile'), 'local')
  assert.equal(
    classifySource('https://github.com/a/b/releases/download/t/a-1.tgz', 'profile'),
    'release',
  )
  assert.equal(classifySource('https://example.test/a.tar.gz?x=1', 'profile'), 'release')
  assert.equal(classifySource('https://example.test/a.tgz#frag', 'profile'), 'release')
  assert.equal(classifySource('https://example.test/a.zip', 'profile'), 'url')
  assert.equal(classifySource('https://example.test/a.tgz/extra', 'profile'), 'url')
  assert.equal(classifySource('git+https://github.com/a/b.git', 'profile'), 'git')
  assert.equal(classifySource('github:a/b#main', 'profile'), 'git')
  assert.equal(classifySource('@xirizhi/dsh-leftpanel@0.1.4', 'profile'), 'npm')
  assert.equal(classifySource('1.2.3', 'profile'), 'npm')
  assert.equal(classifySource(42, 'profile'), 'unknown')
})

test('http：缺 url / 大小写方法 / POST 非对象 body / 405 / state 抛错 500', async () => {
  const forces = []
  const stub = {
    async state({ force }) {
      forces.push(force)
      return { force }
    },
  }
  const noUrl = await handleStateRequest({ method: 'GET' }, stub)
  assert.equal(noUrl.status, 200)
  assert.equal((await noUrl.json()).value.force, false)
  assert.deepEqual(forces, [false])

  const upper = await handleStateRequest(
    { method: 'get', url: 'http://localhost/x?refresh=1' },
    stub,
  )
  assert.equal(upper.status, 200)
  assert.equal((await upper.json()).value.force, true)

  const postNull = await handleStateRequest(
    new Request('http://localhost/x', { method: 'POST', body: 'null' }),
    stub,
  )
  assert.equal(postNull.status, 200)
  assert.equal((await postNull.json()).value.force, false)

  const postArray = await handleStateRequest(
    new Request('http://localhost/x', { method: 'POST', body: '[1,2]' }),
    stub,
  )
  assert.equal(postArray.status, 200)
  assert.equal((await postArray.json()).value.force, false)

  const put = await handleStateRequest(new Request('http://localhost/x', { method: 'PUT' }), stub)
  assert.equal(put.status, 405)
  assert.equal((await put.json()).error.code, 'method-not-allowed')

  const failing = {
    async state() {
      throw new Error('state exploded')
    },
  }
  const failed = await handleStateRequest(new Request('http://localhost/x'), failing)
  assert.equal(failed.status, 500)
  assert.deepEqual(await failed.json(), {
    ok: false,
    error: { code: 'state-failed', message: 'state exploded' },
  })
})

test('registerHttp：注册状态与更新两条路由；缺 connection/fetch 静默跳过；注册抛错记 warn', async () => {
  const updater = {
    config: { managed: [ENTRY] },
    async state() {
      return { ok: true }
    },
    async updatePackage() {
      return { status: 'updated', name: ENTRY.name, from: '0.1.4', to: '0.1.5', sourceUrl: 'x', result: null }
    },
  }
  const registered = []
  const ctx = {
    inject(names, callback) {
      assert.deepEqual(names, ['connection'])
      callback({
        connection: {
          fetch: {
            register(config) {
              registered.push(config)
              return () => {}
            },
          },
        },
        effect(run) {
          return run()
        },
      })
    },
    effect(run) {
      return run()
    },
  }
  registerHttp(ctx, updater, { warn() {} })
  assert.equal(registered.length, 2)
  const [stateRoute, updateRoute] = registered
  assert.equal(stateRoute.path, STATE_PATH)
  assert.deepEqual(stateRoute.methods, ['GET', 'POST'])
  assert.equal(stateRoute.requestBody, 'buffered')
  assert.equal(updateRoute.path, UPDATE_PATH)
  assert.deepEqual(updateRoute.methods, ['POST'])
  assert.equal(updateRoute.requestBody, 'buffered')
  const response = await stateRoute.fetch(new Request('http://localhost/api/plugin-updater/state'))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, value: { ok: true } })

  const updated = await updateRoute.fetch(
    new Request('http://localhost/api/plugin-updater/update', {
      method: 'POST',
      body: JSON.stringify({ name: 'dsh-harness' }),
    }),
  )
  assert.equal(updated.status, 200)
  assert.equal((await updated.json()).value.results[0].status, 'updated')

  registerHttp(
    { inject(names, callback) { callback({ connection: undefined, effect: (run) => run() }) } },
    updater,
    { warn() {} },
  )
  registerHttp(
    { inject(names, callback) { callback({ connection: {}, effect: (run) => run() }) } },
    updater,
    { warn() {} },
  )

  let ctxEffectCalls = 0
  const ctxWithoutScopedEffect = {
    inject(names, callback) {
      callback({ connection: { fetch: { register() { return () => {} } } } })
    },
    effect(run) {
      ctxEffectCalls += 1
      return run()
    },
  }
  registerHttp(ctxWithoutScopedEffect, updater, { warn() {} })
  assert.equal(ctxEffectCalls, 1)

  const warnLogs = []
  registerHttp(
    {
      inject(names, callback) {
        callback({
          connection: {
            fetch: {
              register() {
                throw new Error('dup route')
              },
            },
          },
          effect: (run) => run(),
        })
      },
    },
    updater,
    { warn: (message) => warnLogs.push(message) },
  )
  assert.equal(warnLogs.length, 1)
  assert.match(warnLogs[0], /update route registration skipped: dup route/)
})
