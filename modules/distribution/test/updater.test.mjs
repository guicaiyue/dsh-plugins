// 版本 / 配置 / Release 解析 / 状态 / HTTP / 工具（搬自旧包
// packages/dsh-plugin-updater/test/updater.test.mjs 的 11 条行为，改成只受管 dsh-harness 自己）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, isPrerelease, parseVersion } from '../src/shared/versions.ts'
import { DEFAULT_MANAGED, SELF_ENTRY, normalizeConfig } from '../src/host/config.ts'
import { collectLatestReleases, latestFromRelease } from '../src/shared/releases.ts'
import { createUpdater } from '../src/host/updater.ts'
import { classifySource } from '../src/shared/sources.ts'
import { handleStateRequest } from '../src/host/http.ts'
import { registerTool } from '../src/host/tool.ts'

const ENTRY = SELF_ENTRY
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
    release('dsh-harness-v0.1.4', ['dsh-harness-0.1.4.tgz', 'dsh-harness.tgz']),
    release('dsh-harness-v0.1.5', ['dsh-harness-0.1.5.tgz', 'dsh-harness.tgz']),
    release('dsh-harness-latest', [
      'dsh-harness-0.1.3.tgz',
      'dsh-harness-0.1.4.tgz',
      'dsh-harness-0.1.5.tgz',
      'dsh-harness.tgz',
    ]),
    release('dsh-harness-v0.2.0-rc.1', ['dsh-harness-0.2.0-rc.1.tgz']),
    // 别的包的 Release 混在同一个仓库里，不能影响受管条目
    release('dsh-leftpanel-v9.9.9', ['dsh-leftpanel-9.9.9.tgz']),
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

test('config：缺省只受管本合包 dsh-harness；旧 managed 列表被忽略并 warn；非法值回落', () => {
  const defaults = normalizeConfig(undefined)
  assert.equal(defaults.repo, REPO)
  assert.equal(defaults.apiBase, 'https://api.github.com')
  assert.equal(defaults.cacheTtlMs, 30_000)
  assert.equal(defaults.timeoutMs, 15_000)
  assert.equal(defaults.allowPrerelease, false)
  assert.deepEqual(defaults.warnings, [])
  assert.deepEqual(DEFAULT_MANAGED, [SELF_ENTRY])
  assert.deepEqual(defaults.managed, [{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }])
  assert.equal(defaults.managed.length, 1)

  // 旧 profile 里的八包 managed 列表：非本包条目一律忽略 + warn，过滤完为空 → 退回缺省本包
  const legacy = normalizeConfig({
    managed: [
      { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' },
      { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' },
      { dir: 'dsh-mobile-plugin', name: '@xirizhi/dsh-mobile-plugin', pack: 'dsh-mobile-plugin' },
    ],
  })
  assert.deepEqual(legacy.managed, [SELF_ENTRY])
  assert.equal(
    legacy.warnings.some((warning) => warning.includes('managed entry dsh-horon ignored')),
    true,
  )
  assert.equal(
    legacy.warnings.some((warning) => warning.includes('managed entry @xirizhi/dsh-leftpanel ignored')),
    true,
  )
  assert.equal(
    legacy.warnings.some((warning) => warning.includes('has no dsh-harness entry')),
    true,
  )

  // 混进本包：只留本包，别包仍被忽略
  const mixed = normalizeConfig({
    managed: [
      { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' },
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
    ],
  })
  assert.deepEqual(mixed.managed, [SELF_ENTRY])
  assert.equal(mixed.warnings.filter((warning) => warning.includes('ignored')).length, 1)

  // 指向本包但 dir/pack 不规范 → 归一化成固定值并 warn
  const odd = normalizeConfig({
    managed: [{ dir: 'dsh-harness-dist', name: 'dsh-harness', pack: 'dsh-harness-tgz' }],
  })
  assert.deepEqual(odd.managed, [SELF_ENTRY])
  assert.equal(
    odd.warnings.some((warning) => warning.includes('normalized to dsh-harness/dsh-harness/dsh-harness')),
    true,
  )

  // 非法条目 / 重复条目都 warn，不影响最终的受管清单
  const noisy = normalizeConfig({
    managed: [
      null,
      { dir: '', name: 'x' },
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
    ],
  })
  assert.deepEqual(noisy.managed, [SELF_ENTRY])
  assert.equal(noisy.warnings.some((warning) => /managed entry must be an object/.test(warning)), true)
  assert.equal(noisy.warnings.some((warning) => /invalid managed entry/.test(warning)), true)
  assert.equal(noisy.warnings.some((warning) => /duplicate managed entry/.test(warning)), true)

  // 非法 repo / apiBase / 越界 timeout 回落并 warn
  const custom = normalizeConfig({
    repo: 'bad repo',
    apiBase: 'ftp://example.test',
    timeoutMs: 5,
    managed: [{ dir: 'x', name: '@me/x', pack: 'x' }],
  })
  assert.equal(custom.repo, REPO)
  assert.equal(custom.apiBase, 'https://api.github.com')
  assert.equal(custom.timeoutMs, 1000)
  // 非本包 managed 条目被忽略，落回缺省本包（不再是「显式加入就能管别的包」的逃生口）
  assert.deepEqual(custom.managed, [SELF_ENTRY])
  assert.equal(custom.warnings.length >= 4, true)

  // 自定义的允许项仍然生效
  const allow = normalizeConfig({ allowPrerelease: true, cacheTtlMs: 100 })
  assert.equal(allow.allowPrerelease, true)
  assert.equal(allow.cacheTtlMs, 100)
})

test('releases: picks highest versioned asset, skips prerelease, prefers versioned tag', () => {
  const all = collectLatestReleases(releaseList(), [ENTRY])
  const latest = all.get(ENTRY.name)
  assert.equal(latest.version, '0.1.5')
  assert.equal(latest.tag, 'dsh-harness-v0.1.5')
  assert.equal(latest.assetName, 'dsh-harness-0.1.5.tgz')
  assert.equal(latest.versionedTag, true)
  assert.equal(all.size, 1, '别的包的 Release 不进入受管结果')
  assert.equal(all.has('@xirizhi/dsh-leftpanel'), false)

  const withPre = collectLatestReleases(releaseList(), [ENTRY], { allowPrerelease: true })
  assert.equal(withPre.get(ENTRY.name).version, '0.2.0-rc.1')

  const aliasOnly = latestFromRelease(
    release('dsh-harness-latest', [
      'dsh-harness-0.1.3.tgz',
      'dsh-harness-0.1.5.tgz',
      'dsh-harness.tgz',
    ]),
    ENTRY,
  )
  assert.equal(aliasOnly.version, '0.1.5')
  assert.equal(aliasOnly.versionedTag, false)
  assert.equal(aliasOnly.assetName, 'dsh-harness-0.1.5.tgz')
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

test('state: installed npm 0.1.4 sees 0.1.5 update; missing is installable; local is protected', async () => {
  const installs = []
  const manager = fakeManager({ bundles: [bundle()], installs })
  const calls = []
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => manager,
    fetchImpl: fakeFetch(releaseList(), calls),
    now: () => Date.parse('2026-12-18T01:00:00Z'),
  })

  const state = await updater.state({ force: true })
  assert.equal(state.repo, REPO)
  assert.equal(calls.length, 1)
  assert.equal(state.packages.length, 1, '只受管本合包一项')
  const self = state.packages[0]
  assert.equal(self.status, 'update')
  assert.equal(self.action, 'update')
  assert.equal(self.installedVersion, '0.1.4')
  assert.equal(self.latest.version, '0.1.5')
  assert.equal(self.sourceKind, 'npm')

  const updated = await updater.updatePackage('dsh-harness')
  assert.equal(updated.status, 'updated')
  assert.equal(updated.from, '0.1.4')
  assert.equal(updated.to, '0.1.5')
  assert.equal(installs.length, 1)
  assert.equal(
    installs[0].spec,
    `https://github.com/${REPO}/releases/download/dsh-harness-v0.1.5/dsh-harness-0.1.5.tgz`,
  )
  assert.deepEqual(installs[0].options.expected, { name: ENTRY.name, version: '0.1.5' })
  assert.equal(installs[0].options.enabled, true)

  // 本地 link/file 安装：只显示状态，不覆盖
  const localManager = fakeManager({ bundles: [bundle({ source: 'link:/tmp/dsh-harness' })] })
  const localUpdater = createUpdater({
    config: {},
    getManager: () => localManager,
    fetchImpl: fakeFetch(releaseList()),
  })
  const localState = await localUpdater.state({ force: true })
  assert.equal(localState.packages[0].status, 'local')
  assert.equal(localState.packages[0].action, null)
  await assert.rejects(() => localUpdater.updatePackage('dsh-harness'), /local path/)

  // 未安装：可安装
  const missingUpdater = createUpdater({
    config: {},
    getManager: () => fakeManager({ bundles: [] }),
    fetchImpl: fakeFetch(releaseList()),
  })
  const missingState = await missingUpdater.state({ force: true })
  assert.equal(missingState.packages[0].status, 'not-installed')
  assert.equal(missingState.packages[0].action, 'install')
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
  const result = await updater.updatePackage('dsh-harness')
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
  const result = await updater.updatePackage('dsh-harness')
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
  await assert.rejects(() => updater.updatePackage('dsh-harness'), /pluginManager/)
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
  assert.equal(check.status.packages.length, 1)
  const update = JSON.parse(
    await definition.execute({ action: 'update', name: 'dsh-harness', refresh: true }),
  )
  assert.equal(update.ok, true)
  assert.equal(update.results[0].status, 'updated')
  assert.equal(update.results[0].to, '0.1.5')
  assert.equal(installs.length, 1)
})
