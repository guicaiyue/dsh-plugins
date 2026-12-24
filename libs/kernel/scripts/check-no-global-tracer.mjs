#!/usr/bin/env node
/**
 * CI 门禁：源码里不许出现「把 tracer / context / propagator 注册成全局」的**调用**。
 *
 * 为什么这条不是洁癖（M0 的 V5 实测）：插件自带的 `@opentelemetry/api` 和 DSH 自带的那份
 * 是**两个模块实例**，但共享同一个全局注册表 `globalThis[Symbol.for('opentelemetry.js.api.1')]`。
 * 只要有一处调用了注册全局的入口，**两份副本都会看到**——DSH 自己那份的全局 provider 就被
 * 换成了插件这份。现在 DSH 的 `otel` 服务不读全局 tracer，所以暂时「没炸」，但那是运气，不是契约。
 *
 * 第一版是「逐行字面匹配」，独立检查（`docs/plan/checks/k5/CHECK.md` 的 F5）指出它有漏有误：
 * 别名 `p.register()`、跨行 `provider\n.register(`、`diag.setLogger(...)`（内部就是
 * `registerGlobal('diag', …)`）、`context.setGlobalContextManager(...)` 都抓不到，
 * 而字符串字面量里出现禁词反而会误报。现在改成 **TypeScript AST 规则**：
 *
 *   1. 调用的名字是这几个之一（裸标识符或属性访问都算）：
 *      `setGlobalTracerProvider` / `registerGlobal` / `setGlobalContextManager` /
 *      `setGlobalPropagator` / `setGlobalInstrumentation`；
 *   2. `diag.setLogger(...)`（接收者是 `diag` / `api.diag` / `otel.diag` 之类）；
 *   3. `.register(...)` 且接收者是 **provider 味** 的对象：名字以 `provider` 结尾（`provider`、
 *      `tracerProvider`、`sdkProvider`、`this.provider`…），或者它在本文件里被赋成
 *      `new …Provider(...)` / 另一个 provider 味的值（`const p = provider; p.register()`）。
 *      注意：仓库里 `.register(` 的合法用法很多（`ctx.webServer.register`、`slots.register`、
 *      `conn.fetch.register`…），所以这里**不能**一刀切禁 `.register(`，只禁 provider 味接收者。
 *   4. 注释与字符串**不报**（AST 只看调用点）；`provider['register']()` 这种方括号写法按属性名同样处理。
 *
 * 它是「调用点形状」的检查，不是语义证明：跨文件的类型别名、`provider[name]()` 这类动态属性
 * 访问抓不到，那些要靠 code review。规则写在这里、坏样例在 `test/fixtures/no-global-tracer/bad/`，
 * 门禁自己的自测在 `test/no-global-tracer.test.ts`。
 *
 * 用法：
 *   node libs/kernel/scripts/check-no-global-tracer.mjs                  # 扫整个仓库
 *   node libs/kernel/scripts/check-no-global-tracer.mjs --root <dir>    # 扫某个目录（自检用）
 *   node libs/kernel/scripts/check-no-global-tracer.mjs --quiet          # 只在失败时输出
 *
 * 退出码：0 = 干净；1 = 命中规则；2 = 用法错误。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/** 名字就是「注册全局」的调用（裸标识符或属性访问的末段都算）。 */
const GLOBAL_CALL_NAMES = new Set([
  'setGlobalTracerProvider',
  'setGlobalContextManager',
  'setGlobalPropagator',
  'setGlobalInstrumentation',
  'registerGlobal',
])

/** 参与扫描的扩展名 → TypeScript 的 ScriptKind。 */
const EXTENSIONS = new Map([
  ['.ts', ts.ScriptKind.TS],
  ['.mts', ts.ScriptKind.TS],
  ['.cts', ts.ScriptKind.TS],
  ['.tsx', ts.ScriptKind.TSX],
  ['.js', ts.ScriptKind.JS],
  ['.mjs', ts.ScriptKind.JS],
  ['.cjs', ts.ScriptKind.JS],
  ['.jsx', ts.ScriptKind.JSX],
])

/** 一律跳过的目录名。 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.nx', '.git', '.open-design', 'android', 'ios'])

/**
 * 豁免路径（相对被扫根目录的前缀）：
 * 门禁脚本自己 + 门禁用例的坏样例（那些文件里必须出现违规写法，否则测不出门禁会不会红）。
 *
 * 另外豁免**构建产物** `packages/dsh-harness/lib/`（K5b）：那是 tsdown 打包出来的
 * `.gitignore` 产物，宿主要用的 `@opentelemetry/sdk-trace` 被内联进 `lib/chunks/esm-*.js`，
 * 里面的 `registerGlobal()` 是**第三方 SDK 的代码**，不是我们的调用点；本门禁要守的是
 * 各包的源码目录（`packages` / `modules` / `libs` 下的 `src`）照扫，不受影响。同一份构建产物
 * 在 `libs/dsh-api/scripts/inventory.mjs` 里也是按「K6 的 tsdown 构建产物，源码照扫」排除的。
 */
const ALLOWED_PREFIXES = [
  'libs/kernel/scripts/check-no-global-tracer.mjs',
  'libs/kernel/test/fixtures/no-global-tracer/',
  'packages/dsh-harness/lib/',
]

/** 粗筛：文件里连这几个词都没有就不必解析（省时间，不影响判定）。 */
const PREFILTER = ['register', 'setGlobal', 'setLogger']

function parseArgs(argv) {
  const options = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), quiet: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--quiet') {
      options.quiet = true
      continue
    }
    if (arg === '--root') {
      const value = argv[index + 1]
      if (value === undefined) return { error: '--root 需要一个目录参数' }
      options.root = path.resolve(value)
      index += 1
      continue
    }
    return { error: `未知参数：${arg}` }
  }
  return { options }
}

function* walk(dir, relativeBase) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    const relative = path.relative(relativeBase, full).split(path.sep).join('/')
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      yield* walk(full, relativeBase)
      continue
    }
    if (!entry.isFile()) continue
    if (!EXTENSIONS.has(path.extname(entry.name))) continue
    if (ALLOWED_PREFIXES.some((prefix) => relative.startsWith(prefix))) continue
    yield { full, relative }
  }
}

/** 取表达式末尾的名字：`a.b.c` → `c`；`x['register']` → `register`；其余 `undefined`。 */
function terminalName(expression) {
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text
  if (ts.isElementAccessExpression(expression)) {
    const argument = expression.argumentExpression
    if (argument !== undefined && ts.isStringLiteralLike(argument)) return argument.text
  }
  if (ts.isParenthesizedExpression(expression) || ts.isNonNullExpression(expression) || ts.isAsExpression(expression)) {
    return terminalName(expression.expression)
  }
  return undefined
}

/** 接收者的文本（去空白），用于「provider 味」判断与报告。 */
function receiverText(expression, sourceFile) {
  return expression.getText(sourceFile).replace(/\s+/gu, '')
}

/** 名字像 provider：`provider` / `tracerProvider` / `sdkProvider` / `this.provider` / `api.traceProvider`。 */
function looksLikeProvider(text) {
  const segments = text.replace(/[?!]/gu, '').split('.')
  const last = segments[segments.length - 1] ?? ''
  return /provider$/iu.test(last)
}

/** 剥掉 `as` / 括号 / `!` / `satisfies`，拿到真正的初始化表达式文本（去空白）。 */
function unwrapText(node, sourceFile) {
  let current = node
  for (let guard = 0; guard < 10; guard += 1) {
    if (
      ts.isAsExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression
      continue
    }
    break
  }
  return current.getText(sourceFile).replace(/\s+/gu, '').replace(/[?!]/gu, '')
}

/**
 * 收集本文件里的「provider 别名」：`const p = new TracerProvider(...)`、
 * `let q = provider`、`const r = p`（迭代到不动点，最多 3 轮）。
 */
function collectProviderAliases(sourceFile) {
  const aliases = new Set()
  const assignments = []
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      assignments.push({ name: node.name.text, init: node.initializer })
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      assignments.push({ name: node.left.text, init: node.right })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  for (let round = 0; round < 3; round += 1) {
    let changed = false
    for (const { name, init } of assignments) {
      if (aliases.has(name)) continue
      if (ts.isNewExpression(init) && /provider$/iu.test(terminalName(init.expression) ?? '')) {
        aliases.add(name)
        changed = true
        continue
      }
      const text = unwrapText(init, sourceFile)
      if (looksLikeProvider(text) || aliases.has(text)) {
        aliases.add(name)
        changed = true
      }
    }
    if (!changed) break
  }
  return aliases
}

function describeCall(callee, sourceFile) {
  return callee.getText(sourceFile).replace(/\s+/gu, ' ').slice(0, 120)
}

/** 在一个源文件里找违规调用点。 */
function findViolations(sourceFile, relative) {
  const hits = []
  const aliases = collectProviderAliases(sourceFile)
  const report = (node, reason, text) => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    hits.push({ file: relative, line: line + 1, column: character + 1, reason, text })
  }

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = terminalName(callee)
      if (name !== undefined && GLOBAL_CALL_NAMES.has(name)) {
        report(node, `${name}()：注册全局（两份 @opentelemetry/api 副本共享同一个全局注册表）`, describeCall(callee, sourceFile))
      } else if (name === 'setLogger' && ts.isPropertyAccessExpression(callee)) {
        const receiver = receiverText(callee.expression, sourceFile)
        if (/(?:^|\.)diag$/u.test(receiver)) {
          report(
            node,
            'diag.setLogger()：它内部就是 registerGlobal(\'diag\', …)，同样会写全局注册表',
            describeCall(callee, sourceFile),
          )
        }
      } else if (name === 'register' && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) {
        const receiver = receiverText(callee.expression, sourceFile).replace(/[?!]/gu, '')
        if (looksLikeProvider(receiver) || aliases.has(receiver)) {
          report(node, 'provider.register()：等价于注册全局（别名 / 跨行写法同样算）', describeCall(callee, sourceFile))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return hits
}

function main(argv) {
  const parsed = parseArgs(argv)
  if (parsed.error !== undefined) {
    process.stderr.write(`check-no-global-tracer: ${parsed.error}\n`)
    return 2
  }
  const { root, quiet } = parsed.options
  let rootStat
  try {
    rootStat = statSync(root)
  } catch {
    process.stderr.write(`check-no-global-tracer: 被扫目录不存在：${root}\n`)
    return 2
  }
  if (!rootStat.isDirectory()) {
    process.stderr.write(`check-no-global-tracer: 被扫路径不是目录：${root}\n`)
    return 2
  }

  const hits = []
  let scanned = 0
  let parsedCount = 0
  for (const file of walk(root, root)) {
    scanned += 1
    let text
    try {
      text = readFileSync(file.full, 'utf8')
    } catch {
      continue
    }
    if (!PREFILTER.some((needle) => text.includes(needle))) continue
    parsedCount += 1
    const kind = EXTENSIONS.get(path.extname(file.full)) ?? ts.ScriptKind.TS
    let sourceFile
    try {
      sourceFile = ts.createSourceFile(file.full, text, ts.ScriptTarget.Latest, true, kind)
    } catch (error) {
      process.stderr.write(`check-no-global-tracer: 解析失败 ${file.relative}：${String(error.message ?? error)}\n`)
      return 2
    }
    hits.push(...findViolations(sourceFile, file.relative))
  }

  if (hits.length === 0) {
    if (!quiet) {
      process.stdout.write(
        `check-no-global-tracer: OK（扫了 ${String(scanned)} 个源文件，解析 ${String(parsedCount)} 个；0 处「注册全局」的调用）\n`,
      )
    }
    return 0
  }
  process.stderr.write(`check-no-global-tracer: 失败——发现 ${String(hits.length)} 处「注册全局」的调用\n`)
  process.stderr.write('（V5 实测：两份 @opentelemetry/api 副本共享同一个全局注册表，注册一次两边都看得见）\n')
  for (const hit of hits) {
    process.stderr.write(`  ${hit.file}:${String(hit.line)}:${String(hit.column)}  ${hit.text}\n    ${hit.reason}\n`)
  }
  return 1
}

process.exitCode = main(process.argv.slice(2))
