// import 图：解析仓库里所有静态/动态 import 与 require，得到「谁 import 谁」。
//
// 为什么自己写而不是只调 rg：rg 只能给字面量；这里要把 `'./paths.js'`、`'../lib/paths.js'`、
// `'@xirizhi/dsh-leftpanel/lib/paths.js'` 这类写法都解析到同一个仓库内文件，才谈得上影响面。
// 不解析任何第三方包内部（记 external），也不碰 node_modules。
import { readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { ROOT, dirnameOf, isTestPath } from './repo.mjs'
import { SOURCE_EXTENSIONS, isReadableTextFile, listSourceFiles } from './files.mjs'
import { loadWorkspacePackages } from './projects.mjs'

// 顺序有讲究：带 from 的形式先跑，避免 `import 'x'` 抢走 `import { a } from 'x'` 的匹配。
// 长度上限防病态回溯；跨行 import 用 s 标志覆盖。
const IMPORT_PATTERNS = [
  { type: 'esm', pattern: /(?:^|[^\w$.])import\s+[^'"`]{0,20000}?\bfrom\s*['"]([^'"]+)['"]/gs },
  { type: 'esm-side-effect', pattern: /(?:^|[^\w$.])import\s*['"]([^'"]+)['"]/g },
  { type: 'esm-reexport', pattern: /(?:^|[^\w$.])export\s+[^'"`]{0,20000}?\bfrom\s*['"]([^'"]+)['"]/gs },
  { type: 'dynamic-import', pattern: /(?:^|[^\w$.])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g },
  { type: 'cjs-require', pattern: /(?:^|[^\w$.])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g },
]

/** 从一个文件内容里抽出所有模块说明符（按出现顺序，去重） */
export function extractSpecifiers(content) {
  const found = []
  const seen = new Set()
  for (const { type, pattern } of IMPORT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of content.matchAll(pattern)) {
      const specifier = match[1]
      if (!specifier) continue
      const key = `${type}\u0000${specifier}`
      if (seen.has(key)) continue
      seen.add(key)
      found.push({ type, specifier, index: match.index ?? 0 })
    }
  }
  found.sort((a, b) => a.index - b.index)
  return found
}

function splitPackageSpecifier(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name, ...rest] = specifier.split('/')
    return { name: `${scope}/${name}`, rest: rest.join('/') }
  }
  const [name, ...rest] = specifier.split('/')
  return { name, rest: rest.join('/') }
}

function packageEntry(pkg) {
  if (pkg.main) return pkg.main
  const exportsField = pkg.exports
  if (typeof exportsField === 'string') return exportsField
  if (exportsField && typeof exportsField === 'object') {
    const root = exportsField['.'] ?? exportsField
    if (typeof root === 'string') return root
    if (root && typeof root === 'object') {
      const candidate = root.import ?? root.default ?? root.require
      if (typeof candidate === 'string') return candidate
    }
  }
  return 'index.js'
}

/** 给一个仓库根相对的基础路径列出所有可能的落点（原样 / 补扩展名 / TS 与 JS 互换 / 目录 index） */
function candidatesFor(base) {
  const out = [base]
  for (const ext of SOURCE_EXTENSIONS) out.push(`${base}${ext}`)
  const current = path.posix.extname(base)
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(current)) {
    const stem = base.slice(0, -current.length)
    out.push(`${stem}.ts`, `${stem}.tsx`)
  }
  if (['.ts', '.tsx'].includes(current)) {
    const stem = base.slice(0, -current.length)
    out.push(`${stem}.js`, `${stem}.mjs`)
  }
  for (const ext of SOURCE_EXTENSIONS) out.push(`${base}/index${ext}`)
  return out
}

function tryResolve(base, fileSet) {
  for (const candidate of candidatesFor(base)) {
    if (fileSet.has(candidate)) return candidate
  }
  return null
}

/**
 * 解析一个说明符到仓库内文件。
 * @returns {{ to: string | null, external: boolean, reason: string | null }}
 */
export function resolveSpecifier(specifier, fromFile, fileSet, packages) {
  const spec = specifier.split('?')[0].trim()
  if (!spec) return { to: null, external: true, reason: 'empty' }
  if (spec.startsWith('node:') || isBuiltin(spec)) return { to: null, external: true, reason: 'builtin' }
  if (/^(?:data|https?|file):/.test(spec)) return { to: null, external: true, reason: 'url' }
  if (spec.startsWith('#')) return { to: null, external: false, reason: 'subpath-import' }

  let base
  if (spec.startsWith('.')) {
    base = path.posix.normalize(path.posix.join(dirnameOf(fromFile), spec))
  } else if (spec.startsWith('/')) {
    base = spec.replace(/^\/+/, '')
  } else {
    const { name, rest } = splitPackageSpecifier(spec)
    const pkg = packages.get(name)
    if (!pkg) return { to: null, external: true, reason: 'third-party' }
    base = rest ? path.posix.join(pkg.root, rest) : path.posix.join(pkg.root, packageEntry(pkg))
  }
  if (base.startsWith('../')) return { to: null, external: false, reason: 'outside-root' }
  const hit = tryResolve(base, fileSet)
  if (hit) return { to: hit, external: false, reason: null }
  return { to: null, external: false, reason: 'unresolved' }
}

let cachedGraph = null

/**
 * 建全仓 import 图（进程内缓存一次）。
 * @returns {{
 *   files: string[],
 *   fileSet: Set<string>,
 *   edges: Map<string, { specifier: string, type: string, to: string }[]>,
 *   reverse: Map<string, { from: string, specifier: string, type: string }[]>,
 *   unresolved: { from: string, specifier: string, type: string }[],
 *   externalCount: number,
 * }}
 */
export function buildImportGraph() {
  if (cachedGraph) return cachedGraph
  const files = listSourceFiles()
  const fileSet = new Set(files)
  const packages = loadWorkspacePackages()
  const edges = new Map()
  const reverse = new Map()
  const unresolved = []
  let externalCount = 0

  for (const file of files) {
    if (!isReadableTextFile(file)) continue
    let content
    try {
      content = readFileSync(path.join(ROOT, file), 'utf8')
    } catch {
      continue
    }
    const resolvedEdges = []
    for (const { specifier, type } of extractSpecifiers(content)) {
      const resolved = resolveSpecifier(specifier, file, fileSet, packages)
      if (resolved.external) {
        externalCount += 1
        continue
      }
      if (resolved.to === null) {
        unresolved.push({ from: file, specifier, type, reason: resolved.reason })
        continue
      }
      if (resolved.to === file) continue
      resolvedEdges.push({ specifier, type, to: resolved.to })
      if (!reverse.has(resolved.to)) reverse.set(resolved.to, [])
      reverse.get(resolved.to).push({ from: file, specifier, type })
    }
    if (resolvedEdges.length > 0) edges.set(file, resolvedEdges)
  }

  cachedGraph = { files, fileSet, edges, reverse, unresolved, externalCount }
  return cachedGraph
}

/** 直接 import 该文件的文件（去重、排序） */
export function directImporters(graph, relativePath) {
  const seen = new Map()
  for (const edge of graph.reverse.get(relativePath) ?? []) {
    if (!seen.has(edge.from)) seen.set(edge.from, edge)
  }
  return [...seen.values()].sort((a, b) => a.from.localeCompare(b.from))
}

/** 该文件直接 import 的仓库内文件（去重、排序） */
export function directDependencies(graph, relativePath) {
  const seen = new Map()
  for (const edge of graph.edges.get(relativePath) ?? []) {
    if (!seen.has(edge.to)) seen.set(edge.to, edge)
  }
  return [...seen.values()].sort((a, b) => a.to.localeCompare(b.to))
}

/**
 * 沿「谁 import 我」反向扩散，得到影响面（含种子本身，depth=0）。
 * via 描述「这个文件是怎么被带进影响面的」：它 import 了 via.imported（用 via.specifier）。
 * @returns {Map<string, { depth: number, via: { imported: string, specifier: string, type: string } | null }>}
 */
export function impactClosure(graph, seeds, options = {}) {
  const maxDepth = options.maxDepth ?? 3
  const includeTests = options.includeTests ?? true
  const reached = new Map()
  const queue = []
  for (const seed of seeds) {
    if (!reached.has(seed)) {
      reached.set(seed, { depth: 0, via: null })
      queue.push(seed)
    }
  }
  while (queue.length > 0) {
    const current = queue.shift()
    const { depth } = reached.get(current)
    if (depth >= maxDepth) continue
    for (const edge of graph.reverse.get(current) ?? []) {
      if (reached.has(edge.from)) continue
      if (!includeTests && isTestPath(edge.from)) continue
      reached.set(edge.from, {
        depth: depth + 1,
        via: { imported: current, specifier: edge.specifier, type: edge.type },
      })
      queue.push(edge.from)
    }
  }
  return reached
}
