// 解析 `nx run-many -t verify --outputStyle=static` 的输出：每包的测试计数 + 缓存/失败信息。
//
// 为什么要真解析：nx 的退出码只说明「进程没崩」，测试被删/被 skip 时退出码仍是 0。
// 这里按 `> nx run <项目>:<目标>` 分块，累加块内 node --test（ℹ 前缀）、vitest（Tests ... (N)）、
// jest（Tests: N passed, M total）三种汇总行；解析不到就如实记 0，让基线比对去判。
import { isTestTargetName } from './projects.mjs'

const ANSI_PATTERN = /\u001b\[[0-9;]*m/g

function emptyCounts() {
  return { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0, tasks: [], summaries: 0 }
}

/**
 * @param {string} rawOutput
 * @returns {{
 *   projects: Record<string, ReturnType<typeof emptyCounts>>,
 *   announcedProjects: string[],
 *   cache: { hit: number, total: number } | null,
 *   cacheReplay: boolean,
 *   success: boolean,
 *   failedTasks: string[],
 * }}
 */
export function parseVerifyOutput(rawOutput) {
  const text = String(rawOutput ?? '').replace(ANSI_PATTERN, '')
  const lines = text.split(/\r?\n/)
  const projects = {}
  const announcedProjects = []
  let currentProject = null
  let inAnnouncedList = false
  let failedTasks = []
  let readingFailedTasks = false

  const ensure = (name) => {
    if (!projects[name]) projects[name] = emptyCounts()
    return projects[name]
  }

  for (const line of lines) {
    if (/^NX\s+Running target verify for\s+\d+\s+projects?/.test(line.trim())) {
      inAnnouncedList = true
      continue
    }
    if (inAnnouncedList) {
      const announced = /^-\s+(\S+)\s*$/.exec(line)
      if (announced) {
        announcedProjects.push(announced[1])
        continue
      }
      if (line.trim() !== '') inAnnouncedList = false
    }

    // GitHub Actions 下 Nx 用 `::group::✅ > nx run <proj>:<target>` 包住每个任务；
    // 先去掉 group 前缀再认（CI 实测：不去前缀时解析到 0 个测试汇总，11/12 红）。
    const ghStripped = line.replace(/^::(?:group|endgroup)::\s*/u, '')
    const header = /(?:^|\s)> nx run ([^:\s]+):(\S+)/.exec(ghStripped)
    if (header) {
      currentProject = header[1]
      const entry = ensure(currentProject)
      entry.tasks.push(header[2].replace(/^["']+|["']+$/g, ''))
      continue
    }

    if (/^Failed tasks:/.test(line.trim())) {
      readingFailedTasks = true
      continue
    }
    if (readingFailedTasks) {
      const failed = /^-\s+(\S+:\S+)/.exec(line.trim())
      if (failed) failedTasks.push(failed[1])
      else if (line.trim() !== '') readingFailedTasks = false
    }

    if (!currentProject) continue
    const entry = projects[currentProject]
    const trimmed = line.trim()

    // node --test：ℹ tests 15 / ℹ pass 15 / ℹ fail 0 / ℹ skipped 0 / ℹ todo 0 / ℹ cancelled 0
    const nodeSummary = /^ℹ\s+(tests|pass|fail|skipped|todo|cancelled)\s+(\d+)\s*$/.exec(trimmed)
    if (nodeSummary) {
      const value = Number(nodeSummary[2])
      switch (nodeSummary[1]) {
        case 'tests':
          entry.tests += value
          entry.summaries += 1
          break
        case 'pass':
          entry.passed += value
          break
        case 'fail':
          entry.failed += value
          break
        case 'skipped':
          entry.skipped += value
          break
        case 'todo':
          entry.todo += value
          break
        case 'cancelled':
          entry.cancelled += value
          break
        default:
          break
      }
      continue
    }

    // vitest：`Tests  217 passed (217)` / `Tests  1 failed | 216 passed (217)` / `Tests  2 skipped (217)`
    const vitest = /^Tests\s+(.+?)\s+\((\d+)\)\s*$/.exec(trimmed)
    if (vitest) {
      const detail = vitest[1]
      const total = Number(vitest[2])
      const pick = (label) => {
        const found = new RegExp(`(\\d+)\\s+${label}`).exec(detail)
        return found ? Number(found[1]) : 0
      }
      entry.tests += total
      entry.passed += pick('passed')
      entry.failed += pick('failed')
      entry.skipped += pick('skipped') + pick('todo')
      entry.todo += pick('todo')
      entry.summaries += 1
      continue
    }

    // jest：`Tests:       692 passed, 692 total` / `Tests:  1 failed, 691 passed, 692 total`
    const jest = /^Tests:\s+(.+?),\s+(\d+)\s+total\s*$/.exec(trimmed)
    if (jest) {
      const detail = jest[1]
      const pick = (label) => {
        const found = new RegExp(`(\\d+)\\s+${label}`).exec(detail)
        return found ? Number(found[1]) : 0
      }
      entry.tests += Number(jest[2])
      entry.passed += pick('passed')
      entry.failed += pick('failed')
      entry.skipped += pick('skipped') + pick('todo')
      entry.todo += pick('todo')
      entry.summaries += 1
      continue
    }
  }

  const cacheMatch = /Cache:\s+(\d+)\/(\d+) hit/.exec(text)
  return {
    projects,
    announcedProjects,
    cache: cacheMatch ? { hit: Number(cacheMatch[1]), total: Number(cacheMatch[2]) } : null,
    cacheReplay: /existing outputs match the cache/i.test(text),
    success: /NX\s+Successfully ran target verify/.test(text),
    failedTasks,
  }
}

/**
 * 把解析结果与 tools/baseline/verify-baseline.json 的期望值比对。
 *
 * 规矩（M1-RULES：已有测试数只许 ≥ 基线）：
 *   - 失败 / skip / todo / cancelled：对本次解析到的**所有**包判错，不按 scope 过滤——
 *     nx 依赖执行（例如 dsh-harness:verify 拉起 dsh-api:verify）跑出 skip/fail 同样要红。
 *   - verify-empty 与 floor（baseline-regression）：只针对 scope 内包、或真正跑了测试目标/汇总的项目。
 *     依赖执行里只跑了 typecheck / build / lint 等非测试 target（tests=0 是正常的）的项目，不判 0。
 *   - 实际 < 期望 → fail（baseline-regression：测试数掉了）
 *   - 实际 > 期望 → ok，但记一条「基线可更新」提示（基线 JSON 落后于当前实际值时是常态）
 *   - 实际 = 期望 → ok
 *   - 期望里没有这个包 → 只报计数，不做棘轮（新增项目还没录基线）
 *   - options.checkTotals（整份基线范围都跑了）时再比一次合计：合计 < 基线合计 → fail
 */
export function compareWithBaseline(parsed, baseline, options = {}) {
  const expectedPerPackage = baseline?.expectedPerPackage ?? {}
  const scope = options.scope ?? null // 本次要求跑的包；null = 不限定（仍只对有测试产出的包判 empty/floor）
  const scopeSet = scope ? new Set(scope) : null
  const packages = []
  const errors = []
  const baselineUpdateable = []
  const allNames = Object.keys(parsed.projects).sort()

  // 1) 已运行包的 failed / skipped / todo / cancelled：独立于 scope 检查，避免依赖执行被漏掉。
  for (const name of allNames) {
    const counts = parsed.projects[name]
    if (counts.failed > 0) {
      errors.push({ code: 'tests-failed', gate: 'nx-verify', message: `${name}: ${counts.failed} 个测试失败（tests=${counts.tests}）` })
    }
    if (counts.skipped > 0) {
      errors.push({ code: 'tests-skipped', gate: 'nx-verify', message: `${name}: ${counts.skipped} 个测试被 skip（tests=${counts.tests}）` })
    }
    if (counts.todo > 0) {
      errors.push({ code: 'tests-todo', gate: 'nx-verify', message: `${name}: ${counts.todo} 个测试是 todo（tests=${counts.tests}）` })
    }
    if (counts.cancelled > 0) {
      errors.push({ code: 'tests-cancelled', gate: 'nx-verify', message: `${name}: ${counts.cancelled} 个测试被取消（tests=${counts.tests}）` })
    }
  }

  // 2) 逐包 empty / floor 名单：scope 内包必须验收；scope 外只收「跑了 test 目标或解析到测试汇总」的包，
  //    纯非测试 target（如只有 `foo:build` 的依赖任务）不进名单，避免把非测试 target 判为 0。
  const names = allNames.filter((name) => {
    if (scopeSet?.has(name)) return true
    const counts = parsed.projects[name]
    return counts.summaries > 0 || counts.tasks.some(isTestTargetName)
  })

  for (const name of names) {
    const counts = parsed.projects[name]
    const expected = Object.prototype.hasOwnProperty.call(expectedPerPackage, name)
      ? expectedPerPackage[name]
      : null
    const status = counts.failed > 0 || counts.skipped > 0 || counts.todo > 0 || counts.cancelled > 0 ? 'fail' : 'ok'
    const entry = {
      name,
      tests: counts.tests,
      passed: counts.passed,
      failed: counts.failed,
      skipped: counts.skipped,
      todo: counts.todo,
      cancelled: counts.cancelled,
      tasks: counts.tasks,
      expected,
      delta: expected === null ? null : counts.tests - expected,
      status,
    }
    packages.push(entry)

    // 验收口径要求每包 tests>0：一个测试都没解析到 = 整包没跑出汇总（verify 被改成空操作 /
    // 不再打印汇总 / 脚本直接 exit 0）。这条不看基线期望，因为「期望 0」本身可能就是旧口径
    // （例如 dsh-horon 的 verify 在旧基线里记 0、现在跑 360 个测试）。
    if (counts.tests === 0) {
      errors.push({
        code: 'verify-empty',
        gate: 'nx-verify',
        message:
          expected !== null && expected > 0
            ? `${name}: 基线期望 ${expected} 个测试，实际一个都没跑出来（tests=0；verify 脚本可能被改成空操作或不再打印汇总）`
            : `${name}: 没解析到任何测试汇总（tests=0）；验收口径要求每包 tests>0（verify 脚本可能被改成空操作或不再打印汇总）`,
      })
      entry.status = 'fail'
      continue
    }
    if (expected === null) continue
    if (counts.tests < expected) {
      errors.push({
        code: 'baseline-regression',
        gate: 'nx-verify',
        message: `${name}: 测试数 ${counts.tests} < 基线期望 ${expected}（少了 ${expected - counts.tests} 个）`,
      })
      entry.status = 'fail'
    } else if (counts.tests > expected) {
      baselineUpdateable.push({ name, expected, actual: counts.tests })
    }
  }

  // 本次该跑却完全没出现在输出里的包（连任务头都没有）
  if (scope) {
    for (const name of scope) {
      if (Object.prototype.hasOwnProperty.call(parsed.projects, name)) continue
      errors.push({
        code: 'package-missing',
        gate: 'nx-verify',
        message: `${name}: 在期望范围内，但输出里没有它的测试汇总（没跑或没解析到）`,
      })
    }
  }

  const totals = packages.reduce(
    (acc, pkg) => ({
      tests: acc.tests + pkg.tests,
      passed: acc.passed + pkg.passed,
      failed: acc.failed + pkg.failed,
      skipped: acc.skipped + pkg.skipped,
      todo: acc.todo + pkg.todo,
      cancelled: acc.cancelled + pkg.cancelled,
    }),
    { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 },
  )

  // 合计兜底：逐包比对之外再比一次合计，防「某个包整体消失但逐包判据被绕过」。
  // 只在整份基线范围都跑了时才比（affected 模式只跑子集，合计天然变小）。
  if (options.checkTotals && baseline?.expectedTotals?.tests != null) {
    const expectedTotal = baseline.expectedTotals.tests
    if (totals.tests < expectedTotal) {
      errors.push({
        code: 'baseline-total-regression',
        gate: 'nx-verify',
        message: `基线合计 ${expectedTotal}，实际只解析到 ${totals.tests}（少了 ${expectedTotal - totals.tests} 个）`,
      })
    }
  }

  return { packages, totals, errors, baselineUpdateable }
}
