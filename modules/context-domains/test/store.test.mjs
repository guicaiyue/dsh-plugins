// 状态文件只有压缩预算一种数据；v1 的 domains / sessions 是「领域」草稿的残留，
// 读取时直接丢弃，不迁移、不回写。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createStore, emptyDocument, normalizeDocument } from '../src/host/store.ts'

test('v1 文档：domains / sessions 丢弃，compaction 保留', () => {
  const doc = normalizeDocument({
    version: 1,
    domains: [{ id: 'd_1', name: '创造者技能', members: [{ type: 'skill', name: 'archify' }] }],
    sessions: { s1: { domains: ['d_1'] } },
    compaction: { budgetTokens: 300000, at: 5 },
  })
  assert.equal(doc.version, 8)
  assert.equal(doc.domains, undefined)
  assert.equal(doc.sessions, undefined)
  assert.deepEqual(doc.compaction, { budgetTokens: 300000, at: 5 })
})

test('空文档与坏值回落', () => {
  assert.deepEqual(emptyDocument(), {
    version: 8,
    compaction: {},
    disabledSkills: [],
    disabledPlugins: [],
    providerPlugins: {},
    hiddenPresetSkills: [],
    skillPresets: [],
    sessionPresets: {},
    workspacePresets: {},
    updatedAt: 0,
  })
  const doc = normalizeDocument({ compaction: { budgetTokens: 'x', at: 'y' } })
  assert.deepEqual(doc.compaction, {})
  assert.equal(normalizeDocument({ version: 99 }).readOnly, true)
})

test('关闭记录：只保留完整行，可选字段照抄', () => {
  const doc = normalizeDocument({
    disabledSkills: [{ root: 'dsh', name: 'imgurl', at: 9 }, { root: 'dsh' }, { name: 'x' }],
    disabledPlugins: [{ provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon' }],
  })
  assert.deepEqual(doc.disabledSkills, [{ root: 'dsh', name: 'imgurl', at: 9 }])
  assert.deepEqual(doc.disabledPlugins, [
    { provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon', at: 0 },
  ])
})

test('provider → entryId 绑定：只收非空字符串', () => {
  const doc = normalizeDocument({
    providerPlugins: { 'dsh-official-plugins': 'include:plugin-recommendations', bad: 42, '': 'x' },
  })
  assert.deepEqual(doc.providerPlugins, { 'dsh-official-plugins': 'include:plugin-recommendations' })
})

test('预设级隐藏名单：非空字符串去重保序，坏值丢弃', () => {
  const doc = normalizeDocument({
    version: 3,
    hiddenPresetSkills: ['dsh-doc', 42, '', 'dsh-doc', 'dsh-upgrade-plugin'],
  })
  assert.deepEqual(doc.hiddenPresetSkills, ['dsh-doc', 'dsh-upgrade-plugin'])
})

test('技能预设：字段不完整的行丢掉，保留名单去重；旧 hidden（任意 mode）读作保留名单；会话选择只留非空对', () => {
  const doc = normalizeDocument({
    skillPresets: [
      { id: 'p1', name: '精简', description: '少一点', hidden: ['a', 'a', 42, ''], at: 7 },
      { id: 'p3', name: '只要一个', mode: 'only', hidden: ['a'], at: 8 },
      { id: 'p4', name: '新字段', keep: ['b', 'b'], at: 9 },
      { id: 'p2', name: '  ' },
      { id: 'p1', name: '重复 id' },
      { name: '无 id' },
    ],
    sessionPresets: { s1: 'p1', s2: '', '': 'p1', bad: 3 },
  })
  assert.deepEqual(doc.skillPresets, [
    { id: 'p1', name: '精简', description: '少一点', keep: ['a'], at: 7 },
    { id: 'p3', name: '只要一个', keep: ['a'], at: 8 },
    { id: 'p4', name: '新字段', keep: ['b'], at: 9 },
  ])
  assert.deepEqual(doc.sessionPresets, { s1: 'p1' })
})

test('mutate 串行落盘并广播 reason', async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'cdx-store-')), 'state.json')
  const store = createStore({ file })
  await store.load()
  const seen = []
  store.onChange((_doc, reason) => seen.push(reason))
  await store.mutate((doc) => {
    doc.compaction = { budgetTokens: 400000, at: 1 }
  }, 'compaction')
  assert.equal(store.document().compaction.budgetTokens, 400000)
  assert.deepEqual(seen, ['compaction'])
  const reloaded = createStore({ file })
  await reloaded.load()
  assert.equal(reloaded.document().compaction.budgetTokens, 400000)
})
