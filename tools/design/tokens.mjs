#!/usr/bin/env node
/**
 * Token audit / DTCG export / adoption CLI for tools/design.
 *
 *   node tools/design/tokens.mjs audit [--json]
 *   node tools/design/tokens.mjs dtcg [--out <file>] [--design stone]
 *   node tools/design/tokens.mjs adoption [--json]
 *
 * Exit codes: 0 clean, 1 audit errors, 2 usage or internal error.
 */

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { stableJson } from './lib/contracts.mjs'
import { REPO_ROOT, discoverProjects } from './lib/discover.mjs'
import { buildModel } from './lib/model.mjs'
import {
  DTCG_EXTENSION_KEY,
  auditTokens,
  resolveUIReactCss,
  toDtcg,
} from './lib/tokens.mjs'
import { adoptionReport } from './lib/adoption.mjs'

const DESIGN_SYSTEM_DIR = path.join(REPO_ROOT, 'libs', 'ui')
const DEFAULT_DTCG_OUT = path.join(DESIGN_SYSTEM_DIR, 'design', 'tokens.dtcg.json')

const USAGE = `tools/design tokens —— token 审计 / DTCG 导出 / 采用度

用法:
  node tools/design/tokens.mjs audit [--json]
  node tools/design/tokens.mjs dtcg [--out <file>] [--design stone]
  node tools/design/tokens.mjs adoption [--json]
  node tools/design/tokens.mjs --help

audit     检查主题/模式值、阶梯名一致性、WCAG 2.2 对比度，以及规范↔设计↔kit↔宿主映射
          一致性、颜色字面量、组件覆盖与生成物新鲜度；有错误退 1
dtcg      导出 DTCG-like JSON，默认 libs/ui/design/tokens.dtcg.json
adoption  统计各包 token / 原生颜色 / .ds-* / 自造组件类使用量
退出码：0 通过 / 1 审计失败 / 2 用法或内部错误`

function toPosix(value) {
  return String(value ?? '').replace(/\\/g, '/')
}

function emit(text, stream = process.stdout) {
  if (!text) return
  stream.write(text.endsWith('\n') ? text : `${text}\n`)
}

const VALUE_FLAGS = new Set(['out', 'design'])
const BOOLEAN_FLAGS = new Set(['json', 'help'])

export function parseArgs(argv) {
  const flags = {}
  const positionals = []
  const errors = []
  const args = [...argv]
  while (args.length) {
    const token = args.shift()
    if (token === '--') {
      positionals.push(...args)
      break
    }
    if (token === '-h') {
      flags.help = true
      continue
    }
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }
    const body = token.slice(2)
    const eq = body.indexOf('=')
    const name = eq === -1 ? body : body.slice(0, eq)
    let value = eq === -1 ? null : body.slice(eq + 1)
    if (BOOLEAN_FLAGS.has(name)) {
      if (value !== null) {
        errors.push(`--${name} 不接受值`)
        continue
      }
      flags[name] = true
      continue
    }
    if (!VALUE_FLAGS.has(name)) {
      errors.push(`未知参数 --${name}`)
      continue
    }
    if (value === null) {
      if (args.length && !args[0].startsWith('--')) value = args.shift()
      else {
        errors.push(`--${name} 需要一个值`)
        continue
      }
    }
    flags[name] = value
  }
  return { flags, positionals, errors }
}

function readDesignScales() {
  const dir = path.join(DESIGN_SYSTEM_DIR, 'design', 'designs')
  const maps = {}
  let names = []
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'))
  } catch {
    return maps
  }
  for (const name of names) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      const id = String(data?.id ?? name.replace(/\.json$/, ''))
      if (data?.scales && typeof data.scales === 'object') maps[id] = data.scales
    } catch {
      /* best effort: the model audit still runs without cross-design scales */
    }
  }
  return maps
}

/**
 * Build the model; fall back to the committed model.json when the design source
 * is mid-edit. Attach per-design scales from design/designs/*.json so the scale
 * parity check has real data (the model itself only stores the active design).
 */
function loadModel() {
  let model
  try {
    model = buildModel(DESIGN_SYSTEM_DIR)
  } catch (error) {
    const fallback = path.join(DESIGN_SYSTEM_DIR, 'design', 'model.json')
    try {
      model = JSON.parse(fs.readFileSync(fallback, 'utf8'))
    } catch (fallbackError) {
      throw new Error(
        `无法构建模型（${error.message}），也没有可用的 design/model.json（${fallbackError.message}）`,
      )
    }
  }
  const scalesByDesign = readDesignScales()
  return Object.keys(scalesByDesign).length ? { ...model, scalesByDesign } : model
}

async function cmdAudit(flags) {
  const model = loadModel()
  const uiReact = await resolveUIReactCss({ root: DESIGN_SYSTEM_DIR })
  const report = auditTokens(model, { root: DESIGN_SYSTEM_DIR, uiReact })
  if (flags.json) {
    emit(stableJson(report))
  } else {
    emit(
      `Token 审计：${report.summary.designs} 个设计，${report.summary.roles} 个角色，` +
        `${report.summary.contrastChecks} 项对比`,
    )
    if (report.parity.errors.length) {
      emit(`✖ 主题/阶梯问题 ${report.parity.errors.length} 项：`)
      for (const issue of report.parity.errors) emit(`  - ${issue.message}`)
    } else {
      emit('✔ 主题/模式值齐全，阶梯名一致')
    }
    for (const warning of report.warnings) emit(`提示：${warning.message}`)
    if (report.contrast.failures.length) {
      emit(`✖ 对比度未达标 ${report.contrast.failures.length} 项：`)
      for (const failure of report.contrast.failures) {
        emit(
          `  - ${failure.design} ${failure.mode} ${failure.fg}/${failure.bg}  ` +
            `${failure.fgValue} on ${failure.bgValue}  ` +
            `${failure.ratio.toFixed(2)} < ${failure.min}`,
        )
      }
    } else if (report.contrast.total) {
      emit(`✔ 对比度 ${report.contrast.passed}/${report.contrast.total} 项达标`)
    }
    if (report.contrast.invalid.length) {
      emit(`✖ 无法解析的颜色 ${report.contrast.invalid.length} 项：`)
      for (const issue of report.contrast.invalid) emit(`  - ${issue.message}`)
    }
    const shown = new Set([
      ...report.parity.errors,
      ...report.contrast.failures,
      ...report.contrast.invalid,
    ])
    const extraErrors = report.errors.filter((issue) => !shown.has(issue))
    if (extraErrors.length) {
      emit(`✖ 源一致性/字面量/覆盖错误 ${extraErrors.length} 项：`)
      for (const issue of extraErrors) emit(`  - ${issue.message}`)
    }
    const { consistency, literals, coverage, generated } = report
    const parts = []
    if (consistency.checked) {
      parts.push(`源一致性 ${report.summary.sourceChecks.consistencyErrors} 错`)
    }
    if (literals.kit.checked) {
      parts.push(
        `kit.css 颜色字面量 ${literals.kit.violations.length}（已登记例外 ${literals.kit.allowlisted.length}）`,
      )
    }
    if (literals.uiReact.checked) {
      parts.push(`UI_REACT_CSS 颜色字面量 ${literals.uiReact.violations.length}`)
    }
    if (coverage.checked) {
      parts.push(
        `kit 缺类 ${coverage.kitGaps.missingBase.length}（已登记 ${coverage.kitGaps.declared}）` +
          `、UI_REACT_CSS 辅助类 ${coverage.uiReact.helpers.length}`,
      )
    }
    if (generated.modelJson.exists) {
      parts.push(`model.json ${generated.modelJson.fresh ? '最新' : '过期'}`)
    }
    if (generated.theme.exists) {
      parts.push(`design-theme.ts ${generated.theme.fresh ? '最新' : '过期或无法核对'}`)
    }
    if (parts.length) emit(`扩展检查：${parts.join('；')}`)
    if (report.ok) emit('✔ Token 审计通过')
    else emit(`✖ Token 审计失败：${report.errors.length} 项错误`, process.stderr)
  }
  return report.ok ? 0 : 1
}

async function cmdDtcg(flags) {
  const model = loadModel()
  const design =
    typeof flags.design === 'string' && flags.design ? String(flags.design) : 'stone'
  if (Array.isArray(model.designs) && model.designs.length && !model.designs.includes(design)) {
    emit(`✖ 未知设计 ${design}（可用：${model.designs.join(' / ')}）`, process.stderr)
    return 2
  }
  const dtcg = toDtcg(model, design)
  const outPath =
    typeof flags.out === 'string' && flags.out
      ? path.resolve(process.cwd(), flags.out)
      : DEFAULT_DTCG_OUT
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, stableJson(dtcg))
  const rel = toPosix(path.relative(process.cwd(), outPath))
  const meta = dtcg.$extensions[DTCG_EXTENSION_KEY]
  const count = (group) => Object.keys(group).filter((key) => !key.startsWith('$')).length
  emit(
    `已写入 ${rel.startsWith('..') ? toPosix(outPath) : rel}（design=${meta.design}，` +
      `roles=${count(dtcg.color)}，scales=${count(dtcg.scale)}，components=${count(dtcg.component)}）`,
  )
  return 0
}

function printAdoptionTable(report) {
  const headers = [
    'package',
    'files',
    'token',
    'raw',
    'dsClass',
    'compClass',
    'layout',
    'tokenCov',
    'compCov',
  ]
  const rowOf = (bucket) => [
    bucket.package,
    String(bucket.files),
    String(bucket.tokenDeclarations),
    String(bucket.rawColorDeclarations),
    String(bucket.dsClassUses),
    String(bucket.customComponentUses),
    String(bucket.layoutClassUses),
    `${(bucket.tokenCoverage * 100).toFixed(1)}%`,
    `${(bucket.classCoverage * 100).toFixed(1)}%`,
  ]
  const rows = Object.values(report.packages).map(rowOf)
  const total = { ...report.totals, package: '(total)' }
  rows.push(rowOf(total))
  const widths = headers.map((header, i) =>
    Math.max(header.length, ...rows.map((row) => row[i].length)),
  )
  const line = (row) =>
    row
      .map((cell, i) => cell.padEnd(widths[i]))
      .join('  ')
      .trimEnd()
  emit(line(headers))
  emit(line(widths.map((width) => '-'.repeat(width))))
  for (const row of rows) emit(line(row))
}

async function cmdAdoption(flags) {
  const model = loadModel()
  const entries = discoverProjects(REPO_ROOT)
  const report = adoptionReport({
    model,
    entries,
    readFile: (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'),
  })
  if (flags.json) {
    emit(stableJson(report))
  } else {
    printAdoptionTable(report)
    for (const error of report.errors) {
      emit(`提示：${error.file}（${error.message}）`, process.stderr)
    }
  }
  return 0
}

async function dispatch(command, flags) {
  switch (command) {
    case 'audit':
      return cmdAudit(flags)
    case 'dtcg':
      return cmdDtcg(flags)
    case 'adoption':
      return cmdAdoption(flags)
    case 'help':
      emit(USAGE)
      return 0
    default:
      throw new Error(`未知子命令 ${command}`)
  }
}

/**
 * Entry point. Returns the process exit code; never calls process.exit so
 * stdout/stderr flush under a pipe.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv = process.argv.slice(2)) {
  const { flags, positionals, errors } = parseArgs(argv)
  for (const error of errors) emit(`✖ ${error}`, process.stderr)
  if (errors.length && !flags.help) {
    emit(USAGE, process.stderr)
    return 2
  }
  if (flags.help || !positionals.length) {
    emit(USAGE)
    return flags.help ? 0 : 1
  }
  const command = positionals[0]
  try {
    return await dispatch(command, flags)
  } catch (error) {
    emit(`✖ ${error instanceof Error ? error.message : String(error)}`, process.stderr)
    return 2
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      emit(`✖ ${error?.stack ?? error}`, process.stderr)
      process.exitCode = 2
    },
  )
}
