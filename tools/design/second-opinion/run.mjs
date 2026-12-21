#!/usr/bin/env node
/**
 * Cheap ast-grep "second opinion" for three design rules.
 *
 * This is deliberately not a gate and not a replacement for
 * `tools/design/cli.mjs`: it runs a second, independent parser (ast-grep) over
 * the same frontend files `discoverProjects()` already selects, then compares
 * its file/line findings with the design lint's JSON output. Disagreements are
 * evidence that the design extractor missed or double-counted a surface, not a
 * merge condition.
 *
 * Why a temp config: ast-grep rules are language-scoped (`JavaScript`,
 * `TypeScript`, `Tsx`), while a rule file has one `language:` value. The three
 * canonical rule files stay readable; this script copies them into a temp
 * directory per language, rewrites the `language:` line, and runs one scan per
 * language group. Nothing is downloaded and no dependency is added.
 *
 *   node tools/design/second-opinion/run.mjs [--json] [--strict]
 *
 * Exit codes: 0 consistent/skipped, 1 disagreement under `--strict`, 2 harness
 * or ast-grep/design-lint execution failure.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { stableJson } from '../lib/contracts.mjs'
import { REPO_ROOT, discoverProjects } from '../lib/discover.mjs'

const TOOL = 'design-second-opinion'
const VERSION = '0.1.0'

/** Rule files this harness owns. Ids must match the rule ids inside. */
const RULES = ['no-raw-color', 'no-fixed-width', 'no-tw-arbitrary']

const RULES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rules')
const RULE_FILES = ['no-raw-color.yml', 'no-fixed-width.yml', 'no-tw-arbitrary.yml']

/** ast-grep language name -> file extensions it can parse. */
const LANGUAGES = [
  { language: 'JavaScript', extensions: ['.js', '.jsx', '.mjs', '.cjs'] },
  { language: 'TypeScript', extensions: ['.ts', '.mts', '.cts'] },
  { language: 'Tsx', extensions: ['.tsx'] },
]

const INSTALL_HINT = {
  cargo: 'cargo install ast-grep',
  brew: 'brew install ast-grep',
}

function toPosix(value) {
  return String(value ?? '').replace(/\\/g, '/')
}

function emit(text, stream = process.stdout) {
  if (!text) return
  stream.write(text.endsWith('\n') ? text : `${text}\n`)
}

function usage() {
  return [
    '用法：node tools/design/second-opinion/run.mjs [--json] [--strict]',
    '',
    '  --json    机器可读输出（比较结果、两边 findings、分歧清单）',
    '  --strict  有分歧时退 1（默认只报告，退 0）',
    '  --help    显示本帮助',
    '',
    'ast-grep 不在 PATH 时跳过（退 0）。安装：',
    `  ${INSTALL_HINT.cargo}`,
    `  ${INSTALL_HINT.brew}`,
  ].join('\n')
}

function parseArgs(argv) {
  const opts = { json: false, strict: false, help: false }
  for (const arg of argv) {
    if (arg === '--json') opts.json = true
    else if (arg === '--strict') opts.strict = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else return { error: `未知参数 ${arg}` }
  }
  return { opts }
}

// ---------------------------------------------------------------------------
// ast-grep discovery
// ---------------------------------------------------------------------------

function isExecutable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false
    fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function pathDirs() {
  const seen = new Set()
  const dirs = []
  for (const entry of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (!entry || seen.has(entry)) continue
    seen.add(entry)
    dirs.push(entry)
  }
  return dirs
}

/** Probe a candidate; the Linux `sg` (setgroups) must not be mistaken for ast-grep. */
function probeAstGrep(candidate) {
  const help = spawnSync(candidate, ['--help'], {
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  })
  if (help.error || help.status !== 0) return null
  const helpText = `${help.stdout ?? ''}\n${help.stderr ?? ''}`
  if (!/ast-grep/i.test(helpText)) return null

  const version = spawnSync(candidate, ['--version'], {
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  })
  const line = `${version.stdout ?? ''}${version.stderr ?? ''}`.trim().split(/\r?\n/)[0]
  return line || 'ast-grep (version unknown)'
}

/**
 * Locate `ast-grep` (or `sg`) on PATH.
 *
 * @returns {{ bin: string, version: string } | null}
 */
export function findAstGrep() {
  const names =
    process.platform === 'win32'
      ? ['ast-grep.exe', 'ast-grep.cmd', 'sg.exe', 'sg.cmd']
      : ['ast-grep', 'sg']
  for (const name of names) {
    for (const dir of pathDirs()) {
      const candidate = path.join(dir, name)
      if (!isExecutable(candidate)) continue
      const version = probeAstGrep(candidate)
      if (version) return { bin: candidate, version }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Rule configs (one temp sgconfig per language)
// ---------------------------------------------------------------------------

function prepareRuleConfig(tmpRoot, group) {
  const dir = path.join(tmpRoot, `rules-${group.language.toLowerCase()}`)
  const rulesDir = path.join(dir, 'rules')
  fs.mkdirSync(rulesDir, { recursive: true })

  for (const file of RULE_FILES) {
    const source = fs.readFileSync(path.join(RULES_DIR, file), 'utf8')
    if (!/^language:/m.test(source)) throw new Error(`${file} 缺少 language 字段`)
    // The canonical rule is language-agnostic in content; only this field is
    // adapted so one YAML can be reused for JS / TS / TSX.
    const adapted = source.replace(/^language:[ \t]*\S+[ \t]*$/m, `language: ${group.language}`)
    fs.writeFileSync(path.join(rulesDir, file), adapted)
  }

  const configPath = path.join(dir, 'sgconfig.yml')
  fs.writeFileSync(configPath, 'ruleDirs:\n  - rules\n')
  return configPath
}

// ---------------------------------------------------------------------------
// Running the two checkers
// ---------------------------------------------------------------------------

function normalizeFile(file) {
  if (!file) return ''
  const abs = path.isAbsolute(file) ? file : path.resolve(REPO_ROOT, file)
  const rel = path.relative(REPO_ROOT, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return toPosix(file)
  return toPosix(rel)
}

function normalizeAstGrepHit(hit) {
  const line = Number(hit?.range?.start?.line)
  return {
    source: 'ast-grep',
    file: normalizeFile(hit?.file ?? ''),
    line: Number.isFinite(line) ? line + 1 : 1,
    rule: String(hit?.ruleId ?? hit?.rule ?? ''),
    message: String(hit?.message ?? '').trim(),
    severity: String(hit?.severity ?? 'warning'),
  }
}

function scanLanguage(bin, configPath, files) {
  const result = spawnSync(bin, ['scan', '--config', configPath, '--json', ...files], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 128 * 1024 * 1024,
  })
  if (result.error) throw new Error(`ast-grep 启动失败：${result.error.message}`)
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''}${result.stdout ?? ''}`
      .trim()
      .split(/\r?\n/)
      .slice(0, 3)
      .join(' | ')
    throw new Error(`ast-grep scan 退出码 ${result.status}${detail ? `：${detail}` : ''}`)
  }
  const raw = String(result.stdout ?? '').trim()
  if (!raw) return []
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`ast-grep JSON 解析失败：${error.message}`)
  }
  if (!Array.isArray(parsed)) throw new Error('ast-grep --json 输出不是数组')
  return parsed.map(normalizeAstGrepHit).filter((hit) => hit.file && RULES.includes(hit.rule))
}

function runDesignLint() {
  const result = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'tools/design/cli.mjs'), 'lint', '--all', '--json'],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 128 * 1024 * 1024,
    },
  )
  if (result.error) {
    return { error: `无法运行 design lint：${result.error.message}`, findings: [], total: null }
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '')
      .trim()
      .split(/\r?\n/)
      .slice(0, 3)
      .join(' | ')
    return {
      error: `design lint 退出码 ${result.status}${detail ? `：${detail}` : ''}`,
      findings: [],
      total: null,
    }
  }
  let data
  try {
    data = JSON.parse(String(result.stdout ?? ''))
  } catch (error) {
    return { error: `design lint JSON 解析失败：${error.message}`, findings: [], total: null }
  }
  const findings = (Array.isArray(data.issues) ? data.issues : [])
    .map((issue) => ({
      source: 'design-lint',
      file: normalizeFile(issue?.file ?? ''),
      line: Math.max(1, Number(issue?.line) || 1),
      rule: String(issue?.rule ?? ''),
      message: String(issue?.message ?? '').trim(),
    }))
    .filter((issue) => issue.file && RULES.includes(issue.rule))
  return {
    error: null,
    findings,
    total: Number.isFinite(Number(data.total)) ? Number(data.total) : findings.length,
  }
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

function byLine(a, b) {
  return a.line - b.line
}

function sortFindings(list) {
  return [...list].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) ||
      a.line - b.line ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  )
}

function countBy(list, key) {
  const counts = {}
  for (const item of list) counts[item[key]] = (counts[item[key]] ?? 0) + 1
  const out = {}
  for (const name of Object.keys(counts).sort()) out[name] = counts[name]
  return out
}

/** Pair design-lint findings with the nearest ast-grep finding, per bucket. */
function pairNearest(astList, designList) {
  const usedAst = new Set()
  const usedDesign = new Set()
  const pairs = []
  for (const design of designList) {
    let best = -1
    let bestDistance = Infinity
    for (let i = 0; i < astList.length; i++) {
      if (usedAst.has(i)) continue
      const distance = Math.abs(astList[i].line - design.line)
      if (distance < bestDistance) {
        bestDistance = distance
        best = i
      }
    }
    if (best !== -1) {
      usedAst.add(best)
      usedDesign.add(design)
      pairs.push([astList[best], design])
    }
  }
  return {
    pairs,
    astLeft: astList.filter((_, index) => !usedAst.has(index)),
    designLeft: designList.filter((item) => !usedDesign.has(item)),
  }
}

/**
 * Compare the two finding lists.
 *
 * Primary bucket is `file + rule`: equal counts mean both extractors saw the
 * same surfaces even when their line numbers differ (multi-line template
 * strings make ast-grep report the literal's first line while the design lint
 * reports the declaration). A count difference is the real disagreement; line
 * drift inside an agreeing bucket is reported only as a debugging clue.
 *
 * @param {Array<object>} astGrepFindings
 * @param {Array<object>} designFindings
 * @returns {{ matched: number, astGrepOnly: object[], designLintOnly: object[], countDiffs: object[], lineDrift: object[] }}
 */
export function compareFindings(astGrepFindings, designFindings) {
  const buckets = new Map()
  const bucketOf = (finding) => {
    const key = `${finding.file}\u0000${finding.rule}`
    if (!buckets.has(key)) {
      buckets.set(key, {
        file: finding.file,
        rule: finding.rule,
        astGrep: [],
        designLint: [],
      })
    }
    return buckets.get(key)
  }
  for (const finding of astGrepFindings) bucketOf(finding).astGrep.push(finding)
  for (const finding of designFindings) bucketOf(finding).designLint.push(finding)

  const astGrepOnly = []
  const designLintOnly = []
  const countDiffs = []
  const lineDrift = []
  let matched = 0

  const ordered = [...buckets.values()].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  )
  for (const bucket of ordered) {
    const ast = [...bucket.astGrep].sort(byLine)
    const design = [...bucket.designLint].sort(byLine)
    const { pairs, astLeft, designLeft } = pairNearest(ast, design)
    matched += pairs.length
    astGrepOnly.push(...astLeft)
    designLintOnly.push(...designLeft)

    if (ast.length !== design.length) {
      countDiffs.push({
        file: bucket.file,
        rule: bucket.rule,
        astGrep: ast.length,
        designLint: design.length,
        delta: ast.length - design.length,
      })
    }
    for (const [astFinding, designFinding] of pairs) {
      if (astFinding.line !== designFinding.line) {
        lineDrift.push({
          file: bucket.file,
          rule: bucket.rule,
          astGrepLine: astFinding.line,
          designLintLine: designFinding.line,
          delta: designFinding.line - astFinding.line,
        })
      }
    }
  }

  return {
    matched,
    astGrepOnly: sortFindings(astGrepOnly),
    designLintOnly: sortFindings(designLintOnly),
    countDiffs,
    lineDrift: lineDrift.sort(
      (a, b) =>
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
        (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) ||
        a.astGrepLine - b.astGrepLine,
    ),
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function formatFinding(finding) {
  return `${finding.file}:${finding.line}  ${finding.rule}  ${finding.message}`
}

function humanReport(payload) {
  const lines = []
  lines.push('设计 second opinion（advisory，不是门禁）')
  lines.push(`ast-grep: ${payload.astGrep.version} (${payload.astGrep.binary})`)
  lines.push(
    `文件: ${payload.files.count}` +
      (payload.languages.length
        ? `（${payload.languages.map((group) => `${group.language} ${group.files}`).join(' · ')}）`
        : ''),
  )
  lines.push(`规则: ${payload.rules.join(', ')}`)
  lines.push(
    `ast-grep: ${payload.astGrep.findings} 条 / design-lint: ${payload.designLint.findings} 条 / 匹配: ${payload.agreement.matched} 条`,
  )
  if (payload.designLint.error) {
    lines.push(`⚠ design lint 不可用：${payload.designLint.error}`)
  }
  if (payload.disagreement) {
    lines.push('')
    lines.push('✖ 发现分歧（只作证据，不阻塞）：')
    if (payload.agreement.astGrepOnly.length) {
      lines.push('')
      lines.push(...renderFindingBlock('仅 ast-grep', payload.agreement.astGrepOnly))
    }
    if (payload.agreement.designLintOnly.length) {
      lines.push('')
      lines.push(...renderFindingBlock('仅 design-lint', payload.agreement.designLintOnly))
    }
    if (payload.agreement.countDiffs.length) {
      lines.push('')
      lines.push('计数差：')
      for (const diff of payload.agreement.countDiffs) {
        lines.push(
          `  ${diff.file}  ${diff.rule}  ast-grep=${diff.astGrep} design-lint=${diff.designLint} (${
            diff.delta >= 0 ? '+' : ''
          }${diff.delta})`,
        )
      }
    }
  } else if (!payload.designLint.error) {
    lines.push('')
    lines.push('✔ 三条规则上两边计数一致；没有发现提取器偏差。')
  }
  if (payload.agreement.lineDrift.length) {
    lines.push('')
    lines.push(
      `行号漂移（${payload.agreement.lineDrift.length}，多行模板字符串常见，仅供排查，不计入分歧）：`,
    )
    for (const drift of payload.agreement.lineDrift.slice(0, 20)) {
      lines.push(
        `  ${drift.file}  ${drift.rule}  ast-grep:${drift.astGrepLine} design-lint:${
          drift.designLintLine
        } (${drift.delta >= 0 ? '+' : ''}${drift.delta})`,
      )
    }
    if (payload.agreement.lineDrift.length > 20) {
      lines.push(`  … 另有 ${payload.agreement.lineDrift.length - 20} 条（见 --json）`)
    }
  }
  lines.push('')
  lines.push(
    '提示：分歧说明两套提取路径对同一文件的判断不同，先查 tools/design/lib/extract 是否漏了字符串/模板串。',
  )
  return lines.join('\n')
}

/** Human-readable finding block as an array so it can be spread into lines. */
function renderFindingBlock(label, findings) {
  const lines = [`${label}（${findings.length}）：`]
  const limit = 40
  for (const finding of findings.slice(0, limit)) lines.push(`  ${formatFinding(finding)}`)
  if (findings.length > limit) lines.push(`  … 另有 ${findings.length - limit} 条（见 --json）`)
  return lines
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function skippedPayload(fileCount) {
  return {
    tool: TOOL,
    version: VERSION,
    skipped: true,
    reason: 'ast-grep-not-found',
    installHint: INSTALL_HINT,
    files: { count: fileCount },
    rules: RULES,
    disagreement: false,
  }
}

export function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv)
  if (parsed.error) {
    emit(`用法错误：${parsed.error}`, process.stderr)
    emit(usage(), process.stderr)
    return 2
  }
  const opts = parsed.opts
  if (opts.help) {
    emit(usage())
    return 0
  }

  const files = discoverProjects(REPO_ROOT).map((entry) => entry.file)
  const astGrep = findAstGrep()

  if (!astGrep) {
    if (opts.json) emit(stableJson(skippedPayload(files.length)))
    else {
      emit('ast-grep 未安装，跳过 second-opinion（不是失败）。')
      emit(`安装：${INSTALL_HINT.cargo}  或  ${INSTALL_HINT.brew}`)
    }
    return 0
  }

  const groups = LANGUAGES.map((language) => ({
    ...language,
    files: files.filter((file) => language.extensions.includes(path.extname(file).toLowerCase())),
  })).filter((group) => group.files.length > 0)

  const astFindings = []
  if (groups.length) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-design-second-opinion-'))
    try {
      for (const group of groups) {
        const configPath = prepareRuleConfig(tmpRoot, group)
        astFindings.push(...scanLanguage(astGrep.bin, configPath, group.files))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (opts.json) {
        emit(
          stableJson({
            tool: TOOL,
            version: VERSION,
            skipped: false,
            error: message,
            disagreement: false,
          }),
        )
      } else {
        emit(`second-opinion 失败：${message}`, process.stderr)
      }
      return 2
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  }

  const designLint = runDesignLint()
  const agreement = compareFindings(astFindings, designLint.findings)
  const disagreement = agreement.astGrepOnly.length > 0 || agreement.designLintOnly.length > 0

  const payload = {
    tool: TOOL,
    version: VERSION,
    skipped: false,
    mode: opts.strict ? 'strict' : 'advisory',
    astGrep: {
      binary: astGrep.bin,
      version: astGrep.version,
      findings: astFindings.length,
      byRule: countBy(astFindings, 'rule'),
      byFile: countBy(astFindings, 'file'),
    },
    designLint: {
      command: 'node tools/design/cli.mjs lint --all --json',
      findings: designLint.findings.length,
      total: designLint.total,
      error: designLint.error,
      byRule: countBy(designLint.findings, 'rule'),
      byFile: countBy(designLint.findings, 'file'),
    },
    rules: RULES,
    files: { count: files.length, paths: files },
    languages: groups.map((group) => ({
      language: group.language,
      files: group.files.length,
    })),
    agreement,
    disagreement,
    degraded: Boolean(designLint.error),
  }

  if (opts.json) emit(stableJson(payload))
  else emit(humanReport(payload))

  if (designLint.error) return 2
  if (opts.strict && disagreement) return 1
  return 0
}

const invokedDirectly =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) process.exitCode = main()
