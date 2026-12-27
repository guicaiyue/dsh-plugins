/**
 * Report rendering for the design lint: `json`, `markdown`, `sarif`, `agent`.
 *
 * Every renderer takes the same {@link import('./contracts.mjs').LintResult} plus
 * an options bag, and is pure — the CLI owns filesystem writes. The four formats
 * answer four different readers:
 *
 * | format   | reader        | shape                                                        |
 * |----------|---------------|--------------------------------------------------------------|
 * | json     | scripts/CI    | stable JSON of the LintResult (+ optional allow/baseline)     |
 * | markdown | humans/PRs    | totals, by-rule / by-package tables, hot files, command hints |
 * | sarif    | code scanning | 2.1.0 run with one rule descriptor per rule id                |
 * | agent    | an LLM/agent  | one JSON object per line: file/line/rule/message/…/edit       |
 *
 * Determinism matters more than prettiness: no timestamps, no absolute paths, and
 * stable key order, so the same repo state renders the same bytes and CI can diff
 * a committed report.
 */

import { RULES, packageOf, stableJson } from './contracts.mjs'
import { summaryOf } from './baseline.mjs'

/** Tool identity used in SARIF/markdown/json headers. */
export const TOOL = {
  name: 'dsh-design-lint',
  fullName: 'dsh-plugins design lint (tools/design)',
  version: '0.1.0',
  informationUri: 'tools/design/docs/RULES.md',
}

/** One-line description per rule id, mirrored from tools/design/docs/RULES.md. */
export const RULE_DESCRIPTIONS = {
  'no-raw-color': '颜色字面量（#hex / rgb() / hsl() / oklch()）应换成颜色角色变量',
  'fs-on-scale': 'font-size 不在 --fs-* 阶梯上',
  'radius-on-scale': 'border-radius 不在 --r-* 阶梯上',
  'ctl-on-scale': '控件高度不在 --ctl-* 阶梯上',
  'no-custom-component': '自造组件类应换成 .ds-* 组件类',
  'no-inline-style-literal': '行内样式里的静态字面量应抽成 class',
  'no-tw-arbitrary': 'Tailwind 任意值写法（w-[320px] 等）',
  'no-fixed-width': '写死的固定宽度应改成 max-width / 百分比 / flex',
  'no-shared-override': '业务样式不得覆盖 .ds-* 共享控件外观或局部重定义角色/阶梯变量',
}

/** Confidence from which a finding is reported as "automatically fixable". */
export const FIX_CONFIDENCE = 0.8

/** Command hints printed at the end of a markdown report. */
export const COMMAND_HINTS = [
  'node tools/design/cli.mjs lint --all --format=agent',
  'node tools/design/cli.mjs lint --project packages/<包> --format=agent',
  'node tools/design/cli.mjs fix --project packages/<包> --write',
  'node tools/design/cli.mjs baseline --update',
  'node tools/design/cli.mjs report --format=markdown --out design-report.md',
]

function numberOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function sortedCounts(counts) {
  const out = {}
  for (const key of Object.keys(counts ?? {}).sort()) out[key] = Number(counts[key]) || 0
  return out
}

/**
 * Findings that `fix --write` would actually land: fixable, confident enough,
 * and carrying an edit. Kept in one place so the markdown "可自动修复" number and
 * `fix`'s own output cannot drift apart.
 *
 * @param {Array<import('./contracts.mjs').Violation>} issues
 * @param {number} [minConfidence]
 * @returns {number}
 */
/**
 * Custom component classes that already appear in two or more packages: a
 * candidate for promotion into the shared kit instead of a per-package copy.
 *
 * @param {Array<import('./contracts.mjs').Violation>} issues
 * @returns {Array<{ class: string, packages: string[] }>}
 */
export function duplicateComponents(issues) {
  const byClass = new Map()
  for (const issue of issues ?? []) {
    if (issue?.rule !== 'no-custom-component') continue
    const match = String(issue.message).match(/\.([A-Za-z_][\w-]*)/)
    if (!match) continue
    const name = match[1]
    const pkg = packageOf(issue.file) || 'other'
    if (!byClass.has(name)) byClass.set(name, new Set())
    byClass.get(name).add(pkg)
  }
  return [...byClass.entries()]
    .filter(([, packages]) => packages.size >= 2)
    .map(([name, packages]) => ({ class: name, packages: [...packages].sort() }))
    .sort((a, b) => (a.class < b.class ? -1 : 1))
}

export function fixableCount(issues, minConfidence = FIX_CONFIDENCE) {
  let count = 0
  for (const issue of issues ?? []) {
    if (issue?.fixable === true && issue.edit && numberOr(issue.confidence, 0) >= minConfidence) {
      count++
    }
  }
  return count
}

/** Per-rule totals with the fixable share, for both markdown and SARIF enrichment. */
export function byRuleDetail(issues, minConfidence = FIX_CONFIDENCE) {
  const detail = {}
  for (const issue of issues ?? []) {
    const rule = String(issue?.rule ?? 'unknown')
    detail[rule] = detail[rule] ?? { count: 0, fixable: 0, files: new Set() }
    detail[rule].count++
    if (issue?.fixable === true && issue.edit && numberOr(issue.confidence, 0) >= minConfidence) {
      detail[rule].fixable++
    }
    if (issue?.file) detail[rule].files.add(issue.file)
  }
  const out = {}
  for (const rule of Object.keys(detail).sort()) {
    out[rule] = {
      count: detail[rule].count,
      fixable: detail[rule].fixable,
      files: detail[rule].files.size,
    }
  }
  return out
}

function capIssues(issues, max) {
  const limit = numberOr(max, 0)
  if (limit > 0) return issues.slice(0, Math.trunc(limit))
  return issues
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ')
}

function percent(part, total) {
  if (!total) return '0%'
  const pct = (part / total) * 100
  return `${Math.round(pct * 10) / 10}%`
}

/**
 * Aggregate numbers computed from the **full** issue list, independent of any
 * display cap. `--max` must never change a count, so the CLI computes this once
 * and hands it to every renderer.
 *
 * @param {Array<import('./contracts.mjs').Violation>} issues
 * @param {number} [minConfidence]
 * @returns {{ total: number, fixable: number, byRule: Record<string, number>, byRuleDetail: Record<string, { count: number, fixable: number, files: number }>, byPackage: Record<string, number> }}
 */
export function summarize(issues, minConfidence = FIX_CONFIDENCE) {
  const source = issues ?? []
  const byRule = {}
  const byPackage = {}
  for (const issue of source) {
    const rule = String(issue?.rule ?? 'unknown')
    byRule[rule] = (byRule[rule] ?? 0) + 1
    const pkg = packageOf(issue?.file) || 'other'
    byPackage[pkg] = (byPackage[pkg] ?? 0) + 1
  }
  return {
    total: source.length,
    fixable: fixableCount(source, minConfidence),
    byRule: sortedCounts(byRule),
    byRuleDetail: byRuleDetail(source, minConfidence),
    byPackage: sortedCounts(byPackage),
  }
}

function statsOf(result, options) {
  if (options.stats) return options.stats
  if (result.stats) return result.stats
  return summarize(result.issues ?? [], numberOr(options.minConfidence, FIX_CONFIDENCE))
}

/**
 * JSON report: the LintResult as stable JSON, enriched with tool identity, the
 * optional allowlist state and the optional baseline comparison so one file can
 * answer every question CI asks.
 *
 * @param {import('./contracts.mjs').LintResult} result
 * @param {{ allow?: object, baseline?: object }} [options]
 * @returns {string}
 */
export function renderJson(result, options = {}) {
  const stats = statsOf(result, options)
  const payload = {
    tool: TOOL.name,
    version: TOOL.version,
    total: numberOr(result.total, stats.total),
    files: [...(result.files ?? [])],
    byRule: stats.byRule,
    byFile: sortedCounts(result.byFile),
    fixable: stats.fixable,
  }
  if (result.omitted) payload.omitted = result.omitted
  if (options.allow) payload.allow = options.allow
  if (options.baseline) payload.baseline = options.baseline
  if (options.adoption) payload.adoption = options.adoption
  const duplicates = duplicateComponents(result.issues)
  if (duplicates.length) payload.duplicates = duplicates
  payload.issues = (result.issues ?? []).map((issue) => ({ ...issue }))
  return stableJson(payload)
}

/**
 * Markdown report: totals, by-rule / by-package tables, the hottest files, the
 * fixable share, the allowlist state and the commands to run next.
 *
 * @param {import('./contracts.mjs').LintResult} result
 * @param {{ max?: number, topFiles?: number, allow?: object, baseline?: object, minConfidence?: number, hints?: string[] }} [options]
 * @returns {string}
 */
export function renderMarkdown(result, options = {}) {
  const issues = result.issues ?? []
  const total = numberOr(result.total, issues.length)
  const minConfidence = numberOr(options.minConfidence, FIX_CONFIDENCE)
  const stats = statsOf(result, options)
  const fixable = stats.fixable
  const lines = []

  lines.push('# 设计检查报告', '')
  lines.push('| 指标 | 数值 |', '|---|---|')
  lines.push(`| 扫描文件 | ${(result.files ?? []).length} |`)
  lines.push(`| 违规 | ${total} |`)
  lines.push(`| 可自动修复（fixable ∧ confidence ≥ ${minConfidence}） | ${fixable} |`)
  lines.push(`| 需人判断 | ${total - fixable} |`)
  if (options.allow) {
    lines.push(`| 例外清单豁免 | ${numberOr(options.allow.exempted, 0)} |`)
  }
  if (options.baseline) {
    const summary = summaryOf(options.baseline)
    lines.push(`| 基线 | ${escapeCell(summary)} |`)
  }
  lines.push('')

  const detail = stats.byRuleDetail
  const rules = Object.keys(detail)
  lines.push('## 按规则', '')
  if (!rules.length) {
    lines.push('没有违规。', '')
  } else {
    lines.push('| 规则 | 条数 | 可修复 | 涉及文件 | 说明 |', '|---|---|---|---|---|')
    for (const rule of rules) {
      lines.push(
        `| \`${rule}\` | ${detail[rule].count} | ${detail[rule].fixable} | ${
          detail[rule].files
        } | ${escapeCell(RULE_DESCRIPTIONS[rule] ?? '')} |`,
      )
    }
    lines.push('')
  }

  const byPackage = stats.byPackage
  const packages = Object.keys(byPackage).sort(
    (a, b) => byPackage[b] - byPackage[a] || (a < b ? -1 : 1),
  )
  lines.push('## 按包', '')
  if (!packages.length) {
    lines.push('没有违规。', '')
  } else {
    lines.push('| 包 | 条数 | 占比 |', '|---|---|---|')
    for (const pkg of packages)
      lines.push(`| \`${pkg}\` | ${byPackage[pkg]} | ${percent(byPackage[pkg], total)} |`)
    lines.push('')
  }

  const duplicates = duplicateComponents(issues)
  if (duplicates.length) {
    lines.push('## 重复组件（可提升到 kit）', '')
    lines.push('| 类 | 出现的包 |', '|---|---|')
    for (const item of duplicates) lines.push(`| \`.${item.class}\` | ${item.packages.map((p) => `\`${p}\``).join('、')} |`)
    lines.push('')
  }

  const top = Object.entries(sortedCounts(result.byFile))
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, numberOr(options.topFiles, 10))
  lines.push('## 热点文件', '')
  if (!top.length) {
    lines.push('没有违规。', '')
  } else {
    lines.push('| 文件 | 条数 |', '|---|---|')
    for (const [file, count] of top) lines.push(`| \`${escapeCell(file)}\` | ${count} |`)
    lines.push('')
  }

  if (options.allow?.entries?.length) {
    lines.push('## 例外清单', '')
    lines.push('| 包 | 规则 | 状态 | 到期 | 责任人 | 理由 |', '|---|---|---|---|---|---|')
    for (const entry of options.allow.entries) {
      lines.push(
        `| \`${escapeCell(entry.package)}\` | \`${escapeCell(entry.rule)}\` | ${
          entry.status
        } | ${escapeCell(entry.until ?? '')} | ${escapeCell(entry.owner ?? '')} | ${escapeCell(
          entry.reason ?? '',
        )} |`,
      )
    }
    lines.push('')
  }

  if (options.baseline) {
    lines.push('## 基线', '')
    if (options.baseline.increased.length) {
      lines.push('| 包 | 规则 | 基线 | 当前 | 新增 |', '|---|---|---|---|---|')
      for (const entry of options.baseline.increased) {
        lines.push(
          `| \`${entry.package}\` | \`${entry.rule}\` | ${entry.baseline} | ${entry.current} | +${entry.delta} |`,
        )
      }
      lines.push('')
    } else {
      lines.push('没有新增违规。', '')
    }
    if (options.baseline.decreased.length) {
      lines.push(
        `> 下降 ${options.baseline.decreasedTotal} 条（${options.baseline.decreased.length} 处）可以 ` +
          '`baseline --update` 收紧。',
        '',
      )
    }
  }

  if (result.omitted) {
    lines.push(`> 另有 ${result.omitted} 条违规因 --max 未列出（计数仍完整）。`, '')
  }

  if (options.adoption) {
    const adoption = options.adoption
    const totals = adoption.totals ?? {}
    lines.push('## @dsh-harness/ui-react 采用', '')
    lines.push('| 指标 | 数值 |', '|---|---|')
    lines.push(`| 组件契约总数 | ${numberOr(adoption.contractCount, 0)} |`)
    lines.push(
      `| 导入 ui-react 的文件 | ${numberOr(totals.importingFiles, 0)} / ${numberOr(totals.files, 0)} |`,
    )
    lines.push(
      `| 使用中的模块 | ${numberOr(totals.modulesUsing, 0)} / ${numberOr(totals.modules, 0)} |`,
    )
    lines.push(
      `| 已迁移页面（页面组件直接 import） | ${numberOr(totals.migratedPages, 0)} / ${numberOr(totals.pages, 0)} |`,
    )
    lines.push(`| 已用契约 | ${numberOr(totals.contracts, 0)} |`)
    lines.push(`| 未映射到契约的导入符号 | ${numberOr(totals.unmappedSymbols, 0)} |`)
    lines.push(`| 覆盖共享控件告警（no-shared-override） | ${numberOr(totals.overrideFindings, 0)} |`)
    lines.push('')
    const rows = Object.values(adoption.modules ?? {}).filter(
      (item) => item.importingFiles > 0 || item.pages.length > 0,
    )
    if (rows.length) {
      lines.push('| 模块 | 导入文件 | 契约 | 页面（已迁移/总数） | 未迁移页面 | 覆盖告警 |', '|---|---|---|---|---|---|')
      for (const item of rows) {
        lines.push(
          `| \`${escapeCell(item.module)}\` | ${item.importingFiles}/${item.files} | ${
            item.contracts.length
          } | ${item.migratedPages.length}/${item.pages.length} | ${
            item.unmigratedPages.length ? item.unmigratedPages.map((key) => `\`${key}\``).join('、') : '—'
          } | ${item.overrideFindings} |`,
        )
      }
      lines.push('')
    }
    const unmapped = [
      ...new Set(
        Object.values(adoption.modules ?? {}).flatMap((item) => item.unmappedSymbols ?? []),
      ),
    ].sort()
    if (unmapped.length) {
      lines.push(
        `> 未映射到 ${numberOr(adoption.contractCount, 0)} 项契约的导入符号（组件库有导出但契约未登记，或为类型/工具）：${unmapped
          .map((name) => `\`${name}\``)
          .join('、')}`,
        '',
      )
    } else if (numberOr(adoption.contractCount, 0) > 0) {
      lines.push(
        `> 所有导入符号都能映射到 ${numberOr(adoption.contractCount, 0)} 项组件契约中的一项。`,
        '',
      )
    }
    const unused = [
      ...new Set(
        Object.values(adoption.modules ?? {}).flatMap((item) => item.unusedSymbols ?? []),
      ),
    ].sort()
    if (unused.length) {
      lines.push(`> 导入了但文件内未引用的符号：${unused.map((name) => `\`${name}\``).join('、')}`, '')
    }
  }

  lines.push('## 命令', '')
  for (const hint of options.hints ?? COMMAND_HINTS) lines.push('```bash', hint, '```')
  lines.push('')
  return lines.join('\n')
}

function sarifLevel(issue, minConfidence) {
  const confidence = numberOr(issue.confidence, 0)
  if (issue.fixable === true && confidence >= minConfidence) return 'warning'
  if (confidence >= 0.5) return 'warning'
  return 'note'
}

/**
 * SARIF 2.1.0 report for GitHub code scanning.
 *
 * @param {import('./contracts.mjs').LintResult} result
 * @param {{ max?: number, allow?: object, baseline?: object, minConfidence?: number }} [options]
 * @returns {string}
 */
export function renderSarif(result, options = {}) {
  const minConfidence = numberOr(options.minConfidence, FIX_CONFIDENCE)
  const issues = capIssues(result.issues ?? [], options.max)
  const files = new Set([...(result.files ?? [])])
  for (const issue of issues) if (issue.file) files.add(issue.file)
  const artifacts = [...files].sort().map((file) => ({ location: { uri: file } }))
  const ruleIndex = new Map(RULES.map((rule, index) => [rule, index]))

  const rules = RULES.map((rule) => ({
    id: rule,
    name: rule,
    shortDescription: { text: RULE_DESCRIPTIONS[rule] ?? rule },
    helpUri: `${TOOL.informationUri}#${rule}`,
    properties: { tags: ['design-system', 'dsh'] },
  }))

  const results = issues.map((issue) => {
    const payload = {
      ruleId: String(issue.rule ?? ''),
      ruleIndex: ruleIndex.has(String(issue.rule)) ? ruleIndex.get(String(issue.rule)) : -1,
      level: sarifLevel(issue, minConfidence),
      message: { text: String(issue.message ?? issue.rule ?? '') },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: String(issue.file ?? '') },
            region: { startLine: Math.max(1, numberOr(issue.line, 1)) },
          },
        },
      ],
      properties: {
        confidence: numberOr(issue.confidence, 0),
        fixable: issue.fixable === true,
      },
    }
    if (issue.suggestion) payload.properties.suggestion = String(issue.suggestion)
    if (issue.edit) payload.properties.edit = issue.edit
    return payload
  })

  const run = {
    tool: {
      driver: {
        name: TOOL.name,
        fullName: TOOL.fullName,
        version: TOOL.version,
        informationUri: TOOL.informationUri,
        rules,
      },
    },
    artifacts,
    results,
  }
  const emptyCount = (result.total ?? issues.length) - issues.length
  if (emptyCount > 0) run.properties = { truncated: { omitted: emptyCount } }

  return stableJson({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [run],
  })
}

/**
 * Agent report: one JSON object per line. Violations first, then allowlist
 * entries and (when a baseline was compared) one baseline line, so an agent can
 * read the failing state without a second command.
 *
 * @param {import('./contracts.mjs').LintResult} result
 * @param {{ max?: number, allow?: object, baseline?: object }} [options]
 * @returns {string}
 */
export function renderAgent(result, options = {}) {
  const issues = capIssues(result.issues ?? [], options.max)
  const lines = []
  for (const issue of issues) {
    const line = {
      type: 'violation',
      file: String(issue.file ?? ''),
      line: Math.max(1, numberOr(issue.line, 1)),
      rule: String(issue.rule ?? ''),
      message: String(issue.message ?? ''),
    }
    if (issue.suggestion) line.suggestion = String(issue.suggestion)
    line.confidence = numberOr(issue.confidence, 0)
    line.fixable = issue.fixable === true
    if (issue.edit) line.edit = issue.edit
    lines.push(JSON.stringify(line))
  }
  for (const entry of options.allow?.entries ?? []) {
    lines.push(
      JSON.stringify({
        type: 'allow',
        package: entry.package,
        rule: entry.rule,
        status: entry.status,
        until: entry.until ?? null,
        owner: entry.owner ?? null,
        reason: entry.reason ?? null,
      }),
    )
  }
  if (options.baseline) {
    lines.push(
      JSON.stringify({
        type: 'baseline',
        status: options.baseline.increased.length ? 'increased' : 'ok',
        baselineTotal: options.baseline.baselineTotal,
        currentTotal: options.baseline.currentTotal,
        increased: options.baseline.increased,
        decreased: options.baseline.decreased,
      }),
    )
  }
  if (options.adoption) {
    lines.push(
      JSON.stringify({
        type: 'adoption',
        contractCount: numberOr(options.adoption.contractCount, 0),
        totals: options.adoption.totals ?? {},
      }),
    )
  }
  return lines.length ? `${lines.join('\n')}\n` : ''
}

/**
 * Render a result in the requested format.
 *
 * @param {import('./contracts.mjs').LintResult} result
 * @param {{ format?: 'json'|'markdown'|'sarif'|'agent' } & Record<string, unknown>} [options]
 * @returns {string}
 */
export function render(result, options = {}) {
  const format = String(options.format ?? 'agent').toLowerCase()
  if (format === 'json') return renderJson(result, options)
  if (format === 'markdown' || format === 'md') return renderMarkdown(result, options)
  if (format === 'sarif') return renderSarif(result, options)
  if (format === 'agent' || format === 'jsonl') return renderAgent(result, options)
  throw new Error(`未知的报告格式：${format}（可用 json / markdown / sarif / agent）`)
}

/** Formats accepted by the CLI (`--format=`). */
export const FORMATS = ['json', 'markdown', 'sarif', 'agent']
