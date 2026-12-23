#!/usr/bin/env node
/**
 * CI 门禁：源码里不许出现「把我们的 tracer 注册成全局」的写法。
 *
 * 为什么这条不是洁癖（M0 的 V5 实测）：插件自带的 `@opentelemetry/api` 和 DSH 自带的那份
 * 是**两个模块实例**，但共享同一个全局注册表 `globalThis[Symbol.for('opentelemetry.js.api.1')]`。
 * 只要有一处调用 `trace.setGlobalTracerProvider(...)` / `provider.register()` /
 * `registerGlobal(...)`，**两份副本都会看到**——DSH 自己那份的全局 provider 就被换成了
 * 插件这份。现在 DSH 的 `otel` 服务不读全局 tracer，所以暂时「没炸」，但那是运气，不是契约。
 *
 * 用法：
 *   node libs/kernel/scripts/check-no-global-tracer.mjs                  # 扫整个仓库
 *   node libs/kernel/scripts/check-no-global-tracer.mjs --root <dir>    # 扫某个目录（自检用）
 *   node libs/kernel/scripts/check-no-global-tracer.mjs --quiet          # 只在失败时输出
 *
 * 退出码：0 = 干净；1 = 命中禁词；2 = 用法错误。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 三个禁词。**故意用拼接构造**：这个脚本自己会被自己的扫描覆盖，
 * 写死字面量会把自己扫成违规（自指），也不利于用 grep 找别的东西。
 */
const FORBIDDEN = [
  { needle: ['setGlobal', 'Tracer', 'Provider'].join(''), hint: '注册全局 tracer provider（会让 DSH 自带那份也看见）' },
  { needle: ['provider', '.', 'register', '('].join(''), hint: 'SDK 的 provider.register() 等价于注册全局' },
  { needle: ['register', 'Global', '('].join(''), hint: 'OTel 内部 registerGlobal() 会写全局注册表' },
]

/** 参与扫描的扩展名。 */
const EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx'])
/** 一律跳过的目录名。 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.nx', '.git', '.open-design', 'android', 'ios'])
/**
 * 豁免路径（相对被扫根目录的前缀）。
 * 只有「门禁用例的坏样例」需要豁免：那些文件里**必须**出现禁词，否则测不出门禁会不会红。
 */
const ALLOWED_PREFIXES = [
  // 门禁脚本自己：它必须写出这三个禁词（拼起来的），也不能靠注释解释为什么禁。
  'libs/kernel/scripts/check-no-global-tracer.mjs',
  // 门禁用例的坏样例：那些文件里必须出现禁词，否则测不出门禁会不会红。
  'libs/kernel/test/fixtures/no-global-tracer/',
]

/**
 * 注释行不算违规：这条门禁管的是**代码**里有没有注册全局。
 * （内核的 `tracing.ts` 头注释里写了「不许调 xxx」是在讲规矩，不是在调它。）
 */
function isCommentLine(line) {
  const trimmed = line.trim()
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('#')
}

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

function main(argv) {
  const parsed = parseArgs(argv)
  if (parsed.error !== undefined) {
    process.stderr.write(`check-no-global-tracer: ${parsed.error}\n`)
    return 2
  }
  const { root, quiet } = parsed.options
  let stat
  try {
    stat = statSync(root)
  } catch {
    process.stderr.write(`check-no-global-tracer: 被扫目录不存在：${root}\n`)
    return 2
  }
  if (!stat.isDirectory()) {
    process.stderr.write(`check-no-global-tracer: 被扫路径不是目录：${root}\n`)
    return 2
  }

  const hits = []
  let scanned = 0
  for (const file of walk(root, root)) {
    scanned += 1
    let text
    try {
      text = readFileSync(file.full, 'utf8')
    } catch {
      continue
    }
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      if (isCommentLine(line)) continue
      for (const { needle, hint } of FORBIDDEN) {
        if (!line.includes(needle)) continue
        hits.push({ file: file.relative, line: index + 1, needle, hint, text: line.trim().slice(0, 160) })
      }
    }
  }

  if (hits.length === 0) {
    if (!quiet) {
      process.stdout.write(`check-no-global-tracer: OK（扫了 ${String(scanned)} 个源文件，0 处禁词：不注册全局 tracer）\n`)
    }
    return 0
  }
  process.stderr.write(`check-no-global-tracer: 失败——发现 ${String(hits.length)} 处「注册全局 tracer」的写法\n`)
  process.stderr.write('（V5 实测：两份 @opentelemetry/api 副本共享同一个全局注册表，注册一次两边都看得见）\n')
  for (const hit of hits) {
    process.stderr.write(`  ${hit.file}:${String(hit.line)}  ${hit.needle}\n    ${hit.hint}\n    ${hit.text}\n`)
  }
  return 1
}

process.exitCode = main(process.argv.slice(2))
