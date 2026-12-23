// 预设级 skill 软隐藏：只挑预设级名字、stub 只改 modelInvocable、反复重算先撤后投。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPresetMasker, planHiddenTargets, planPresetTargets, shadowSkill } from '../src/host/lib/preset-hide.mjs'

const summaries = [
  { name: 'dsh-doc', provider: 'filesystem', source: 'custom', modelInvocable: true },
  { name: 'dsh-upgrade-plugin', provider: 'filesystem', source: 'custom', modelInvocable: true },
  { name: 'imgurl', provider: 'filesystem', source: 'user-dsh', modelInvocable: true },
  { name: 'proj-skill', provider: 'filesystem', source: 'project-dsh', modelInvocable: true },
  { name: 'plugin-skill', provider: 'dsh-office', source: 'bundled', modelInvocable: true },
]

test('planHiddenTargets：只挑预设级，不碰用户/项目/插件级', () => {
  assert.deepEqual(planHiddenTargets(summaries, new Set(['dsh-doc', 'imgurl', 'proj-skill', 'plugin-skill'])), [
    'dsh-doc',
  ])
  assert.deepEqual(planHiddenTargets(summaries, new Set()), [])
  assert.deepEqual(planHiddenTargets(summaries, new Set(['nope'])), [])
})

test('shadowSkill：只改 modelInvocable，保留用户调用与真实正文', () => {
  const definition = {
    name: 'dsh-doc',
    description: 'docs',
    whenToUse: 'when',
    content: '# full body',
    path: '/x/dsh-doc/SKILL.md',
    provider: 'filesystem',
    source: 'custom',
    invocation: { modelInvocable: true, userInvocable: true },
  }
  const stub = shadowSkill(definition)
  assert.deepEqual(stub.invocation, { modelInvocable: false, userInvocable: true })
  assert.equal(stub.content, '# full body')
  assert.equal(stub.path, '/x/dsh-doc/SKILL.md')
  assert.equal(definition.invocation.modelInvocable, true)
})

function makeAgent(id) {
  const registered = []
  const removed = []
  const skills = {
    async list() {
      return summaries.slice()
    },
    async get(name) {
      const hit = summaries.find((item) => item.name === name)
      return { ...hit, description: hit.name, content: `body of ${hit.name}`, invocation: { modelInvocable: true, userInvocable: true } }
    },
    register(stub) {
      registered.push(stub)
      let active = true
      return () => {
        if (active) {
          active = false
          removed.push(stub.name)
        }
      }
    },
  }
  return {
    id,
    session: { header: { cwd: '/tmp/proj' } },
    ctx: { get: (name) => (name === 'skills' ? skills : undefined) },
    registered,
    removed,
  }
}

function makeStore(doc = { hiddenPresetSkills: ['dsh-doc'] }) {
  const store = {
    doc,
    document() {
      return store.doc
    },
  }
  return store
}

test('masker：attach 后注册预设级 stub，detach 撤销；重算先撤再投', async () => {
  const agent = makeAgent('a1')
  const store = makeStore()
  const masker = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })

  await masker.attach(agent)
  assert.deepEqual(agent.registered.map((stub) => stub.name), ['dsh-doc'])
  assert.equal(agent.registered[0].invocation.modelInvocable, false)
  assert.equal(agent.registered[0].invocation.userInvocable, true)
  assert.equal(agent.registered[0].content, 'body of dsh-doc')
  assert.deepEqual(masker.status(), { agents: 1, masked: 1, degraded: [] })

  // 名单改成另一个名字：旧 stub 撤销，新 stub 投出
  store.doc = { hiddenPresetSkills: ['dsh-upgrade-plugin'] }
  await masker.applyAll()
  assert.deepEqual(agent.removed, ['dsh-doc'])
  assert.deepEqual(agent.registered.map((stub) => stub.name), ['dsh-doc', 'dsh-upgrade-plugin'])

  await masker.detach('a1')
  assert.equal(masker.entries.size, 0)
  assert.equal(agent.removed.includes('dsh-upgrade-plugin'), true)

  // 隐藏名单清空后不动任何东西
  const again = makeAgent('a2')
  store.doc = { hiddenPresetSkills: [] }
  await masker.attach(again)
  assert.equal(again.registered.length, 0)
})

test('masker：skills 服务不可见时如实降级，不抛错', async () => {
  const agent = { id: 'a3', session: { header: { cwd: '/tmp' } }, ctx: { get: () => undefined } }
  const masker = createPresetMasker({ ctx: { get: () => undefined }, store: makeStore(), logger: {} })
  await masker.attach(agent)
  assert.equal(masker.status().masked, 0)
  assert.deepEqual(masker.status().degraded, ['skills 服务不可见'])
})

test('planPresetTargets：只保留名单内的，其余（含项目级）全挑出来', () => {
  assert.deepEqual(planPresetTargets(summaries, new Set(['imgurl'])), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'proj-skill',
    'plugin-skill',
  ])
})

test('masker：技能预设只保留名单内的 skill，其余（含项目级）全遮；改名单后重算', async () => {
  const agent = makeAgent('a5')
  const store = makeStore({
    hiddenPresetSkills: [],
    skillPresets: [{ id: 'p2', name: '只保留 imgurl', keep: ['imgurl'] }],
    sessionPresets: { a5: 'p2' },
  })
  const masker = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })
  await masker.attach(agent)
  assert.deepEqual(agent.registered.map((stub) => stub.name), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'proj-skill',
    'plugin-skill',
  ])
  assert.equal(agent.registered.every((stub) => stub.invocation.modelInvocable === false), true)
  assert.equal(agent.registered.some((stub) => stub.name === 'imgurl'), false)

  // 改成保留 dsh-doc + proj-skill：其余（imgurl / plugin-skill / dsh-upgrade-plugin）被遮
  store.doc = {
    hiddenPresetSkills: [],
    skillPresets: [{ id: 'p2', name: '换一批保留', keep: ['dsh-doc', 'proj-skill'] }],
    sessionPresets: { a5: 'p2' },
  }
  await masker.applyAll()
  assert.deepEqual(
    agent.registered
      .slice(-3)
      .map((stub) => stub.name)
      .sort(),
    ['dsh-upgrade-plugin', 'imgurl', 'plugin-skill'],
  )
})
