// $DSH_HOME/context-domains/state.json 的读写与版本迁移：
// v1 的 domains/sessions 丢弃、v3–v6 的旧字段识别、未来版本只读、坏文件留证、原子落盘。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import { createStore, emptyDocument, normalizeDocument } from '../src/host/store.ts'
import { dataDir, dshHome, stateFile } from '../src/host/paths.ts'

function tmpFile(prefix = 'cdx-store-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  return { dir, file: path.join(dir, 'state.json') }
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

test('state.json 位置跟 $DSH_HOME 走，空值回落到 ~/.dsh', () => {
  const home = '/tmp/dsh-home-example'
  assert.equal(dshHome({ DSH_HOME: home }), home)
  assert.equal(dataDir({ DSH_HOME: home }), path.join(home, 'context-domains'))
  assert.equal(stateFile({ DSH_HOME: home }), path.join(home, 'context-domains', 'state.json'))
  assert.equal(dshHome({ DSH_HOME: '   ' }), path.join(os.homedir(), '.dsh'))
  assert.equal(dshHome({}), path.join(os.homedir(), '.dsh'))
})

test('从磁盘读入 v1 旧结构：domains/sessions 丢弃、compaction 保留，写回为 v8', async () => {
  const { file } = tmpFile()
  writeJson(file, {
    version: 1,
    domains: [{ id: 'd_1', name: '创造者技能', members: [{ type: 'skill', name: 'archify' }] }],
    sessions: { s1: { domains: ['d_1'] } },
    compaction: { budgetTokens: 300000, at: 5 },
  })
  const store = createStore({ file, now: () => 1234 })
  const doc = await store.load()
  assert.equal(doc.version, 8)
  assert.equal(doc.domains, undefined)
  assert.equal(doc.sessions, undefined)
  assert.deepEqual(doc.compaction, { budgetTokens: 300000, at: 5 })

  await store.mutate((next) => {
    next.compaction = { budgetTokens: 400000, at: 6 }
  }, 'compaction')
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 8)
  assert.equal(onDisk.updatedAt, 1234)
  assert.equal(onDisk.domains, undefined)
  assert.equal(onDisk.sessions, undefined)
  assert.deepEqual(onDisk.compaction, { budgetTokens: 400000, at: 6 })
  assert.deepEqual(onDisk.disabledSkills, [])
  assert.deepEqual(onDisk.hiddenPresetSkills, [])
})

test('旧版本字段（v3–v6）读入后都能识别，hidden 一律读作 keep', async () => {
  const { file } = tmpFile()
  writeJson(file, {
    version: 6,
    disabledSkills: [{ root: 'dsh', name: 'imgurl', at: 1 }, { root: 'dsh' }, null],
    disabledPlugins: [
      { provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon', pending: true, at: 2 },
      { provider: 'dsh-office', entryId: 'e2' },
      { entryId: 'no-provider' },
    ],
    providerPlugins: { 'dsh-official-plugins': 'e4', bad: 42, '': 'x' },
    hiddenPresetSkills: ['dsh-doc', 42, '', 'dsh-doc', 'dsh-upgrade-plugin'],
    skillPresets: [
      { id: 'p1', name: ' 精简 ', mode: 'hide', hidden: ['a', 'a', 42, ''], at: 3 },
      { id: 'p2', name: '只留', mode: 'only', hidden: ['b'] },
      { id: 'p3', name: '新字段', keep: ['c', 'c'], at: 9 },
      { id: 'p1', name: '重复 id' },
      { id: 'p4', name: '  ' },
      { name: '无 id' },
    ],
    sessionPresets: { s1: 'p1', s2: '', '': 'p1', bad: 3 },
  })
  const store = createStore({ file })
  const doc = await store.load()
  assert.equal(doc.version, 8)
  assert.equal(doc.readOnly, undefined)
  assert.deepEqual(doc.disabledSkills, [{ root: 'dsh', name: 'imgurl', at: 1 }])
  assert.deepEqual(doc.disabledPlugins, [
    { provider: 'dsh-horon', entryId: 'e1', moduleName: 'dsh-horon', pending: true, at: 2 },
    { provider: 'dsh-office', entryId: 'e2', at: 0 },
  ])
  assert.deepEqual(doc.providerPlugins, { 'dsh-official-plugins': 'e4' })
  assert.deepEqual(doc.hiddenPresetSkills, ['dsh-doc', 'dsh-upgrade-plugin'])
  assert.deepEqual(doc.skillPresets, [
    { id: 'p1', name: '精简', keep: ['a'], at: 3 },
    { id: 'p2', name: '只留', keep: ['b'], at: 0 },
    { id: 'p3', name: '新字段', keep: ['c'], at: 9 },
  ])
  assert.deepEqual(doc.sessionPresets, { s1: 'p1' })
})

test('v7 文档的 workspacePresets 原样读入并写回 v8；高于 v8 仍只读', async () => {
  const { file } = tmpFile()
  writeJson(file, {
    version: 7,
    workspacePresets: { ws_a: 'standard', ws_b: 'hc-review-v1', '': 'x', bad: 42, empty: '' },
  })
  const store = createStore({ file })
  const doc = await store.load()
  assert.equal(doc.version, 8)
  assert.equal(doc.readOnly, undefined)
  assert.deepEqual(doc.workspacePresets, { ws_a: 'standard', ws_b: 'hc-review-v1' })
  await store.mutate((next) => {
    next.workspacePresets.ws_c = 'standard'
  }, 'workspace-preset')
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 8)
  assert.deepEqual(onDisk.workspacePresets, { ws_a: 'standard', ws_b: 'hc-review-v1', ws_c: 'standard' })
  assert.equal(normalizeDocument({ version: 9 }).readOnly, true)
})

test('高于当前版本的文档只读：标记 readOnly，mutate 拒绝且不写盘', async () => {
  const { file } = tmpFile()
  writeJson(file, {
    version: 99,
    compaction: { budgetTokens: 1000000, at: 1 },
    skillPresets: [{ id: 'p1', name: '未来', keep: ['a'] }],
  })
  const before = readFileSync(file, 'utf8')
  const store = createStore({ file })
  const doc = await store.load()
  assert.equal(doc.readOnly, true)
  assert.equal(doc.version, 8)
  assert.equal(doc.compaction.budgetTokens, 1000000)
  await assert.rejects(
    () =>
      store.mutate((next) => {
        next.compaction = { budgetTokens: 200000, at: 2 }
      }, 'compaction'),
    (error) => error.code === 'read-only',
  )
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(store.document().compaction.budgetTokens, 1000000)
})

test('坏 JSON 文件留证后从空文档起步；文件不存在不产生备份', async () => {
  const { dir, file } = tmpFile()
  writeFileSync(file, '{not json')
  const warnings = []
  const store = createStore({
    file,
    now: () => 4242,
    logger: { warn: (message) => warnings.push(message) },
  })
  const doc = await store.load()
  assert.deepEqual(doc, emptyDocument())
  assert.equal(existsSync(file), false)
  const backup = path.join(dir, 'state.json.bad-4242')
  assert.equal(existsSync(backup), true)
  assert.equal(readFileSync(backup, 'utf8'), '{not json')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /state file unusable/)

  const { dir: dir2, file: file2 } = tmpFile()
  const fresh = createStore({ file: file2 })
  assert.deepEqual(await fresh.load(), emptyDocument())
  assert.equal(existsSync(file2), false)
  assert.deepEqual(readdirSync(dir2), [])
})

test('mutate 失败时内存与磁盘都不变', async () => {
  const { file } = tmpFile()
  writeJson(file, {
    version: 7,
    compaction: { budgetTokens: 300000, at: 1 },
    disabledSkills: [{ root: 'dsh', name: 'a', at: 1 }],
  })
  const before = readFileSync(file, 'utf8')
  const store = createStore({ file })
  await store.load()
  await assert.rejects(
    () =>
      store.mutate((next) => {
        next.compaction = { budgetTokens: 200000, at: 2 }
        throw new Error('nope')
      }),
    /nope/,
  )
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(store.document().compaction.budgetTokens, 300000)
  assert.deepEqual(store.document().disabledSkills.map((row) => row.name), ['a'])
})

test('mutate 串行落盘：并发调用都生效，广播 reason，文件是最后结果', async () => {
  const { file } = tmpFile()
  const store = createStore({ file })
  await store.load()
  const seen = []
  store.onChange((_doc, reason) => seen.push(reason))
  const results = await Promise.all([
    store.mutate((doc) => {
      doc.disabledSkills.push({ root: 'dsh', name: 'a', at: 1 })
      return 'a'
    }, 'skills'),
    store.mutate((doc) => {
      doc.disabledSkills.push({ root: 'dsh', name: 'b', at: 2 })
      return 'b'
    }, 'skills'),
  ])
  assert.deepEqual(results, ['a', 'b'])
  assert.deepEqual(seen, ['skills', 'skills'])
  assert.deepEqual(store.document().disabledSkills.map((row) => row.name), ['a', 'b'])
  const reloaded = createStore({ file })
  await reloaded.load()
  assert.deepEqual(reloaded.document().disabledSkills.map((row) => row.name), ['a', 'b'])
})

test('落盘是原子替换：文件权限 0600，不残留临时文件', async () => {
  const { dir, file } = tmpFile()
  const store = createStore({ file, now: () => 77 })
  await store.load()
  await store.mutate((doc) => {
    doc.compaction = { budgetTokens: 500000, at: 1 }
  }, 'compaction')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(dir), ['state.json'])
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 8)
  assert.equal(onDisk.updatedAt, 77)
})

test('同一文件的两个 store 拒绝重叠写入，重试时保留已写入的配置', async () => {
  const { file } = tmpFile()
  const first = createStore({ file })
  const second = createStore({ file })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const pending = first.mutate(async (doc) => {
    entered.resolve()
    await release.promise
    doc.compaction = { budgetTokens: 500000 }
  })
  await entered.promise
  const link = (doc) => { doc.providerPlugins.example = 'include:example' }
  try {
    await assert.rejects(second.mutate(link), { code: 'state-store-busy', status: 409 })
  } finally {
    release.resolve()
    await pending
  }
  await second.mutate(link)
  assert.equal(second.document().compaction.budgetTokens, 500000)
  assert.deepEqual(second.document().providerPlugins, { example: 'include:example' })
})

test('normalizeDocument：非对象回落空文档，version 非数字不算未来版本', () => {
  assert.deepEqual(normalizeDocument(null), emptyDocument())
  assert.deepEqual(normalizeDocument(undefined), emptyDocument())
  assert.deepEqual(normalizeDocument([]), emptyDocument())
  assert.equal(normalizeDocument({ version: '99' }).readOnly, undefined)
  assert.deepEqual(normalizeDocument({ compaction: null }).compaction, {})
})
