// provider 名不是包名（office 的 provider 是 dsh-office，包是 dsh-skill-office），
// 这里锁住归一与匹配规则：匹配不到就不给开关，不猜。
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

test('归一：去 scope、去 dsh-/skill- 前缀', () => {
  assert.equal(normalizePluginName('@deepseek-ai/dsh-skill-office'), 'office')
  assert.equal(normalizePluginName('dsh-horon'), 'horon')
  assert.equal(normalizePluginName('archify-projects'), 'archify-projects')
})

test('匹配：精确优先，包含兜底', () => {
  assert.equal(matchPlugin('dsh-horon', infos)?.entryId, 'e2')
  assert.equal(matchPlugin('dsh-office', infos)?.entryId, 'e1')
  assert.equal(matchPlugin('archify-projects', infos)?.entryId, 'e3')
  assert.equal(matchPlugin('filesystem', infos), undefined)
  assert.equal(matchPlugin('runtime', infos), undefined)
  assert.equal(matchPlugin('some-unknown-provider', infos), undefined)
})

test('别名：provider 用的是产品名，包名完全对不上', () => {
  assert.equal(matchPlugin('dsh-official-plugins', infos)?.entryId, 'e4')
  assert.equal(matchPlugin('dsh-personalized-pages', infos)?.entryId, 'e5')
})

test('手工绑定优先于别名与启发式', () => {
  const overrides = { 'dsh-official-plugins': 'e2' }
  assert.equal(matchPlugin('dsh-official-plugins', infos, overrides)?.entryId, 'e2')
  // 绑定指向不存在的行时退回别名/启发式
  assert.equal(matchPlugin('dsh-official-plugins', infos, { 'dsh-official-plugins': 'gone' })?.entryId, 'e4')
})

test('分组：同一 provider 的 skill 归一组，并带插件行', () => {
  const groups = groupSkillsByPlugin(
    [
      { name: 'a', provider: 'dsh-horon', level: 'plugin' },
      { name: 'b', provider: 'dsh-horon', level: 'plugin' },
      { name: 'c', provider: 'nobody', level: 'plugin' },
    ],
    infos,
  )
  assert.deepEqual(
    groups.map((group) => [group.provider, group.skills.length, group.entryId]),
    [
      ['dsh-horon', 2, 'e2'],
      ['nobody', 1, undefined],
    ],
  )
})
