// 对外标识命中的自测：通用 match 正则不能把更具体的同名字面量误报成 usage。
import test from 'node:test'
import assert from 'node:assert/strict'
import { identifiersForFile, loadIdentifiers } from '../lib/identifiers.mjs'

const CONTENT_WITH_BOTH = [
  "import path from 'node:path'",
  "export function dataDir(env) { return path.join(dshHome(env), 'context-domains') }",
  "export const PAGE_KEY = 'context-domains'",
].join('\n')

test('同一行上更具体的匹配会压掉通用正则（数据目录 vs 页面 key）', () => {
  const hits = identifiersForFile('packages/dsh-context-domains/lib/some-other-file.js', CONTENT_WITH_BOTH)
  const dataDir = hits.find((hit) => hit.id === 'data.context-domains.dir')
  const pageKey = hits.find((hit) => hit.id === 'cockpit.page.context-domains')
  assert.ok(dataDir, 'path.join(dshHome(env), …) 这行应命中 data.context-domains.dir')
  assert.ok(pageKey, "单独的 'context-domains' 字面量仍应命中 cockpit.page.context-domains")
  // 第 2 行是更具体的匹配，页面 key 只能由第 3 行（纯字面量）算 usage
  assert.equal(pageKey.line, 3)
  assert.equal(dataDir.line, 2)
})

test('只写数据目录那一行时，不再误报页面 key 的 usage', () => {
  const hits = identifiersForFile(
    'packages/dsh-context-domains/lib/only-datadir.js',
    "export function dataDir(env) { return path.join(dshHome(env), 'context-domains') }",
  )
  assert.deepEqual(
    hits.map((hit) => hit.id),
    ['data.context-domains.dir'],
  )
})

test('声明文件本身只报 declaration，不重复报 usage', () => {
  const hits = identifiersForFile(
    'packages/dsh-context-domains/lib/paths.js',
    "export function dataDir(env) { return path.join(dshHome(env), 'context-domains') }",
  )
  const declarations = hits.filter((hit) => hit.role === 'declaration')
  assert.ok(declarations.some((hit) => hit.id === 'data.context-domains.dir'))
  assert.equal(hits.filter((hit) => hit.id === 'data.context-domains.dir').length, 1)
})

test('真实清单可读：immutable/mutable/m4Relocate 都被加载', () => {
  const loaded = loadIdentifiers()
  assert.equal(loaded.available, true)
  assert.ok(loaded.entries.length > 30, `应加载到 30 条以上标识，实际 ${loaded.entries.length}`)
  assert.ok(loaded.entries.some((entry) => entry.id === 'route.left-panel.state' && entry.immutable))
})
