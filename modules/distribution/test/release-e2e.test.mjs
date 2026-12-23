// 假 Release 端到端：本地 HTTP 服务同时充当 GitHub Releases API 与下载源（不连真网），
// 让「检查更新」与「安装更新」两个动作走通：
//   1. 检查：解析最新版（跳过草稿/预发布/别的包），任务名是 dsh-harness-<version>.tgz；
//   2. 安装：把版本化资产 URL 交给 pluginManager.installBundle（这里的假 manager 真下载、
//      校验 sha256 与解压后的包名/版本、写回临时安装目录）；
//   3. 反向：资产 404、资产内容被换掉（校验失败）都原样报错，安装目录不落文件。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createUpdater } from '../src/host/updater.ts'

const REPO = 'guicaiyue/dsh-plugins'
const VERSION_INSTALLED = '0.1.2'
const VERSION_LATEST = '0.2.0'

function tgzFor(name, version) {
  // 真的 gzip 过的包描述；假 manager 会解压并核对 name/version，写进安装目录。
  return gzipSync(Buffer.from(JSON.stringify({ name, version, files: ['package.json'] })))
}

function digestOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function asset(tag, name, url, bytes) {
  return {
    name,
    browser_download_url: url,
    size: bytes.length,
    updated_at: '2026-12-23T00:00:00Z',
  }
}

function makeCredits(origin, latestBytes) {
  const versionedUrl = `${origin}/releases/download/dsh-harness-v${VERSION_LATEST}/dsh-harness-${VERSION_LATEST}.tgz`
  const aliasUrl = `${origin}/releases/download/dsh-harness-latest/dsh-harness-${VERSION_LATEST}.tgz`
  const installedUrl = `${origin}/releases/download/dsh-harness-v${VERSION_INSTALLED}/dsh-harness-${VERSION_INSTALLED}.tgz`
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
    release(`dsh-harness-v${VERSION_INSTALLED}`, [
      asset(
        `dsh-harness-v${VERSION_INSTALLED}`,
        `dsh-harness-${VERSION_INSTALLED}.tgz`,
        installedUrl,
        latestBytes,
      ),
    ]),
    release(`dsh-harness-v${VERSION_LATEST}`, [
      asset(
        `dsh-harness-v${VERSION_LATEST}`,
        `dsh-harness-${VERSION_LATEST}.tgz`,
        versionedUrl,
        latestBytes,
      ),
      asset(
        `dsh-harness-v${VERSION_LATEST}`,
        'dsh-harness.tgz',
        `${origin}/releases/download/dsh-harness-v${VERSION_LATEST}/dsh-harness.tgz`,
        latestBytes,
      ),
    ]),
    release(
      `dsh-harness-v0.3.0`,
      [
        asset(
          'dsh-harness-v0.3.0',
          'dsh-harness-0.3.0.tgz',
          `${origin}/releases/download/dsh-harness-v0.3.0/dsh-harness-0.3.0.tgz`,
          latestBytes,
        ),
      ],
      { draft: true },
    ),
    release('dsh-harness-v0.2.1-rc.1', [
      asset(
        'dsh-harness-v0.2.1-rc.1',
        'dsh-harness-0.2.1-rc.1.tgz',
        `${origin}/releases/download/dsh-harness-v0.2.1-rc.1/dsh-harness-0.2.1-rc.1.tgz`,
        latestBytes,
      ),
    ]),
    release('dsh-leftpanel-v9.9.9', [
      asset(
        'dsh-leftpanel-v9.9.9',
        'dsh-leftpanel-9.9.9.tgz',
        `${origin}/releases/download/dsh-leftpanel-v9.9.9/dsh-leftpanel-9.9.9.tgz`,
        latestBytes,
      ),
    ]),
  ]
  const aliasOnly = [
    release(`dsh-harness-latest`, [
      asset(
        'dsh-harness-latest',
        `dsh-harness-${VERSION_LATEST}.tgz`,
        aliasUrl,
        latestBytes,
      ),
      asset('dsh-harness-latest', 'dsh-harness.tgz', `${origin}/dsh-harness.tgz`, latestBytes),
    ]),
  ]
  return { versioned, aliasOnly, versionedUrl, aliasUrl }
}

async function startMockReleaseServer({ mode = 'ok' } = {}) {
  const payload = tgzFor('dsh-harness', VERSION_LATEST)
  const tampered = tgzFor('dsh-harness', '9.9.9')
  const requests = []
  let state = { mode }
  let origin = ''
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin)
    requests.push(`${request.method ?? 'GET'} ${url.pathname}${url.search}`)
    if (url.pathname === `/repos/${REPO}/releases`) {
      const credits = makeCredits(origin, payload)
      const body = state.mode === 'alias-only' ? credits.aliasOnly : credits.versioned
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
      response.writeHead(200, {
        'content-type': 'application/gzip',
        'content-length': bytes.length,
      })
      response.end(bytes)
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('not found')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  origin = `http://127.0.0.1:${address.port}`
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

function createFakePluginManager({ origin, digest, installDir, requests }) {
  const calls = []
  return {
    calls,
    async listBundles({ names } = {}) {
      calls.push({ op: 'listBundles', names })
      return [
        {
          name: 'dsh-harness',
          installed: true,
          version: VERSION_INSTALLED,
          availability: 'profile',
          source: `${origin}/releases/download/dsh-harness-v${VERSION_INSTALLED}/dsh-harness-${VERSION_INSTALLED}.tgz`,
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
      if (actual !== digest) {
        throw new Error(`checksum mismatch: expected sha256:${digest}, got sha256:${actual}`)
      }
      const manifest = JSON.parse(gunzipSync(bytes).toString('utf8'))
      if (
        manifest.name !== options.expected.name ||
        manifest.version !== options.expected.version
      ) {
        throw new Error(
          `tarball integrity check failed: ${manifest.name}@${manifest.version} != ${options.expected.name}@${options.expected.version}`,
        )
      }
      const target = path.join(installDir, manifest.name, manifest.version)
      await mkdir(target, { recursive: true })
      await writeFile(path.join(target, `dsh-harness-${manifest.version}.tgz`), bytes)
      await writeFile(path.join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      return { application: 'applied', enabled: true, stage: 'enable' }
    },
  }
}

test('假 Release：检查更新解析最新版，安装更新下载 dsh-harness-<version>.tgz 并校验后写回安装目录', async (t) => {
  const server = await startMockReleaseServer()
  const installDir = await mkdtemp(path.join(tmpdir(), 'dsh-distribution-'))
  t.after(async () => {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  })
  const manager = createFakePluginManager({
    origin: server.origin,
    digest: server.digest,
    installDir,
    requests: server.requests,
  })
  const updater = createUpdater({
    config: { apiBase: server.origin, repo: REPO },
    getManager: () => manager,
    now: () => Date.parse('2026-12-23T02:00:00Z'),
  })

  // 检查更新
  const state = await updater.state({ force: true })
  assert.equal(state.repo, REPO)
  assert.equal(state.stale, false)
  assert.equal(state.fromCache, false)
  assert.equal(state.rateLimitRemaining, 7)
  assert.equal(state.packages.length, 1, '受管清单只有 dsh-harness')
  const self = state.packages[0]
  assert.equal(self.name, 'dsh-harness')
  assert.equal(self.installedVersion, VERSION_INSTALLED)
  assert.equal(self.latest.version, VERSION_LATEST, '跳过草稿 0.3.0、预发布 0.2.1-rc.1 与别的包')
  assert.equal(self.latest.assetName, `dsh-harness-${VERSION_LATEST}.tgz`)
  assert.equal(self.latest.assetUrl, server.credits().versionedUrl)
  assert.equal(self.latest.versionedTag, true)
  assert.equal(self.status, 'update')
  assert.equal(self.action, 'update')
  assert.equal(
    server.requests[0],
    `GET /repos/${REPO}/releases?per_page=100`,
    '先查 GitHub Releases API（本地假服务）',
  )

  // 安装更新
  assert.equal(manager.calls.filter((call) => call.op === 'installBundle').length, 0, '检查动作不安装')
  const result = await updater.updatePackage('dsh-harness')
  assert.equal(result.status, 'updated')
  assert.equal(result.from, VERSION_INSTALLED)
  assert.equal(result.to, VERSION_LATEST)
  assert.equal(result.sourceUrl, server.credits().versionedUrl)
  assert.deepEqual(result.result, { application: 'applied', enabled: true, stage: 'enable' })
  const installCall = manager.calls.find((call) => call.op === 'installBundle')
  assert.ok(installCall, '更新经 pluginManager.installBundle')
  assert.equal(installCall.spec, server.credits().versionedUrl)
  assert.deepEqual(installCall.options.expected, {
    name: 'dsh-harness',
    version: VERSION_LATEST,
  })
  assert.equal(installCall.options.enabled, true)
  assert.ok(
    server.requests.includes(`GET /releases/download/dsh-harness-v${VERSION_LATEST}/dsh-harness-${VERSION_LATEST}.tgz`),
    '假 manager 真的从本地假 Release 服务下载了版本化资产',
  )

  // 写回安装目录：tarball + package.json，内容与校验都对上
  const target = path.join(installDir, 'dsh-harness', VERSION_LATEST)
  const written = await readFile(path.join(target, `dsh-harness-${VERSION_LATEST}.tgz`))
  assert.equal(digestOf(written), server.digest, '落盘 tarball 与源字节一致（校验通过）')
  const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8'))
  assert.deepEqual(manifest, {
    name: 'dsh-harness',
    version: VERSION_LATEST,
    files: ['package.json'],
  })
  assert.equal((await stat(path.join(target, 'package.json'))).isFile(), true)
})

test('假 Release：没有版本化标签时从稳定别名标签的 dsh-harness-<version>.tgz 资产解析并仍能安装', async (t) => {
  const server = await startMockReleaseServer({ mode: 'alias-only' })
  const installDir = await mkdtemp(path.join(tmpdir(), 'dsh-distribution-alias-'))
  t.after(async () => {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  })
  const manager = createFakePluginManager({
    origin: server.origin,
    digest: server.digest,
    installDir,
    requests: server.requests,
  })
  const updater = createUpdater({
    config: { apiBase: server.origin, repo: REPO },
    getManager: () => manager,
  })

  const state = await updater.state({ force: true })
  const self = state.packages[0]
  assert.equal(self.latest.version, VERSION_LATEST)
  assert.equal(self.latest.versionedTag, false, '来源是稳定别名标签')
  assert.equal(self.latest.assetName, `dsh-harness-${VERSION_LATEST}.tgz`, '资产名仍带版本号')
  assert.equal(self.latest.assetUrl, server.credits().aliasUrl)
  assert.equal(self.status, 'update')

  const result = await updater.updatePackage('dsh-harness')
  assert.equal(result.status, 'updated')
  assert.equal(result.to, VERSION_LATEST)
  assert.equal(result.sourceUrl, server.credits().aliasUrl)
  const written = await readFile(
    path.join(installDir, 'dsh-harness', VERSION_LATEST, `dsh-harness-${VERSION_LATEST}.tgz`),
  )
  assert.equal(digestOf(written), server.digest)
})

test('假 Release 反向：资产 404 与内容被篡改都原样报错，安装目录不落文件', async (t) => {
  const server = await startMockReleaseServer()
  const installDir = await mkdtemp(path.join(tmpdir(), 'dsh-distribution-red-'))
  t.after(async () => {
    await server.close()
    await rm(installDir, { recursive: true, force: true })
  })
  const manager = createFakePluginManager({
    origin: server.origin,
    digest: server.digest,
    installDir,
    requests: server.requests,
  })
  const updater = createUpdater({
    config: { apiBase: server.origin, repo: REPO },
    getManager: () => manager,
  })

  server.setMode('missing-asset')
  await assert.rejects(() => updater.updatePackage('dsh-harness'), /download failed: HTTP 404/)
  await assert.rejects(() => stat(path.join(installDir, 'dsh-harness')), /ENOENT/)

  server.setMode('tampered')
  await assert.rejects(
    () => updater.updatePackage('dsh-harness', { force: true }),
    /checksum mismatch: expected sha256:/,
  )
  await assert.rejects(() => stat(path.join(installDir, 'dsh-harness')), /ENOENT/)

  // 还原成正常资产后同样的调用能走通（红 → 绿）
  server.setMode('ok')
  const healed = await updater.updatePackage('dsh-harness', { force: true })
  assert.equal(healed.status, 'updated')
  assert.equal(healed.to, VERSION_LATEST)
  assert.equal(
    digestOf(
      await readFile(
        path.join(installDir, 'dsh-harness', VERSION_LATEST, `dsh-harness-${VERSION_LATEST}.tgz`),
      ),
    ),
    server.digest,
  )
})
