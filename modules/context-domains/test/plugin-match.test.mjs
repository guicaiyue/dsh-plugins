// provider 名模糊匹配插件行的边界：归一规则、精确/后缀/包含三档打分、同分取先、
// entryId 兜底、filesystem/runtime 不参与、手工绑定优先且失效回落。
import assert from 'node:assert/strict'
import test from 'node:test'
import { groupSkillsByPlugin, matchPlugin, normalizePluginName } from '../src/host/lib/plugins.mjs'

const infos = [
  { entryId: 'e1', moduleName: '@deepseek-ai/dsh-skill-office', enabled: true },
  { entryId: 'e2', moduleName: 'dsh-horon', enabled: true },
  { entryId: 'e3', moduleName: 'dsh-archify-projects', enabled: false, readOnlyReason: 'unaddressable' },
  { entryId: 'e4', moduleName: '@deepseek-ai/dsh-plugin-recommendations', enabled: true },
  { entryId: 'e5', moduleName: '@deepseek-ai/dsh-creation-recommendations', enabled: true },
]

test('normalizePluginName：去 scope 与前缀、去空白、小写；非字符串/空串归一为空', () => {
  assert.equal(normalizePluginName('@deepseek-ai/dsh-skill-office'), 'office')
  assert.equal(normalizePluginName('@xirizhi/dsh-leftpanel'), 'leftpanel')
  assert.equal(normalizePluginName('@scope/plugin-foo'), 'foo')
  assert.equal(normalizePluginName('dsh-horon'), 'horon')
  assert.equal(normalizePluginName('skill-office'), 'office')
  assert.equal(normalizePluginName('plugin-foo'), 'foo')
  assert.equal(normalizePluginName('dsh-plugin-foo'), 'foo')
  assert.equal(normalizePluginName('dsh-skill-office'), 'office')
  assert.equal(normalizePluginName('  dsh-horon  '), 'horon')
  assert.equal(normalizePluginName('archify-projects'), 'archify-projects')
  assert.equal(normalizePluginName(''), '')
  assert.equal(normalizePluginName('   '), '')
  assert.equal(normalizePluginName(undefined), '')
  assert.equal(normalizePluginName(42), '')
  // 前缀只剥一层、大小写敏感：这两条锁的是现状，改规则要先想清楚。
  assert.equal(normalizePluginName('DSH-HORON'), 'dsh-horon')
  assert.equal(normalizePluginName('dsh-'), '')
})

test('matchPlugin：空/非字符串/filesystem/runtime/无匹配 → 不猜', () => {
  for (const provider of [undefined, null, '', '   ', 42, 'filesystem', 'runtime', 'some-unknown-provider']) {
    assert.equal(matchPlugin(provider, infos), undefined, `provider=${String(provider)}`)
  }
  assert.equal(matchPlugin('dsh-horon', []), undefined)
})

test('matchPlugin：精确 > 后缀 > 包含，精确优先于更早出现的模糊候选', () => {
  const list = [
    { entryId: 'fuzzy', moduleName: 'dsh-horon-extra' },
    { entryId: 'exact', moduleName: 'dsh-horon' },
    { entryId: 'contains', moduleName: 'my-horon' },
  ]
  assert.equal(matchPlugin('dsh-horon', list)?.entryId, 'exact')

  // provider=projects：archify-projects 是后缀命中（2 分），projects-extra 只是包含（1 分）
  const suffixList = [
    { entryId: 'contains', moduleName: 'projects-extra' },
    { entryId: 'suffix', moduleName: 'archify-projects' },
  ]
  assert.equal(matchPlugin('projects', suffixList)?.entryId, 'suffix')

  // 都只有包含时取先出现的那条
  const containsList = [
    { entryId: 'c1', moduleName: 'horon-extra' },
    { entryId: 'c2', moduleName: 'my-horon-extra' },
  ]
  assert.equal(matchPlugin('horon', containsList)?.entryId, 'c1')
})

test('matchPlugin：同分取先出现的那条；大小写/空白经归一后仍可命中', () => {
  const list = [
    { entryId: 'first', moduleName: 'dsh-horon' },
    { entryId: 'second', moduleName: 'horon' },
  ]
  assert.equal(matchPlugin('dsh-horon', list)?.entryId, 'first')
  assert.equal(matchPlugin('  DSH-HORON  ', infos)?.entryId, 'e2')
})

test('matchPlugin：entryId 兜底，空名与 filesystem/runtime 候选被跳过，非对象行不炸', () => {
  const list = [
    null,
    { entryId: 'e-entry' },
    { entryId: '', moduleName: '' },
    { entryId: 'fs', moduleName: 'filesystem' },
    { entryId: 'rt', moduleName: 'runtime' },
    { entryId: 'e2', moduleName: 'dsh-horon' },
  ]
  assert.equal(matchPlugin('e-entry', list)?.entryId, 'e-entry')
  assert.equal(matchPlugin('filesystem', list), undefined)
  assert.equal(matchPlugin('runtime', list), undefined)
  assert.equal(matchPlugin('dsh-horon', list)?.entryId, 'e2')
})

test('matchPlugin：手工绑定优先于别名与启发式，绑定失效或坏值则回落', () => {
  assert.equal(
    matchPlugin('dsh-official-plugins', infos, { 'dsh-official-plugins': 'e2' })?.entryId,
    'e2',
  )
  // 绑定指向不存在的行 → 回落别名
  assert.equal(
    matchPlugin('dsh-official-plugins', infos, { 'dsh-official-plugins': 'gone' })?.entryId,
    'e4',
  )
  // 绑定值不是非空字符串 → 忽略
  assert.equal(matchPlugin('dsh-office', infos, { 'dsh-office': 42 })?.entryId, 'e1')
  assert.equal(matchPlugin('dsh-horon', infos, { 'dsh-horon': '' })?.entryId, 'e2')
})

test('别名只对登记的 provider 生效，未登记的产品名按原名匹配', () => {
  assert.equal(matchPlugin('dsh-official-plugins', infos)?.entryId, 'e4')
  assert.equal(matchPlugin('dsh-personalized-pages', infos)?.entryId, 'e5')
  assert.equal(matchPlugin('official-plugins', infos), undefined)
})

test('groupSkillsByPlugin：按 provider 分组、带出插件行、按 provider 排序、支持手工绑定', () => {
  const groups = groupSkillsByPlugin(
    [
      { name: 's2', provider: 'beta', level: 'plugin' },
      { name: 's1', provider: 'alpha', level: 'plugin' },
      { name: 's3', provider: 'beta', level: 'plugin' },
    ],
    infos,
    { beta: 'e3' },
  )
  assert.deepEqual(
    groups.map((group) => [group.provider, group.skills.map((skill) => skill.name), group.entryId]),
    [
      ['alpha', ['s1'], undefined],
      ['beta', ['s2', 's3'], 'e3'],
    ],
  )
  assert.equal(groups[1].enabled, false)
  assert.equal(groups[1].readOnlyReason, 'unaddressable')
  assert.equal(groups[0].enabled, undefined)
  assert.equal(groups[0].moduleName, undefined)

  const unknown = groupSkillsByPlugin([{ name: 's4', level: 'plugin' }], infos)
  assert.equal(unknown.length, 1)
  assert.equal(unknown[0].provider, '未知来源')
  assert.equal(unknown[0].entryId, undefined)
  assert.deepEqual(groupSkillsByPlugin([], infos), [])
})
