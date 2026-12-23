// DS1 检查 · 探测 2：假 Release 真走通（检查 + 更新，经真实的 HTTP 路由处理函数）
// 自己起本地 HTTP 服务当 GitHub Releases API + 下载源（不连网），假 pluginManager 真下载、
// 校验 sha256 与解压后的 name/version、写回临时安装目录；用 POST /api/plugin-updater/update
// 与 GET /api/plugin-updater/state 两个真实 handler 驱动。另读真 DSH 的 pluginManager 源码，
// 核对假 manager 模拟的契约（URL spec / expected / enabled / already-installed）在真 DSH 里存在。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const REPO = process.env.DS1_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ds1'
const DSH_PM = process.env.DSH_PM ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-plugin-manager/lib/index.js'
const mod = (rel) => import(pathToFileURL(path.join(REPO, 'modules/distribution', rel)).href)
const { createUpdater } = await mod('src/host/updater.ts')
const { handleStateRequest, handleUpdateRequest, registerHttp, STATE_PATH, UPDATE_PATH } = await mod('src/host/http.ts')

const REPO_SLUG = 'guicaiyue/dsh-plugins'
const V_INSTALLED = '0.1.2'
const V_LATEST = '0.2.0'
const lines = []
let failures = 0
const check = async (name, fn) => {
  try {
    const detail = await fn()
    lines.push(`PASS  ${name}${detail === undefined ? '' : ` — ${detail}`}`)
  } catch (error) {
    failures += 1
    lines.push(`FAIL  ${name} — ${error instanceof Error ? error.message : String(error)}`)
  }
}

const tgzFor = (name, version) => gzipSync(Buffer.from(JSON.stringify({ name, version, files: ['package.json'] })))
const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex')

function asset(tag, name, url, bytes) {
  return { name, browser_download_url: url, size: bytes.length, updated_at: '2026-12-23T00:00:00Z' }
}

function makeCredits(origin, bytes) {
  const versionedUrl = `${origin}/releases/download/dsh-harness-v${V_LATEST}/dsh-harness-${V_LATEST}.tgz`
  const aliasUrl = `${origin}/releases/download/dsh-harness-latest/dsh-harness-${V_LATEST}.tgz`
  const installedUrl = `${origin}/releases/download/dsh-harness-v${V_INSTALLED}/dsh-harness-${V_INSTALLED}.tgz`
  const release = (tag, assets, extra = {}) => ({
    id: tag.length,
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `${origin}/releases/tag/${tag}`,
    published_at: '2026-12-23T00:00:00Z',
    assets,
    ...extra,
  })
  const versioned = [
    release(`dsh-harness-v${V_INSTALLED}`, [
      asset(`dsh-harness-v${V_INSTALLED}`, `dsh-harness-${V_INSTALLED}.tgz`, installedUrl, bytes),
    ]),
    release(`dsh-harness-v${V_LATEST}`, [
      asset(`dsh-harness-v${V_LATEST}`, `dsh-harness-${V_LATEST}.tgz`, versionedUrl, bytes),
      asset(`dsh-harness-v${V_LATEST}`, 'dsh-harness.tgz', `${origin}/releases/download/dsh-harness-v${V_LATEST}/dsh-harness.tgz`, bytes),
    ]),
    release('dsh-harness-v0.3.0', [asset('dsh-harness-v0.3.0', 'dsh-harness-0.3.0.tgz', `${origin}/x/0.3.0.tgz`, bytes)], { draft: true }),
    release('dsh-harness-v0.2.1-rc.1', [asset('dsh-harness-v0.2.1-rc.1', 'dsh-harness-0.2.1-rc.1.tgz', `${origin}/x/rc.tgz`, bytes)]),
    release('dsh-leftpanel-v9.9.9', [asset('dsh-leftpanel-v9.9.9', 'dsh-leftpanel-9.9.9.tgz', `${origin}/x/lp.tgz`, bytes)]),
  ]
  const aliasOnly = [
    release('dsh-harness-latest', [
      asset('dsh-harness-latest', `dsh-harness-${V_LATEST}.tgz`, aliasUrl, bytes),
      asset('dsh-harness-latest', 'dsh-harness.tgz', `${origin}/dsh-harness.tgz`, bytes),
    ]),
  ]
  const otherOnly = [
    release('dsh-leftpanel-v9.9.9', [asset('dsh-leftpanel-v9.9.9', 'dsh-leftpanel-9.9.9.tgz', `${origin}/x/lp.tgz`, bytes)]),
  ]
  return { versioned, aliasOnly, otherOnly, versionedUrl, aliasUrl }
}

async function startMock({ mode = 'ok' } = {}) {
  const payload = tgzFor('dsh-harness', V_LATEST)
  const tampered = tgzFor('dsh-harness', '9.9.9')
  const requests = []
  let state = { mode }
  let origin = ''
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin)
    requests.push(`${request.method ?? 'GET'} ${url.pathname}${url.search}`)
    if (url.pathname === `/repos/${REPO_SLUG}/releases`) {
      const credits = makeCredits(origin, payload)
      const body =
        state.mode === 'alias-only'
          ? credits.aliasOnly
          : state.mode === 'no-release'
            ? credits.otherOnly
            : credits.versioned
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        etag: '"fake-release-etag"',
        'x-ratelimit-remaining': '7',
      })
      response.end(JSON.stringify(body))
      return
    }
    if (url.pathname.startsWith('/releases/download/') && url.pathname.endsWith('.tgz')) {
      if (state.mode === 'missing-asset') {
        response.writeHead(404, { 'content-type': 'text/plain' })
        response.end('asset missing')
        return
      }
      const bytes = state.mode === 'tampered' ? tampered : payload
      response.writeHead(200, { 'content-type': 'application/gzip', 'content-length': bytes.length })
      response.end(bytes)
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('not found')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  return {
    origin,
    payload,
    digest: digestOf(payload),
    requests,
    setMode(next) {
      state = { mode: next }
    },
    credits: () => makeCredits(origin, payload),
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function fakeManager({ origin, digest, installDir, requests }) {
  const calls = []
  return {
    calls,
    async listBundles({ names } = {}) {
      calls.push({ op: 'listBundles', names })
      return [
        {
          name: 'dsh-harness',
          installed: true,
          version: V_INSTALLED,
          availability: 'profile',
          source: `${origin}/releases/download/dsh-harness-v${V_INSTALLED}/dsh-harness-${V_INSTALLED}.tgz`,
          enabled: true,
        },
      ]
    },
    async installBundle(spec, options) {
      calls.push({ op: 'installBundle', spec, options })
      const response = await fetch(spec)
      requests.push(`GET ${new URL(spec).pathname}`)
      if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      const actual = digestOf(bytes)
      if (actual !== digest) throw new Error(`checksum mismatch: expected sha256:${digest}, got sha256:${actual}`)
      const manifest = JSON.parse(gunzipSync(bytes).toString('utf8'))
      if (manifest.name !== options.expected.name || manifest.version !== options.expected.version) {
        throw new Error(`tarball integrity check failed: ${manifest.name}@${manifest.version} != ${options.expected.name}@${options.expected.version}`)
      }
      const target = path.join(installDir, manifest.name, manifest.version)
      await mkdir(target, { recursive: true })
      await writeFile(path.join(target, `dsh-harness-${manifest.version}.tgz`), bytes)
      await writeFile(path.join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      return { application: 'applied', enabled: options.enabled, stage: 'enable' }
    },
  }
}

const post = (url, body) =>
  new Request(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

// ── A. 检查 + 更新（版本化标签） ───────────────────────────────────────────────
await check('假 Release：GET /state 解析最新版（跳过草稿/预发布/别包），POST /update 走 installBundle 并落盘', async () => {
  const server = await startMock()
  const installDir = await mkdtemp(path.join(tmpdir(), 'chk-ds1-ok-'))
  try {
    const manager = fakeManager({ origin: server.origin, digest: server.digest, installDir, requests: server.requests })
    const updater = createUpdater({ config: { apiBase: server.origin, repo: REPO_SLUG }, getManager: () => manager })

    // 检查（冻结路由）
    const stateRes = await handleStateRequest(new Request('http://localhost/api/plugin-updater/state?refresh=1'), updater)
    assert.equal(stateRes.status, 200)
    const stateBody = await stateRes.json()
    assert.equal(stateBody.ok, true)
    const state = stateBody.value
    assert.equal(state.packages.length, 1)
    const self = state.packages[0]
    assert.equal(self.name, 'dsh-harness')
    assert.equal(self.latest.version, V_LATEST, '草稿 0.3.0 / 预发布 0.2.1-rc.1 / 别包 9.9.9 都要跳过')
    assert.equal(self.latest.assetName, `dsh-harness-${V_LATEST}.tgz`)
    assert.equal(self.latest.assetUrl, server.credits().versionedUrl)
    assert.equal(self.status, 'update')
    assert.equal(manager.calls.filter((c) => c.op === 'installBundle').length, 0, '检查动作不安装')
    assert.equal(server.requests[0], `GET /repos/${REPO_SLUG}/releases?per_page=100`)

    // 更新（新增路由）
    const updateRes = await handleUpdateRequest(post(UPDATE_PATH, { name: 'dsh-harness' }), updater)
    assert.equal(updateRes.status, 200)
    const updateBody = await updateRes.json()
    assert.equal(updateBody.ok, true)
    const outcome = updateBody.value.results[0]
    assert.equal(outcome.status, 'updated')
    assert.equal(outcome.name, 'dsh-harness')
    assert.equal(outcome.from, V_INSTALLED)
    assert.equal(outcome.to, V_LATEST)
    assert.equal(outcome.sourceUrl, server.credits().versionedUrl)
    const installCall = manager.calls.find((c) => c.op === 'installBundle')
    assert.equal(installCall.spec, server.credits().versionedUrl, '交给 installBundle 的是版本化 URL')
    assert.deepEqual(installCall.options.expected, { name: 'dsh-harness', version: V_LATEST })
    assert.equal(installCall.options.enabled, true)
    assert.ok(server.requests.includes(`GET /releases/download/dsh-harness-v${V_LATEST}/dsh-harness-${V_LATEST}.tgz`))
    // 写回安装目录
    const target = path.join(installDir, 'dsh-harness', V_LATEST)
    assert.equal(digestOf(await readFile(path.join(target, `dsh-harness-${V_LATEST}.tgz`))), server.digest)
    const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8'))
    assert.deepEqual(manifest, { name: 'dsh-harness', version: V_LATEST, files: ['package.json'] })
    return `检查→${V_LATEST}（asset ${self.latest.assetName}）；更新→${outcome.status} ${outcome.from}→${outcome.to}；落盘 ${path.relative(tmpdir(), target)}`
  } finally {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  }
})

// ── B. 只有 -latest 别名标签 ──────────────────────────────────────────────────
await check('假 Release：只有 dsh-harness-latest 别名标签时仍能解析并安装（版本化资产名）', async () => {
  const server = await startMock({ mode: 'alias-only' })
  const installDir = await mkdtemp(path.join(tmpdir(), 'chk-ds1-alias-'))
  try {
    const manager = fakeManager({ origin: server.origin, digest: server.digest, installDir, requests: server.requests })
    const updater = createUpdater({ config: { apiBase: server.origin, repo: REPO_SLUG }, getManager: () => manager })
    const state = (await (await handleStateRequest(new Request('http://localhost/api/plugin-updater/state?refresh=1'), updater)).json()).value
    assert.equal(state.packages[0].latest.version, V_LATEST)
    assert.equal(state.packages[0].latest.versionedTag, false)
    assert.equal(state.packages[0].latest.assetName, `dsh-harness-${V_LATEST}.tgz`)
    assert.equal(state.packages[0].latest.assetUrl, server.credits().aliasUrl)
    const body = await (await handleUpdateRequest(post(UPDATE_PATH, { name: 'dsh-harness' }), updater)).json()
    assert.equal(body.ok, true)
    assert.equal(body.value.results[0].status, 'updated')
    assert.equal(body.value.results[0].sourceUrl, server.credits().aliasUrl)
    const written = await readFile(path.join(installDir, 'dsh-harness', V_LATEST, `dsh-harness-${V_LATEST}.tgz`))
    assert.equal(digestOf(written), server.digest)
    return `别名标签解析 → assetUrl=${server.credits().aliasUrl}，安装成功`
  } finally {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  }
})

// ── C. 无本包 Release ─────────────────────────────────────────────────────────
await check('假 Release：没有本包 Release 时 state 报 unavailable，POST /update 返回 failed 且不落文件', async () => {
  const server = await startMock({ mode: 'no-release' })
  const installDir = await mkdtemp(path.join(tmpdir(), 'chk-ds1-none-'))
  try {
    const manager = fakeManager({ origin: server.origin, digest: server.digest, installDir, requests: server.requests })
    const updater = createUpdater({ config: { apiBase: server.origin, repo: REPO_SLUG }, getManager: () => manager })
    const state = (await (await handleStateRequest(new Request('http://localhost/api/plugin-updater/state?refresh=1'), updater)).json()).value
    assert.equal(state.packages[0].latest, null)
    assert.equal(state.packages[0].status, 'unavailable')
    assert.equal(state.packages[0].action, null)
    const res = await handleUpdateRequest(post(UPDATE_PATH, { name: 'dsh-harness' }), updater)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.ok, false)
    assert.equal(body.value.results[0].status, 'failed')
    assert.match(body.value.results[0].error, /no GitHub Release tarball available for dsh-harness/)
    assert.equal(existsSync(path.join(installDir, 'dsh-harness')), false)
    return `state.status=unavailable；update → failed: ${body.value.results[0].error}`
  } finally {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  }
})

// ── D. 负向：资产 404 / 内容被换 ─────────────────────────────────────────────
await check('假 Release 负向：资产 404 与内容被篡改都原样报错、不落文件；还原后同一调用变绿', async () => {
  const server = await startMock()
  const installDir = await mkdtemp(path.join(tmpdir(), 'chk-ds1-red-'))
  try {
    const manager = fakeManager({ origin: server.origin, digest: server.digest, installDir, requests: server.requests })
    const updater = createUpdater({ config: { apiBase: server.origin, repo: REPO_SLUG }, getManager: () => manager })
    const run = async () => {
      const res = await handleUpdateRequest(post(UPDATE_PATH, { name: 'dsh-harness', refresh: true }), updater)
      return { status: res.status, body: await res.json() }
    }

    server.setMode('missing-asset')
    const missing = await run()
    assert.equal(missing.status, 200)
    assert.equal(missing.body.ok, false)
    assert.equal(missing.body.value.results[0].status, 'failed')
    assert.match(missing.body.value.results[0].error, /download failed: HTTP 404/)
    await assert.rejects(() => stat(path.join(installDir, 'dsh-harness')), /ENOENT/)

    server.setMode('tampered')
    const tampered = await run()
    assert.equal(tampered.body.ok, false)
    assert.match(tampered.body.value.results[0].error, /checksum mismatch: expected sha256:/)
    await assert.rejects(() => stat(path.join(installDir, 'dsh-harness')), /ENOENT/)

    server.setMode('ok')
    const healed = await run()
    assert.equal(healed.body.ok, true)
    assert.equal(healed.body.value.results[0].status, 'updated')
    assert.equal(digestOf(await readFile(path.join(installDir, 'dsh-harness', V_LATEST, `dsh-harness-${V_LATEST}.tgz`))), server.digest)
    return `404 → ${missing.body.value.results[0].error}；篡改 → ${tampered.body.value.results[0].error}；还原 → updated`
  } finally {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  }
})

// ── E. 新路由的请求体/方法/错误码 ─────────────────────────────────────────────
await check('POST /api/plugin-updater/update：方法/JSON/参数校验与错误码', async () => {
  const server = await startMock()
  const installDir = await mkdtemp(path.join(tmpdir(), 'chk-ds1-http-'))
  try {
    const manager = fakeManager({ origin: server.origin, digest: server.digest, installDir, requests: server.requests })
    const updater = createUpdater({ config: { apiBase: server.origin, repo: REPO_SLUG }, getManager: () => manager })

    const getRes = await handleUpdateRequest(new Request('http://localhost/api/plugin-updater/update'), updater)
    assert.equal(getRes.status, 405)
    assert.deepEqual(await getRes.json(), { ok: false, error: { code: 'method-not-allowed', message: 'POST only' } })

    const badJson = await handleUpdateRequest(post(UPDATE_PATH, '{not json'), updater)
    assert.equal(badJson.status, 400)
    assert.deepEqual(await badJson.json(), { ok: false, error: { code: 'invalid-body', message: 'body must be JSON' } })

    for (const body of [{}, { all: false }, { name: '   ' }, [], null, '"x"', 7, true]) {
      const res = await handleUpdateRequest(post(UPDATE_PATH, body), updater)
      assert.equal(res.status, 400, `body=${JSON.stringify(body)} 应 400`)
      assert.deepEqual(await res.json(), {
        ok: false,
        error: { code: 'invalid-request', message: 'action "update" needs name, or all=true' },
      })
    }

    const unknown = await handleUpdateRequest(post(UPDATE_PATH, { name: 'dsh-leftpanel' }), updater)
    assert.equal(unknown.status, 200)
    const unknownBody = await unknown.json()
    assert.equal(unknownBody.ok, false)
    assert.equal(unknownBody.value.results[0].status, 'failed')
    assert.match(unknownBody.value.results[0].error, /unknown managed plugin: dsh-leftpanel/)

    const all = await handleUpdateRequest(post(UPDATE_PATH, { all: true }), updater)
    assert.equal(all.status, 200)
    const allBody = await all.json()
    assert.equal(allBody.ok, true)
    assert.deepEqual(allBody.value.results.map((r) => r.name), ['dsh-harness'])
    return 'GET→405；坏 JSON→400 invalid-body；8 种缺参 body→400 invalid-request；别包→200 ok=false failed；all=true→只更本包'
  } finally {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  }
})

// ── F. 注册：两条路由都走 connection.fetch（认证栅栏）；缺 connection 静默跳过 ──
await check('registerHttp：state（GET/POST）+ update（POST）都注册到 connection.fetch；缺 connection 不抛错', async () => {
  const registered = []
  const ctx = {
    inject(names, callback) {
      assert.deepEqual(names, ['connection'])
      callback({
        connection: {
          fetch: {
            register(spec) {
              registered.push(spec)
              return () => {}
            },
          },
        },
        effect: (run) => run(),
      })
    },
    effect: (run) => run(),
  }
  const updater = { config: { managed: [] }, async state() { return {} }, async updatePackage() { return { status: 'up-to-date' } } }
  registerHttp(ctx, updater, { warn() {} })
  assert.deepEqual(registered.map((spec) => [spec.path, spec.methods, spec.requestBody]), [
    [STATE_PATH, ['GET', 'POST'], 'buffered'],
    [UPDATE_PATH, ['POST'], 'buffered'],
  ])
  assert.doesNotThrow(() =>
    registerHttp({ inject: (names, cb) => cb({ connection: undefined }), effect: (run) => run() }, updater, { warn() {} }),
  )
  return `注册 ${registered.map((spec) => `${spec.methods.join('/')} ${spec.path}`).join(' + ')}`
})

// ── G. 真 DSH 的 pluginManager.installBundle 契约（假 manager 模拟的对象） ────
await check('真 DSH 的 installBundle 契约：URL 当 tarball spec、pnpm add、expected 校验 name@version、enabled、already-installed', async () => {
  assert.ok(existsSync(DSH_PM), `找不到真 DSH plugin-manager：${DSH_PM}`)
  const text = readFileSync(DSH_PM, 'utf8')
  const facts = {
    'URL 的 .tgz 当 tarball spec': /const TARBALL_SPEC = \/\\\.\(\?:tgz\|tar\\\.gz\)/.test(text),
    'installBundle 调 pnpm add <spec>': /["']add["'],\s*installSpec/s.test(text),
    'options.expected 交给 runPnpm 并校验 name@version': /expected\.name/.test(text) && /expected\.version/.test(text) && /unexpected-package/.test(text),
    'options.enabled=false 不激活': /options\?\.enabled !== false/.test(text),
    '已安装且 HMR 在时抛 already-installed': /ManagementFailure\("already-installed"\)/.test(text),
  }
  for (const [name, ok] of Object.entries(facts)) assert.equal(ok, true, `真 DSH 里没找到：${name}`)
  // 真 DSH 不按 sha256 校验；下载由 pnpm 做。把这条事实打印出来。
  const shaFacts = /sha256|checksum/i.test(text) ? '真 DSH 源码里出现 sha256/checksum 字样' : '真 DSH 源码里没有 sha256/checksum 校验'
  return `5 条契约都在；${shaFacts}（DS1 的 sha256 校验是测试里假 manager 做的，不是产品代码做的）`
})

console.log(lines.join('\n'))
console.log(`\nprobe2: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
