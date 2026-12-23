// GET /context-domains/api/catalog 与 /health：页面靠这两条接口画技能页。
// 锁住：非项目级才列、级别计数、预设软隐藏标记、待重启/已关闭判定、插件组与手工绑定、
// 关闭记录（含磁盘兜底 orphan）、项目级按 cwd 读、以及 pluginManager 不可用时如实降级。
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { VERSION } from '../src/host/lib/version.mjs'
import { callRoute, fakeBudget, fakeMasker, makeHome, makeRoute, makeStore } from './_http-harness.mjs'

const { home, restore } = makeHome('cdx-http-catalog-')
after(restore)

const userSkillDir = path.join(home, 'skills', 'imgurl')
mkdirSync(userSkillDir, { recursive: true })
writeFileSync(path.join(userSkillDir, 'SKILL.md'), '# imgurl\n')
const onDiskDisabled = path.join(home, 'context-domains', 'disabled', 'dsh', 'ondisk-dir')
mkdirSync(onDiskDisabled, { recursive: true })
writeFileSync(path.join(onDiskDisabled, 'SKILL.md'), '# ondisk\n')

const SKILLS = [
  {
    name: 'imgurl',
    description: '图片',
    whenToUse: '发图时',
    provider: 'filesystem',
    source: 'user-dsh',
    path: path.join(userSkillDir, 'SKILL.md'),
    invocation: { modelInvocable: true, userInvocable: true },
  },
  { name: 'dsh-doc', description: '文档', provider: 'filesystem', source: 'custom', path: '/preset/dsh-doc/SKILL.md', invocation: {} },
  {
    name: 'dsh-upgrade-plugin',
    description: '升级',
    provider: 'filesystem',
    source: 'custom',
    path: '/preset/dsh-upgrade-plugin/SKILL.md',
    invocation: {},
  },
  { name: 'horon-skill', description: '记忆', provider: 'dsh-horon', source: 'bundled', path: '/plugin/horon-skill/SKILL.md', invocation: {} },
  { name: 'office-skill', description: '办公', provider: 'dsh-office', source: 'bundled', path: '/plugin/office-skill/SKILL.md', invocation: {} },
  { name: 'proj-skill', description: '项目', provider: 'filesystem', source: 'project-dsh', path: '/proj/.dsh/skills/proj-skill/SKILL.md', invocation: {} },
]

const INFOS = [
  { entryId: 'e1', moduleName: 'dsh-horon', enabled: true },
  { entryId: 'e2', moduleName: '@deepseek-ai/dsh-skill-office', enabled: false },
  { entryId: 'e3', moduleName: 'dsh-other', enabled: true, readOnlyReason: 'unaddressable' },
]

const SEED = {
  version: 7,
  compaction: { budgetTokens: 300000, at: 5 },
  hiddenPresetSkills: ['dsh-doc', 'orphan-preset', 'dsh-doc', ''],
  disabledSkills: [{ root: 'dsh', name: 'parked', at: 7 }],
  disabledPlugins: [
    { provider: 'dsh-horon', entryId: 'e1', at: 1 },
    { provider: 'dsh-office', entryId: 'e2', at: 2, pending: true },
    { provider: 'nobody', entryId: 'e9', at: 3 },
  ],
  providerPlugins: {},
  skillPresets: [
    { id: 'p1', name: '精简', description: '少一点', keep: ['imgurl'], at: 10 },
    { id: 'p2', name: '只留预设', keep: ['dsh-doc'], at: 11 },
  ],
  sessionPresets: { s1: 'p1' },
}

function catalogServices({ skills = SKILLS, infos = INFOS, pluginManager } = {}) {
  const skillsService = {
    async snapshot() {
      return { complete: true, skills }
    },
    async list() {
      return skills
    },
    async get() {
      return undefined
    },
  }
  const services = { skills: skillsService }
  if (pluginManager !== undefined) services.pluginManager = pluginManager
  else if (infos !== null) {
    services.pluginManager = {
      async listPlugins() {
        return infos
      },
    }
  }
  return services
}

test('GET /catalog：按级别列出非项目级 skill，带出插件组、预设、关闭记录与项目根', async () => {
  const store = await makeStore(SEED)
  const budget = fakeBudget()
  const masker = fakeMasker({ agents: 0, masked: 0, degraded: [] })
  const route = makeRoute({ services: catalogServices(), store, budget, presetMasker: masker })
  const cwd = path.join(home, 'proj-x')
  const { status, payload } = await callRoute(route, {
    url: `/context-domains/api/catalog?cwd=${encodeURIComponent(cwd)}`,
  })
  assert.equal(status, 200)
  assert.equal(payload.ok, true)
  const value = payload.value

  // 非项目级才列；user 带 root，preset 带 hidden，其余不带这两个键。
  assert.deepEqual(
    value.skills.map((skill) => [skill.name, skill.level, skill.root, skill.hidden]),
    [
      ['dsh-doc', 'preset', undefined, true],
      ['dsh-upgrade-plugin', 'preset', undefined, false],
      ['horon-skill', 'plugin', undefined, undefined],
      ['imgurl', 'user', 'dsh', undefined],
      ['office-skill', 'plugin', undefined, undefined],
    ],
  )
  assert.equal(value.skills.some((skill) => skill.name === 'proj-skill'), false)
  assert.deepEqual(value.skillsByLevel, { user: 1, plugin: 2, preset: 2, project: 1 })
  assert.equal(value.hiddenProject, 1)
  assert.equal(value.discoverComplete, true)
  assert.equal(value.skillsAvailable, true)
  assert.equal(value.presetCount, 0)

  assert.deepEqual(value.hiddenPresetSkills, [
    { name: 'dsh-doc', orphan: false },
    { name: 'orphan-preset', orphan: true },
  ])

  // 待重启不是永久状态：插件行仍 enabled=true → pending；已 enabled=false → 不再 pending；
  // 匹配不到插件行的记录原样保留。
  assert.deepEqual(value.disabledPlugins, [
    { provider: 'dsh-horon', entryId: 'e1', at: 1, pending: true },
    { provider: 'dsh-office', entryId: 'e2', at: 2, pending: false },
    { provider: 'nobody', entryId: 'e9', at: 3 },
  ])

  // 插件级 skill 按 provider 分组；待重启的组标 pendingDisable。
  assert.deepEqual(
    value.pluginGroups.map((group) => [
      group.provider,
      group.entryId,
      group.enabled,
      group.pendingDisable,
      group.skills.map((skill) => skill.name),
    ]),
    [
      ['dsh-horon', 'e1', true, true, ['horon-skill']],
      ['dsh-office', 'e2', false, undefined, ['office-skill']],
    ],
  )

  assert.deepEqual(value.plugins, [
    { entryId: 'e1', moduleName: 'dsh-horon', enabled: true },
    { entryId: 'e2', moduleName: '@deepseek-ai/dsh-skill-office', enabled: false },
    { entryId: 'e3', moduleName: 'dsh-other', enabled: true, readOnlyReason: 'unaddressable' },
  ])
  assert.equal(value.pluginsAvailable, true)
  assert.equal(value.pluginsError, undefined)

  // state 里的关闭记录 + 磁盘上有但 state 没记的（orphan）。
  assert.deepEqual(value.disabledSkills, [
    { root: 'dsh', name: 'parked', at: 7 },
    { root: 'dsh', name: 'ondisk-dir', at: 0, orphan: true },
  ])

  assert.deepEqual(value.skillPresets, [
    { id: 'p1', name: '精简', description: '少一点', keep: ['imgurl'], at: 10 },
    { id: 'p2', name: '只留预设', keep: ['dsh-doc'], at: 11 },
  ])
  assert.deepEqual(value.presetMask, { agents: 0, masked: 0, degraded: [] })
  assert.deepEqual(value.compaction, budget.status())

  // 项目级按 cwd 单独读
  assert.equal(value.projects.length, 1)
  assert.equal(value.projects[0].cwd, cwd)
  assert.equal(value.projects[0].root, cwd)
  assert.deepEqual(value.projects[0].skills.map((skill) => skill.name), ['proj-skill'])
  assert.equal(value.projects[0].skills[0].level, 'project')
})

test('GET /catalog：pluginManager 不可用 → pluginsAvailable=false，关闭记录不猜 pending', async () => {
  const store = await makeStore({ disabledPlugins: [{ provider: 'dsh-horon', entryId: 'e1', at: 1 }] })
  const route = makeRoute({ services: catalogServices({ infos: null }), store })
  const { status, payload } = await callRoute(route, { url: '/context-domains/api/catalog' })
  assert.equal(status, 200)
  const value = payload.value
  assert.equal(value.pluginsAvailable, false)
  assert.equal(value.pluginsError, 'pluginManager 服务不可见')
  assert.deepEqual(value.plugins, [])
  assert.deepEqual(value.disabledPlugins, [{ provider: 'dsh-horon', entryId: 'e1', at: 1 }])
  assert.equal(value.pluginGroups.length, 2)
  for (const group of value.pluginGroups) {
    assert.equal(group.entryId, undefined)
    assert.equal(group.enabled, undefined)
    assert.equal(group.pendingDisable, undefined)
  }
  assert.equal(value.skills.some((skill) => skill.name === 'horon-skill'), true)
})

test('GET /catalog：listPlugins 抛错时如实报错，不中断目录', async () => {
  const store = await makeStore()
  const pluginManager = {
    async listPlugins() {
      throw new Error('manager down')
    },
  }
  const route = makeRoute({ services: catalogServices({ pluginManager }), store })
  const { status, payload } = await callRoute(route, { url: '/context-domains/api/catalog' })
  assert.equal(status, 200)
  assert.equal(payload.value.pluginsAvailable, false)
  assert.equal(payload.value.pluginsError, 'manager down')
  assert.equal(payload.value.skills.length, 5)
  assert.deepEqual(payload.value.plugins, [])
})

test('GET /health：版本、状态文件与压缩状态', async () => {
  const store = await makeStore()
  const budget = fakeBudget()
  const compaction = budget.status()
  const route = makeRoute({ store, budget })
  const { status, payload } = await callRoute(route, { url: '/context-domains/api/health' })
  assert.equal(status, 200)
  assert.deepEqual(payload.value, {
    plugin: 'context-domains',
    version: VERSION,
    stateFile: store.file,
    compaction,
  })
  assert.equal(budget.calls.status, 2)
})
