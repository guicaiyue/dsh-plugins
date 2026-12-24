// 更新动作的行为（搬自旧包 packages/dsh-plugin-updater/test/update-actions.test.mjs 的 6 条行为）：
// 现在只做自更新——受管清单只有 dsh-harness，旧 managed 里的别包被忽略并 warn；假 Release 清单端到端解析；
// 下载失败/校验失败原样报错；already-installed 归为 up-to-date；入口判定与工具逐项汇报。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { name as pluginName } from '../src/host/index.ts'
import { normalizeConfig } from '../src/host/config.ts'
import { createUpdater } from '../src/host/updater.ts'
import { handleUpdateRequest } from '../src/host/http.ts'
import { registerTool } from '../src/host/tool.ts'

const REPO = 'guicaiyue/dsh-plugins'
const ENTRY = { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }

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
    release('dsh-leftpanel-v0.9.9', [asset('dsh-leftpanel-v0.9.9', 'dsh-leftpanel-0.9.9.tgz')]),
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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('只做自更新：默认受管清单只有 dsh-harness；旧 managed 配置塞不回别包；自身可检查可更新', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../module.json', import.meta.url), 'utf8'))
  assert.equal(pkg.id, 'distribution')

  const defaults = normalizeConfig(undefined)
  const ids = defaults.managed.flatMap((entry) => [entry.dir, entry.name, entry.pack])
  for (const other of [
    pluginName,
    'dsh-plugin-updater',
    '@xirizhi/dsh-plugin-updater',
    'dsh-leftpanel',
    '@xirizhi/dsh-leftpanel',
    'dsh-cockpit',
    'dsh-horon',
    'dsh-mobile-plugin',
    '@xirizhi/dsh-mobile-plugin',
  ]) {
    assert.equal(ids.includes(other), false, `default managed must exclude ${other}`)
  }
  assert.deepEqual(defaults.managed, [{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }])
  assert.equal(defaults.managed.length, 1, '受管清单只留本合包一条')

  // 旧 profile 里写着别的包：忽略并 warn，不会把它们塞回受管清单
  const legacy = normalizeConfig({
    managed: [
      { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' },
      { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' },
    ],
  })
  assert.deepEqual(legacy.managed, defaults.managed)
  assert.equal(legacy.warnings.filter((warning) => /ignored: distribution only updates dsh-harness/.test(warning)).length, 2)

  // 现在更新自己就是唯一的工作：state 列出 dsh-harness，updatePackage 能把它升上去
  const listCalls = []
  const installs = []
  const manager = {
    async listBundles({ names } = {}) {
      listCalls.push(names)
      return [bundle()]
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      return { application: 'applied', enabled: true }
    },
  }
  const updater = createUpdater({
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  const state = await updater.state({ force: true })
  assert.deepEqual(listCalls, [[ENTRY.name]])
  assert.equal(state.packages.length, 1)
  assert.equal(state.packages[0].name, ENTRY.name)
  assert.equal(state.packages[0].status, 'update')
  assert.equal(state.packages[0].action, 'update')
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

  // 别包的选择器一律 unknown managed plugin（没有「显式加入就能管别的包」的逃生口）
  for (const selector of ['dsh-leftpanel', '@xirizhi/dsh-leftpanel', 'dsh-horon', 'dsh-plugin-updater']) {
    await assert.rejects(() => updater.updatePackage(selector), /unknown managed plugin/)
  }
  assert.equal(installs.length, 1)
})

test('检查更新解析：假 Release 清单里挑出最新版并跳过草稿/预发布', async () => {
  const releases = [
    release('dsh-harness-v0.1.4', [asset('dsh-harness-v0.1.4', 'dsh-harness-0.1.4.tgz')]),
    release('dsh-harness-v0.1.5', [asset('dsh-harness-v0.1.5', 'dsh-harness-0.1.5.tgz')]),
    release('dsh-harness-latest', [asset('dsh-harness-latest', 'dsh-harness-0.1.6.tgz')]),
    release('dsh-harness-v0.2.0-rc.1', [
      asset('dsh-harness-v0.2.0-rc.1', 'dsh-harness-0.2.0-rc.1.tgz'),
    ]),
    release('dsh-harness-v0.3.0', [asset('dsh-harness-v0.3.0', 'dsh-harness-0.3.0.tgz')], {
      draft: true,
    }),
    release('dsh-leftpanel-v1.0.0', [asset('dsh-leftpanel-v1.0.0', 'dsh-leftpanel-1.0.0.tgz')]),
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
    getManager: () => manager,
    fetchImpl: async () => jsonResponse(releases),
  })
  const state = await updater.state({ force: true })
  assert.equal(state.packages.length, 1)
  const self = state.packages[0]
  assert.equal(self.latest.version, '0.1.6')
  assert.equal(self.latest.versionedTag, false)
  assert.equal(self.latest.assetName, 'dsh-harness-0.1.6.tgz')
  assert.equal(self.status, 'not-installed')
  assert.equal(self.action, 'install')

  const allow = createUpdater({
    config: { allowPrerelease: true },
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
    await assert.rejects(() => updater.updatePackage('dsh-harness'), pattern)
    assert.equal(installs.length, 1)
    assert.equal(
      installs[0].spec,
      `https://github.com/${REPO}/releases/download/dsh-harness-v0.1.5/dsh-harness-0.1.5.tgz`,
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
    const result = await updater.updatePackage('dsh-harness')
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
  const result = await updater.updatePackage('dsh-harness')
  assert.equal(result.status, 'updated')
  assert.equal(result.from, '0.1.4')
  assert.equal(result.to, '0.1.5')
  assert.equal(
    result.sourceUrl,
    `https://github.com/${REPO}/releases/download/dsh-harness-v0.1.5/dsh-harness-0.1.5.tgz`,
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
  const nullResult = await nullUpdater.updatePackage('dsh-harness')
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
    () => make([bundle({ source: 'link:/tmp/dsh-harness' })]).updatePackage('dsh-harness'),
    /local path/,
  )

  const noRelease = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => ({ async listBundles() { return [] }, async installBundle() {} }),
    fetchImpl: async () => jsonResponse([]),
  })
  await assert.rejects(
    () => noRelease.updatePackage('dsh-harness'),
    /no GitHub Release tarball/,
  )

  await assert.rejects(
    () => make([bundle()], { manager: false }).updatePackage('dsh-harness'),
    /pluginManager/,
  )

  const current = await make([bundle({ version: '0.1.5' })]).updatePackage('dsh-harness')
  assert.equal(current.status, 'up-to-date')

  const aheadState = await make([bundle({ version: '0.2.0' })]).state({ force: true })
  assert.equal(aheadState.packages[0].status, 'ahead')
  assert.equal(aheadState.packages[0].action, null)
  const ahead = await make([bundle({ version: '0.2.0' })]).updatePackage('dsh-harness')
  assert.equal(ahead.status, 'up-to-date')

  const unknownUpdater = make([bundle({ version: 'dev-build', enabled: false })])
  const unknownState = await unknownUpdater.state({ force: true })
  assert.equal(unknownState.packages[0].status, 'unknown')
  assert.equal(unknownState.packages[0].action, 'update')
  const unknown = await unknownUpdater.updatePackage('dsh-harness')
  assert.equal(unknown.status, 'updated')
  assert.equal(unknown.from, 'dev-build')
  assert.equal(unknown.to, '0.1.5')
  assert.equal(installs.at(-1).options.enabled, false)

  const fresh = make([])
  const freshState = await fresh.state({ force: true })
  assert.equal(freshState.packages[0].status, 'not-installed')
  assert.equal(freshState.packages[0].action, 'install')
  const installed = await fresh.updatePackage('dsh-harness')
  assert.equal(installed.status, 'updated')
  assert.equal(installed.from, null)
  assert.equal(installs.at(-1).options.enabled, true)

  const missingUpdater = make([bundle({ availability: 'missing', enabled: false })])
  const missingState = await missingUpdater.state({ force: true })
  assert.equal(missingState.packages[0].status, 'missing')
  assert.equal(missingState.packages[0].action, 'update')
  const missing = await missingUpdater.updatePackage('dsh-harness')
  assert.equal(missing.status, 'updated')
  assert.equal(installs.at(-1).options.enabled, false)
})

test('tool：更新失败逐项汇报、不吞错；all=true 遍历；参数校验', async () => {
  const installs = []
  let fail = true
  const manager = {
    async listBundles() {
      return [bundle()]
    },
    async installBundle(spec, options) {
      installs.push({ spec, options })
      if (fail) throw new Error('download failed: 502')
      return { application: 'applied', enabled: true }
    },
  }
  const updater = createUpdater({
    config: { managed: [ENTRY] },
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
    [[ENTRY.name, 'failed']],
  )
  assert.match(failed.results[0].error, /download failed: 502/)
  assert.equal(installs.length, 1)

  fail = false
  const single = JSON.parse(
    await definition.execute({ action: 'update', name: '  dsh-harness  ' }),
  )
  assert.equal(single.ok, true)
  assert.equal(single.results[0].status, 'updated')
  assert.equal(installs.length, 2)

  const all = JSON.parse(await definition.execute({ action: 'update', all: true }))
  assert.equal(all.ok, true)
  assert.deepEqual(all.results.map((item) => item.name), [ENTRY.name])
  assert.equal(installs.length, 3)

  await assert.rejects(
    () => definition.execute({ action: 'update' }),
    /action "update" needs name, or all=true/,
  )
  await assert.rejects(
    () => definition.execute({ action: 'nope' }),
    /action must be "check" or "update"/,
  )
  await assert.rejects(
    () => definition.execute({}),
    /action must be "check" or "update"/,
  )

  // 没有 tools 服务时静默跳过，不抛错
  registerTool({}, updater, { warn() {} })
})

test('updatePackage：installBundle 把拒绝折成结果（application: failed）时判失败，不报 updated（R3 演练 B 回归）', async () => {
  const updater = createUpdater({
    config: { managed: [ENTRY] },
    getManager: () => ({
      async listBundles() {
        return [bundle()]
      },
      async installBundle() {
        // DSH 的 pluginManager.installBundle 不 reject：change() 把可预期拒绝折进结果。
        return {
          application: 'failed',
          error: {
            code: 'unexpected-package',
            diagnostic: 'dsh-harness@0.1.4 is installed where dsh-harness@0.1.5 was expected',
          },
        }
      },
    }),
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  await assert.rejects(
    () => updater.updatePackage('dsh-harness'),
    /install failed \(unexpected-package\): .*was expected/,
  )
})

test('单包收敛：外部塞进来的多包受管清单也不会被遍历，all=true 只更新 dsh-harness 一次', async () => {
  // 归一化后的 managed 恒为一条；这里故意绕过归一化，直接给 handler 一个「旧八包形状」的 updater，
  // 验证收敛点在宿主分支上也成立（旧实现会按清单遍历，产生两条结果、两次安装）。
  const calls = []
  const updater = {
    config: { managed: [ENTRY, { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' }] },
    async state() {
      throw new Error('state should not be used here')
    },
    async updatePackage(selector, options) {
      calls.push({ selector, options })
      return { status: 'updated', name: selector, from: '0.1.0', to: '0.2.0' }
    },
  }
  const response = await handleUpdateRequest(
    new Request('http://localhost/api/plugin-updater/update', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ all: true, refresh: true }),
    }),
    updater,
  )
  const payload = await response.json()
  assert.equal(response.status, 200)
  assert.equal(payload.ok, true)
  assert.deepEqual(calls, [{ selector: 'dsh-harness', options: { force: true } }], '只更新一次、目标只有本合包')
  assert.deepEqual(payload.value.results.map((item) => [item.name, item.status]), [['dsh-harness', 'updated']])
})
