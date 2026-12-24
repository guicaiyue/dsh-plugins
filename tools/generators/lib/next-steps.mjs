// 生成器收尾提示（F3）：不再写死「10 个包 / 八旧包 902 / 等 M2」这类会过期的数字。
//
// 数字从 `tools/baseline/verify-baseline.json` 现算；页面接线由 `pages-check.mjs` 现算并点名
// 还要手改的文件（模块 pin 测试 / 页面目录 / K13 基线 / 文案表）。
// 生成器**不代写**任何基线：`verify-baseline.json` 与 K13 `baseline.json` 都是实测/棘轮。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { formatReport } from '../../harness-manifest/pages-check.mjs'
import { ROOT } from './repo.mjs'

const BASELINE_REL = 'tools/baseline/verify-baseline.json'
const PAGES_CHECK_REL = 'tools/harness-manifest/pages-check.mjs'

/** 从 verify-baseline.json 现算测试数基线（读不到返回 null，不猜）。 */
export function baselineSummary(root = ROOT) {
  const file = path.join(root, BASELINE_REL)
  if (!fs.existsSync(file)) return null
  try {
    const baseline = JSON.parse(fs.readFileSync(file, 'utf8'))
    const names = baseline.expectedPerPackage
      ? Object.keys(baseline.expectedPerPackage)
      : (baseline.packages ?? []).map((entry) => entry.name)
    const tests = baseline.expectedBaseline?.tests ?? baseline.totals?.tests ?? null
    if (names.length === 0 || tests === null) return null
    return { packages: names.length, tests, names, recordedAt: baseline.recordedAt ?? null }
  } catch {
    return null
  }
}

/** 测试数基线的收尾说明（人读一行，数字来自文件）。 */
export function baselineNote(root = ROOT) {
  const summary = baselineSummary(root)
  if (summary === null) {
    return '测试数基线读不到 tools/baseline/verify-baseline.json：以 `node tools/baseline/record.mjs` 重录为准。'
  }
  return (
    `测试数基线（${BASELINE_REL}，录制于 ${summary.recordedAt ?? '未知'}）：` +
    `${summary.packages} 个包 / ${summary.tests} 个测试（${summary.names.join('、')}）。` +
    '新模块 mod-<id> 不在棘轮里；重录归主会话（node tools/baseline/record.mjs），生成器不代写。'
  )
}

/** 同步跑 pages-check（`--json`），返回它的结果；脚本缺失/输出读不懂时如实说明。 */
export function runPagesCheck(root = ROOT) {
  const script = path.join(root, PAGES_CHECK_REL)
  if (!fs.existsSync(script)) {
    return { ok: false, issues: [`找不到 ${PAGES_CHECK_REL}`], files: [], commands: [], count: 0 }
  }
  const result = spawnSync(process.execPath, [script, '--root', root, '--json'], { encoding: 'utf8' })
  try {
    const parsed = JSON.parse(result.stdout)
    return {
      ok: parsed.ok === true,
      issues: parsed.issues ?? [],
      files: parsed.files ?? [],
      commands: parsed.commands ?? [],
      count: parsed.count ?? 0,
    }
  } catch {
    const detail = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim().split('\n').slice(-2).join(' | ')
    return { ok: false, issues: [`pages-check 输出读不懂：${detail}`], files: [], commands: [], count: 0 }
  }
}

/**
 * 生成器 callback 的收尾文案：接着跑的命令 + pages:check 现算的待改文件 + 基线口径。
 * @param {{ moduleId: string, pageKey: string, baseline: string, check: object | null }} input
 */
export function renderNextSteps({ moduleId, pageKey, baseline, check }) {
  const lines = [
    '',
    `[生成器] 页面 ${pageKey} 就绪。接着跑：`,
    '  pnpm -s nx run dsh-harness:manifest:check',
    `  pnpm -s nx run mod-${moduleId}:verify`,
    '  pnpm -s nx run dsh-harness:build',
    '  pnpm -s nx run dsh-harness:test',
    '  pnpm -s nx run dsh-api:verify',
    '  pnpm -s nx run workspace-tools:pages',
    '  pnpm agent:verify',
    '',
  ]
  if (check === null) {
    lines.push('[生成器] 没跑 pages:check：手动跑 `node tools/harness-manifest/pages-check.mjs` 看还要改哪些文件。')
  } else if (check.ok) {
    lines.push(
      `[生成器] pages:check ok：${check.count} 页与 page-catalog.mjs / baseline.json 一致（key/label/order）。`,
    )
  } else {
    lines.push('[生成器] pages:check 未通过 —— 还要手改/确认这些文件（由 pages-check 现算）：')
    lines.push(formatReport(check))
  }
  lines.push('')
  lines.push(`[生成器] ${baseline}`)
  lines.push(
    '  生成器不代写 tools/baseline/verify-baseline.json 与 K13 baseline.json：它们是实测/棘轮，归主会话。',
  )
  return lines.join('\n')
}
