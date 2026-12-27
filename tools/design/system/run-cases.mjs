#!/usr/bin/env node
/**
 * 阶段 0 三条失败用例的总入口。
 *
 *   node tools/design/system/run-cases.mjs
 *   node tools/design/system/run-cases.mjs --case business-page-direct
 *   node tools/design/system/run-cases.mjs --out /tmp/dsg0-evidence --headed
 *
 * 行为：按顺序用子进程跑 `cases/*.mjs`（每个用例自己的浏览器上下文互不污染），
 * 汇总每个用例的 result.json，把结构化 JSON 打到 stdout，并写 `<out>/summary.json`。
 * 退出码：0 三条全绿；1 至少一条断言失败（当前基线就是 1）；2 有脚本/环境错误。
 *
 * 阶段 1 改完后由 lead 复跑：三条都变绿即为通过；失败清单直接看 summary.json 的
 * `cases[].failedAssertions` 与各用例的 `<out>/<case>/result.json`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_ROOT, REPO_ROOT, buildFingerprint, gitHead } from './lib/browser.mjs'
import { parseCli } from './lib/case.mjs'

const CASE_ORDER = ['business-page-direct', 'leave-design-system-page', 'host-theme-not-applied']
const CASES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cases')

export async function runCases(argv = process.argv.slice(2)) {
  const options = parseCli(argv)
  if (options.help) {
    process.stdout.write(
      `用法：node tools/design/system/run-cases.mjs [选项]

选项：
  --base-url <url>         DSH Web 地址（默认 http://127.0.0.1:3080）
  --cookie-file <file>     Netscape cookies.txt（默认 ~/.local/state/dsh-dev/cookies.txt）
  --out <dir>              证据根目录（默认 docs/plan/design-system/evidence/stage0）
  --case <a,b>             只跑指定用例（${CASE_ORDER.join(', ')}）
  --headed                 有头浏览器
  -h, --help               显示本帮助

退出码：0 全绿；1 有断言失败；2 脚本/环境错误。
`,
    )
    return 0
  }
  const selected = options.cases === null ? CASE_ORDER : CASE_ORDER.filter((name) => options.cases.includes(name))
  const unknown = (options.cases ?? []).filter((name) => !CASE_ORDER.includes(name))
  if (unknown.length > 0) throw new Error(`未知用例：${unknown.join(', ')}（可选：${CASE_ORDER.join(', ')}）`)
  fs.mkdirSync(options.out, { recursive: true })

  const startedAt = new Date()
  const forwarded = ['--base-url', options.baseUrl, '--cookie-file', options.cookieFile, '--out', options.out]
  if (!options.headless) forwarded.push('--headed')

  const cases = []
  for (const name of selected) {
    const script = path.join(CASES_DIR, `${name}.mjs`)
    const child = spawnSync(process.execPath, [script, ...forwarded], { cwd: REPO_ROOT, encoding: 'utf8' })
    const resultFile = path.join(options.out, name, 'result.json')
    let detail = null
    if (fs.existsSync(resultFile)) {
      try {
        detail = JSON.parse(fs.readFileSync(resultFile, 'utf8'))
      } catch {
        detail = null
      }
    }
    cases.push({
      case: name,
      title: detail?.title ?? null,
      passed: detail?.passed ?? false,
      failedAssertions: detail?.failedAssertions ?? [],
      checks: {
        total: detail?.checks?.length ?? 0,
        passed: detail?.checks?.filter((check) => check.severity !== 'evidence' && check.pass).length ?? 0,
        failed: detail?.checks?.filter((check) => check.severity !== 'evidence' && !check.pass).length ?? 0,
        evidence: detail?.checks?.filter((check) => check.severity === 'evidence').length ?? 0,
      },
      screenshots: detail?.screenshots ?? [],
      error: detail?.error ?? (child.status === 2 ? { message: child.stderr?.slice(0, 500) ?? '用例脚本失败' } : null),
      exitCode: child.status,
      resultFile: path.relative(REPO_ROOT, resultFile),
    })
  }

  const anyError = cases.some((entry) => entry.exitCode === 2 || entry.error !== null)
  const anyFailed = cases.some((entry) => !entry.passed)
  const summary = {
    suite: 'stage0',
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    passed: !anyError && !anyFailed,
    total: cases.length,
    passedCount: cases.filter((entry) => entry.passed).length,
    failedCount: cases.filter((entry) => !entry.passed).length,
    cases,
    env: {
      baseUrl: options.baseUrl,
      node: process.version,
      gitHead: gitHead(),
      fingerprint: buildFingerprint(),
    },
  }
  fs.writeFileSync(path.join(options.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  if (anyError) return 2
  return anyFailed ? 1 : 0
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await runCases()
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 2
  }
}
