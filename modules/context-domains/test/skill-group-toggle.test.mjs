// skill 组开关的判定逻辑：预设级全局软隐藏、技能预设保留名单、会话选择、
// 以及 masker 在目标去重、失败降级、在线会话补挂/撤销时的行为。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPresetMasker,
  planHiddenTargets,
  planPresetTargets,
  PRESET_SKILL_NAME,
  sessionPresetOf,
  shadowSkill,
} from '../src/host/lib/preset-hide.mjs'

const summaries = [
  { name: 'dsh-doc', provider: 'filesystem', source: 'custom', modelInvocable: true },
  { name: 'dsh-upgrade-plugin', provider: 'filesystem', source: 'custom', modelInvocable: true },
  { name: 'imgurl', provider: 'filesystem', source: 'user-dsh', modelInvocable: true },
  { name: 'proj-skill', provider: 'filesystem', source: 'project-dsh', modelInvocable: true },
  { name: 'plugin-skill', provider: 'dsh-office', source: 'bundled', modelInvocable: true },
  { name: 'already-hidden', provider: 'filesystem', source: 'custom', modelInvocable: false },
  { name: 'invocation-hidden', provider: 'filesystem', source: 'user-dsh', invocation: { modelInvocable: false } },
]

test('planHiddenTargets：默认只挑预设级，levels 可放宽；不按 modelInvocable 过滤', () => {
  const all = new Set(summaries.map((item) => item.name))
  assert.deepEqual(planHiddenTargets(summaries, all), ['dsh-doc', 'dsh-upgrade-plugin', 'already-hidden'])
  assert.deepEqual(planHiddenTargets(summaries, all, { levels: ['preset', 'user'] }), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'imgurl',
    'already-hidden',
    'invocation-hidden',
  ])
  assert.deepEqual(planHiddenTargets(summaries, all, { levels: [] }), [])
  assert.deepEqual(planHiddenTargets(summaries, new Set()), [])
  assert.deepEqual(planHiddenTargets(undefined, all), [])
  assert.deepEqual(planHiddenTargets(summaries, undefined), [])
  assert.deepEqual(planHiddenTargets([{ provider: 'filesystem', source: 'custom' }], new Set([''])), [])
})

test('planPresetTargets：不在保留名单里的可见 skill 全挑出来（含项目级）', () => {
  assert.deepEqual(planPresetTargets(summaries, new Set()), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'imgurl',
    'proj-skill',
    'plugin-skill',
  ])
  assert.deepEqual(planPresetTargets(summaries, new Set(['imgurl'])), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'proj-skill',
    'plugin-skill',
  ])
  assert.deepEqual(planPresetTargets(summaries, [], { levels: ['preset'] }), [
    'dsh-doc',
    'dsh-upgrade-plugin',
  ])
  assert.deepEqual(planPresetTargets(summaries, undefined), [
    'dsh-doc',
    'dsh-upgrade-plugin',
    'imgurl',
    'proj-skill',
    'plugin-skill',
  ])
  assert.deepEqual(planPresetTargets(undefined, new Set()), [])
})

test('sessionPresetOf：未选/预设已删/坏值都按未激活，旧 hidden 读作 keep', () => {
  assert.deepEqual(sessionPresetOf(undefined, 's1'), { id: '', name: '', keep: [], active: false })
  assert.deepEqual(sessionPresetOf({}, 's1'), { id: '', name: '', keep: [], active: false })
  assert.deepEqual(
    sessionPresetOf({ sessionPresets: { s1: 42 } }, 's1'),
    { id: '', name: '', keep: [], active: false },
  )
  assert.deepEqual(
    sessionPresetOf(
      { sessionPresets: { s1: 'gone' }, skillPresets: [{ id: 'p1', name: 'A', keep: ['a'] }] },
      's1',
    ),
    { id: 'gone', name: '', keep: [], active: false },
  )
  assert.deepEqual(
    sessionPresetOf(
      { sessionPresets: { s1: 'p1' }, skillPresets: [{ id: 'p1', name: 'A', keep: ['a'] }] },
      's1',
    ),
    { id: 'p1', name: 'A', keep: ['a'], active: true },
  )
  assert.deepEqual(
    sessionPresetOf(
      { sessionPresets: { s1: 'p1' }, skillPresets: [{ id: 'p1', name: '旧', hidden: ['a'] }] },
      's1',
    ),
    { id: 'p1', name: '旧', keep: ['a'], active: true },
  )
  assert.deepEqual(
    sessionPresetOf(
      { sessionPresets: { s1: 'p1' }, skillPresets: [{ id: 'p1', name: '空' }] },
      's1',
    ),
    { id: 'p1', name: '空', keep: [], active: true },
  )
})

test('PRESET_SKILL_NAME 与 shadowSkill 的边界', () => {
  for (const name of ['a', 'dsh-doc', 'a-b-2', 'imgurl', '0']) {
    assert.equal(PRESET_SKILL_NAME.test(name), true, name)
  }
  for (const name of ['', 'A', 'a_b', 'a--b', '-a', 'a-', ' a', 'a b']) {
    assert.equal(PRESET_SKILL_NAME.test(name), false, name)
  }
  const bare = shadowSkill({ name: 'x', description: 'd', content: 'c' })
  assert.deepEqual(bare.invocation, { modelInvocable: false, userInvocable: true })
  assert.equal(bare.content, 'c')
  for (const key of ['whenToUse', 'resourceBase', 'path', 'provider', 'source']) {
    assert.equal(key in bare, false, key)
  }
  const definition = { name: 'y', description: 'd', content: 'c', invocation: { userInvocable: false } }
  const stub = shadowSkill(definition)
  assert.deepEqual(stub.invocation, { userInvocable: false, modelInvocable: false })
  assert.deepEqual(definition.invocation, { userInvocable: false })
})

function makeAgent(id, options = {}) {
  const { list, get, register, cwd = '/tmp/proj', skills = 'default' } = options
  const registered = []
  const removed = []
  const lookups = []
  const service =
    skills === 'default'
      ? {
          async list(lookup) {
            lookups.push(lookup)
            if (list !== undefined) return list(lookup)
            return summaries.slice()
          },
          async get(name, lookup) {
            if (get !== undefined) return get(name, lookup)
            const hit = summaries.find((item) => item.name === name)
            if (hit === undefined) return undefined
            return {
              ...hit,
              description: hit.name,
              content: `body of ${hit.name}`,
              invocation: { modelInvocable: true, userInvocable: true },
            }
          },
          register(stub) {
            if (register !== undefined) return register(stub, registered)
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
      : skills
  return {
    id,
    session: cwd === undefined ? undefined : { header: { cwd } },
    ctx: { get: (name) => (name === 'skills' ? service : undefined) },
    registered,
    removed,
    lookups,
  }
}

function makeStore(doc = {}) {
  const store = {
    doc,
    document() {
      return store.doc
    },
  }
  return store
}

test('masker：全局隐藏名单与技能预设同时生效时目标去重，只投一份 stub', async () => {
  const agent = makeAgent('a1')
  const store = makeStore({
    hiddenPresetSkills: ['dsh-doc'],
    skillPresets: [{ id: 'p', name: '只留 imgurl', keep: ['imgurl'] }],
    sessionPresets: { a1: 'p' },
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
  assert.equal(agent.registered.some((stub) => stub.name === 'already-hidden'), false)
  assert.equal(agent.registered.some((stub) => stub.name === 'invocation-hidden'), false)
  assert.deepEqual(masker.status(), { agents: 1, masked: 4, degraded: [] })
  assert.equal(agent.lookups.length, 1)
  assert.equal(agent.lookups[0].scope, agent)
  assert.equal(agent.lookups[0].cwd, '/tmp/proj')
})

test('masker：skills.list/get/register 失败时记 degraded，不抛错、不中断其它目标', async () => {
  const store = makeStore({ hiddenPresetSkills: ['dsh-doc', 'dsh-upgrade-plugin'] })

  const listBroken = makeAgent('b1', {
    list: async () => {
      throw new Error('list broke')
    },
  })
  const masker1 = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })
  await masker1.attach(listBroken)
  assert.equal(listBroken.registered.length, 0)
  assert.deepEqual(masker1.status().degraded, ['读取会话 skill 目录失败: list broke'])

  const getBroken = makeAgent('b2', {
    get: (name) => {
      if (name === 'dsh-doc') throw new Error('get broke')
      const hit = summaries.find((item) => item.name === name)
      return {
        ...hit,
        description: hit.name,
        content: `body of ${hit.name}`,
        invocation: { modelInvocable: true, userInvocable: true },
      }
    },
  })
  const masker2 = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })
  await masker2.attach(getBroken)
  assert.deepEqual(getBroken.registered.map((stub) => stub.name), ['dsh-upgrade-plugin'])
  assert.deepEqual(masker2.status().degraded, ['读取 dsh-doc 失败: get broke'])

  const registerBroken = makeAgent('b3', {
    register: (stub, registered) => {
      if (stub.name === 'dsh-doc') throw new Error('reg broke')
      registered.push(stub)
      return () => {}
    },
  })
  const masker3 = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })
  await masker3.attach(registerBroken)
  assert.deepEqual(registerBroken.registered.map((stub) => stub.name), ['dsh-upgrade-plugin'])
  assert.deepEqual(masker3.status().degraded, ['遮罩 dsh-doc 失败: reg broke'])

  const noSkills = makeAgent('b4', { skills: null })
  const masker4 = createPresetMasker({ ctx: { get: () => undefined }, store, logger: {} })
  await masker4.attach(noSkills)
  assert.deepEqual(masker4.status().degraded, ['skills 服务不可见'])
})

test('masker：attachLive 补挂在线 agent、detach 未知 id 不炸、换 agent 重算、disposeAll 撤销', async () => {
  const store = makeStore({ hiddenPresetSkills: ['dsh-doc'] })
  const agent1 = makeAgent('c1')
  const agent2 = makeAgent('c2')
  const masker = createPresetMasker({
    ctx: { get: (name) => (name === 'agents' ? { list: () => [agent1, agent2] } : undefined) },
    store,
    logger: {},
  })
  const attached = await masker.attachLive()
  assert.equal(attached.length, 2)
  assert.equal(masker.entries.size, 2)
  assert.deepEqual(masker.status(), { agents: 2, masked: 2, degraded: [] })
  assert.deepEqual(agent1.registered.map((stub) => stub.name), ['dsh-doc'])
  assert.deepEqual(agent2.registered.map((stub) => stub.name), ['dsh-doc'])

  await masker.detach('missing')
  await masker.detach('')
  await masker.attach({})
  assert.equal(masker.entries.size, 2)

  const replacement = makeAgent('c1')
  await masker.attach(replacement)
  assert.deepEqual(agent1.removed, ['dsh-doc'])
  assert.deepEqual(replacement.registered.map((stub) => stub.name), ['dsh-doc'])
  assert.equal(masker.entries.size, 2)

  masker.disposeAll()
  assert.equal(masker.entries.size, 0)
  assert.equal(agent2.removed.includes('dsh-doc'), true)
  assert.equal(replacement.removed.includes('dsh-doc'), true)
  assert.deepEqual(masker.status(), { agents: 0, masked: 0, degraded: [] })
})
