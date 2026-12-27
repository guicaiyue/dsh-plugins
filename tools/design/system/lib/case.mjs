/**
 * 失败用例的通用外壳：起会话 → 跑用例 → 收集断言/证据/截图 → 写 result.json + stdout JSON。
 *
 * 输出契约（lead 与主题代理复跑时看这个）：
 *   {
 *     case, title, scheme, passed,
 *     failedAssertions: [id…],
 *     checks: [{ id, description, expected, actual, kind, severity, pass, note? }],
 *     evidence: {…}, screenshots: [repo 相对路径…], consoleErrors, error,
 *     env: { baseUrl, node, gitHead, fingerprint: { 文件: { bytes, mtime, sha256 } } }
 *   }
 * `severity: 'evidence'` 的检查只记录、不影响 passed（例如「当前样式节点有哪些」）；
 * 其余都是硬断言。退出码：0 全过；1 有断言失败；2 脚本/环境错误（页面没打开等）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_BASE_URL,
  DEFAULT_COOKIE_FILE,
  EVIDENCE_ROOT,
  REPO_ROOT,
  buildFingerprint,
  gitHead,
  valuesEqual,
  withSession,
} from './browser.mjs'

export function parseCli(argv) {
  const options = {
    baseUrl: DEFAULT_BASE_URL,
    cookieFile: DEFAULT_COOKIE_FILE,
    out: EVIDENCE_ROOT,
    headless: true,
    help: false,
    cases: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--headed') options.headless = false
    else if (arg === '--base-url') options.baseUrl = argv[++i]
    else if (arg === '--cookie-file') options.cookieFile = argv[++i]
    else if (arg === '--out') options.out = path.resolve(argv[++i])
    else if (arg === '--case') options.cases = String(argv[++i] ?? '').split(',').map((name) => name.trim()).filter(Boolean)
    else throw new Error(`未知参数：${arg}（--help 看用法）`)
  }
  return options
}

export const USAGE = `用法：node tools/design/system/<脚本>.mjs [选项]

选项：
  --base-url <url>         DSH Web 地址（默认 ${DEFAULT_BASE_URL}）
  --cookie-file <file>     Netscape cookies.txt（默认 ${DEFAULT_COOKIE_FILE}）
  --out <dir>              证据输出根目录（默认 docs/plan/design-system/evidence/stage0）
  --case <a,b>             只跑指定用例（run-cases.mjs 用；逗号分隔）
  --headed                 有头浏览器（调试用）
  -h, --help               显示本帮助

结果：每个用例把 result.json 与截图写到 <out>/<case>/，结构化 JSON 打到 stdout。
退出码：0 断言全过；1 有断言失败；2 脚本/环境错误。
`

export function isMainCase(moduleUrl) {
  if (process.argv[1] === undefined) return false
  return path.resolve(process.argv[1]) === fileURLToPath(moduleUrl)
}

function displayPath(file) {
  const resolved = path.resolve(file)
  if (resolved === REPO_ROOT || resolved.startsWith(`${REPO_ROOT}${path.sep}`)) {
    return path.relative(REPO_ROOT, resolved)
  }
  return resolved
}

/**
 * 跑一个用例模块。`meta = { name, title, scheme, run(ctx) }`。
 * ctx 额外提供：caseDir、check/expect（断言）、evidence（证据）、shot（截图）。
 */
export async function runCaseModule(meta, argv = process.argv.slice(2)) {
  const options = parseCli(argv)
  if (options.help) {
    process.stdout.write(USAGE)
    return 0
  }
  const caseDir = path.join(options.out, meta.name)
  fs.mkdirSync(caseDir, { recursive: true })
  const checks = []
  const evidence = {}
  const screenshots = []
  const startedAt = new Date()
  let error = null
  let consoleErrors = []

  const ctx = {
    options,
    caseDir,
    evidence,
    screenshots,
    /**
     * 记录一条断言。
     * @param {string} id 稳定 id（失败清单里出现）
     * @param {string} description 人话说明
     * @param {{ expected: unknown, actual: unknown, kind?: 'color'|'length'|'string', severity?: 'assert'|'evidence', pass?: boolean, note?: string }} spec
     */
    expect(id, description, spec) {
      const kind = spec.kind ?? 'string'
      const pass = spec.pass !== undefined ? spec.pass : valuesEqual(kind, spec.expected, spec.actual)
      const check = {
        id,
        description,
        expected: spec.expected,
        actual: spec.actual,
        kind,
        severity: spec.severity ?? 'assert',
        pass: Boolean(pass),
        ...(spec.note === undefined ? {} : { note: spec.note }),
      }
      checks.push(check)
      return check
    },
    /** 只记录、不判定（现状记录、DOM 证据）；`evidence[id] = value`。 */
    record(id, value) {
      evidence[id] = value
      return value
    },
    /** 截图到 <caseDir>/<name>.png，返回 repo 相对路径。 */
    async shot(name, page = ctx.page) {
      const file = path.join(caseDir, name.endsWith('.png') ? name : `${name}.png`)
      await page.screenshot({ path: file })
      const shown = displayPath(file)
      screenshots.push(shown)
      return shown
    },
    /** 元素级截图（例如只拍业务页内容块，避免整屏缩略图看不清样式缺失）。 */
    async shotLocator(name, locator) {
      const file = path.join(caseDir, name.endsWith('.png') ? name : `${name}.png`)
      await locator.screenshot({ path: file })
      const shown = displayPath(file)
      screenshots.push(shown)
      return shown
    },
  }

  try {
    await withSession(options, async (session) => {
      Object.assign(ctx, session)
      await meta.run(ctx)
      consoleErrors = session.consoleErrors
    })
  } catch (cause) {
    error = cause instanceof Error ? { message: cause.message, stack: cause.stack } : { message: String(cause) }
  }

  const failed = checks.filter((check) => check.severity !== 'evidence' && !check.pass)
  const passed = error === null && failed.length === 0
  const result = {
    case: meta.name,
    title: meta.title,
    scheme: meta.scheme ?? [],
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    passed,
    failedAssertions: failed.map((check) => check.id),
    checks,
    evidence,
    screenshots,
    consoleErrors,
    error,
    env: {
      baseUrl: options.baseUrl,
      node: process.version,
      gitHead: gitHead(),
      fingerprint: buildFingerprint(),
    },
  }
  fs.writeFileSync(path.join(caseDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (error !== null) return 2
  return passed ? 0 : 1
}
