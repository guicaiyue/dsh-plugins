import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, isPrerelease, parseVersion } from '../lib/versions.js'
import { normalizeConfig } from '../lib/config.js'
import { collectLatestReleases, latestFromRelease } from '../lib/releases.js'
import { classifySource, createUpdater } from '../lib/updater.js'
import { handleStateRequest } from '../lib/http.js'
import { registerTool } from '../lib/tool.js'

const ENTRY = { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' }
const REPO = 'guicaiyue/dsh-plugins'

function asset(tag, name, extra = {}) {
  return {
    name,
    browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
    size: 1234,
    updated_at: '2026-12-18T00:00:00Z',
    ...extra,
  }
}

function release(tag, names, extra = {}) {
  return {
    id: tag.length,
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
    published_at: '2026-12-18T00:00:00Z',
    assets: names.map((name) => asset(tag, name)),
    ...extra,
  }
}

function releaseList() {
  return [
    release('dsh-leftpanel-v0.1.4', ['dsh-leftpanel-0.1.4.tgz', 'dsh-leftpanel.tgz']),
    release('dsh-leftpanel-v0.1.5', ['dsh-leftpanel-0.1.5.tgz', 'dsh-leftpanel.tgz']),
    release('dsh-leftpanel-latest', [
      'dsh-leftpanel-0.1.3.tgz',
      'dsh-leftpanel-0.1.4.tgz',
      'dsh-leftpanel-0.1.5.tgz',
      'dsh-leftpanel.tgz',
    ]),
    release('dsh-leftpanel-v0.2.0-rc.1', ['dsh-leftpanel-0.2.0-rc.1.tgz']),
    release('dsh-context-domains-v0.4.6', ['dsh-context-domains-0.4.6.tgz']),
    release('dsh-horon-v1.6.6', ['dsh-horon-1.6.6.tgz']),
  ]
}

test('versions: parse, prerelease ordering, invalid input', () => {
  assert.deepEqual(parseVersion('v1.2.3-rc.2')?.prerelease, ['rc', '2'])
  assert.equal(compareVersions('0.1.5', '0.1.4'), 1)
  assert.equal(compareVersions('0.1.4', '0.1.4'), 0)
  assert.equal(compareVersions('0.2.0-rc.1', '0.2.0'), -1)
  assert.equal(compareVersions('0.2.0-rc.2', '0.2.0-rc.1'), 1)
  assert.equal(compareVersions('0.2.0-rc.10', '0.2.0-rc.2'), 1)
  assert.equal(isPrerelease('0.2.0-rc.1'), true)
  assert.equal(isPrerelease('0.2.0'), false)
  assert.throws(() => compareVersions('nope', '1.0.0'), /invalid version/)
})

test('config: defaults, invalid values fallback, custom managed', () => {
  const defaults = normalizeConfig(undefined)
  assert.equal(defaults.repo, REPO)
  assert.equal(defaults.managed.length, 8)
  assert.equal(defaults.managed[0].name, '@xirizhi/dsh-leftpanel')
  assert.equal(defaults.managed.some((entry) => entry.name === 'dsh-cockpit'), true)
  const design = defaults.managed.find((entry) => entry.dir === 'dsh-design-system')
  assert.equal(design.name, 'dsh-design-system')
  assert.equal(design.pack, 'dsh-design-system')
  // 按 dir 找而不是按下标：多一条托管项时这条不会跟着挪。
  const vault = defaults.managed.find((entry) => entry.dir === 'dsh-credentials-vaultwarden')
  assert.equal(vault.name, '@xirizhi/dsh-credentials-vaultwarden')
  assert.equal(vault.pack, 'dsh-credentials-vaultwarden')
  // 宿主包：scoped 包名，但资产前缀仍是目录名（release-meta.mjs 取 name.split('/').pop()）
  assert.equal(defaults.managed.at(-1).dir, 'dsh-mobile-plugin')
  assert.equal(defaults.managed.at(-1).name, '@xirizhi/dsh-mobile-plugin')
  assert.equal(defaults.managed.at(-1).pack, 'dsh-mobile-plugin')
  assert.equal(defaults.allowPrerelease, false)

  const custom = normalizeConfig({
    repo: 'bad repo',
    apiBase: 'ftp://example.test',
    timeoutMs: 5,
    managed: [{ dir: 'x', name: '@me/x', pack: 'x' }],
  })
  assert.equal(custom.repo, REPO)
  assert.equal(custom.apiBase, 'https://api.github.com')
  assert.equal(custom.timeoutMs, 1000)
  assert.equal(custom.managed.length, 1)
  assert.equal(custom.warnings.length >= 2, true)
})

test('releases: picks highest versioned asset, skips prerelease, prefers versioned tag', () => {
  const all = collectLatestReleases(releaseList(), [ENTRY])
  const latest = all.get(ENTRY.name)
  assert.equal(latest.version, '0.1.5')
  assert.equal(latest.tag, 'dsh-leftpanel-v0.1.5')
  assert.equal(latest.assetName, 'dsh-leftpanel-0.1.5.tgz')
  assert.equal(latest.versionedTag, true)

  const withPre = collectLatestReleases(releaseList(), [ENTRY], { allowPrerelease: true })
  assert.equal(withPre.get(ENTRY.name).version, '0.2.0-rc.1')

  const aliasOnly = latestFromRelease(
    release('dsh-leftpanel-latest', [
      'dsh-leftpanel-0.1.3.tgz',
      'dsh-leftpanel-0.1.5.tgz',
      'dsh-leftpanel.tgz',
    ]),
    ENTRY,
  )
  assert.equal(aliasOnly.version, '0.1.5')
  assert.equal(aliasOnly.versionedTag, false)
})

test('classifySource distinguishes npm, release tarball, local and git', () => {
  assert.equal(classifySource('@xirizhi/dsh-leftpanel@0.1.4', 'profile'), 'npm')
  assert.equal(
    classifySource('https://github.com/x/y/releases/download/a-v1/a-1.tgz', 'profile'),
    'release',
  )
  assert.equal(classifySource('link:/tmp/dsh-leftpanel', 'profile'), 'local')
  assert.equal(classifySource('file:/tmp/x.tgz', 'profile'), 'local')
  assert.equal(classifySource('github:guicaiyue/dsh-plugins#x', 'profile'), 'git')
})

function bundle(overrides = {}) {
  return {
    name: ENTRY.name,
    installed: true,
    version: '0.1.4',
    availability: 'profile',
    source: '@xirizhi/dsh-leftpanel@0.1.4',
    enabled: true,
    ...overrides,
  }
}

function fakeManager({ bundles = [bundle()], installs = [] } = {}) {
  return {
    async listBundles({ names } = {}) {
      return bundles.filter((item) => names === undefined || names.includes(item.name))
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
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

function fakeFetch(releases, calls = []) {
  return async (url, init) => {
    calls.push({ url, headers: init?.headers })
    if (releases instanceof Error) throw releases
    return jsonResponse(releases, 200, { etag: '"fixture-etag"' })
  }
}

test('state: installed npm 0.1.4 sees 0.1.5 update; missing is installable; local is protected', async () => {
  const installs = []
  const manager = fakeManager({
    bundles: [
      bundle(),
      bundle({
        name: 'dsh-horon',
        version: '1.6.6',
        source: 'link:/tmp/dsh-horon',
      }),
    ],
    installs,
  })
  const calls = []
  const updater = createUpdater({
    config: {
      managed: [
        ENTRY,
        { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' },
        { dir: 'dsh-context-domains', name: 'dsh-context-domains', pack: 'dsh-context-domains' },
      ],
    },
    getManager: () => manager,
    fetchImpl: fakeFetch(releaseList(), calls),
    now: () => Date.parse('2026-12-18T01:00:00Z'),
  })

  const state = await updater.state({ force: true })
  assert.equal(state.repo, REPO)
  assert.equal(calls.length, 1)
  const left = state.packages.find((item) => item.name === ENTRY.name)
  assert.equal(left.status, 'update')
  assert.equal(left.action, 'update')
  assert.equal(left.installedVersion, '0.1.4')
  assert.equal(left.latest.version, '0.1.5')
  assert.equal(left.sourceKind, 'npm')

  const horon = state.packages.find((item) => item.name === 'dsh-horon')
  assert.equal(horon.status, 'local')
  assert.equal(horon.action, null)
  await assert.rejects(() => updater.updatePackage('dsh-horon'), /local path/)

  const missing = state.packages.find((item) => item.name === 'dsh-context-domains')
  assert.equal(missing.status, 'not-installed')
  assert.equal(missing.action, 'install')

  const updated = await updater.updatePackage('dsh-leftpanel')
  assert.equal(updated.status, 'updated')
  assert.equal(updated.from, '0.1.4')
  assert.equal(updated.to, '0.1.5')
  assert.equal(installs.length, 1)
  assert.equal(
    installs[0].spec,
    `https://github.com/${REPO}/releases/download/dsh-leftpanel-v0.1.5/dsh-leftpanel-0.1.5.tgz`,
  )
  assert.deepEqual(installs[0].options.expected, { name: ENTRY.name, version: '0.1.5' })
  assert.equal(installs[0].options.enabled, true)
})

test('state: up-to-date package returns up-to-date from updatePackage', async () => {
  const installs = []
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => fakeManager({ bundles: [bundle({ version: '0.1.5' })], installs }),
    fetchImpl: fakeFetch(releaseList()),
  })
  const state = await updater.state({ force: true })
  assert.equal(state.packages[0].status, 'current')
  const result = await updater.updatePackage('dsh-leftpanel')
  assert.equal(result.status, 'up-to-date')
  assert.equal(installs.length, 0)
})

test('updatePackage preserves a disabled installed bundle', async () => {
  const installs = []
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () =>
      fakeManager({
        bundles: [bundle({ enabled: false })],
        installs,
      }),
    fetchImpl: fakeFetch(releaseList()),
  })
  const result = await updater.updatePackage('dsh-leftpanel')
  assert.equal(result.status, 'updated')
  assert.equal(installs.length, 1)
  assert.equal(installs[0].options.enabled, false)
})

test('state: failed refresh keeps the cached releases and reports stale', async () => {
  let fail = false
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => fakeManager(),
    fetchImpl: async () => {
      if (fail) throw new Error('network down')
      return jsonResponse(releaseList(), 200, { etag: '"e1"' })
    },
  })
  const first = await updater.state({ force: true })
  assert.equal(first.stale, false)
  fail = true
  const second = await updater.state({ force: true })
  assert.equal(second.stale, true)
  assert.equal(second.packages[0].latest.version, '0.1.5')
  assert.match(second.errors[0].message, /network down/)
})

test('state: missing pluginManager leaves releases readable but not installable', async () => {
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => undefined,
    fetchImpl: fakeFetch(releaseList()),
  })
  const state = await updater.state({ force: true })
  assert.equal(state.manager.available, false)
  assert.equal(state.packages[0].latest.version, '0.1.5')
  assert.equal(state.packages[0].action, null)
  await assert.rejects(() => updater.updatePackage('dsh-leftpanel'), /pluginManager/)
})

test('http: GET refresh flag, POST body, invalid body, wrong method', async () => {
  const updater = {
    async state({ force }) {
      return { force }
    },
  }
  const get = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state?refresh=1'),
    updater,
  )
  assert.equal(get.status, 200)
  assert.equal((await get.json()).value.force, true)

  const post = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state', {
      method: 'POST',
      body: JSON.stringify({ refresh: true }),
    }),
    updater,
  )
  assert.equal((await post.json()).value.force, true)

  const bad = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state', { method: 'POST', body: 'not json' }),
    updater,
  )
  assert.equal(bad.status, 400)

  const wrong = await handleStateRequest(
    new Request('http://localhost/api/plugin-updater/state', { method: 'DELETE' }),
    updater,
  )
  assert.equal(wrong.status, 405)
})

test('tool: check and update share updater operations', async () => {
  const installs = []
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => fakeManager({ installs }),
    fetchImpl: fakeFetch(releaseList()),
  })
  let definition
  const ctx = {
    tools: {
      register(tool) {
        definition = tool
        return () => {}
      },
    },
    effect(fn) {
      return fn()
    },
  }
  registerTool(ctx, updater, { warn() {} })
  assert.equal(definition.name, 'plugin_updater')
  const check = JSON.parse(await definition.execute({ action: 'check', refresh: true }))
  assert.equal(check.ok, true)
  assert.equal(check.status.packages[0].latest.version, '0.1.5')
  const update = JSON.parse(
    await definition.execute({ action: 'update', name: 'dsh-leftpanel', refresh: true }),
  )
  assert.equal(update.ok, true)
  assert.equal(update.results[0].status, 'updated')
  assert.equal(installs.length, 1)
})
