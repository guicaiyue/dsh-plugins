#!/usr/bin/env node
// DSH 接口清单生成器 / 校验器（libs/dsh-api）。
//
// 用 TypeScript 编译器 API 解析源码（不是正则），所以注释和字符串里的
// `ctx.get(...)` / `slots.register(...)` 不会误报，跨行的注册对象也能读到。
//
// 用法：
//   node libs/dsh-api/scripts/inventory.mjs --write   # 重新生成 api-inventory.json 与 dsh-api.md
//   node libs/dsh-api/scripts/inventory.mjs --check   # 校验磁盘上的清单与源码一致（不一致退出 1）
//   node libs/dsh-api/scripts/inventory.mjs --roots packages,modules,libs
//   node libs/dsh-api/scripts/inventory.mjs --json    # 只把机器可读清单打到 stdout
//
// 扫描根默认 packages / modules / libs（不存在的根跳过），见 M1/K3 任务书与
// docs/plan/worklog/k3/BLOCKED.md。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const LIB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(LIB_DIR, '../..')
const JSON_FILE = path.join(LIB_DIR, 'api-inventory.json')
const MD_FILE = path.join(LIB_DIR, 'dsh-api.md')
const PKG_FILE = path.join(LIB_DIR, 'package.json')

const DEFAULT_ROOTS = ['packages', 'modules', 'libs']
const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx'])

// 不是插件运行时接口使用的目录：测试/脚本/技能/文案/设计数据/文档/构建与依赖。
const EXCLUDED_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.nx',
  '.git',
  'test',
  'tests',
  '__tests__',
  'scripts',
  'skills',
  'locale',
  'design',
  'docs',
])

// 按路径排除（每条都给理由，写进 dsh-api.md）：
// - packages/dsh-mobile-plugin：不在八个合包目标里，M4 搬走（见 BLOCKED.md）
// - packages/dsh-archify-projects/lib：tsdown 构建产物（其它包的 lib/ 是手写宿主源码，要扫）
// - packages/dsh-design-system/client：scripts/build.mjs 从 src/client.js 生成的单文件产物
const EXCLUDED_PATH_NOTES = {
  'packages/dsh-mobile-plugin': '不在八个合包目标里（M4 搬走），不进主清单',
  'packages/dsh-archify-projects/lib': 'tsdown 构建产物（其它包的 `lib/` 是手写宿主源码，照扫）',
  'packages/dsh-design-system/client': '`scripts/build.mjs` 从 `src/client.js` 生成的单文件产物',
}
const EXCLUDED_PATHS = Object.keys(EXCLUDED_PATH_NOTES)

const KINDS = ['service', 'inject', 'event', 'slot', 'page']

const KIND_DOCS = {
  service: {
    title: "service（`ctx.get('…')`）",
    rule:
      "按名读取一个 DSH 服务：`ctx.get('…')`，以及本仓库也在用的可选调用写法 `ctx.get?.('…')` / " +
      '`ctx?.get?.(\'…\')`。',
  },
  inject: {
    title: "inject（`ctx.inject([...])` 与插件 `inject` 声明）",
    rule:
      '声明依赖的 DSH 服务：`ctx.inject([\'…\'], …)`、`inject: [\'…\']`、`export const inject = [\'…\']`。',
  },
  event: {
    title: "event（`ctx.on('…')`）",
    rule: "监听的 DSH 事件：`ctx.on('…', …)`（含可选调用 `ctx.on?.('…', …)`）。",
  },
  slot: {
    title: "slot（`ctx.slots.inject|register|subscribe|entriesOfSlot('…')`）",
    rule:
      '用到的插槽名：`ctx.slots.inject(\'…\')`、`ctx.slots.register({ name: \'…\' })`、' +
      "`ctx.slots.subscribe(\'…\')`、`ctx.slots.entriesOfSlot(\'…\')`。参数是简单常量时按同文件 `const` 解析。",
  },
  page: {
    title: "page（注册到 `cockpit.page` 的 key）",
    rule:
      "`ctx.slots.register({ name: 'cockpit.page', key: '…' })` 的 `key`；常量按同文件 `const` 解析。",
  },
}

class InventoryError extends Error {}

function fail(message) {
  console.error(`inventory: ${message}`)
  process.exit(1)
}

function toPosix(value) {
  return value.split(path.sep).join('/')
}

function parseArgs(argv) {
  const options = { mode: null, roots: [...DEFAULT_ROOTS], json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--write') options.mode = 'write'
    else if (arg === '--check') options.mode = 'check'
    else if (arg === '--json') options.json = true
    else if (arg === '--roots') {
      const value = argv[i + 1]
      if (value === undefined) fail('--roots requires a comma-separated list')
      options.roots = value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
      i += 1
    } else if (arg.startsWith('--roots=')) {
      options.roots = arg
        .slice('--roots='.length)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node libs/dsh-api/scripts/inventory.mjs [--write|--check] [--roots <a,b>] [--json]',
      )
      process.exit(0)
    } else {
      fail(`unknown argument: ${arg}`)
    }
  }
  if (options.mode === null) options.mode = 'check'
  if (options.roots.length === 0) fail('--roots resolved to an empty list')
  return options
}

function isExcludedPath(rel) {
  return EXCLUDED_PATHS.some((excluded) => rel === excluded || rel.startsWith(`${excluded}/`))
}

/** 递归收集要扫描的源码文件（按路径排序，结果确定）。 */
function collectSourceFiles(relRoot, out) {
  const absRoot = path.join(ROOT, relRoot)
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) return false

  const walk = (absDir) => {
    const entries = fs
      .readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const abs = path.join(absDir, entry.name)
      const rel = toPosix(path.relative(ROOT, abs))
      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name)) continue
        if (isExcludedPath(rel)) continue
        walk(abs)
        continue
      }
      if (!entry.isFile()) continue
      if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue
      if (entry.name.endsWith('.d.ts')) continue
      if (/\.(?:test|spec)\.[^.]+$/.test(entry.name)) continue
      if (isExcludedPath(rel)) continue
      out.push({ rel, abs })
    }
  }

  walk(absRoot)
  return true
}

/** 取属性名文本（`name:` / `'name':` / `name =`）。 */
function propertyNameText(name) {
  if (name === undefined) return undefined
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }
  return undefined
}

/**
 * 收集同一文件里的字符串常量（`const X = '...'`），用于解析 `SLOT` / `PANEL_ID` 这类实参。
 * 返回 `resolve`（只取字符串）与 `resolveRef`（取字符串 + 命中的常量名 `via`）。
 */
function collectStringConsts(sourceFile) {
  const consts = new Map()
  const resolveRef = (node) => {
    if (node === undefined) return null
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return { value: node.text }
    }
    if (ts.isIdentifier(node)) {
      const value = consts.get(node.text)
      return value === undefined ? null : { value, via: node.text }
    }
    if (ts.isParenthesizedExpression(node)) return resolveRef(node.expression)
    return null
  }
  const resolve = (node) => resolveRef(node)?.value
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = resolve(node.initializer)
      if (value !== undefined && !consts.has(node.name.text)) consts.set(node.name.text, value)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { consts, resolve, resolveRef }
}

function isCtxReceiver(expr) {
  if (ts.isIdentifier(expr)) return expr.text === 'ctx'
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text === 'ctx'
  return false
}

function isSlotsReceiver(expr) {
  return ts.isPropertyAccessExpression(expr) && expr.name.text === 'slots'
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

/** 扫一个文件，把命中的接口使用追加到 entries。 */
function scanFile({ rel, abs }, entries) {
  const text = fs.readFileSync(abs, 'utf8')
  const sourceFile = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const { resolveRef } = collectStringConsts(sourceFile)

  const add = (kind, ref, node) => {
    if (ref === null || typeof ref.value !== 'string' || ref.value.length === 0) return
    const entry = { kind, name: ref.value, file: rel, line: lineOf(sourceFile, node) }
    if (ref.via !== undefined) entry.via = ref.via
    entries.push(entry)
  }

  const collectInjectArray = (arrayNode) => {
    for (const element of arrayNode.elements) {
      add('inject', resolveRef(element), element)
    }
  }

  const collectRegister = (objectNode) => {
    let slotName
    let slotNameNode
    let pageKey
    let pageKeyNode
    for (const property of objectNode.properties) {
      if (!ts.isPropertyAssignment(property)) continue
      const key = propertyNameText(property.name)
      if (key === 'name' && slotName === undefined) {
        slotName = resolveRef(property.initializer)
        slotNameNode = property
      } else if (key === 'key' && pageKey === undefined) {
        pageKey = resolveRef(property.initializer)
        pageKeyNode = property
      }
    }
    add('slot', slotName, slotNameNode ?? objectNode)
    if (slotName?.value === 'cockpit.page') {
      add('page', pageKey, pageKeyNode ?? objectNode)
    }
  }

  const collectCall = (node) => {
    const callee = node.expression
    if (!ts.isPropertyAccessExpression(callee)) return
    const method = callee.name.text
    const receiver = callee.expression

    if (isCtxReceiver(receiver)) {
      if (method === 'get' || method === 'on') {
        const arg = node.arguments[0]
        add(method === 'get' ? 'service' : 'event', resolveRef(arg), arg ?? node)
      } else if (method === 'inject') {
        const arg0 = node.arguments[0]
        if (arg0 && ts.isArrayLiteralExpression(arg0)) collectInjectArray(arg0)
      }
      return
    }

    if (isSlotsReceiver(receiver)) {
      if (method === 'inject' || method === 'subscribe' || method === 'entriesOfSlot') {
        const arg = node.arguments[0]
        add('slot', resolveRef(arg), arg ?? node)
      } else if (method === 'register') {
        const arg0 = node.arguments[0]
        if (arg0 && ts.isObjectLiteralExpression(arg0)) collectRegister(arg0)
      }
    }
  }

  const visit = (node) => {
    if (ts.isCallExpression(node)) collectCall(node)
    else if (
      ts.isPropertyAssignment(node) &&
      propertyNameText(node.name) === 'inject' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      collectInjectArray(node.initializer)
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'inject' &&
      node.initializer &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      collectInjectArray(node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function buildInventory(options) {
  const entries = []
  const files = []
  const skippedRoots = []
  for (const root of options.roots) {
    const found = collectSourceFiles(root, files)
    if (!found) skippedRoots.push(root)
  }
  for (const file of files) scanFile(file, entries)

  // 排序：kind → name → file → line；同一位置同一接口只留一条。
  const seen = new Set()
  const sorted = entries
    .slice()
    .sort(
      (a, b) =>
        KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
        a.name.localeCompare(b.name) ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    )
    .filter((entry) => {
      const id = `${entry.kind}\u0000${entry.name}\u0000${entry.file}\u0000${entry.line}`
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })

  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]))
  for (const entry of sorted) counts[entry.kind] += 1

  return {
    schemaVersion: 1,
    generator: 'libs/dsh-api/scripts/inventory.mjs',
    roots: options.roots,
    skippedRoots,
    excluded: [
      ...EXCLUDED_PATHS,
      ...[...EXCLUDED_DIR_NAMES].sort().map((name) => `**/${name}`),
      '**/*.test.*',
      '**/*.spec.*',
      '**/*.d.ts',
    ],
    total: sorted.length,
    counts,
    entries: sorted,
  }
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|')
}

function renderMarkdown(inventory) {
  const lines = []
  lines.push('# DSH 接口清单')
  lines.push('')
  lines.push('> 本文件由 `libs/dsh-api/scripts/inventory.mjs` 生成，**不要手改**。')
  lines.push('> 生成：`node libs/dsh-api/scripts/inventory.mjs --write`；')
  lines.push('> 校验：`node libs/dsh-api/scripts/inventory.mjs --check`。')
  lines.push('> 机器可读版本是同目录 `api-inventory.json`（每条 `kind` / `name` / `file` / `line`）。')
  lines.push('')
  lines.push('## 概览')
  lines.push('')
  lines.push(`- 扫描根：${inventory.roots.map((root) => `\`${root}/\``).join('、')}`)
  lines.push(
    `- 不存在的根（跳过）：${inventory.skippedRoots.length === 0 ? '无' : inventory.skippedRoots.map((root) => `\`${root}/\``).join('、')}`,
  )
  lines.push(
    `- 条目总数：**${inventory.total}**（${KINDS.map((kind) => `${kind} ${inventory.counts[kind]}`).join(' · ')}）`,
  )
  lines.push('')
  lines.push('## 判定规则')
  lines.push('')
  lines.push('| kind | 来源 | 说明 |')
  lines.push('| --- | --- | --- |')
  for (const kind of KINDS) {
    lines.push(
      `| \`${kind}\` | ${escapeCell(KIND_DOCS[kind].title)} | ${escapeCell(KIND_DOCS[kind].rule)} |`,
    )
  }
  lines.push('')
  lines.push('同一个接口可能在多处出现；每处都单独记 `file:line`，不合并。')
  lines.push(
    '实参是同文件常量时（如 `const SLOT = \'sidebar.panellist\'`、`PANEL_ID`），`name` 记解析后的值，' +
      '`via` 记常量名；表里用「（via `常量名`）」标出，对应那一行显示的是常量名而不是字面量。',
  )
  lines.push('')
  lines.push('## 范围')
  lines.push('')
  lines.push(`- 排除的路径：${inventory.excluded.map((item) => `\`${item}\``).join('、')}`)
  for (const [excluded, note] of Object.entries(EXCLUDED_PATH_NOTES)) {
    lines.push(`- \`${excluded}\`：${note}。`)
  }
  lines.push('- 测试、脚本、技能、文案、设计数据、文档里的接口调用不算插件运行时使用，不扫。')
  lines.push('')

  for (const kind of KINDS) {
    const grouped = new Map()
    for (const entry of inventory.entries) {
      if (entry.kind !== kind) continue
      const occurrences = grouped.get(entry.name) ?? []
      const at = `\`${entry.file}:${entry.line}\``
      occurrences.push(entry.via === undefined ? at : `${at}（via \`${entry.via}\`）`)
      grouped.set(entry.name, occurrences)
    }
    lines.push(`## ${KIND_DOCS[kind].title}`)
    lines.push('')
    if (grouped.size === 0) {
      lines.push('（无）')
      lines.push('')
      continue
    }
    lines.push(`共 ${grouped.size} 个名字、${inventory.counts[kind]} 处：`)
    lines.push('')
    lines.push('| 名字 | 出现位置 |')
    lines.push('| --- | --- |')
    for (const [name, occurrences] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`| \`${escapeCell(name)}\` | ${occurrences.join('<br>')} |`)
    }
    lines.push('')
  }

  lines.push('## DSH 包版本钉（`libs/dsh-api/package.json` 的 `devDependencies`）')
  lines.push('')
  lines.push('| 包 | 版本 |')
  lines.push('| --- | --- |')
  const pkg = JSON.parse(fs.readFileSync(PKG_FILE, 'utf8'))
  const pinned = Object.entries(pkg.devDependencies ?? {})
    .filter(([name]) => name.startsWith('@deepseek-ai/'))
    .sort((a, b) => a[0].localeCompare(b[0]))
  for (const [name, version] of pinned) {
    lines.push(`| \`${name}\` | \`${version}\` |`)
  }
  lines.push('')
  lines.push(
    '`@deepseek-ai/dsh-invariants` 未钉：registry 上没有 `0.3.0-rc.1`（最高 `0.2.0-rc.2`），' +
      'DSH 0.3.0-rc.1 的依赖闭包里也没有它；证据见 `docs/plan/worklog/k3/BLOCKED.md`。',
  )
  lines.push('')
  return `${lines.join('\n')}`
}

function firstDifference(expected, actual) {
  const expectedLines = expected.split('\n')
  const actualLines = actual.split('\n')
  const max = Math.max(expectedLines.length, actualLines.length)
  for (let i = 0; i < max; i += 1) {
    if (expectedLines[i] === actualLines[i]) continue
    return {
      line: i + 1,
      expected: expectedLines[i] ?? '<缺行>',
      actual: actualLines[i] ?? '<缺行>',
    }
  }
  return null
}

function describe(inventory) {
  const counts = KINDS.map((kind) => `${kind} ${inventory.counts[kind]}`).join(', ')
  const skipped =
    inventory.skippedRoots.length === 0 ? '' : ` skippedRoots=${inventory.skippedRoots.join(',')}`
  return `dsh-api inventory: ${inventory.total} entries (${counts}); roots=${inventory.roots.join(',')}${skipped}`
}

function writeOutputs(inventory, jsonText, mdText) {
  fs.writeFileSync(JSON_FILE, jsonText)
  fs.writeFileSync(MD_FILE, mdText)
}

function checkOutputs(inventory, jsonText, mdText) {
  const problems = []
  for (const [file, expected] of [
    [JSON_FILE, jsonText],
    [MD_FILE, mdText],
  ]) {
    const rel = toPosix(path.relative(ROOT, file))
    if (!fs.existsSync(file)) {
      problems.push(`${rel}: 文件不存在，先跑 --write`)
      continue
    }
    const actual = fs.readFileSync(file, 'utf8')
    if (actual === expected) continue
    const diff = firstDifference(expected, actual)
    if (diff === null) {
      problems.push(`${rel}: 与生成结果不一致（内容相同但结尾换行不同）`)
      continue
    }
    problems.push(
      `${rel}: 与源码生成结果不一致，第 ${diff.line} 行\n` +
        `    - 期望: ${diff.expected}\n` +
        `    + 实际: ${diff.actual}\n` +
        '    源码变了就重跑 `node libs/dsh-api/scripts/inventory.mjs --write`。',
    )
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`inventory:check: ${problem}`)
    console.error('inventory:check FAILED')
    process.exit(1)
  }
}

const options = parseArgs(process.argv.slice(2))
let inventory
try {
  inventory = buildInventory(options)
} catch (error) {
  if (error instanceof InventoryError) fail(error.message)
  throw error
}
const jsonText = `${JSON.stringify(inventory, null, 2)}\n`
const mdText = renderMarkdown(inventory)

if (options.json) {
  process.stdout.write(jsonText)
  process.exit(0)
}

if (options.mode === 'write') {
  writeOutputs(inventory, jsonText, mdText)
  console.log(`${describe(inventory)}`)
  console.log('inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md')
} else {
  checkOutputs(inventory, jsonText, mdText)
  console.log(`${describe(inventory)}`)
  console.log('inventory:check ok')
}
