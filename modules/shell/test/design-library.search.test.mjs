// modules/shell/test/design-library.search.test.mjs —— 资料库检索（纯函数 + 真实 974 条资产分页）。
//
// 覆盖：中文 2 字滑窗、同义词展开（原词 1.0 / 同义词 0.6）、字段权重（名字 > 别名 > 标签 > 说明）、
// 强字段命中优先、bigram 兜底（mode:'fuzzy'）、分页稳定无重复（974 条并集 = 索引全集）、
// 标签过滤、列表元数据不含 prompt/demoHtml、读操作不落盘。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readBuiltinIndex, resolveLibraryAssetsDir } from '../src/host/design-library/assets.ts'
import { createDesignLibrary } from '../src/host/design-library/library.ts'
import {
  FIELD_WEIGHTS,
  countTags,
  expandTerms,
  parseSynonymGroups,
  searchDesigns,
  splitTerms,
} from '../src/host/design-library/search.ts'
import {
  SEMANTIC_RERANK_DEFAULT_CONFIG,
  SemanticRerankRegistry,
} from '../src/host/design-library/rerank.ts'

const REAL_ASSETS = resolveLibraryAssetsDir()
assert.ok(REAL_ASSETS, '源码树里应能定位到设计资料库资产')

function doc(overrides = {}) {
  return {
    id: 'doc',
    name: '无关卡片',
    tags: [],
    aliases: [],
    summary: '',
    usage: '',
    caution: '',
    hint: '',
    createdAt: 1,
    ...overrides,
  }
}

async function withHome(prefix, run) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('splitTerms：中文长词 2 字滑窗、停用词过滤、同义词表里的词不滑窗', () => {
  assert.deepEqual(splitTerms('列表转圈').sort(), ['列表', '列表转圈', '表转', '转圈'].sort())
  assert.deepEqual(splitTerms('的 列表'), ['列表'])
  assert.deepEqual(splitTerms('the button'), ['button'])
  assert.deepEqual(splitTerms('   '), [])
  // 英文长词不滑窗
  assert.deepEqual(splitTerms('skeleton'), ['skeleton'])

  const synonyms = parseSynonymGroups([['对话框', '弹窗', 'modal']])
  assert.ok(synonyms.get('对话框')?.has('弹窗'))
  assert.deepEqual(splitTerms('对话框', synonyms), ['对话框'], '同义词表里有的词不拆 2 字窗口')
  assert.deepEqual(splitTerms('列表转圈', synonyms).sort(), ['列表', '列表转圈', '表转', '转圈'].sort())
})

test('parseSynonymGroups / expandTerms：原词 1.0、同义词 0.6，重叠词取最大权重', () => {
  const synonyms = parseSynonymGroups([['弹窗', '对话框', 'modal'], ['提示', 'toast']])
  const expanded = expandTerms(['对话框'], synonyms)
  const weightOf = (term) => expanded.find((entry) => entry.term === term)?.weight
  assert.equal(weightOf('对话框'), 1)
  assert.equal(weightOf('弹窗'), 0.6)
  assert.equal(weightOf('modal'), 0.6)
  assert.equal(expanded.length, 3)

  // 两个原词分别展开到同一个同义词：保留更高的权重。
  const both = expandTerms(['弹窗', '对话框'], synonyms)
  assert.equal(both.find((entry) => entry.term === '对话框')?.weight, 1)

  // 坏输入不抛。
  assert.equal(parseSynonymGroups(null).size, 0)
  assert.equal(parseSynonymGroups([[], '  ']).size, 0)
})

test('字段权重：名字命中 > 说明命中；强字段（名字/别名/标签）优先；同分按 createdAt、id 稳定', () => {
  assert.equal(FIELD_WEIGHTS.name, 4)
  assert.equal(FIELD_WEIGHTS.aliases, 3.5)
  assert.equal(FIELD_WEIGHTS.tags, 3)
  assert.equal(FIELD_WEIGHTS.summary, 2)

  const nameHit = doc({ id: 'name-hit', name: '数据表格', createdAt: 1 })
  const summaryHit = doc({ id: 'summary-hit', name: '无关卡片', summary: '数据表格', createdAt: 999 })
  const result = searchDesigns([summaryHit, nameHit], { q: '数据表格', limit: 10 })
  assert.equal(result.mode, 'keyword')
  assert.deepEqual(
    result.items.map((item) => item.id),
    ['name-hit', 'summary-hit'],
    '名字命中（强字段 + 更高分）压过更新的说明命中',
  )

  // 同分、同 createdAt：id 升序决定顺序（输入顺序不影响）。
  const a = doc({ id: 'a-tie', name: '表格', createdAt: 5 })
  const b = doc({ id: 'b-tie', name: '表格', createdAt: 5 })
  assert.deepEqual(
    searchDesigns([b, a], { q: '表格', limit: 10 }).items.map((item) => item.id),
    ['a-tie', 'b-tie'],
  )
})

test('同义词扩展让没写「对话框」的弹窗设计也能被搜到', () => {
  const synonyms = parseSynonymGroups([['弹窗', '对话框', 'modal']])
  const modal = doc({ id: 'modal', name: '弹窗提示', tags: ['弹窗'], createdAt: 1 })
  const other = doc({ id: 'other', name: '加载转圈', tags: ['加载'], createdAt: 2 })
  const result = searchDesigns([other, modal], { q: '对话框', synonyms, limit: 10 })
  assert.equal(result.mode, 'keyword')
  assert.deepEqual(result.items.map((item) => item.id), ['modal'])
})

test('bigram 兜底：词面全不命中时用相邻字重合度（> 0.2）返回候选', () => {
  const hit = doc({ id: 'fuzzy-hit', name: '卡片', summary: '切换', createdAt: 1 })
  const miss = doc({ id: 'fuzzy-miss', name: '完全无关', summary: '别的', createdAt: 2 })
  const result = searchDesigns([miss, hit], { q: '片切', limit: 10 })
  assert.equal(result.mode, 'fuzzy', '没有任何字段包含「片切」，但「卡片 切换」有相邻 bigram')
  assert.deepEqual(result.items.map((item) => item.id), ['fuzzy-hit'])
  // 完全不搭边的查询：0 结果也不报错。
  const empty = searchDesigns([miss], { q: 'zzzz', limit: 10 })
  assert.equal(empty.mode, 'fuzzy')
  assert.equal(empty.total, 0)
})

test('无 query：mode all，按 createdAt 倒序（用户新建议的排前面），tag 过滤仍生效', () => {
  const older = doc({ id: 'older', name: '旧', tags: ['布局'], createdAt: 10 })
  const newer = doc({ id: 'newer', name: '新', tags: ['弹窗'], createdAt: 20 })
  const all = searchDesigns([older, newer], { limit: 10 })
  assert.equal(all.mode, 'all')
  assert.deepEqual(all.items.map((item) => item.id), ['newer', 'older'])
  const filtered = searchDesigns([older, newer], { tag: '布局', limit: 10 })
  assert.deepEqual(filtered.items.map((item) => item.id), ['older'])
  assert.equal(filtered.mode, 'all')
})

test('真实资产：974 条索引分页并集 = 索引全集、无重复、顺序稳定、limit 默认 24 上限 200', async () => {
  const index = await readBuiltinIndex(REAL_ASSETS)
  assert.equal(index.metas.length, 974)

  await withHome('dsh-dl-search-', async (home) => {
    const library = createDesignLibrary({ homeDir: home, assetsDir: REAL_ASSETS })

    const first = await library.list()
    assert.equal(first.total, 974)
    assert.equal(first.libraryTotal, 974)
    assert.equal(first.limit, 24, '默认一页 24 条')
    assert.equal(first.offset, 0)
    assert.equal(first.mode, 'all')
    assert.equal(first.designs.length, 24)
    assert.equal(first.tags.length, 26)

    // 列表只给元数据：没有 prompt / demoHtml；全部内置、已审、revision 0。
    for (const item of first.designs) {
      assert.equal('prompt' in item, false, '列表不带 prompt')
      assert.equal('demoHtml' in item, false, '列表不带 demoHtml')
      assert.equal(item.origin, 'builtin')
      assert.equal(item.source, 'builtin')
      assert.equal(item.reviewStatus, 'reviewed')
      assert.equal(item.edited, false)
      assert.equal(item.revision, 0)
    }

    // 200 条/页遍历到底，并集必须正好是索引里的 974 个 id。
    const seen = new Set()
    let offset = 0
    let pages = 0
    while (offset < 974) {
      const page = await library.list({ offset, limit: 200 })
      assert.equal(page.limit, 200)
      assert.equal(page.offset, offset)
      assert.equal(page.total, 974)
      for (const item of page.designs) {
        assert.equal(seen.has(item.id), false, `分页出现重复 id：${item.id}`)
        seen.add(item.id)
      }
      offset += 200
      pages += 1
      if (pages > 10) assert.fail('分页没有终止（limit/offset 失效）')
    }
    assert.equal(seen.size, 974)
    assert.deepEqual([...seen].sort(), index.metas.map((meta) => meta.id).sort())

    // 分页稳定：同一页两次调用 id 序列完全一致。
    const pageA = await library.list({ offset: 24, limit: 24 })
    const pageB = await library.list({ offset: 24, limit: 24 })
    assert.deepEqual(
      pageA.designs.map((item) => item.id),
      pageB.designs.map((item) => item.id),
    )

    // limit 上限 200；尾部不足一页照常返回。
    const capped = await library.list({ limit: 9999 })
    assert.equal(capped.limit, 200)
    assert.equal(capped.designs.length, 200)
    const tail = await library.list({ offset: 970, limit: 24 })
    assert.equal(tail.designs.length, 4)

    // 标签计数与索引重算一致（首个是「交互」224，与上游同规则）。
    const tags = await library.tags()
    assert.deepEqual(tags, countTags(index.metas))
    assert.equal(tags[0].tag, '交互')
    assert.equal(tags[0].count, 224)

    // 只读：所有读/检索/标签都没有创建用户目录。
    assert.equal(existsSync(join(home, 'design-library')), false, '读操作不落盘')
  })
})

test('真实资产：中文检索、同义词、无结果不崩、非法参数拒绝', async () => {
  await withHome('dsh-dl-search-q-', async (home) => {
    const library = createDesignLibrary({ homeDir: home, assetsDir: REAL_ASSETS })

    const login = await library.list({ q: '登录', limit: 50 })
    assert.equal(login.mode, 'keyword')
    assert.ok(login.total > 0, '「登录」应命中')
    assert.ok(login.designs.length > 0)
    assert.ok(login.designs.every((item) => item.id !== undefined && item.name !== undefined))

    const nested = await library.list({ q: '列表转圈', limit: 50 })
    assert.ok(nested.mode === 'keyword' || nested.mode === 'fuzzy')
    assert.ok(nested.total > 0, '「列表转圈」应命中')
    // 每次分页都不重复。
    const ids = nested.designs.map((item) => item.id)
    assert.equal(new Set(ids).size, ids.length)

    // 同义词「对话框」→「弹窗」：结果里应出现带「弹窗」标签的设计。
    const dialog = await library.list({ q: '对话框', limit: 50 })
    assert.equal(dialog.mode, 'keyword')
    assert.ok(dialog.total > 0)
    assert.ok(dialog.designs.some((item) => item.tags.includes('弹窗')), '同义词展开应命中「弹窗」标签')

    // 同义词表确实包含这组（防止资产更新后测试失效）。
    const synonyms = parseSynonymGroups(JSON.parse(await readFile(join(REAL_ASSETS, 'data', 'synonyms.json'), 'utf8')))
    assert.ok(synonyms.get('对话框')?.has('弹窗'))

    // 无结果不崩（可能几项 fuzzy 命中，也可能 0）。
    const weird = await library.list({ q: 'zzzzqqqq', limit: 10 })
    assert.ok(weird.total >= 0)
    assert.ok(weird.mode === 'fuzzy' || weird.mode === 'keyword' || weird.mode === 'all')

    // 未知标签：0 条，但库总数与标签表仍是完整库。
    const none = await library.list({ tag: '不存在的标签', limit: 10 })
    assert.equal(none.total, 0)
    assert.equal(none.designs.length, 0)
    assert.equal(none.libraryTotal, 974)

    // 非法参数：query/tag 太长。
    await assert.rejects(
      () => library.list({ q: 'x'.repeat(201), limit: 10 }),
      (error) => error.code === 'query-too-long' && error.status === 400,
    )
    await assert.rejects(
      () => library.list({ tag: 'x'.repeat(41), limit: 10 }),
      (error) => error.code === 'tag-too-long' && error.status === 400,
    )
    await assert.rejects(
      () => library.list({ offset: 1.5, limit: 10 }),
      (error) => error.code === 'invalid-field' && error.status === 400,
    )

    // 读《设计规范》。
    const guide = await library.guide()
    assert.equal(guide.available, true)
    assert.match(guide.text, /^# UI 设计演示规范/)
    assert.ok(guide.text.length > 1000)
  })
})

test('可选语义重排：默认配置关闭、没显式启用/注册就解析不到适配器（不联网、不接进本地检索）', async () => {
  assert.equal(SEMANTIC_RERANK_DEFAULT_CONFIG.enabled, false)
  assert.equal(SEMANTIC_RERANK_DEFAULT_CONFIG.adapterId, undefined)
  assert.equal(Object.isFrozen(SEMANTIC_RERANK_DEFAULT_CONFIG), true)

  const registry = new SemanticRerankRegistry()
  assert.equal(registry.resolve(), null)
  assert.equal(registry.resolve({ enabled: false, adapterId: 'local' }), null)
  assert.equal(registry.resolve({ enabled: true, adapterId: 'local' }), null, '没注册适配器 → 关闭')
  assert.equal(registry.resolve({ enabled: true }), null)

  let calls = 0
  const dispose = registry.register({
    id: 'local',
    async rerank() {
      calls += 1
      return null
    },
  })
  assert.equal(registry.resolve({ enabled: true, adapterId: 'local' })?.id, 'local', '显式启用 + 已注册才可用')
  assert.equal(calls, 0, '解析适配器本身不触发调用')
  assert.equal(registry.resolve({ enabled: false, adapterId: 'local' }), null)
  dispose()
  assert.equal(registry.resolve({ enabled: true, adapterId: 'local' }), null, '撤销后可解析不到')
  assert.equal(existsSync(new URL('../src/host/design-library/rerank.ts', import.meta.url)), true)
})
