#!/usr/bin/env node
// tools/baseline —— 真跑录制现役 verify 基线。
//
// 行为约定（verification-gates）：
//   1. 不清全局缓存（不再跑 `nx reset`），只跑
//      `pnpm -s nx run-many -t verify -p <PACKAGES> --outputStyle=static --skip-nx-cache`。
//   2. 复用 tools/agent/lib/summary.mjs 的 `parseVerifyOutput` 解析计数，不写死期望测试数；
//      「只许长不许退」的 floor 取自现有 `verify-baseline.json` 的 `expectedPerPackage` / `expectedBaseline`。
//   3. 默认只报告（stdout/stderr），不写 `verify-baseline.json`、也不写 `verify-run.log`。
//   4. 显式 `--write` 时先完整校验（成功、无 fail/skip/todo/cancel、无空测试、无缺包、
//      无缓存回放、不低于旧 floor），全部通过后才原子写入 `verify-baseline.json`。
//      未实现 `--allow-drop`：降 floor 一律拒绝，需人工审核后手工调整。
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseVerifyOutput } from '../agent/lib/summary.mjs'

const defaultRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const PACKAGES = [
  'kernel',
  'dsh-harness',
  'ui',
  'ui-react',
  'dsh-api',
  'mod-shell',
  'mod-context-domains',
  'mod-archify',
  'mod-distribution',
  'mod-memory',
  'mod-credentials',
]

export function buildVerifyArgs(packageNames = PACKAGES) {
  return [
    '-s',
    'nx',
    'run-many',
    '-t',
    'verify',
    '-p',
    packageNames.join(','),
    '--outputStyle=static',
    '--skip-nx-cache',
  ]
}

export function buildVerifyCommand(packageNames = PACKAGES) {
  return `pnpm ${buildVerifyArgs(packageNames).join(' ')}`
}

function defaultRunner(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 256 * 1024 * 1024,
  })
  if (result.error) {
    return { status: -1, stdout: result.stdout ?? '', stderr: `${result.stderr ?? ''}\n${result.error.message}` }
  }
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function oldFloorsOf(oldBaseline) {
  const explicit = oldBaseline?.expectedPerPackage ?? {}
  if (Object.keys(explicit).length > 0) return { ...explicit }
  const fromPackages = {}
  for (const pkg of Array.isArray(oldBaseline?.packages) ? oldBaseline.packages : []) {
    if (pkg && typeof pkg.name === 'string' && typeof pkg.tests === 'number') fromPackages[pkg.name] = pkg.tests
  }
  return fromPackages
}

/**
 * 旧基线 fail-closed 检查：本仓应始终有带正整数 floors 的有效 verify-baseline.json。
 * 缺失 / 坏 JSON / 非对象 / 空 floors / 非正整数 floors 一律拒绝（不当作「首次录制」放行）。
 * @returns {string | null} 无效原因；有效返回 null
 */
export function oldBaselineError(oldBaseline) {
  if (!oldBaseline || typeof oldBaseline !== 'object' || Array.isArray(oldBaseline)) {
    return '旧基线缺失、JSON 无效或不是对象（fail closed，不当作首次录制；新 fixture 需显式放入有效基线）'
  }
  const entries = Object.entries(oldFloorsOf(oldBaseline))
  if (entries.length === 0 || !entries.every(([, value]) => Number.isInteger(value) && value > 0)) {
    return '旧基线无有效正整数 floors（expectedPerPackage / packages 为空或含非正整数项，fail closed）'
  }
  return null
}

function emptyCounts() {
  return { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0, summaries: 0, tasks: [] }
}

/**
 * 纯校验 + 汇总（纯函数，本身不写文件）。校验项与 `--write` 落盘门槛完全一致。
 */
export function evaluateRecording({ parsed, verifyExitCode, packageNames = PACKAGES, oldBaseline = null }) {
  const problems = []
  const baselineProblem = oldBaselineError(oldBaseline)
  if (baselineProblem) problems.push(baselineProblem)
  const detailed = packageNames.map((name) => ({ name, ...(parsed.projects[name] ?? emptyCounts()) }))
  const packages = detailed.map((pkg) => ({
    name: pkg.name,
    tests: pkg.tests,
    passed: pkg.passed,
    failed: pkg.failed,
    skipped: pkg.skipped,
  }))
  const totals = packages.reduce(
    (acc, pkg) => ({
      tests: acc.tests + pkg.tests,
      passed: acc.passed + pkg.passed,
      failed: acc.failed + pkg.failed,
      skipped: acc.skipped + pkg.skipped,
    }),
    { tests: 0, passed: 0, failed: 0, skipped: 0 },
  )
  const expectedPerPackage = Object.fromEntries(packages.map((pkg) => [pkg.name, pkg.tests]))

  // 1. 真跑成功（退出码 0 + Nx 成功标记 + 无 Failed tasks）
  if (verifyExitCode !== 0) problems.push(`verify 退出码 ${verifyExitCode}（要求 0）`)
  if (!parsed.success) problems.push('verify 输出缺少 NX Successfully ran target verify 成功标记')
  if (parsed.failedTasks.length > 0) problems.push(`存在失败任务：${parsed.failedTasks.join(', ')}`)

  // 2. 无缓存回放 / 缓存命中（必须 --skip-nx-cache 真跑）
  if (parsed.cacheReplay) {
    problems.push('verify 输出出现 Nx 缓存回放（existing outputs match the cache）')
  }
  if (parsed.cache && parsed.cache.hit > 0) {
    problems.push(`verify 缓存命中 ${parsed.cache.hit}/${parsed.cache.total}，应为 0`)
  }

  // 3. 无 fail / skip / todo / cancelled —— 连依赖执行带出来的其他包也一起查（不被录制集合过滤）
  for (const [name, counts] of Object.entries(parsed.projects)) {
    if (counts.failed > 0) problems.push(`${name}: ${counts.failed} 个测试失败（tests=${counts.tests}）`)
    if (counts.skipped > 0) problems.push(`${name}: ${counts.skipped} 个测试被 skip（tests=${counts.tests}）`)
    if (counts.todo > 0) problems.push(`${name}: ${counts.todo} 个测试是 todo（tests=${counts.tests}）`)
    if (counts.cancelled > 0) problems.push(`${name}: ${counts.cancelled} 个测试被取消（tests=${counts.tests}）`)
  }

  // 4. 无缺包、无空测试（录制集合内每个包都要真跑出 >0 的汇总）
  for (const pkg of detailed) {
    if (!Object.prototype.hasOwnProperty.call(parsed.projects, pkg.name)) {
      problems.push(`缺包：${pkg.name} 未出现在 verify 输出中`)
    } else if (pkg.summaries === 0 || pkg.tests <= 0) {
      problems.push(`${pkg.name}: 未解析到有效测试计数（tests=${pkg.tests}，汇总块=${pkg.summaries}，疑似未跑测试）`)
    }
  }

  // 5. 不低于旧 floor（逐包 + 合计）；旧基线登记包也不许靠移出录制集合消失
  const oldFloors = oldFloorsOf(oldBaseline)
  for (const [name, floor] of Object.entries(oldFloors)) {
    if (!Number.isInteger(floor) || floor <= 0) continue
    if (!Object.prototype.hasOwnProperty.call(expectedPerPackage, name)) {
      problems.push(`旧基线登记包 ${name}（floor ${floor}）不在本次录制结果中`)
      continue
    }
    if (expectedPerPackage[name] < floor) {
      problems.push(
        `低于旧 floor：${name} 实测 ${expectedPerPackage[name]} < 旧基线 ${floor}（不自动降基线，需人工审核）`,
      )
    }
  }
  const oldTotal = oldBaseline?.expectedBaseline?.tests ?? oldBaseline?.totals?.tests
  if (typeof oldTotal === 'number' && totals.tests < oldTotal) {
    problems.push(`低于旧合计 floor：实测 ${totals.tests} < 旧基线合计 ${oldTotal}`)
  }

  return {
    problems,
    packages,
    totals,
    expectedPerPackage,
    expectedBaseline: { ...totals },
  }
}

function writeJsonAtomic(filePath, value) {
  const dir = path.dirname(filePath)
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`)
  try {
    writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    renameSync(tmpPath, filePath)
  } catch (error) {
    rmSync(tmpPath, { force: true })
    throw error
  }
}

/**
 * 录制一次基线（默认只报告、不写基线 JSON / 录制日志；`write: true` 且校验全过才原子写）。
 * 所有路径与 runner 均可注入，测试用临时目录 + 假 runner，不碰仓库真基线、不真跑 nx。
 */
export function recordBaseline(options = {}) {
  const rootDir = options.rootDir ?? defaultRootDir
  const write = Boolean(options.write)
  const packageNames = options.packageNames ?? PACKAGES
  const runner = options.runner ?? defaultRunner
  const now = options.now ?? (() => new Date())
  const baselinePath = options.baselinePath ?? path.join(rootDir, 'tools', 'baseline', 'verify-baseline.json')
  const jsonPath = options.jsonPath ?? baselinePath
  const logPath = options.logPath ?? path.join(rootDir, 'tools', 'baseline', 'verify-run.log')
  const commandText = buildVerifyCommand(packageNames)

  const abortBeforeRun = (problems) => {
    return {
      ok: false,
      write,
      wrote: false,
      problems,
      packages: [],
      totals: { tests: 0, passed: 0, failed: 0, skipped: 0 },
      baseline: null,
      verifyExitCode: null,
      command: commandText,
      jsonPath,
      logPath,
      logText: '',
    }
  }

  if (options.allowDrop) {
    return abortBeforeRun(['不支持 --allow-drop：降 floor 须人工审核后手工调整基线，recorder 拒绝自动降基线'])
  }

  const oldBaseline = readJsonFile(baselinePath)
  const baselineProblem = oldBaselineError(oldBaseline)
  if (baselineProblem) {
    return abortBeforeRun([baselineProblem])
  }

  const args = buildVerifyArgs(packageNames)
  const verify = runner('pnpm', args, rootDir)
  const rawOutput = `${verify.stdout ?? ''}\n${verify.stderr ?? ''}`
  const logText = [
    `# 录制于 ${now().toISOString()}`,
    `# 工作树 ${rootDir}`,
    `# 命令 $ ${commandText}`,
    `# 退出码 ${verify.status}`,
    '',
    verify.stdout ?? '',
    verify.stderr ?? '',
  ].join('\n')

  const parsed = parseVerifyOutput(rawOutput)
  const evaluation = evaluateRecording({
    parsed,
    verifyExitCode: verify.status,
    packageNames,
    oldBaseline,
  })

  const baseline = {
    recordedAt: now().toISOString(),
    worktree: rootDir,
    node: process.version,
    commands: { verify: commandText },
    verifyExitCode: verify.status,
    logFile: 'tools/baseline/verify-run.log',
    packages: evaluation.packages,
    totals: evaluation.totals,
    expectedBaseline: evaluation.expectedBaseline,
    expectedPerPackage: evaluation.expectedPerPackage,
    matchesBaseline: evaluation.problems.length === 0,
    mismatches: [...evaluation.problems],
  }

  let wrote = false
  if (write && evaluation.problems.length === 0) {
    mkdirSync(path.dirname(jsonPath), { recursive: true })
    mkdirSync(path.dirname(logPath), { recursive: true })
    writeFileSync(logPath, logText, 'utf8')
    writeJsonAtomic(jsonPath, baseline)
    wrote = true
  }

  return {
    ok: evaluation.problems.length === 0,
    write,
    wrote,
    problems: evaluation.problems,
    packages: evaluation.packages,
    totals: evaluation.totals,
    baseline,
    verifyExitCode: verify.status,
    command: commandText,
    jsonPath,
    logPath,
    logText,
  }
}

export function formatReport(result) {
  const lines = [`$ ${result.command}`]
  for (const pkg of result.packages) {
    lines.push(
      `  ${pkg.name.padEnd(22)} tests=${pkg.tests} passed=${pkg.passed} failed=${pkg.failed} skipped=${pkg.skipped}`,
    )
  }
  lines.push(
    `  总计: tests=${result.totals.tests} passed=${result.totals.passed} failed=${result.totals.failed} skipped=${result.totals.skipped}`,
  )
  if (result.problems.length > 0) {
    lines.push('校验未通过：')
    for (const item of result.problems) lines.push(`  - ${item}`)
  } else {
    lines.push('校验通过（所有录制包测试数均 ≥ 旧基线 floor）。')
  }
  if (!result.write) {
    lines.push('默认仅报告：未写入基线 JSON 与录制日志（Nx verify 任务自身仍可能写 dist 等构建产物）。确认要落盘基线请加 --write。')
  } else {
    lines.push(result.wrote ? `已原子写入 ${result.jsonPath}` : '未写入基线 JSON（校验未通过）。')
  }
  return lines.join('\n')
}

export function main(argv = process.argv.slice(2), deps = {}) {
  const unknown = argv.filter((arg) => arg !== '--write' && arg !== '--allow-drop')
  const allowDrop = argv.includes('--allow-drop')
  if (unknown.length > 0 || allowDrop) {
    const msg = allowDrop
      ? '不支持 --allow-drop：降 floor 须人工审核后手工调整基线。'
      : `未知参数：${unknown.join(', ')}（只支持 --write）`
    console.error(msg)
    return 1
  }
  const write = argv.includes('--write')
  const result = recordBaseline({ ...deps, write })
  console.log(formatReport(result))
  if (result.problems.length > 0) {
    for (const problem of result.problems) console.error(`  - ${problem}`)
  }
  return result.ok ? 0 : 1
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  process.exitCode = main()
}
