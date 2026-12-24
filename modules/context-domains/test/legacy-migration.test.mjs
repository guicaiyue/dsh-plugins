// 旧八包的「插件开关」与「手工绑定」迁移：别名解析、合并、冲突、恢复、重启、回退。
//
// 对应 `src/host/legacy.ts` 与 `docs/migration-from-eight-plugins.md`「旧开关与手工绑定」。
// 锁住的语义：
//   1. 旧 provider（`dsh-horon` 等）+ 旧 entryId（`include:dsh-horon`）解析到新行，写回落盘；
//   2. 解析不到（新行不在列表 / 插件管理器不可见）→ 原样保留 + warning，不静默丢；
//   3. 驾驶舱与设计系统都映射到 harness-shell：都关 → 合并；只关设计系统 → 保留原记录 +
//      conflicts，绝不能顺手关掉整个驾驶舱；
//   4. toggle 对旧 provider 与新行都能工作；恢复清除记录；重启后状态不反复回迁；
//   5. 回退（卸新装旧）：旧代码读到 `harness-*` 记录原样保留、旧开关仍是原记录。
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { readFileSync } from 'node:fs'
import { migrateLegacyState, resolveLegacyState, resolveToggleTarget } from '../src/host/legacy.ts'
import { createStore } from '../src/host/store.ts'
import { callRoute, makeHome, makeRoute, makeStore } from './_http-harness.mjs'

const { restore } = makeHome('cdx-legacy-')
after(restore)

const NOW = 1_798_000_000_000

/** 新装配的 8 条行（provider 名 = 行 id，entryId = include:<行 id>）。 */
const NEW_INFOS = [
  { entryId: 'include:dsh-harness', moduleName: 'dsh-harness', enabled: true },
  { entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', enabled: true },
  { entryId: 'include:harness-leftpanel', moduleName: 'dsh-harness/leftpanel', enabled: true },
  { entryId: 'include:harness-context', moduleName: 'dsh-harness/context', enabled: true },
  { entryId: 'include:harness-archify', moduleName: 'dsh-harness/archify', enabled: true },
  { entryId: 'include:harness-distribution', moduleName: 'dsh-harness/distribution', enabled: true },
  { entryId: 'include:harness-memory', moduleName: 'dsh-harness/memory', enabled: true },
  { entryId: 'include:harness-credentials', moduleName: 'dsh-harness/credentials', enabled: true },
]

/** 旧装配写出来的 8 条旧行（`git show 63ba330:packages/...` 时期的 entryId 约定）。 */
const OLD_ROWS = {
  cockpit: { provider: 'dsh-cockpit', entryId: 'include:dsh-cockpit', moduleName: 'dsh-cockpit', at: NOW - 900 },
  design: { provider: 'dsh-design-system', entryId: 'include:dsh-design-system', moduleName: 'dsh-design-system', at: NOW - 800 },
  horon: { provider: 'dsh-horon', entryId: 'include:dsh-horon', moduleName: 'dsh-horon', at: NOW - 700 },
  leftpanel: { provider: 'left-panel', entryId: 'include:left-panel', moduleName: '@xirizhi/dsh-leftpanel', at: NOW - 600 },
  context: { provider: 'context-domains', entryId: 'include:context-domains', moduleName: 'dsh-context-domains', at: NOW - 500 },
  archify: { provider: 'dsh-archify-projects', entryId: 'include:dsh-archify-projects', moduleName: 'dsh-archify-projects', at: NOW - 400 },
  updater: { provider: 'dsh-plugin-updater', entryId: 'include:dsh-plugin-updater', moduleName: '@xirizhi/dsh-plugin-updater', at: NOW - 300 },
  credentials: { provider: 'credentials-vaultwarden', entryId: 'include:credentials-vaultwarden', moduleName: '@xirizhi/dsh-credentials-vaultwarden', at: NOW - 200 },
}

const available = (infos = NEW_INFOS) => ({ infos, pluginsAvailable: true })
const readState = (file) => JSON.parse(readFileSync(file, 'utf8'))

test('别名解析：旧 provider + 旧 entryId/moduleName 换成新行，其它字段不动', () => {
  const resolution = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.horon, OLD_ROWS.leftpanel, OLD_ROWS.context], providerPlugins: {} },
    available(),
  )
  assert.deepEqual(resolution.disabledPlugins, [
    { provider: 'harness-memory', entryId: 'include:harness-memory', moduleName: 'dsh-harness/memory', at: OLD_ROWS.horon.at },
    { provider: 'harness-leftpanel', entryId: 'include:harness-leftpanel', moduleName: 'dsh-harness/leftpanel', at: OLD_ROWS.leftpanel.at },
    { provider: 'harness-context', entryId: 'include:harness-context', moduleName: 'dsh-harness/context', at: OLD_ROWS.context.at },
  ])
  assert.equal(resolution.changed, true)
  assert.deepEqual(resolution.conflicts, [])
  assert.deepEqual(resolution.warnings, [])
})

test('别名解析：8 条旧开关逐个对上新行；普通 provider 不碰', () => {
  for (const [old, target] of [
    [OLD_ROWS.horon, 'harness-memory'],
    [OLD_ROWS.leftpanel, 'harness-leftpanel'],
    [OLD_ROWS.context, 'harness-context'],
    [OLD_ROWS.archify, 'harness-archify'],
    [OLD_ROWS.updater, 'harness-distribution'],
    [OLD_ROWS.credentials, 'harness-credentials'],
  ]) {
    const resolution = resolveLegacyState({ disabledPlugins: [old], providerPlugins: {} }, available())
    assert.equal(resolution.disabledPlugins.length, 1)
    assert.equal(resolution.disabledPlugins[0].provider, target)
    assert.equal(resolution.disabledPlugins[0].entryId, `include:${target}`)
  }
  const plain = resolveLegacyState(
    { disabledPlugins: [{ provider: 'dsh-office', entryId: 'e2', at: 1 }], providerPlugins: {} },
    available(),
  )
  assert.deepEqual(plain.disabledPlugins, [{ provider: 'dsh-office', entryId: 'e2', at: 1 }])
  assert.equal(plain.changed, false)
})

test('解析不到就不丢：新行不在列表 / 插件管理器不可见都原样保留 + warning', () => {
  const missing = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.horon], providerPlugins: {} },
    available([{ entryId: 'include:dsh-harness', moduleName: 'dsh-harness', enabled: true }]),
  )
  assert.deepEqual(missing.disabledPlugins, [OLD_ROWS.horon])
  assert.equal(missing.changed, false)
  assert.deepEqual(missing.warnings.map((note) => note.code), ['legacy-unresolved'])
  assert.equal(missing.warnings[0].target, 'harness-memory')

  const blind = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.horon], providerPlugins: { 'dsh-horon': 'include:dsh-horon' } },
    { infos: [], pluginsAvailable: false },
  )
  assert.deepEqual(blind.disabledPlugins, [OLD_ROWS.horon])
  assert.deepEqual(blind.providerPlugins, { 'dsh-horon': 'include:dsh-horon' })
  assert.deepEqual(blind.warnings.map((note) => note.code), ['legacy-manager-unavailable'])
  assert.equal(blind.changed, false)
})

test('冲突：只关设计系统 → 保留原记录 + conflicts，绝不关掉整个驾驶舱', () => {
  const resolution = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.design], providerPlugins: {} },
    available(),
  )
  assert.deepEqual(resolution.disabledPlugins, [OLD_ROWS.design])
  assert.equal(resolution.changed, false, '旧记录不迁移（保留可回退）')
  assert.deepEqual(resolution.conflicts, [
    {
      provider: 'dsh-design-system',
      code: 'legacy-design-system-without-row',
      reason: resolution.conflicts[0].reason,
      target: 'harness-shell',
    },
  ])
  assert.match(resolution.conflicts[0].reason, /驾驶舱不会被自动关闭/)
  assert.equal(
    resolution.disabledPlugins.some((row) => row.provider === 'harness-shell'),
    false,
    '不能写成 harness-shell 记录（那会把驾驶舱一起关掉）',
  )
})

test('冲突：只关驾驶舱 → 迁到 harness-shell + 说明会连设计系统页一起关', () => {
  const resolution = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.cockpit], providerPlugins: {} },
    available(),
  )
  assert.deepEqual(resolution.disabledPlugins, [
    { provider: 'harness-shell', entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', at: OLD_ROWS.cockpit.at },
  ])
  assert.deepEqual(resolution.warnings.map((note) => note.code), ['legacy-cockpit-merged'])
  assert.deepEqual(resolution.conflicts, [])
})

test('合并：两个旧 shell 开关都关 → 一条 harness-shell 记录，at 取较晚的', () => {
  const resolution = resolveLegacyState(
    { disabledPlugins: [OLD_ROWS.design, OLD_ROWS.cockpit], providerPlugins: {} },
    available(),
  )
  assert.deepEqual(resolution.disabledPlugins, [
    {
      provider: 'harness-shell',
      entryId: 'include:harness-shell',
      moduleName: 'dsh-harness/shell',
      at: Math.max(OLD_ROWS.cockpit.at, OLD_ROWS.design.at),
    },
  ])
  assert.equal(resolution.changed, true)
  assert.deepEqual(resolution.conflicts, [])
})

test('合并：已经有一条 harness-shell 记录时旧记录直接丢掉，不留两条', () => {
  const resolution = resolveLegacyState(
    {
      disabledPlugins: [
        { provider: 'harness-shell', entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', at: 9 },
        OLD_ROWS.cockpit,
        OLD_ROWS.design,
        OLD_ROWS.horon,
      ],
      providerPlugins: {},
    },
    available(),
  )
  assert.deepEqual(
    resolution.disabledPlugins.map((row) => row.provider),
    ['harness-shell', 'harness-memory'],
  )
  assert.equal(resolution.changed, true)
})

test('手工绑定：旧 provider 与旧 entryId 一起换算；已有新绑定优先', () => {
  const resolution = resolveLegacyState(
    { disabledPlugins: [], providerPlugins: { 'dsh-horon': 'include:dsh-horon', 'dsh-office': 'e2' } },
    available(),
  )
  assert.deepEqual(resolution.providerPlugins, { 'dsh-office': 'e2', 'harness-memory': 'include:harness-memory' })
  assert.equal(resolution.changed, true)

  const preferNew = resolveLegacyState(
    {
      disabledPlugins: [],
      providerPlugins: { 'harness-memory': 'include:harness-memory', 'dsh-horon': 'include:dsh-horon' },
    },
    available(),
  )
  assert.deepEqual(preferNew.providerPlugins, { 'harness-memory': 'include:harness-memory' })
  assert.equal(preferNew.changed, true, '残留的旧别名键被清掉')

  const design = resolveLegacyState(
    { disabledPlugins: [], providerPlugins: { 'dsh-design-system': 'include:dsh-design-system' } },
    available(),
  )
  assert.deepEqual(design.providerPlugins, { 'harness-shell': 'include:harness-shell' })
})

test('写回：catalog 读取时解析并落盘（重启后不反复回迁）', async () => {
  const store = await makeStore({
    version: 7,
    disabledPlugins: [OLD_ROWS.horon, OLD_ROWS.design],
    providerPlugins: { 'dsh-horon': 'include:dsh-horon' },
  })
  const manager = { async listPlugins() { return NEW_INFOS } }
  const route = makeRoute({ services: { pluginManager: manager }, store })
  const { status, payload } = await callRoute(route, { url: '/context-domains/api/catalog' })
  assert.equal(status, 200)
  const value = payload.value
  assert.deepEqual(
    value.disabledPlugins.map((row) => [row.provider, row.entryId, row.moduleName]),
    [
      ['harness-memory', 'include:harness-memory', 'dsh-harness/memory'],
      ['dsh-design-system', 'include:dsh-design-system', 'dsh-design-system'],
    ],
  )
  assert.deepEqual(value.conflicts.map((row) => row.provider), ['dsh-design-system'])
  assert.deepEqual(value.warnings, [])

  const onDisk = readState(store.file)
  assert.deepEqual(
    onDisk.disabledPlugins.map((row) => row.provider),
    ['harness-memory', 'dsh-design-system'],
    '迁移结果要落盘（不能只在响应里假装）',
  )
  assert.deepEqual(onDisk.providerPlugins, { 'harness-memory': 'include:harness-memory' })

  // 重启：新 store 从同一份文件读，旧记录不会再冒出来，也不会重复迁移。
  const restarted = createStore({ file: store.file })
  await restarted.load()
  const resolution = await migrateLegacyState(restarted, available())
  assert.equal(resolution.changed, false)
  assert.deepEqual(
    resolution.disabledPlugins.map((row) => row.provider),
    ['harness-memory', 'dsh-design-system'],
    '重启后状态保持：harness-memory 记录在、旧 dsh-horon 记录不复活',
  )
  assert.deepEqual(resolution.conflicts.map((row) => row.provider), ['dsh-design-system'])
})

test('恢复：toggle 对旧 provider 与新行都能工作，启用清记录、禁用按新行落记录', async () => {
  const calls = []
  const manager = {
    async listPlugins() { return NEW_INFOS },
    async setPluginEnabled(entryId, enabled) {
      calls.push({ entryId, enabled })
      return { application: 'applied' }
    },
  }
  const store = await makeStore({ version: 7, disabledPlugins: [OLD_ROWS.horon], providerPlugins: {} })
  const route = makeRoute({ services: { pluginManager: manager }, store })

  // 旧 provider + 旧 entryId（旧页面缓存的按钮）→ 打到新行上
  const restore = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-horon', entryId: 'include:dsh-horon', moduleName: 'dsh-horon', enabled: true },
  })
  assert.equal(restore.status, 200)
  assert.deepEqual(calls.at(-1), { entryId: 'include:harness-memory', enabled: true })
  assert.equal(restore.payload.value.migrated, true)
  assert.deepEqual(store.document().disabledPlugins, [], '恢复要清掉对应记录')
  assert.deepEqual(readState(store.file).disabledPlugins, [])

  // 新行关掉 → 记录 provider/entryId 都是新值
  const off = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'harness-memory', entryId: 'include:harness-memory', enabled: false },
  })
  assert.equal(off.status, 200)
  assert.deepEqual(calls.at(-1), { entryId: 'include:harness-memory', enabled: false })
  assert.deepEqual(
    store.document().disabledPlugins.map((row) => [row.provider, row.entryId, row.moduleName]),
    [['harness-memory', 'include:harness-memory', 'dsh-harness/memory']],
  )
})

test('恢复：只关设计系统的旧记录点恢复即清除（不碰整个驾驶舱）', async () => {
  const calls = []
  const manager = {
    async listPlugins() { return NEW_INFOS },
    async setPluginEnabled(entryId, enabled) {
      calls.push({ entryId, enabled })
      return { application: 'applied' }
    },
  }
  const store = await makeStore({ version: 7, disabledPlugins: [OLD_ROWS.design], providerPlugins: {} })
  const route = makeRoute({ services: { pluginManager: manager }, store })
  const restore = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-design-system', entryId: 'include:dsh-design-system', enabled: true },
  })
  assert.equal(restore.status, 200)
  assert.deepEqual(calls.at(-1), { entryId: 'include:harness-shell', enabled: true })
  assert.deepEqual(store.document().disabledPlugins, [])
})

test('反向语义：直接关「设计系统」被拒（409 legacy-shell-conflict），不写记录', async () => {
  const calls = []
  const manager = {
    async listPlugins() { return NEW_INFOS },
    async setPluginEnabled(entryId, enabled) {
      calls.push({ entryId, enabled })
      return { application: 'applied' }
    },
  }
  const store = await makeStore()
  const route = makeRoute({ services: { pluginManager: manager }, store })
  const refused = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-design-system', entryId: 'include:dsh-design-system', enabled: false },
  })
  assert.equal(refused.status, 409)
  assert.equal(refused.payload.error.code, 'legacy-shell-conflict')
  assert.match(refused.payload.error.message, /harness-shell/)
  assert.deepEqual(calls, [], '拒绝时不能动插件管理器')
  assert.deepEqual(store.document().disabledPlugins, [])
  assert.deepEqual(
    resolveToggleTarget({
      provider: 'dsh-design-system',
      entryId: 'include:dsh-design-system',
      enabled: true,
      infos: NEW_INFOS,
    }),
    { provider: 'harness-shell', entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', migrated: true },
  )
})

test('回退：卸新装旧后旧代码原样读（harness-* 记录留着但被忽略，旧开关仍是原记录）', async () => {
  const store = await makeStore({
    version: 7,
    disabledPlugins: [
      { provider: 'harness-memory', entryId: 'include:harness-memory', moduleName: 'dsh-harness/memory', at: NOW },
      OLD_ROWS.design,
    ],
    providerPlugins: { 'harness-memory': 'include:harness-memory' },
  })
  // 旧装配没有 harness-* 行：解析只认得旧开关，新记录原样留着（未知 provider 不报错、不丢）。
  const oldView = resolveLegacyState(store.document(), { infos: [], pluginsAvailable: true })
  assert.deepEqual(oldView.disabledPlugins, store.document().disabledPlugins)
  assert.deepEqual(oldView.providerPlugins, { 'harness-memory': 'include:harness-memory' })
  assert.deepEqual(oldView.conflicts.map((row) => row.provider), ['dsh-design-system'])
  assert.equal(oldView.changed, false)

  // 旧装配照常写自己的记录：新记录不动、旧记录照写。
  await store.mutate((doc) => {
    doc.compaction = { budgetTokens: 400000, at: NOW + 1 }
  }, 'compaction')
  const onDisk = readState(store.file)
  assert.deepEqual(onDisk.disabledPlugins.map((row) => row.provider), ['harness-memory', 'dsh-design-system'])
  assert.deepEqual(onDisk.providerPlugins, { 'harness-memory': 'include:harness-memory' })
  assert.deepEqual(onDisk.compaction, { budgetTokens: 400000, at: NOW + 1 })
})

test('手工绑定接口：旧 provider/旧 entryId 存成新行', async () => {
  const manager = { async listPlugins() { return NEW_INFOS } }
  const store = await makeStore()
  const route = makeRoute({ services: { pluginManager: manager }, store })
  const linked = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/link',
    body: { provider: 'dsh-horon', entryId: 'include:dsh-horon' },
  })
  assert.equal(linked.status, 200)
  assert.deepEqual(linked.payload.value, { provider: 'harness-memory', entryId: 'include:harness-memory' })
  assert.deepEqual(store.document().providerPlugins, { 'harness-memory': 'include:harness-memory' })

  // 解除绑定：旧 provider 名也认得
  const unlinked = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/link',
    body: { provider: 'dsh-horon' },
  })
  assert.equal(unlinked.status, 200)
  assert.deepEqual(store.document().providerPlugins, {})
})
