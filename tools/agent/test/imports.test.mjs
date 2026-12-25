// import 图的解析自测：说明符抽取、路径解析（含 TS 的 .js→.ts 写法）、bare 包解析与真实仓库冒烟。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildImportGraph, extractSpecifiers, resolveSpecifier } from '../lib/imports.mjs'
import { loadWorkspacePackages } from '../lib/projects.mjs'

const fileSet = new Set(['packages/demo/lib/paths.js', 'packages/demo/lib/paths.ts', 'packages/demo/index.js', 'packages/demo/lib/index.js'])
const packages = new Map([['@xirizhi/demo', { root: 'packages/demo', main: 'index.js', exports: null }]])

test('抽取 import / re-export / 动态 import / require', () => {
  const content = [
    "import assert from 'node:assert/strict'",
    "import { a, b } from './lib/paths.js'",
    'import {',
    '  c,',
    '} from "./lib/paths.js"',
    "export * from './lib/paths.js'",
    "const later = await import('./lib/paths.js')",
    "const legacy = require('./lib/paths.js')",
  ].join('\n')
  const specifiers = extractSpecifiers(content).map((entry) => entry.specifier)
  assert.ok(specifiers.includes('node:assert/strict'))
  assert.ok(specifiers.includes('./lib/paths.js'))
  // 同一个说明符的不同写法（单行 / 跨行）只算一次 esm 边；不同边型（import / re-export / dynamic / require）各算一条
  const edges = extractSpecifiers(content).filter((entry) => entry.specifier === './lib/paths.js')
  assert.equal(edges.filter((entry) => entry.type === 'esm').length, 1)
  assert.deepEqual(
    edges.map((entry) => entry.type).sort(),
    ['cjs-require', 'dynamic-import', 'esm', 'esm-reexport'],
  )
})

test('不会把普通字符串当作 import', () => {
  const content = [
    "export const greeting = 'hello world'",
    "export function load() { return 'x' }",
    'const from = 1',
    "const obj = { from: 'not-an-import' }",
  ].join('\n')
  assert.deepEqual(extractSpecifiers(content), [])
})

test('相对路径解析：扩展名补全、.js → .ts、目录 index', () => {
  assert.equal(
    resolveSpecifier('./lib/paths.js', 'packages/demo/index.js', fileSet, packages).to,
    'packages/demo/lib/paths.js',
  )
  // TS 源码里写 './paths.js' 指向 paths.ts 是常见写法
  const tsFileSet = new Set(['packages/demo/lib/paths.ts', 'packages/demo/index.ts'])
  assert.equal(
    resolveSpecifier('./lib/paths.js', 'packages/demo/index.ts', tsFileSet, packages).to,
    'packages/demo/lib/paths.ts',
  )
  const indexSet = new Set(['packages/demo/lib/index.js', 'packages/demo/index.js'])
  assert.equal(
    resolveSpecifier('./lib', 'packages/demo/index.js', indexSet, packages).to,
    'packages/demo/lib/index.js',
  )
})

test('bare 包名与内置模块：包内文件能解析，node: 与第三方记为 external', () => {
  assert.equal(
    resolveSpecifier('@xirizhi/demo/lib/paths.js', 'packages/demo/index.js', fileSet, packages).to,
    'packages/demo/lib/paths.js',
  )
  assert.equal(resolveSpecifier('@xirizhi/demo', 'packages/demo/index.js', fileSet, packages).to, 'packages/demo/index.js')
  assert.deepEqual(resolveSpecifier('node:fs', 'packages/demo/index.js', fileSet, packages), {
    to: null,
    external: true,
    reason: 'builtin',
  })
  assert.equal(resolveSpecifier('lodash', 'packages/demo/index.js', fileSet, packages).external, true)
})

test('解析不到的相对路径：不算 external，记为 unresolved', () => {
  assert.deepEqual(resolveSpecifier('./missing.js', 'packages/demo/index.js', fileSet, packages), {
    to: null,
    external: false,
    reason: 'unresolved',
  })
})

test('真实仓库冒烟：图非空、反向边都指向图内文件、workspace 包名可解析', () => {
  const graph = buildImportGraph()
  assert.ok(graph.files.length > 500, `源码文件数应超过 500，实际 ${graph.files.length}`)
  const packagesByName = loadWorkspacePackages()
  // M4 移出移动端后只剩 5 个 workspace 包（dsh-harness / mod-archify / dsh-api / kernel / ui）
  assert.ok(packagesByName.size >= 5, `应能读到 workspace 包名（现役 5 个，实际 ${packagesByName.size}）`)
  let edgeCount = 0
  for (const [from, edges] of graph.edges) {
    assert.ok(graph.fileSet.has(from), `${from} 应在文件清单里`)
    for (const edge of edges) {
      edgeCount += 1
      assert.ok(graph.fileSet.has(edge.to), `${from} → ${edge.to} 的目标必须在图内`)
    }
  }
  assert.ok(edgeCount > 500, `解析出的 import 边应超过 500 条，实际 ${edgeCount}`)
  for (const entry of graph.unresolved) {
    assert.ok(entry.reason, `${entry.from} 的未解析说明符 ${entry.specifier} 必须带 reason`)
  }
})
