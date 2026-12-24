#!/usr/bin/env node
// DSH 接口清单生成器 / 校验器（libs/dsh-api）。
//
// 用 TypeScript 编译器 API 解析源码（不是正则），所以注释和字符串里的
// `ctx.get(...)` / `slots.register(...)` 不会误报，跨行的注册对象也能读到。
//
// 用法：
//   node libs/dsh-api/scripts/inventory.mjs --write   # 重新生成 api-inventory.json 与 dsh-api.md
//   node libs/dsh-api/scripts/inventory.mjs --check   # 校验磁盘上的清单与源码一致（语义变化退出 1；只支持默认扫描根）
//   node libs/dsh-api/scripts/inventory.mjs --check --strict-lines  # 行号漂移也算红（发布/锁行号用）
//   node libs/dsh-api/scripts/inventory.mjs --roots packages,modules,libs   # 自定义扫描根（配 --json / --write 用）
//   node libs/dsh-api/scripts/inventory.mjs --json    # 只把机器可读清单打到 stdout
//   node libs/dsh-api/scripts/inventory.mjs --root <dir>  # 对另一个 checkout 根校验/写入（自测用）
//
// `--check` 的判定分两层：
//   - 语义投影（忽略 `line` 字段与 md 里由它渲染的 `:line`）：新增 / 删除 / 改名 / 换文件 / 计数变化
//     → 退出 1 并逐条点名差异；
//   - 仅行号漂移（插入注释/空行，接口本身没变）→ 打印一行 `line-drift: N 处，--write 可刷新` 并退出 0；
//     加 `--strict-lines` 时行号漂移也退出 1。
//
// 扫描根默认 packages / modules / libs（不存在的根跳过），见 M1/K3 任务书与
// docs/plan/worklog/k3/BLOCKED.md。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const LIB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(LIB_DIR, '../..')

/** 清单产物路径（`--root` 时落在那个 checkout 的 `libs/dsh-api/` 下）。 */
function outputFiles(root) {
  const dir = path.join(root, 'libs', 'dsh-api')
  return {
    jsonFile: path.join(dir, 'api-inventory.json'),
    mdFile: path.join(dir, 'dsh-api.md'),
  }
}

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
const EXCLUDED_PATH_NOTES = {
  'packages/dsh-mobile-plugin': '不在八个合包目标里（M4 搬走），不进主清单',
  'packages/dsh-harness/lib': 'K6 的 tsdown 构建产物（源码在 src/ 与 modules/，照扫）',
  'packages/dsh-harness/dist': 'K6 的浏览器端构建产物（源码在 src/client/，照扫）',
}
const EXCLUDED_PATHS = Object.keys(EXCLUDED_PATH_NOTES)

const KINDS = ['service', 'inject', 'event', 'slot', 'page']

const KIND_DOCS = {
  service: {
    title: "service（`ctx.get('…')` / `serviceOf(ctx, '…')`）",
    rule:
      "按名读取一个 DSH 服务：`ctx.get('…')`（含可选调用 `ctx.get?.('…')` / `ctx?.get?.('…')`），" +
      "以及本仓库的服务 helper `serviceOf(ctx, '…')`——函数体里用参数查 `ctx.get(param)` 的函数会被识别为 helper，按调用处的字面量记。",
  },
  inject: {
    title: "inject（`ctx.inject([...])` 与插件 `inject` 声明）",
    rule:
      '声明依赖的 DSH 服务：`ctx.inject([\'…\'], …)`、`inject: [\'…\']`、`export const inject = [\'…\']`。',
  },
  event: {
    title: "event（`ctx.on('…')` / 注入子 ctx 的 `.on('…')`）",
    rule:
      "监听的 DSH 事件：`ctx.on('…')`（含 `ctx.on?.('…')`），以及注入回调里子 ctx 上的 `.on` / `.once`" +
      "（如 `ctx.inject([...], (scope) => scope.on('…')`）。子进程/流/进程等非 ctx 接收者" +
      "（`child.on('data')`、`process.on('SIGTERM')`）不算。",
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
  const options = { mode: null, roots: [...DEFAULT_ROOTS], json: false, strictLines: false, root: ROOT }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--write') options.mode = 'write'
    else if (arg === '--check') options.mode = 'check'
    else if (arg === '--json') options.json = true
    else if (arg === '--strict-lines') options.strictLines = true
    else if (arg === '--root') {
      const value = argv[i + 1]
      if (value === undefined) fail('--root requires a directory')
      options.root = path.resolve(value)
      i += 1
    } else if (arg.startsWith('--root=')) {
      options.root = path.resolve(arg.slice('--root='.length))
    } else if (arg === '--roots') {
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
        'Usage: node libs/dsh-api/scripts/inventory.mjs [--write|--check] [--strict-lines] [--roots <a,b>] [--json] [--root <dir>]\n' +
          '  --check 只支持默认扫描根 packages,modules,libs；自定义 --roots 配 --json 或 --write 用。\n' +
          '  --check 默认忽略纯行号漂移（打印 line-drift 提示并 exit 0）；--strict-lines 让行号漂移也红。',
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
function collectSourceFiles(relRoot, out, root = ROOT) {
  const absRoot = path.join(root, relRoot)
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) return false

  const walk = (absDir) => {
    const entries = fs
      .readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const abs = path.join(absDir, entry.name)
      const rel = toPosix(path.relative(root, abs))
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

// 上下文接收者的名字约定：`ctx`、cordis 注入回调里的 `scope`/`scoped`、`xxCtx` 等。
const CONTEXT_LIKE_NAMES = new Set(['ctx', 'scope', 'scoped', 'context'])

function isContextLike(expr, injectParams) {
  const name = ts.isIdentifier(expr)
    ? expr.text
    : ts.isPropertyAccessExpression(expr)
      ? expr.name.text
      : undefined
  if (name === undefined) return false
  return (
    CONTEXT_LIKE_NAMES.has(name) || /Ctx$/.test(name) || /ctx$/.test(name) || injectParams.has(name)
  )
}

function isSlotsReceiver(expr) {
  return ts.isPropertyAccessExpression(expr) && expr.name.text === 'slots'
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

/**
 * 识别仓库里的「服务 helper」：函数体里用参数查 `ctx.get(param)` 的函数（如
 * `modules/archify/src/host/context.ts` 的 `serviceOf`）。它们内部是动态参数，
 * 扫描器在定义处看不到字面量，必须在调用处按参数位识别。
 *
 * 返回 helper 函数名集合；`serviceOf` 作为约定名兜底（helper 定义在扫描范围外时也能识别）。
 */
function collectServiceHelpers(files) {
  const helpers = new Set(['serviceOf'])

  for (const file of files) {
    const sourceFile = ts.createSourceFile(
      file.rel,
      fs.readFileSync(file.abs, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )

    const checkFunction = (name, parameters, body) => {
      const parameterNames = new Set(
        parameters.filter((parameter) => ts.isIdentifier(parameter.name)).map((parameter) => parameter.name.text),
      )
      if (parameterNames.size === 0 || body === undefined) return
      let found = false
      const scan = (node) => {
        if (found) return
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'get' &&
          isCtxReceiver(node.expression.expression) &&
          node.arguments.length > 0 &&
          ts.isIdentifier(node.arguments[0]) &&
          parameterNames.has(node.arguments[0].text)
        ) {
          found = true
          return
        }
        ts.forEachChild(node, scan)
      }
      scan(body)
      if (found) helpers.add(name)
    }

    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.name !== undefined && node.body !== undefined) {
        checkFunction(node.name.text, node.parameters, node.body)
      } else if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
      ) {
        checkFunction(node.name.text, node.initializer.parameters, node.initializer.body)
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }

  return helpers
}

/** 扫一个文件，把命中的接口使用追加到 entries。 */
function scanFile({ rel, abs }, entries, serviceHelpers) {
  const text = fs.readFileSync(abs, 'utf8')
  const sourceFile = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const { resolveRef } = collectStringConsts(sourceFile)

  // ctx.inject([...], (scope) => …) 的回调参数也是子 ctx：`scope.on('…')` 要算 DSH 事件。
  const injectParams = new Set()
  const collectInjectParams = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'inject' &&
      isCtxReceiver(node.expression.expression)
    ) {
      const callback = node.arguments[1]
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        const first = callback.parameters[0]
        if (first && ts.isIdentifier(first.name)) injectParams.add(first.name.text)
      }
    }
    ts.forEachChild(node, collectInjectParams)
  }
  collectInjectParams(sourceFile)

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

  // 服务 helper（如 serviceOf<T>(ctx, 'name')）：ctx 位 + 字面量位，按字面量记 service。
  const collectServiceHelperCall = (node) => {
    const ctxArg = node.arguments.find((argument) => isContextLike(argument, injectParams))
    if (ctxArg === undefined) return
    for (const argument of node.arguments) {
      if (argument === ctxArg) continue
      const ref = resolveRef(argument)
      if (ref === null) continue
      add('service', ref, argument)
      return
    }
  }

  const collectCall = (node) => {
    const callee = node.expression
    const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined
    const receiver = ts.isPropertyAccessExpression(callee) ? callee.expression : undefined

    if (receiver !== undefined) {
      if (isCtxReceiver(receiver)) {
        if (method === 'get') {
          const arg = node.arguments[0]
          add('service', resolveRef(arg), arg ?? node)
        } else if (method === 'inject') {
          const arg0 = node.arguments[0]
          if (arg0 && ts.isArrayLiteralExpression(arg0)) collectInjectArray(arg0)
        }
      }

      // `.on` / `.once` 的接收者只要是上下文（ctx / 注入回调的 scope / xxCtx），就算 DSH 事件。
      if ((method === 'on' || method === 'once') && isContextLike(receiver, injectParams)) {
        const arg = node.arguments[0]
        add('event', resolveRef(arg), arg ?? node)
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

    const helperName = ts.isIdentifier(callee) ? callee.text : method
    if (helperName !== undefined && serviceHelpers.has(helperName)) {
      collectServiceHelperCall(node)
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
    const found = collectSourceFiles(root, files, options.root)
    if (!found) skippedRoots.push(root)
  }
  const serviceHelpers = collectServiceHelpers(files)
  for (const file of files) scanFile(file, entries, serviceHelpers)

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

  // 使用处数（uses）与去重名字数（names）分开：同一个接口在多处出现时 uses 加一、names 不变。
  const useCounts = Object.fromEntries(KINDS.map((kind) => [kind, 0]))
  const namesByKind = Object.fromEntries(KINDS.map((kind) => [kind, new Set()]))
  for (const entry of sorted) {
    useCounts[entry.kind] += 1
    namesByKind[entry.kind].add(entry.name)
  }
  const nameCounts = Object.fromEntries(KINDS.map((kind) => [kind, namesByKind[kind].size]))
  const nameTotal = KINDS.reduce((sum, kind) => sum + nameCounts[kind], 0)

  return {
    schemaVersion: 2,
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
    uses: { total: sorted.length, counts: useCounts },
    names: { total: nameTotal, counts: nameCounts },
    entries: sorted,
  }
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|')
}

function renderMarkdown(inventory, root = ROOT) {
  const lines = []
  lines.push('# DSH 接口清单')
  lines.push('')
  lines.push('> 本文件由 `libs/dsh-api/scripts/inventory.mjs` 生成，**不要手改**。')
  lines.push('> 生成：`node libs/dsh-api/scripts/inventory.mjs --write`；')
  lines.push('> 校验：`node libs/dsh-api/scripts/inventory.mjs --check`。')
  lines.push(
    '> 校验先比语义投影（忽略行号）：只插了注释/空行导致的行号漂移打印 `line-drift` 提示并放行，' +
      '加 `--strict-lines` 才把行号漂移判红；新增/删除/改名/换文件仍退出 1 并点名。',
  )
  lines.push('> 机器可读版本是同目录 `api-inventory.json`（每条 `kind` / `name` / `file` / `line`）。')
  lines.push('')
  lines.push('## 概览')
  lines.push('')
  lines.push(`- 扫描根：${inventory.roots.map((root) => `\`${root}/\``).join('、')}`)
  lines.push(
    `- 不存在的根（跳过）：${inventory.skippedRoots.length === 0 ? '无' : inventory.skippedRoots.map((root) => `\`${root}/\``).join('、')}`,
  )
  lines.push(
    `- 使用处总数：**${inventory.uses.total}**（${KINDS.map((kind) => `${kind} ${inventory.uses.counts[kind]}`).join(' · ')}）`,
  )
  lines.push(
    `- 去重后名字数：**${inventory.names.total}**（${KINDS.map((kind) => `${kind} ${inventory.names.counts[kind]}`).join(' · ')}；按 kind 分别去重，同名跨 kind 各算一次）`,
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
  lines.push('')
  lines.push(
      '**口径**：上面的数字是「使用处」不是「接口数」。同一个名字出现多次就记多条（如 `agents` 在 ' +
      '`serviceOf` 里出现 5 处、`skills` 出现 3 处）；**一次显式的 `cockpit.page` 页面注册会产生 3 条使用**' +
      '（`slots.inject(\'cockpit.page\')` + `slots.register({ name: \'cockpit.page\', key })` 的 2 条 slot + ' +
      '1 条 page）。ME2 起页面登记在装配包入口按 `module.json` 清单遍历（`packages/dsh-harness/src/client/entry/`，' +
      '没有字面量 key 的注册），所以本仓库的 `page` 计数是 0；页面 key 的真源在各模块 `module.json` 的 `pages`' +
      '（对外契约见 `tools/contract-guard/identifiers.json` 的 `cockpit.page.*`）。要回答「我们依赖多少个 DSH 接口」看「去重后名字数」。',
  )
  lines.push('')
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
    lines.push(`共 ${grouped.size} 个名字、${inventory.uses.counts[kind]} 处使用：`)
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
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'libs', 'dsh-api', 'package.json'), 'utf8'))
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
  lines.push(
    '`@deepseek-ai/dsh-attachment` 是 `dsh-llm` 的 `.d.ts` 间接 import 的包；根 `node_modules` 里 ' +
      'mobile 旧线占着 `0.1.1-rc.2`，所以这里直接钉 `0.3.0-rc.1` 让类型解析落到 0.3 线。',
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
  const uses = KINDS.map((kind) => `${kind} ${inventory.uses.counts[kind]}`).join(', ')
  const names = KINDS.map((kind) => `${kind} ${inventory.names.counts[kind]}`).join(', ')
  const skipped =
    inventory.skippedRoots.length === 0 ? '' : ` skippedRoots=${inventory.skippedRoots.join(',')}`
  return (
    `dsh-api inventory: ${inventory.uses.total} uses / ${inventory.names.total} names ` +
    `(uses: ${uses}; names: ${names}); roots=${inventory.roots.join(',')}${skipped}`
  )
}

function writeOutputs(inventory, jsonText, mdText, root) {
  const { jsonFile, mdFile } = outputFiles(root)
  fs.mkdirSync(path.dirname(jsonFile), { recursive: true })
  fs.writeFileSync(jsonFile, jsonText)
  fs.writeFileSync(mdFile, mdText)
}

// ── 行号 / 语义分离（F3）───────────────────────────────────────────────────────
//
// 语义投影 = 去掉行号后的清单：
//   - JSON：每条 entry 去掉 `line` 字段（`kind`/`name`/`file`/`via` 与计数都保留）；
//   - Markdown：把 `file:line` 里的 `:line` 去掉（行号由 JSON 与生成器同源渲染）。
// 投影一致、原文不一致 = 仅行号漂移（插入注释/空行造成），默认放行并打印一行提示；
// 投影不一致 = 语义漂移（新增/删除/改名/换文件/计数或元数据变化），退出 1 并逐条点名。

const LINE_SUFFIX = /(\.[A-Za-z0-9]+):\d+/g

function semanticProjection(inventory) {
  return {
    ...inventory,
    entries: inventory.entries.map(({ line, ...rest }) => rest),
  }
}

function semanticMarkdown(text) {
  return text.replace(LINE_SUFFIX, '$1')
}

function entryKey(entry) {
  return `${entry.kind}\u0000${entry.name}\u0000${entry.file}`
}

function multisetDiff(source, other) {
  const remaining = new Map()
  for (const entry of other) {
    const key = entryKey(entry)
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }
  const out = []
  for (const entry of source) {
    const key = entryKey(entry)
    const count = remaining.get(key) ?? 0
    if (count > 0) {
      remaining.set(key, count - 1)
      continue
    }
    out.push(entry)
  }
  return out
}

/** 把「语义投影不同」翻译成人能照着改的条目差异（新增/删除/改名/换文件/计数/元数据）。 */
function describeSemanticDiff(disk, generated) {
  const lines = []
  const removed = multisetDiff(disk.entries, generated.entries)
  const added = multisetDiff(generated.entries, disk.entries)
  const addedLeft = [...added]
  const removedLeft = []

  // 同名同文件但名字变了 → 改名；同 kind 同名但文件变了 → 换文件。
  for (const entry of removed) {
    const index = addedLeft.findIndex(
      (candidate) =>
        candidate.kind === entry.kind && candidate.file === entry.file && candidate.name !== entry.name,
    )
    if (index >= 0) {
      const candidate = addedLeft.splice(index, 1)[0]
      lines.push(
        `改名: ${entry.kind} "${entry.name}" → "${candidate.name}"（${entry.file}:${entry.line} → ${candidate.file}:${candidate.line}）`,
      )
    } else {
      removedLeft.push(entry)
    }
  }
  const movedLeft = []
  for (const entry of removedLeft) {
    const index = addedLeft.findIndex(
      (candidate) =>
        candidate.kind === entry.kind && candidate.name === entry.name && candidate.file !== entry.file,
    )
    if (index >= 0) {
      const candidate = addedLeft.splice(index, 1)[0]
      lines.push(
        `换文件: ${entry.kind} "${entry.name}"（${entry.file}:${entry.line} → ${candidate.file}:${candidate.line}）`,
      )
    } else {
      movedLeft.push(entry)
    }
  }
  for (const entry of movedLeft) {
    lines.push(`删除: ${entry.kind} "${entry.name}"（${entry.file}:${entry.line}）`)
  }
  for (const entry of addedLeft) {
    lines.push(`新增: ${entry.kind} "${entry.name}"（${entry.file}:${entry.line}）`)
  }

  const countChanges = []
  if (disk.uses?.total !== generated.uses.total) {
    countChanges.push(`uses ${disk.uses?.total ?? '?'} → ${generated.uses.total}`)
  }
  if (disk.names?.total !== generated.names.total) {
    countChanges.push(`names ${disk.names?.total ?? '?'} → ${generated.names.total}`)
  }
  for (const kind of KINDS) {
    const before = disk.uses?.counts?.[kind]
    const after = generated.uses.counts[kind]
    if (before !== after) countChanges.push(`${kind} uses ${before ?? '?'} → ${after}`)
  }
  if (countChanges.length > 0) lines.push(`计数: ${countChanges.join('、')}`)

  for (const field of ['schemaVersion', 'generator', 'roots', 'skippedRoots', 'excluded']) {
    if (JSON.stringify(disk[field]) !== JSON.stringify(generated[field])) {
      lines.push(`元数据 ${field} 变化: ${JSON.stringify(disk[field])} → ${JSON.stringify(generated[field])}`)
    }
  }

  if (lines.length === 0) {
    lines.push('（差异不在条目/计数/元数据上，可能是键顺序或格式；重跑 --write 即可）')
  }
  const MAX = 24
  if (lines.length > MAX) {
    return `    ${lines.slice(0, MAX).join('\n    ')}\n    …还有 ${lines.length - MAX} 条`
  }
  return `    ${lines.join('\n    ')}`
}

function countLineDrift(diskEntries, generatedEntries) {
  if (!Array.isArray(diskEntries) || diskEntries.length !== generatedEntries.length) return null
  let count = 0
  for (let i = 0; i < generatedEntries.length; i += 1) {
    if (diskEntries[i]?.line !== generatedEntries[i].line) count += 1
  }
  return count
}

function countLineDriftText(diskText, generatedText) {
  const before = diskText.split('\n')
  const after = generatedText.split('\n')
  if (before.length !== after.length) return null
  let count = 0
  for (let i = 0; i < after.length; i += 1) {
    if (before[i] !== after[i]) count += 1
  }
  return count
}

function checkOutputs(inventory, jsonText, mdText, options) {
  const { jsonFile, mdFile } = outputFiles(options.root)
  const relOf = (file) => toPosix(path.relative(options.root, file))
  const problems = []
  let jsonDrift = 0
  let mdDrift = 0
  let jsonSemanticOk = false

  // ── JSON：先比语义投影，再数行号 ──────────────────────────────────────────
  if (!fs.existsSync(jsonFile)) {
    problems.push(`${relOf(jsonFile)}: 文件不存在，先跑 --write`)
  } else {
    const diskJsonText = fs.readFileSync(jsonFile, 'utf8')
    if (diskJsonText === jsonText) {
      jsonSemanticOk = true
    } else {
      let disk = null
      try {
        disk = JSON.parse(diskJsonText)
      } catch (error) {
        problems.push(`${relOf(jsonFile)}: 不是合法 JSON（${error.message}），先跑 --write`)
      }
      if (disk !== null && (!disk || typeof disk !== 'object' || !Array.isArray(disk.entries))) {
        problems.push(`${relOf(jsonFile)}: 结构不对（entries 不是数组），先跑 --write`)
      } else if (disk !== null) {
        if (JSON.stringify(semanticProjection(disk)) === JSON.stringify(semanticProjection(inventory))) {
          jsonSemanticOk = true
          const drift = countLineDrift(disk.entries, inventory.entries)
          if (drift === null) {
            problems.push(`${relOf(jsonFile)}: 条目数对不上但语义投影相同（不应发生），先跑 --write`)
          } else {
            jsonDrift = drift
          }
        } else {
          problems.push(
            `${relOf(jsonFile)}: 语义变化（不是行号漂移）\n` +
              `${describeSemanticDiff(disk, inventory)}\n` +
              '    接口真的增删改了，就重跑 `node libs/dsh-api/scripts/inventory.mjs --write` 并提交清单。',
          )
        }
      }
    }
  }

  // ── Markdown：同样去行号后比较 ─────────────────────────────────────────────
  if (!fs.existsSync(mdFile)) {
    problems.push(`${relOf(mdFile)}: 文件不存在，先跑 --write`)
  } else {
    const diskMdText = fs.readFileSync(mdFile, 'utf8')
    if (diskMdText !== mdText) {
      if (semanticMarkdown(diskMdText) === semanticMarkdown(mdText)) {
        const drift = countLineDriftText(diskMdText, mdText)
        if (drift === null) {
          problems.push(`${relOf(mdFile)}: 行数对不上但语义投影相同（不应发生），先跑 --write`)
        } else {
          mdDrift = drift
        }
      } else if (jsonSemanticOk) {
        const diff = firstDifference(semanticMarkdown(mdText), semanticMarkdown(diskMdText))
        problems.push(
          `${relOf(mdFile)}: 语义不一致（去掉行号后仍不同）` +
            (diff === null
              ? '（内容相同但结尾换行不同）'
              : `，第 ${diff.line} 行\n    - 期望: ${diff.expected}\n    + 实际: ${diff.actual}`) +
            '\n    重跑 `node libs/dsh-api/scripts/inventory.mjs --write`。',
        )
      }
      // JSON 已报语义差异时不再重复报 md：--write 会一起刷新两份产物。
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`inventory:check: ${problem}`)
    console.error('inventory:check FAILED')
    process.exit(1)
  }

  const totalDrift = jsonDrift + mdDrift
  if (totalDrift > 0) {
    const message =
      `inventory:check: line-drift: ${totalDrift} 处` +
      `（api-inventory.json ${jsonDrift} 处、dsh-api.md ${mdDrift} 处），--write 可刷新` +
      '（--strict-lines 可把行号漂移判红）'
    if (options.strictLines) {
      console.error(message)
      console.error('inventory:check FAILED（--strict-lines：行号漂移也算红）')
      process.exit(1)
    }
    console.log(message)
  }
}

const options = parseArgs(process.argv.slice(2))
if (
  !options.json &&
  options.mode === 'check' &&
  (options.roots.length !== DEFAULT_ROOTS.length ||
    options.roots.some((root, index) => root !== DEFAULT_ROOTS[index]))
) {
  fail(
    '--check 只支持默认扫描根（packages,modules,libs）：清单里的 roots / skippedRoots 随清单固化，' +
      '换根重算不是「校验」而是「另一份清单」。看其它根请用 --json；确实要换根请 --write 后单独提交新清单。',
  )
}
let inventory
try {
  inventory = buildInventory(options)
} catch (error) {
  if (error instanceof InventoryError) fail(error.message)
  throw error
}
const jsonText = `${JSON.stringify(inventory, null, 2)}\n`
const mdText = renderMarkdown(inventory, options.root)

if (options.json) {
  process.stdout.write(jsonText)
  process.exit(0)
}

if (options.mode === 'write') {
  writeOutputs(inventory, jsonText, mdText, options.root)
  console.log(`${describe(inventory)}`)
  console.log('inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md')
} else {
  checkOutputs(inventory, jsonText, mdText, options)
  console.log(`${describe(inventory)}`)
  console.log(options.strictLines ? 'inventory:check ok（--strict-lines：行号也锁定）' : 'inventory:check ok')
}
