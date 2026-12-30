// agent:verify —— 一条命令跑完所有门禁，并把结果写成同一种 JSON 加可读摘要。
//
// 门禁（顺序 = 由便宜到贵，先挂就早挂）：
//   1. agent:selftest            —— 本工具的汇总解析器自测（node --test）
//   2. design:inventory           —— 设计生成物正文检查（全仓扫描，不经 Nx 缓存）
//   3. workspace-tools:boundaries —— 模块边界 + workspace: 协议
//   4. workspace-tools:dsh-compat —— 插件引擎版本与已移除 API
//   5. workspace-tools:selftest   —— M1 工具链自检（tsc / eslint / ast-grep / playwright / ts-morph）
//   6. workspace-tools:pages      —— 静态页面接线：modules/*/module.json ↔ K13 page-catalog / baseline
//   7. workspace-tools:tracer     —— 全仓「不许注册全局 tracer」扫描（F3 从 kernel:verify 拆出）
//   8. contract-guard:verify      —— 对外标识契约
//   9. design:lint                —— 设计系统 lint（nx run-many -t lint:design）
//  10. design:baseline            —— 设计基线 `baseline --check`（0 变化）
//  11. design:tokens              —— 设计 token 审计（`tokens audit`）
//  12. nx-verify                  —— `nx run-many -t verify`，真解析每包测试计数并与基线比
//
// 基线规矩（写进 README）：实际 < 基线期望 → 失败；实际 > 期望 → 通过并提示「基线可更新」。
import { spawnSync } from 'node:child_process'
import { ROOT } from './repo.mjs'
import { loadVerifyBaseline } from './projects.mjs'
import { parseVerifyOutput, compareWithBaseline } from './summary.mjs'
import { addError, createResult, finalize, item } from './result.mjs'

const GATE_TIMEOUT_MS = 30 * 60 * 1000
const SELFTEST_ARGS = ['--test', 'tools/agent/test', 'tools/baseline/test', 'tools/verification/test']

function run(command, args, options = {}) {
  const startedAt = Date.now()
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: options.timeout ?? GATE_TIMEOUT_MS,
    env: process.env,
  })
  return {
    status: result.error ? -1 : (result.status ?? -1),
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ?? null,
    durationMs: Date.now() - startedAt,
  }
}

function tail(text, maxLines = 25) {
  const lines = String(text ?? '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .trimEnd()
    .split(/\r?\n/)
  return lines.slice(Math.max(0, lines.length - maxLines)).join('\n')
}

/**
 * 解析 `nx show projects … --json` 的 stdout。
 *
 * 两种形态都要认（G3 复核：Codex 环境下 Nx 输出单行 JSON 数组，旧实现按行拆，把九个包
 * 全判成「没有 verify target」）：
 *   1. JSON 字符串数组（`--json` 的正规输出；单行或排版过的都行）；
 *   2. 逐行项目名（`--json` 被忽略 / 老版本 Nx 的兜底）。
 * 两种都认不出来（坏 JSON、JSON 不是字符串数组、空输出、JSON 前混了别的内容）返回 null：
 * 调用方按红灯处理，**不**静默当成空集（空集会让「测试数只许长」的门禁空转）。
 */
export function parseProjectList(stdout) {
  const text = String(stdout ?? '').trim()
  if (text === '') return null
  if (text.startsWith('[') || text.startsWith('{')) {
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      return null
    }
    if (!Array.isArray(parsed) || parsed.some((name) => typeof name !== 'string')) return null
    return parsed.map((name) => name.trim()).filter((name) => name.length > 0)
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('>'))
  // 逐行形态里出现 JSON 片段 = 输出是坏的 / 混了别的 JSON，不能当项目名用。
  if (lines.length === 0 || lines.some((line) => line.startsWith('[') || line.startsWith('{'))) return null
  return lines
}

/** Nx 里所有带 verify 目标的项目；查询失败返回 null（调用方自己决定怎么红，不要静默当成空集） */
export function projectsWithVerifyTarget() {
  const result = run('pnpm', ['-s', 'nx', 'show', 'projects', '--with-target', 'verify', '--json'], {
    timeout: 180_000,
  })
  if (result.status !== 0) return null
  return parseProjectList(result.stdout)
}

export function affectedProjects(base, head) {
  const args = ['-s', 'nx', 'show', 'projects', '--affected', '--json']
  if (base) args.push(`--base=${base}`)
  if (head) args.push(`--head=${head}`)
  const result = run('pnpm', args, { timeout: 180_000 })
  if (result.status !== 0) return null
  return parseProjectList(result.stdout)
}

function runGate(result, gate) {
  const startedAt = Date.now()
  const command = gate.command ?? 'pnpm'
  const args = gate.args ?? ['-s', 'nx', 'run', gate.target]
  const runResult = run(command, args, { cwd: gate.cwd ?? ROOT })
  const durationMs = Date.now() - startedAt
  const ok = runResult.status === 0
  item(result, 'gate', gate.name, {
    status: ok ? 'ok' : 'fail',
    detail: `${ok ? 'exit=0' : `exit=${runResult.status}`} · ${(durationMs / 1000).toFixed(1)}s${gate.detailSuffix ? ` · ${gate.detailSuffix}` : ''}`,
    data: {
      command: [command, ...args].join(' '),
      exitCode: runResult.status,
      durationMs,
      outputTail: ok ? null : tail(`${runResult.stdout}\n${runResult.stderr}`),
    },
  })
  if (!ok) {
    addError(result, 'gate-failed', `${gate.name} 未通过（exit=${runResult.status}）`, {
      gate: gate.name,
      outputTail: tail(`${runResult.stdout}\n${runResult.stderr}`, 20),
    })
  }
  return { ok, runResult, durationMs }
}

/** 本工具的解析器自测：真跑 node --test，并要求 tests>0 / fail=0 / skip=0 */
function runAgentSelftestGate(result) {
  const startedAt = Date.now()
  const runResult = run('node', SELFTEST_ARGS)
  const durationMs = Date.now() - startedAt
  const parsed = parseVerifyOutput(
    // 把 node --test 的输出包成 nx 分块的样子，复用同一套解析
    `> nx run agent:selftest\n${runResult.stdout}\n${runResult.stderr}`,
  )
  const counts = Object.values(parsed.projects)[0] ?? {
    tests: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    todo: 0,
    cancelled: 0,
  }
  const ok =
    runResult.status === 0 &&
    counts.tests > 0 &&
    counts.failed === 0 &&
    counts.skipped === 0 &&
    counts.todo === 0 &&
    counts.cancelled === 0
  item(result, 'gate', 'agent:selftest', {
    status: ok ? 'ok' : 'fail',
    detail: `exit=${runResult.status} · tests=${counts.tests} fail=${counts.failed} skipped=${counts.skipped} · ${(durationMs / 1000).toFixed(1)}s`,
    data: { command: ['node', ...SELFTEST_ARGS].join(' '), exitCode: runResult.status, durationMs, counts },
  })
  if (!ok) {
    addError(
      result,
      'gate-failed',
      `agent:selftest 未通过（exit=${runResult.status}，tests=${counts.tests}，fail=${counts.failed}，skipped=${counts.skipped}）`,
      { gate: 'agent:selftest', outputTail: tail(`${runResult.stdout}\n${runResult.stderr}`, 20) },
    )
  }
  return ok
}

export const SIMPLE_GATES = [
  { name: 'design:inventory', command: 'pnpm', args: ['-s', 'verify:inventory'] },
  { name: 'workspace-tools:boundaries', target: 'workspace-tools:boundaries' },
  { name: 'workspace-tools:dsh-compat', target: 'workspace-tools:dsh-compat' },
  { name: 'workspace-tools:selftest', target: 'workspace-tools:selftest' },
  { name: 'workspace-tools:pages', target: 'workspace-tools:pages' },
  { name: 'workspace-tools:tracer', target: 'workspace-tools:tracer' },
  { name: 'contract-guard:verify', target: 'contract-guard:verify' },
  {
    name: 'design:lint',
    command: 'pnpm',
    args: ['-s', 'nx', 'run-many', '-t', 'lint:design', '--outputStyle=static'],
  },
  { name: 'design:baseline', command: 'node', args: ['tools/design/cli.mjs', 'baseline', '--check'] },
  { name: 'design:tokens', command: 'node', args: ['tools/design/tokens.mjs', 'audit'] },
]

function runNxVerifyGate(result, options) {
  const baseline = loadVerifyBaseline()
  const allVerifyProjects = projectsWithVerifyTarget()
  const baselinePackages = baseline?.packageOrder ?? []
  let scope = baselinePackages.length
    ? [...baselinePackages]
    : [...(allVerifyProjects ?? [])]
  if (options.allProjects) scope = [...new Set([...baselinePackages, ...(allVerifyProjects ?? [])])]
  // contract-guard 有自己的门禁，不在这里重复跑
  scope = scope.filter((name) => name !== 'contract-guard')

  // 验证范围内的包必须真的有 verify 目标：缺 target 不能悄悄跳过（删掉 scripts.verify
  // 就能让门禁空转 = 「测试数只许长不许退」失效）。这里硬失败，而不是过滤掉。
  if (allVerifyProjects === null) {
    addError(
      result,
      'nx-projects-unavailable',
      'nx show projects --with-target verify 失败：无法确认验证范围内的包都有 verify target（仍会尝试跑 nx）',
      { gate: 'nx-verify' },
    )
  } else {
    const missingTargets = scope.filter((name) => !allVerifyProjects.includes(name))
    for (const name of missingTargets) {
      item(result, 'package', name, {
        status: 'fail',
        detail: '没有 verify target（package.json 的 scripts.verify 被删或改名）：跑不出汇总，视为测试数掉了',
        data: { name, missingVerifyTarget: true },
      })
      addError(
        result,
        'verify-target-missing',
        `${name}: 在验证范围内，但 Nx 找不到它的 verify target（scripts.verify 被删或改名），无法证明测试没掉`,
        { gate: 'nx-verify' },
      )
    }
    scope = scope.filter((name) => !missingTargets.includes(name))
  }

  if (options.affected) {
    const affected = affectedProjects(options.base, options.head)
    if (affected === null) {
      item(result, 'gate', 'nx-verify', {
        status: 'fail',
        detail: 'nx show projects --affected 失败，无法确定受影响范围',
      })
      addError(result, 'gate-failed', 'nx-verify 未能算出受影响范围', { gate: 'nx-verify' })
      return
    }
    const before = scope.length
    scope = scope.filter((name) => affected.includes(name))
    item(result, 'gate', 'nx-verify', {
      status: 'info',
      detail: `affected 模式：${affected.length} 个受影响项目，其中 ${scope.length}/${before} 个在验证范围内`,
      data: { affected },
    })
    if (scope.length === 0) {
      item(result, 'gate', 'nx-verify', {
        status: 'skip',
        detail: '受影响范围为空，跳过 nx 验证（其余门禁照常跑）',
      })
      return
    }
  }

  if (scope.length === 0) {
    item(result, 'gate', 'nx-verify', { status: 'skip', detail: '没有可跑的包' })
    return
  }

  const args = [
    '-s',
    'nx',
    'run-many',
    '-t',
    'verify',
    '-p',
    scope.join(','),
    '--outputStyle=static',
    // 必须绕过 Nx 缓存：缓存命中时 nx 只打印「read the output from the cache」，没有每包测试计数，
    // 计数解析会得到 0（CI 恢复 Nx 缓存后实测 11/12 红）。这里要的是本次真实测试汇总。
    '--skip-nx-cache',
  ]
  const startedAt = Date.now()
  const runResult = run('pnpm', args)
  const durationMs = Date.now() - startedAt
  const parsed = parseVerifyOutput(`${runResult.stdout}\n${runResult.stderr}`)
  // 合计兜底只在「整份基线范围都跑了」时才有意义：affected 模式只跑子集，合计天然变小。
  const fullScope = baselinePackages.length > 0 && baselinePackages.every((name) => scope.includes(name))
  const comparison = compareWithBaseline(parsed, baseline, { scope, checkTotals: fullScope })

  const gateOk = runResult.status === 0 && comparison.errors.length === 0
  item(result, 'gate', 'nx-verify', {
    status: gateOk ? 'ok' : 'fail',
    detail: `exit=${runResult.status} · ${scope.length} 个包 · ${comparison.totals.tests} tests / ${comparison.totals.failed} fail / ${comparison.totals.skipped} skip / ${comparison.totals.todo} todo / ${comparison.totals.cancelled} cancelled · ${(durationMs / 1000).toFixed(1)}s`,
    data: {
      command: `pnpm ${args.join(' ')}`,
      exitCode: runResult.status,
      durationMs,
      scope,
      totals: comparison.totals,
      cache: parsed.cache,
      cacheReplay: parsed.cacheReplay,
      successLine: parsed.success,
      failedTasks: parsed.failedTasks,
    },
  })

  for (const pkg of comparison.packages) {
    const detailParts = [`tests=${pkg.tests}`]
    if (pkg.expected === null) detailParts.push('基线无此包')
    else if (pkg.delta === 0) detailParts.push(`基线 ${pkg.expected}`)
    else if (pkg.delta > 0) detailParts.push(`基线 ${pkg.expected}，+${pkg.delta}（基线可更新）`)
    else detailParts.push(`基线 ${pkg.expected}，${pkg.delta}（掉了）`)
    if (pkg.failed > 0) detailParts.push(`fail=${pkg.failed}`)
    if (pkg.skipped > 0) detailParts.push(`skipped=${pkg.skipped}`)
    item(result, 'package', pkg.name, {
      status: pkg.status,
      detail: detailParts.join(' · '),
      data: pkg,
    })
  }

  for (const error of comparison.errors) {
    addError(result, error.code, error.message, { gate: error.gate })
  }
  if (runResult.status !== 0 && comparison.errors.length === 0) {
    addError(result, 'nx-exit', `nx run-many 退出码 ${runResult.status}（没有解析到具体测试计数问题，见 outputTail）`, {
      gate: 'nx-verify',
      outputTail: tail(`${runResult.stdout}\n${runResult.stderr}`, 30),
    })
  }
  if (baseline && comparison.baselineUpdateable.length > 0) {
    const recordedTotal = baseline.expectedTotals?.tests ?? null
    const detailParts = [
      `当前实际合计 ${comparison.totals.tests}`,
      recordedTotal === null ? null : `基线文件记的是 ${recordedTotal}`,
      `${comparison.baselineUpdateable.length} 个包实际数大于基线（${comparison.baselineUpdateable
        .map((entry) => `${entry.name} ${entry.expected}→${entry.actual}`)
        .join('、')}）`,
       '数字只许长不许退：比基线多即通过；先用 node tools/baseline/record.mjs 查看，再由负责人加 --write',
    ].filter(Boolean)
    item(result, 'baseline', baseline.file, { status: 'info', detail: detailParts.join(' · ') })
  } else if (baseline) {
    item(result, 'baseline', baseline.file, {
      status: 'ok',
      detail: `每个包的测试数都与基线一致（录制于 ${baseline.recordedAt ?? '未知'}）`,
    })
  }
}

/** 汇总：agents 命令之间共享的统计口径 */
export function summarizeVerify(result) {
  const gates = result.items.filter((entry) => entry.kind === 'gate' && entry.status !== 'info')
  const ran = gates.filter((entry) => entry.status !== 'skip')
  const gateNames = new Set(gates.map((entry) => entry.name))
  // 门禁失败有两种表现：gate item 自己 fail（命令非 0），或 nx 退出 0 但比对出了错
  // （verify-target-missing / verify-empty / baseline-regression 都挂在 nx-verify 上）。
  // 两种情况都要算进「未通过」，否则会出现「7/7 通过」＋ FAIL 的自相矛盾摘要。
  const failedGates = new Set(gates.filter((entry) => entry.status === 'fail').map((entry) => entry.name))
  for (const error of result.errors) {
    if (error.gate && gateNames.has(error.gate)) failedGates.add(error.gate)
  }
  const packages = result.items.filter((entry) => entry.kind === 'package')
  const totals = packages.reduce(
    (acc, entry) => ({
      tests: acc.tests + (entry.data?.tests ?? 0),
      failed: acc.failed + (entry.data?.failed ?? 0),
      skipped: acc.skipped + (entry.data?.skipped ?? 0),
    }),
    { tests: 0, failed: 0, skipped: 0 },
  )
  const parts = []
  parts.push(`${ran.length - failedGates.size}/${ran.length} 道门禁通过`)
  const skippedGates = gates.filter((entry) => entry.status === 'skip').map((entry) => entry.name)
  if (skippedGates.length > 0) parts.push(`未执行：${skippedGates.join(', ')}`)
  if (packages.length > 0) {
    parts.push(`${packages.length} 个包 ${totals.tests} 个测试（fail=${totals.failed}, skipped=${totals.skipped}）`)
  }
  if (failedGates.size > 0) parts.push(`未通过：${[...failedGates].join(', ')}`)
  return parts.join('；')
}

export function runVerify(options = {}) {
  const result = createResult('verify')
  const gitValue = (args) => {
    const response = run('git', args, { timeout: 15_000 })
    return response.status === 0 ? response.stdout.trim() : null
  }
  const gitHead = gitValue(['rev-parse', '--verify', 'HEAD'])
  const gitTree = gitValue(['rev-parse', '--verify', 'HEAD^{tree}'])
  const gitStatus = gitValue(['status', '--porcelain', '--untracked-files=normal'])
  const resolveCommit = (ref) => gitValue(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])
  const baseCommit = options.base ? resolveCommit(options.base) : null
  Object.assign(result.meta, { gitHead, gitTree, gitDirty: gitStatus === null ? null : gitStatus !== '', baseCommit })
  if (options.head && (gitHead === null || resolveCommit(options.head) !== gitHead)) {
    addError(result, 'verify-head-mismatch', `指定 --head 与实际检出的 HEAD 不一致（HEAD: ${gitHead ?? '未知'}）`)
    return finalize(result, '未运行门禁：检出版本不符')
  }
  if (options.base && baseCommit === null) {
    addError(result, 'verify-base-missing', '无法解析指定的 --base 为本地提交')
    return finalize(result, '未运行门禁：基线提交不可用')
  }
  const baseline = loadVerifyBaseline()
  if (baseline === null) {
    addError(result, 'baseline-missing', '读不到 tools/baseline/verify-baseline.json：无法做「只许长不许退」比对', {
      gate: 'nx-verify',
    })
  }

  runAgentSelftestGate(result)
  for (const gate of SIMPLE_GATES) runGate(result, gate)
  runNxVerifyGate(result, { ...options, base: baseCommit ?? undefined, head: options.head ? gitHead : undefined })
  if (gitHead !== null && gitValue(['rev-parse', '--verify', 'HEAD']) !== gitHead) {
    addError(result, 'verify-head-changed', '验证期间 HEAD 发生变化，本次结果作废')
  }

  return finalize(result, summarizeVerify(result))
}
