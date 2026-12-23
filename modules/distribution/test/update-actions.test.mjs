// 更新动作的行为：默认不更新自己、假 Release 清单端到端解析、
// 下载失败/校验失败原样报错、already-installed 归为 up-to-date、入口判定与工具逐项汇报。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { name as pluginName } from '../index.js'
import { normalizeConfig } from '../lib/config.js'
import { createUpdater } from '../lib/updater.js'
import { registerTool } from '../lib/tool.js'

const REPO = 'guicaiyue/dsh-plugins'
const ENTRY = { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' }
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
    release('dsh-leftpanel-v0.1.4', [asset('dsh-leftpanel-v0.1.4', 'dsh-leftpanel-0.1.4.tgz')]),
    release('dsh-leftpanel-v0.1.5', [asset('dsh-leftpanel-v0.1.5', 'dsh-leftpanel-0.1.5.tgz')]),
    release('dsh-horon-v1.6.6', [asset('dsh-horon-v1.6.6', 'dsh-horon-1.6.6.tgz')]),
  ]
}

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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('不更新自己：默认托管清单与状态都不含本插件；显式加入才可更新', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../module.json', import.meta.url), 'utf8'))
  assert.equal(pkg.id, 'distribution')
  const defaults = normalizeConfig(undefined)
  const ids = defaults.managed.flatMap((entry) => [entry.dir, entry.name, entry.pack])
  for (const value of [pluginName, 'dsh-plugin-updater', '@xirizhi/dsh-plugin-updater']) {
    assert.equal(ids.includes(value), false, `default managed must exclude ${value}`)
  }
  assert.equal(defaults.managed.length, 8)

  const listCalls = []
  const manager = {
    async listBundles({ names } = {}) {
      listCalls.push(names)
      return []
    },
    async installBundle() {
      return { application: 'applied' }
    },
  }
  const updater = createUpdater({
    getManager: () => manager,
    fetchImpl: async () => jsonResponse([]),
  })
  const state = await updater.state({ force: true })
  assert.equal(listCalls.length, 1)
  assert.equal(listCalls[0].includes(pluginName), false)
  assert.equal(state.packages.some((item) => item.name === pluginName), false)
  assert.equal(state.packages.some((item) => item.dir === 'dsh-plugin-updater'), false)
  await assert.rejects(() => updater.updatePackage('dsh-plugin-updater'), /unknown managed plugin/)
  await assert.rejects(() => updater.updatePackage(pluginName), /unknown managed plugin/)

  // 显式加进 managed 是 README 写明的逃生口
  const selfEntry = { dir: 'dsh-plugin-updater', name: pluginName, pack: 'dsh-plugin-updater' }
  const selfReleases = [
    release('dsh-plugin-updater-v0.1.3', [
      asset('dsh-plugin-updater-v0.1.3', 'dsh-plugin-updater-0.1.3.tgz'),
    ]),
  ]
  const installs = []
  const selfManager = {
    async listBundles() {
      return [
        {
          name: pluginName,
          installed: true,
          version: '0.1.2',
          availability: 'profile',
          source: '@xirizhi/dsh-plugin-updater@0.1.2',
          enabled: true,
        },
      ]
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      return { application: 'applied', enabled: true }
    },
  }
  const selfUpdater = createUpdater({
    config: { managed: [selfEntry] },
    getManager: () => selfManager,
    fetchImpl: async () => jsonResponse(selfReleases),
  })
  const selfState = await selfUpdater.state({ force: true })
  assert.equal(selfState.packages[0].name, pluginName)
  assert.equal(selfState.packages[0].status, 'update')
  const updated = await selfUpdater.updatePackage('dsh-plugin-updater')
  assert.equal(updated.status, 'updated')
  assert.equal(updated.to, '0.1.3')
  assert.equal(installs.length, 1)
})

test('检查更新解析：假 Release 清单里挑出各插件最新版并跳过草稿/预发布', async () => {
  const releases = [
    release('dsh-leftpanel-v0.1.4', [asset('dsh-leftpanel-v0.1.4', 'dsh-leftpanel-0.1.4.tgz')]),
    release('dsh-leftpanel-v0.1.5', [asset('dsh-leftpanel-v0.1.5', 'dsh-leftpanel-0.1.5.tgz')]),
    release('dsh-leftpanel-latest', [
      asset('dsh-leftpanel-latest', 'dsh-leftpanel-0.1.6.tgz'),
    ]),
    release('dsh-leftpanel-v0.2.0-rc.1', [
      asset('dsh-leftpanel-v0.2.0-rc.1', 'dsh-leftpanel-0.2.0-rc.1.tgz'),
    ]),
    release('dsh-leftpanel-v0.3.0', [asset('dsh-leftpanel-v0.3.0', 'dsh-leftpanel-0.3.0.tgz')], {
      draft: true,
    }),
    release('dsh-horon-v1.6.6', [asset('dsh-horon-v1.6.6', 'dsh-horon-1.6.6.tgz')]),
  ]
  const manager = {
    async listBundles() {
      return []
    },
    async installBundle() {
      return { application: 'applied' }
    },
  }
  const updater = createUpdater({
    config: { managed: [ENTRY, HORON] },
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releases),
  })
  const state = await updater.state({ force: true })
  const left = state.packages.find((item) => item.name === ENTRY.name)
  assert.equal(left.latest.version, '0.1.6')
  assert.equal(left.latest.versionedTag, false)
  assert.equal(left.latest.assetName, 'dsh-leftpanel-0.1.6.tgz')
  assert.equal(left.status, 'not-installed')
  assert.equal(left.action, 'install')
  const horon = state.packages.find((item) => item.name === HORON.name)
  assert.equal(horon.latest.version, '1.6.6')
  assert.equal(horon.latest.versionedTag, true)

  const allow = createUpdater({
    config: { managed: [ENTRY], allowPrerelease: true },
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releases),
  })
  const preState = await allow.state({ force: true })
  assert.equal(preState.packages[0].latest.version, '0.2.0-rc.1')
  assert.equal(preState.allowPrerelease, true)
})

test('更新动作：下载失败、校验失败原样报错；already-installed 归为 up-to-date', async () => {
  const scenarios = [
    [new Error('download failed: HTTP 404'), /download failed: HTTP 404/],
    [new Error('checksum mismatch: expected sha256:abc, got sha256:def'), /checksum mismatch/],
    [new Error('tarball integrity check failed'), /integrity check failed/],
  ]
  for (const [error, pattern] of scenarios) {
    const installs = []
    const manager = {
      async listBundles() {
        return [bundle()]
      },
      async installBundle(spec, options) {
        installs.push({ spec, options })
        throw error
      },
    }
    const updater = createUpdater({
      config: { managed: [ENTRY] },
      getManager: () => manager,
      fetchImpl: async () => jsonResponse(releaseList()),
    })
    await assert.rejects(() => updater.updatePackage('dsh-leftpanel'), pattern)
    assert.equal(installs.length, 1)
    assert.equal(
      installs[0].spec,
      `https://github.com/${REPO}/releases/download/dsh-leftpanel-v0.1.5/dsh-leftpanel-0.1.5.tgz`,
    )
  }

  for (const message of ['plugin already-installed', 'bundle is already installed']) {
    const installs = []
    const manager = {
      async listBundles() {
        return [bundle()]
      },
      async installBundle(spec, options) {
        installs.push({ spec, options })
        throw new Error(message)
      },
    }
    const updater = createUpdater({
      config: { managed: [ENTRY] },
      getManager: () => manager,
      fetchImpl: async () => jsonResponse(releaseList()),
    })
    const result = await updater.updatePackage('dsh-leftpanel')
    assert.deepEqual(result, {
      status: 'up-to-date',
      name: ENTRY.name,
      installedVersion: '0.1.4',
      latestVersion: '0.1.5',
    })
    assert.equal(installs.length, 1)
  }
})

test('updatePackage：installBundle 返回值只透出白名单字段，空返回值落成 null', async () => {
  const manager = {
    async listBundles() {
      return [bundle()]
    },
    async installBundle() {
      return {
        application: 'applied',
        enabled: true,
        stage: 'enable',
        restartRequired: false,
        changed: ['a'],
        warnings: ['w'],
        pendingBuilds: ['b'],
        extra: 'drop-me',
        error: { code: 'E' },
      }
    },
  }
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  const result = await updater.updatePackage('dsh-leftpanel')
  assert.equal(result.status, 'updated')
  assert.equal(result.from, '0.1.4')
  assert.equal(result.to, '0.1.5')
  assert.equal(
    result.sourceUrl,
    `https://github.com/${REPO}/releases/download/dsh-leftpanel-v0.1.5/dsh-leftpanel-0.1.5.tgz`,
  )
  assert.deepEqual(result.result, {
    application: 'applied',
    enabled: true,
    stage: 'enable',
    restartRequired: false,
    changed: ['a'],
    warnings: ['w'],
    pendingBuilds: ['b'],
    error: { code: 'E' },
  })
  assert.equal('extra' in result.result, false)

  const nullManager = {
    async listBundles() {
      return [bundle()]
    },
    async installBundle() {
      return undefined
    },
  }
  const nullUpdater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => nullManager,
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  const nullResult = await nullUpdater.updatePackage('dsh-leftpanel')
  assert.equal(nullResult.status, 'updated')
  assert.equal(nullResult.result, null)
})

test('updatePackage：未知/本地/无 Release/缺 manager/已最新/领先/版本未知/未安装', async () => {
  const installs = []
  const make = (bundles, { manager = true } = {}) =>
    createUpdater({
      config: { managed: [ENTRY] },
      getManager: () =>
        manager
          ? {
              async listBundles() {
                return bundles
              },
              async installBundle(spec, options) {
                installs.push({ spec, options })
                return { application: 'applied', enabled: true }
              },
            }
          : undefined,
      fetchImpl: async () => jsonResponse(releaseList()),
    })

  await assert.rejects(() => make([]).updatePackage('nope'), /unknown managed plugin: nope/)
  await assert.rejects(
    () => make([bundle({ source: 'link:/tmp/dsh-leftpanel' })]).updatePackage('dsh-leftpanel'),
    /local path/,
  )

  const noRelease = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => ({ async listBundles() { return [] }, async installBundle() {} }),
    fetchImpl: async () => jsonResponse([]),
  })
  await assert.rejects(
    () => noRelease.updatePackage('dsh-leftpanel'),
    /no GitHub Release tarball/,
  )

  await assert.rejects(
    () => make([bundle()], { manager: false }).updatePackage('dsh-leftpanel'),
    /pluginManager/,
  )

  const current = await make([bundle({ version: '0.1.5' })]).updatePackage('dsh-leftpanel')
  assert.equal(current.status, 'up-to-date')

  const aheadState = await make([bundle({ version: '0.2.0' })]).state({ force: true })
  assert.equal(aheadState.packages[0].status, 'ahead')
  assert.equal(aheadState.packages[0].action, null)
  const ahead = await make([bundle({ version: '0.2.0' })]).updatePackage('dsh-leftpanel')
  assert.equal(ahead.status, 'up-to-date')

  const unknownUpdater = make([bundle({ version: 'dev-build', enabled: false })])
  const unknownState = await unknownUpdater.state({ force: true })
  assert.equal(unknownState.packages[0].status, 'unknown')
  assert.equal(unknownState.packages[0].action, 'update')
  const unknown = await unknownUpdater.updatePackage('dsh-leftpanel')
  assert.equal(unknown.status, 'updated')
  assert.equal(unknown.from, 'dev-build')
  assert.equal(unknown.to, '0.1.5')
  assert.equal(installs.at(-1).options.enabled, false)

  const fresh = make([])
  const freshState = await fresh.state({ force: true })
  assert.equal(freshState.packages[0].status, 'not-installed')
  assert.equal(freshState.packages[0].action, 'install')
  const installed = await fresh.updatePackage('@xirizhi/dsh-leftpanel')
  assert.equal(installed.status, 'updated')
  assert.equal(installed.from, null)
  assert.equal(installs.at(-1).options.enabled, true)

  const missingUpdater = make([bundle({ availability: 'missing', enabled: false })])
  const missingState = await missingUpdater.state({ force: true })
  assert.equal(missingState.packages[0].status, 'missing')
  assert.equal(missingState.packages[0].action, 'update')
  const missing = await missingUpdater.updatePackage('dsh-leftpanel')
  assert.equal(missing.status, 'updated')
  assert.equal(installs.at(-1).options.enabled, false)
})

test('tool：更新失败逐项汇报、不吞错；all=true 遍历；参数校验', async () => {
  const installs = []
  const manager = {
    async listBundles() {
      return [bundle()]
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      if (spec.includes('dsh-horon')) throw new Error('download failed: 502')
      return { application: 'applied', enabled: true }
    },
  }
  const updater = createUpdater({
    config: { managed: [ENTRY, HORON] },
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  let definition
  registerTool(
    {
      tools: {
        register(tool) {
          definition = tool
          return () => {}
        },
      },
      effect: (fn) => fn(),
    },
    updater,
    { warn() {} },
  )
  assert.equal(definition.name, 'plugin_updater')
  const failed = JSON.parse(
    await definition.execute({ action: 'update', all: true, refresh: true }),
  )
  assert.equal(failed.ok, false)
  assert.deepEqual(
    failed.results.map((item) => [item.name, item.status]),
    [
      [ENTRY.name, 'updated'],
      [HORON.name, 'failed'],
    ],
  )
  assert.match(failed.results[1].error, /download failed: 502/)
  assert.equal(installs.length, 2)

  const single = JSON.parse(
    await definition.execute({ action: 'update', name: '  dsh-leftpanel  ' }),
  )
  assert.equal(single.ok, true)
  assert.equal(single.results[0].status, 'updated')

  await assert.rejects(
    () => definition.execute({ action: 'update' }),
    /action "update" needs name, or all=true/,
  )
  await assert.rejects(
    () => definition.execute({ action: 'nope' }),
    /action must be "check" or "update"/,
  )

  // 没有 tools 服务时静默跳过，不抛错
  registerTool({}, updater, { warn() {} })
})
