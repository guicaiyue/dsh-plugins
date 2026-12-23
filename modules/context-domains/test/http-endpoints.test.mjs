// /context-domains/api 的写接口与错误边界：压缩阈值、skill 开关、插件开关、预设级软隐藏、
// 技能预设增删改、会话选择、手工绑定，以及未知路由/坏 body/内部错误。
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { callRoute, fakeBudget, fakeMasker, makeHome, makeRoute, makeStore } from './_http-harness.mjs'

const { home, restore } = makeHome('cdx-http-endpoints-')
after(restore)

test('POST /compaction：tokens 换算、budgetTokens 直给、越界收敛并落盘', async () => {
  const store = await makeStore()
  const budget = fakeBudget()
  const route = makeRoute({ store, budget })
  const first = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: { tokens: 3 },
  })
  assert.equal(first.status, 200)
  assert.equal(first.payload.value.budgetTokens, 300000)
  assert.equal(first.payload.value.tokens, 3)
  assert.equal(first.payload.value.stepTokens, 100000)
  assert.equal(first.payload.value.minTokens, 200000)
  assert.equal(first.payload.value.maxTokens, 10000000)
  assert.deepEqual(first.payload.value.status, budget.status())
  assert.equal(budget.calls.refresh, 1)
  assert.equal(store.document().compaction.budgetTokens, 300000)
  assert.equal(typeof store.document().compaction.at, 'number')

  const second = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: { budgetTokens: 1 },
  })
  assert.equal(second.status, 200)
  assert.equal(second.payload.value.budgetTokens, 200000)
  assert.equal(second.payload.value.tokens, 2)

  const third = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: { tokens: 0 },
  })
  assert.equal(third.payload.value.budgetTokens, 200000)

  const onDisk = JSON.parse(readFileSync(store.file, 'utf8'))
  assert.equal(onDisk.compaction.budgetTokens, 200000)
  assert.equal(budget.calls.refresh, 3)
})

test('POST /compaction：缺参数 400、非法 JSON 400、超大 body 413、内部错误 500', async () => {
  const store = await makeStore()
  const route = makeRoute({ store })
  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: {},
  })
  assert.equal(missing.status, 400)
  assert.equal(missing.payload.error.code, 'bad-request')
  assert.equal(missing.payload.error.message, 'tokens or budgetTokens is required')

  const stringTokens = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: { tokens: '3' },
  })
  assert.equal(stringTokens.status, 400)
  assert.equal(stringTokens.payload.error.message, 'tokens or budgetTokens is required')

  const badJson = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: '{',
  })
  assert.equal(badJson.status, 400)
  assert.equal(badJson.payload.error.message, 'body is not valid JSON')

  const huge = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: 'x'.repeat(600 * 1024),
  })
  assert.equal(huge.status, 413)
  assert.equal(huge.payload.error.message, 'body too large')

  const broken = {
    file: '/tmp/broken-state.json',
    document: () => ({}),
    async mutate() {
      throw new Error('disk on fire')
    },
  }
  const internal = await callRoute(makeRoute({ store: broken }), {
    method: 'POST',
    url: '/context-domains/api/compaction',
    body: { tokens: 3 },
  })
  assert.equal(internal.status, 500)
  assert.equal(internal.payload.error.code, 'internal')
  assert.equal(internal.payload.error.message, 'disk on fire')
})

test('POST /skills/toggle：关闭搬进 disabled 目录并记账，开启搬回并清记录', async () => {
  const skillDir = path.join(home, 'skills', 'toggle-me')
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(path.join(skillDir, 'SKILL.md'), '# toggle\n')
  const store = await makeStore({ disabledSkills: [{ root: 'dsh', name: 'other', at: 1 }] })
  const route = makeRoute({ store })

  const off = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'dsh', name: 'toggle-me', enabled: false },
  })
  assert.equal(off.status, 200)
  assert.deepEqual(off.payload.value, { root: 'dsh', name: 'toggle-me', enabled: false })
  assert.equal(existsSync(skillDir), false)
  const parked = path.join(home, 'context-domains', 'disabled', 'dsh', 'toggle-me', 'SKILL.md')
  assert.equal(existsSync(parked), true)
  assert.deepEqual(
    store.document().disabledSkills.map((row) => [row.root, row.name]),
    [
      ['dsh', 'other'],
      ['dsh', 'toggle-me'],
    ],
  )
  assert.equal(typeof store.document().disabledSkills[1].at, 'number')

  const again = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'dsh', name: 'toggle-me', enabled: false },
  })
  assert.equal(again.status, 404)

  const on = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'dsh', name: 'toggle-me', enabled: true },
  })
  assert.equal(on.status, 200)
  assert.equal(existsSync(skillDir), true)
  assert.equal(existsSync(parked), false)
  assert.deepEqual(store.document().disabledSkills.map((row) => row.name), ['other'])

  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: '', name: 'x' },
  })
  assert.equal(missing.status, 400)
  const unknownRoot = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'other', name: 'x', enabled: false },
  })
  assert.equal(unknownRoot.status, 400)
  const traversal = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'dsh', name: '../evil', enabled: false },
  })
  assert.equal(traversal.status, 400)
  const notFound = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skills/toggle',
    body: { root: 'dsh', name: 'nope', enabled: false },
  })
  assert.equal(notFound.status, 404)
})

test('POST /plugins/toggle：按 manager 返回记待重启，失败/覆盖不落记录，开启清记录', async () => {
  const calls = []
  let next = { application: 'applied' }
  const manager = {
    async listPlugins() {
      return []
    },
    async setPluginEnabled(entryId, enabled) {
      calls.push({ entryId, enabled })
      return next
    },
  }
  const store = await makeStore()
  const route = makeRoute({ services: { pluginManager: manager }, store })

  const off = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon', enabled: false },
  })
  assert.equal(off.status, 200)
  assert.equal(off.payload.value.pending, false)
  assert.equal(off.payload.value.application, 'applied')
  assert.deepEqual(calls.at(-1), { entryId: 'e1', enabled: false })
  assert.deepEqual(
    store.document().disabledPlugins.map((row) => ({
      provider: row.provider,
      entryId: row.entryId,
      moduleName: row.moduleName,
      pending: row.pending,
    })),
    [{ provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon', pending: false }],
  )

  next = { application: 'restart-required', restartReason: 'plugin' }
  const restart = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-horon', entryId: 'e1', enabled: false },
  })
  assert.equal(restart.status, 200)
  assert.equal(restart.payload.value.pending, true)
  assert.equal(restart.payload.value.restartReason, 'plugin')
  assert.equal(store.document().disabledPlugins.length, 1)
  assert.equal(store.document().disabledPlugins[0].pending, true)

  next = { application: 'applied' }
  const on = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-horon', entryId: 'e1', enabled: true },
  })
  assert.equal(on.status, 200)
  assert.equal(on.payload.value.pending, false)
  assert.deepEqual(store.document().disabledPlugins, [])

  for (const application of ['failed', 'cancelled']) {
    next = { application, error: { message: `manager says ${application}` } }
    const failed = await callRoute(route, {
      method: 'POST',
      url: '/context-domains/api/plugins/toggle',
      body: { provider: 'dsh-x', entryId: 'e9', enabled: false },
    })
    assert.equal(failed.status, 409)
    assert.equal(failed.payload.error.code, 'plugin-toggle-failed')
    assert.equal(failed.payload.error.message, `manager says ${application}`)
  }

  next = { application: 'overridden' }
  const overridden = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-x', entryId: 'e9', enabled: false },
  })
  assert.equal(overridden.status, 409)
  assert.equal(overridden.payload.error.code, 'plugin-toggle-overridden')
  assert.deepEqual(store.document().disabledPlugins, [])

  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: '', entryId: 'e1' },
  })
  assert.equal(missing.status, 400)
})

test('POST /plugins/toggle：pluginManager 不可见 → 503，不落记录', async () => {
  const store = await makeStore()
  const route = makeRoute({ store })
  const res = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/toggle',
    body: { provider: 'dsh-horon', entryId: 'e1', enabled: false },
  })
  assert.equal(res.status, 503)
  assert.match(res.payload.error.message, /pluginManager/)
  assert.deepEqual(store.document().disabledPlugins, [])
})

test('POST /preset-skills/toggle：软隐藏名单增删去重、重算遮罩，非法名 400', async () => {
  const store = await makeStore({ hiddenPresetSkills: ['dsh-doc', 42, ''] })
  const masker = fakeMasker({ agents: 1, masked: 1, degraded: [] })
  const route = makeRoute({ store, presetMasker: masker })

  const off = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/preset-skills/toggle',
    body: { name: 'dsh-upgrade-plugin', enabled: false },
  })
  assert.equal(off.status, 200)
  assert.deepEqual(off.payload.value, {
    name: 'dsh-upgrade-plugin',
    enabled: false,
    mask: { agents: 1, masked: 1, degraded: [] },
  })
  assert.deepEqual(store.document().hiddenPresetSkills, ['dsh-doc', 'dsh-upgrade-plugin'])
  assert.equal(masker.calls.applyAll, 1)

  const again = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/preset-skills/toggle',
    body: { name: 'dsh-upgrade-plugin', enabled: false },
  })
  assert.equal(again.status, 200)
  assert.deepEqual(store.document().hiddenPresetSkills, ['dsh-doc', 'dsh-upgrade-plugin'])

  const on = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/preset-skills/toggle',
    body: { name: 'dsh-doc', enabled: true },
  })
  assert.equal(on.status, 200)
  assert.deepEqual(store.document().hiddenPresetSkills, ['dsh-upgrade-plugin'])
  assert.equal(masker.calls.applyAll, 3)

  for (const name of ['', 'Bad_Name', 'a--b', 'A1']) {
    const res = await callRoute(route, {
      method: 'POST',
      url: '/context-domains/api/preset-skills/toggle',
      body: { name, enabled: false },
    })
    assert.equal(res.status, 400)
    assert.equal(res.payload.error.message, 'name must be a kebab-case skill name')
  }
  assert.equal(masker.calls.applyAll, 3)

  const plainRoute = makeRoute({ store })
  const plain = await callRoute(plainRoute, {
    method: 'POST',
    url: '/context-domains/api/preset-skills/toggle',
    body: { name: 'dsh-doc', enabled: false },
  })
  assert.equal(plain.status, 200)
  assert.equal(plain.payload.value.mask, null)
})

test('GET /presets：keep、说明、standardKeep 与会话选择', async () => {
  const store = await makeStore({
    skillPresets: [
      { id: 'p1', name: '精简', description: '少一点', keep: ['imgurl', 'not-standard'], at: 10 },
      { id: 'p2', name: '只留预设', keep: ['dsh-doc'], at: 11 },
    ],
    sessionPresets: { s1: 'p1' },
  })
  const skills = {
    async snapshot({ scope } = {}) {
      if (scope === 'scope-archify') {
        return {
          complete: true,
          skills: [{ name: 'dsh-doc', provider: 'filesystem', source: 'custom', invocation: {} }],
        }
      }
      if (scope === 'scope-other') {
        return {
          complete: true,
          skills: [{ name: 'plugin-skill', provider: 'dsh-office', source: 'bundled', invocation: {} }],
        }
      }
      return {
        complete: true,
        skills: [{ name: 'imgurl', provider: 'filesystem', source: 'user-dsh', invocation: {} }],
      }
    },
  }
  const agentPresets = {
    async list() {
      return [{ id: 'archify' }, { id: 'other' }]
    },
    async acquireScope(id) {
      return { key: `scope-${id}` }
    },
  }
  const route = makeRoute({ services: { skills, agentPresets }, store })
  const { status, payload } = await callRoute(route, {
    url: '/context-domains/api/presets?sessionId=s1',
  })
  assert.equal(status, 200)
  assert.deepEqual(payload.value, {
    presets: [
      {
        id: 'p1',
        name: '精简',
        description: '少一点',
        keep: ['imgurl', 'not-standard'],
        at: 10,
        standardKeep: 1,
      },
      { id: 'p2', name: '只留预设', keep: ['dsh-doc'], at: 11, standardKeep: 0 },
    ],
    selected: 'p1',
  })
  const unknownSession = await callRoute(route, {
    url: '/context-domains/api/presets?sessionId=unknown',
  })
  assert.equal(unknownSession.payload.value.selected, '')
  const noSession = await callRoute(route, { url: '/context-domains/api/presets' })
  assert.equal(noSession.payload.value.selected, '')
})

test('GET /presets：读目录失败时不拿 0 冒充标准会话可见数', async () => {
  const store = await makeStore({ skillPresets: [{ id: 'p1', name: '精简', keep: ['imgurl'], at: 10 }] })
  const skills = {
    async snapshot() {
      throw new Error('catalog unavailable')
    },
  }
  const route = makeRoute({ services: { skills }, store })
  const { status, payload } = await callRoute(route, { url: '/context-domains/api/presets' })
  assert.equal(status, 200)
  assert.equal(payload.value.presets.length, 1)
  assert.equal('standardKeep' in payload.value.presets[0], false)
})

test('GET /presets：旧 hidden 字段读作 keep；没有 skills 服务时 standardKeep 为 0', async () => {
  const store = {
    file: '/tmp/fake-state.json',
    document: () => ({
      skillPresets: [{ id: 'p1', name: '旧', hidden: ['a'], at: 1 }],
      sessionPresets: { s1: 'p1' },
    }),
  }
  const route = makeRoute({ services: {}, store })
  const { status, payload } = await callRoute(route, {
    url: '/context-domains/api/presets?sessionId=s1',
  })
  assert.equal(status, 200)
  assert.deepEqual(payload.value, {
    presets: [{ id: 'p1', name: '旧', keep: ['a'], at: 1, standardKeep: 0 }],
    selected: 'p1',
  })
})

test('POST /presets/save：新建/编辑/旧字段兼容/校验/重名/不存在', async () => {
  const store = await makeStore()
  const masker = fakeMasker()
  const route = makeRoute({ store, presetMasker: masker })

  const created = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { name: ' 精简 ', description: ' 少一点 ', keep: ['imgurl', 'imgurl', 'dsh-doc'] },
  })
  assert.equal(created.status, 200)
  const preset = created.payload.value.preset
  assert.match(preset.id, /^skill-preset-/)
  assert.equal(preset.name, '精简')
  assert.equal(preset.description, '少一点')
  assert.deepEqual(preset.keep, ['imgurl', 'dsh-doc'])
  assert.equal(typeof preset.at, 'number')
  assert.deepEqual(created.payload.value.mask, { agents: 0, masked: 0, degraded: [] })
  assert.equal(masker.calls.applyAll, 1)
  assert.deepEqual(store.document().skillPresets, [preset])

  const second = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { name: '不写说明', keep: ['imgurl'] },
  })
  assert.equal(second.status, 200)
  assert.equal('description' in second.payload.value.preset, false)

  const legacy = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { name: '旧客户端', hidden: ['dsh-doc'] },
  })
  assert.deepEqual(legacy.payload.value.preset.keep, ['dsh-doc'])

  const empty = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { name: '空名单', keep: 'not-array', hidden: 42 },
  })
  assert.deepEqual(empty.payload.value.preset.keep, [])

  const cases = [
    [{ keep: [] }, '预设名称不能为空'],
    [{ name: 'x'.repeat(121), keep: [] }, '预设名称最长 120 字'],
    [{ name: '太长说明', description: 'x'.repeat(501), keep: [] }, '预设说明最长 500 字'],
    [{ name: '坏 keep 类型', keep: [42] }, 'keep 只能包含 skill 名字'],
    [{ name: '坏 skill 名', keep: ['Bad_Name'] }, '非法的 skill 名：Bad_Name'],
  ]
  for (const [body, message] of cases) {
    const res = await callRoute(route, {
      method: 'POST',
      url: '/context-domains/api/presets/save',
      body,
    })
    assert.equal(res.status, 400)
    assert.equal(res.payload.error.code, 'bad-request')
    assert.equal(res.payload.error.message, message)
  }

  const clash = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { name: '精简', keep: [] },
  })
  assert.equal(clash.status, 409)
  assert.match(clash.payload.error.message, /已有同名预设：精简/)

  const edited = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { id: preset.id, name: '精简2', keep: ['imgurl'] },
  })
  assert.equal(edited.status, 200)
  assert.equal(edited.payload.value.preset.id, preset.id)
  assert.equal(edited.payload.value.preset.name, '精简2')
  assert.equal(edited.payload.value.preset.at, preset.at)
  assert.deepEqual(edited.payload.value.preset.keep, ['imgurl'])
  assert.equal(store.document().skillPresets.find((row) => row.id === preset.id).name, '精简2')

  const same = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { id: preset.id, name: '精简2', keep: [] },
  })
  assert.equal(same.status, 200)

  const gone = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/save',
    body: { id: 'missing', name: 'x', keep: [] },
  })
  assert.equal(gone.status, 404)
  assert.match(gone.payload.error.message, /预设不存在：missing/)
  assert.equal(masker.calls.applyAll, 6)
})

test('POST /presets/delete：删除预设并清掉指向它的会话选择', async () => {
  const store = await makeStore({
    skillPresets: [
      { id: 'p1', name: 'A', keep: [], at: 1 },
      { id: 'p2', name: 'B', keep: [], at: 2 },
    ],
    sessionPresets: { s1: 'p1', s2: 'p2', s3: 'p1' },
  })
  const masker = fakeMasker()
  const route = makeRoute({ store, presetMasker: masker })

  const missingId = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/delete',
    body: {},
  })
  assert.equal(missingId.status, 400)

  const unknown = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/delete',
    body: { id: 'nope' },
  })
  assert.equal(unknown.status, 404)

  const removed = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/delete',
    body: { id: 'p1' },
  })
  assert.equal(removed.status, 200)
  assert.deepEqual(removed.payload.value, {
    id: 'p1',
    removedSessions: 2,
    mask: { agents: 0, masked: 0, degraded: [] },
  })
  assert.deepEqual(store.document().skillPresets.map((row) => row.id), ['p2'])
  assert.deepEqual(store.document().sessionPresets, { s2: 'p2' })
  assert.equal(masker.calls.applyAll, 1)

  const again = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/presets/delete',
    body: { id: 'p1' },
  })
  assert.equal(again.status, 404)
})

test('POST /session-preset：选择/清除预设，未知预设 404，立即重算遮罩', async () => {
  const store = await makeStore({
    skillPresets: [
      { id: 'p1', name: 'A', keep: [], at: 1 },
      { id: 'p2', name: 'B', keep: [], at: 2 },
    ],
    sessionPresets: { s1: 'p1' },
  })
  const masker = fakeMasker()
  const route = makeRoute({ store, presetMasker: masker })

  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/session-preset',
    body: { presetId: 'p1' },
  })
  assert.equal(missing.status, 400)

  const unknown = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/session-preset',
    body: { sessionId: 's2', presetId: 'nope' },
  })
  assert.equal(unknown.status, 404)
  assert.equal(unknown.payload.error.code, 'preset-not-found')
  assert.deepEqual(store.document().sessionPresets, { s1: 'p1' })

  const set = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/session-preset',
    body: { sessionId: 's2', presetId: 'p2' },
  })
  assert.equal(set.status, 200)
  assert.deepEqual(set.payload.value, { sessionId: 's2', presetId: 'p2' })
  assert.deepEqual(store.document().sessionPresets, { s1: 'p1', s2: 'p2' })
  assert.equal(masker.calls.applyAll, 1)

  const clear = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/session-preset',
    body: { sessionId: 's1', presetId: '' },
  })
  assert.equal(clear.status, 200)
  assert.deepEqual(clear.payload.value, { sessionId: 's1', presetId: '' })
  assert.deepEqual(store.document().sessionPresets, { s2: 'p2' })
  assert.equal(masker.calls.applyAll, 2)

  const clear2 = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/session-preset',
    body: { sessionId: 's2', presetId: 42 },
  })
  assert.equal(clear2.status, 200)
  assert.deepEqual(clear2.payload.value, { sessionId: 's2', presetId: '' })
  assert.deepEqual(store.document().sessionPresets, {})
  assert.equal(masker.calls.applyAll, 3)
})

test('POST /plugins/link：手工绑定与解除，缺 provider 400', async () => {
  const store = await makeStore({ providerPlugins: { 'dsh-official-plugins': 'e4' } })
  const route = makeRoute({ store })
  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/link',
    body: { entryId: 'e1' },
  })
  assert.equal(missing.status, 400)
  const linked = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/link',
    body: { provider: 'dsh-office', entryId: 'e2' },
  })
  assert.equal(linked.status, 200)
  assert.deepEqual(linked.payload.value, { provider: 'dsh-office', entryId: 'e2' })
  assert.deepEqual(store.document().providerPlugins, {
    'dsh-official-plugins': 'e4',
    'dsh-office': 'e2',
  })
  const unlinked = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/plugins/link',
    body: { provider: 'dsh-office' },
  })
  assert.equal(unlinked.status, 200)
  assert.deepEqual(unlinked.payload.value, { provider: 'dsh-office', entryId: '' })
  assert.deepEqual(store.document().providerPlugins, { 'dsh-official-plugins': 'e4' })
})

test('未知路由/方法 → 404；api 根路径也按未登记路由处理', async () => {
  const store = await makeStore()
  const route = makeRoute({ store })
  const unknown = await callRoute(route, { method: 'GET', url: '/context-domains/api/nope' })
  assert.equal(unknown.status, 404)
  assert.deepEqual(unknown.payload, {
    ok: false,
    error: { code: 'not-found', message: 'no route for GET /nope' },
  })
  const wrongMethod = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/health',
    body: {},
  })
  assert.equal(wrongMethod.status, 404)
  assert.equal(wrongMethod.payload.error.message, 'no route for POST /health')
  const root = await callRoute(route, { method: 'GET', url: '/context-domains/api' })
  assert.equal(root.status, 404)
  assert.equal(root.payload.error.message, 'no route for GET /')
})
