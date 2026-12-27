#!/usr/bin/env node
/**
 * CLI for tools/design.
 *
 *   node tools/design/cli.mjs lint --all|--affected|--project <dir> [--json] [--fail]
 *                                 [--format=agent|markdown|sarif|json] [--max N]
 *   node tools/design/cli.mjs fix --all|--affected|--project <dir> [--write] [--rules=a,b] [--json]
 *   node tools/design/cli.mjs baseline [--update [--force]] [--project <dir>] [--json]
 *   node tools/design/cli.mjs report [--format=markdown|sarif|json|agent] [--out <file>] [--max N]
 *   node tools/design/cli.mjs entries [--check] [--json] [--root <dir>]
 *   node tools/design/cli.mjs model [--out <file>]
 *
 * Everything is repo-relative: `--project` is resolved against the current
 * directory (so `cwd={projectRoot}` + `--project .` from an Nx target works),
 * while file paths are reported relative to the repository root so a report can
 * be committed and diffed.
 *
 * Discovery scope (see `lib/discover.mjs` + `lib/contracts.mjs`):
 *
 *   packages/<name>  `client.js`, `web/**`, `client/**`, `src/client/**`  (FRONTEND_GLOBS)
 *   libs/<name>      `src/**` except `src/generated/**`                    (LIB_FRONTEND_GLOBS)
 *   modules/<id>     `src/client/**` only — host root and `shared/` are    (MODULE_FRONTEND_GLOBS)
 *                    node code and carry no CSS
 *
 * A project is the key the baseline / allowlist / report group by, so the three
 * trees all get their own ratchet: `libs/ui` and `modules/shell` no longer fall
 * into `other`. `packages/*` globs are unchanged, and `generated/` directories
 * are never scanned or rewritten.
 *
 * Exit codes: 0 clean/pass, 1 policy failure (`lint --fail`, baseline increase,
 * failed post-write regression), 2 usage or internal error.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

import {
  ALLOWLIST_PATH,
  CLI,
  RULES,
  isWorkspaceProject,
  packageOf,
  stableJson,
} from './lib/contracts.mjs'
import {
  REPO_ROOT,
  discoverProjects,
  isExcludedProject,
  isFrontendSource,
  isGenerated,
  isVendored,
  projectKindOf,
} from './lib/discover.mjs'
import { MODEL_PATH, buildModel, writeModel } from './lib/model.mjs'
import { extractFile } from './lib/extract/index.mjs'
import { runRules } from './lib/rules/index.mjs'
import { lineAt } from './lib/parse.mjs'
import { DEFAULT_FIX_POLICY, MIN_CONFIDENCE, atomicWrite, normalizeRuleFilter, planFixes, unifiedDiff } from './lib/fix/index.mjs'
import {
  compare,
  countsOf,
  isIsoDate,
  mergeScoped,
  readBaseline,
  scopedPackagesOf,
  summaryOf,
  writeBaseline,
} from './lib/baseline.mjs'
import { FORMATS, render, summarize } from './lib/report.mjs'
import { checkEntries, formatEntries } from './lib/entries.mjs'
import { uiReactAdoption } from './lib/adoption.mjs'

const DESIGN_SYSTEM_DIR = path.join(REPO_ROOT, 'libs', 'ui')
const SKIP_DIRS = new Set(['node_modules', '.git', '.nx', '.cache', 'coverage', '.turbo'])

/** A command-line contract violation (bad flag, unknown command) → exit 2. */
export class UsageError extends Error {
  constructor(message, hint) {
    super(message)
    this.name = 'UsageError'
    this.hint = hint
  }
}

function toPosix(value) {
  return String(value ?? '').replace(/\\/g, '/')
}

function numberOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function repoPath(file) {
  return path.join(REPO_ROOT, file)
}

function readRepoFile(file) {
  return fs.readFileSync(repoPath(file), 'utf8')
}

/** Write to stdout without losing a trailing newline. */
function emit(text, stream = process.stdout) {
  if (!text) return
  stream.write(text.endsWith('\n') ? text : `${text}\n`)
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

const VALUE_FLAGS = new Set(['project', 'format', 'max', 'out', 'rules', 'min-confidence', 'root'])
const BOOLEAN_FLAGS = new Set([
  'all',
  'affected',
  'json',
  'fail',
  'write',
  'dry-run',
  'update',
  'force',
  'help',
  'quiet',
  'check',
  'changed-lines',
  'trace',
])

/**
 * Minimal parser: `--flag`, `--flag=value` and `--flag value` (for the flags that
 * take a value). Repeatable flags (`--project`, `--rules`) accumulate into arrays.
 */
export function parseArgs(argv) {
  const flags = {}
  const positionals = []
  const errors = []
  const args = [...argv]
  while (args.length) {
    const token = args[0]
    args.shift()
    if (token === '--') {
      positionals.push(...args)
      break
    }
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }
    const body = token.slice(2)
    const eq = body.indexOf('=')
    const name = eq === -1 ? body : body.slice(0, eq)
    let value = eq === -1 ? null : body.slice(eq + 1)
    if (value === null && VALUE_FLAGS.has(name)) {
      if (args.length && !args[0].startsWith('--')) value = args.shift()
      else {
        errors.push(`--${name} 需要一个值`)
        continue
      }
    }
    if (value !== null && !VALUE_FLAGS.has(name)) {
      errors.push(`--${name} 不接受值`)
      continue
    }
    if (VALUE_FLAGS.has(name) && value === null) {
      errors.push(`--${name} 需要一个值`)
      continue
    }
    if (name === 'project' || name === 'rules') {
      flags[name] = [...(flags[name] ?? []), value]
      continue
    }
    flags[name] = value === null ? true : value
  }
  return { flags, positionals, errors }
}

// ---------------------------------------------------------------------------
// Project / file selection
// ---------------------------------------------------------------------------

function walkFiles(absDir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walkFiles(path.join(absDir, entry.name), out)
    } else if (entry.isFile()) {
      out.push(path.join(absDir, entry.name))
    }
  }
  return out
}

/**
 * Frontend entries under one directory, labelled repo-relative. A package root
 * uses the same discovery as `--all`; a nested directory keeps its package label.
 */
function entriesUnderDir(absDir) {
  const rel = toPosix(path.relative(REPO_ROOT, absDir))
  if (rel === '') return { entries: discoverProjects(REPO_ROOT), skipped: [] }
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new UsageError(`--project 目录不在仓库内：${absDir}`)
  }
  const entries = []
  const skipped = []
  const projectDir = rel.match(/^(?:packages|libs|modules)\/[^/]+/)?.[0]
  if (projectDir && isExcludedProject(projectDir.split('/')[1])) {
    skipped.push({ file: projectDir, reason: 'excluded-project' })
    return { entries, skipped }
  }
  for (const abs of walkFiles(absDir)) {
    const file = toPosix(path.relative(REPO_ROOT, abs))
    const pkg = packageOf(file)
    // Inside a project the matcher sees project-relative paths and the project's
    // kind decides which globs apply; a plain directory (a fixture, a single
    // plugin folder) acts as its own `packages/*`-style root.
    const matchPath = pkg ? file.slice(pkg.length + 1) : toPosix(path.relative(absDir, abs))
    if (!isFrontendSource(matchPath, pkg ? projectKindOf(pkg) : 'package')) continue
    if (isVendored(file)) {
      skipped.push({ file, reason: 'vendored' })
      continue
    }
    if (isGenerated(file)) {
      skipped.push({ file, reason: 'generated' })
      continue
    }
    entries.push({ file, package: pkg ?? rel })
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { entries, skipped }
}

/** Run git, returning trimmed stdout or null when git/ref is unavailable. */
function git(args) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

/**
 * `--affected`: projects touched relative to `origin/main`, plus the work tree.
 * Project keys are `packages/x`, `libs/x` and `modules/x` (`packageOf`), so a
 * change under `libs/ui` or `modules/<id>/src/client` selects that project.
 */
export function affectedProjects() {
  const base = git(['merge-base', 'origin/main', 'HEAD'])
  const changed = new Set()
  if (base) {
    for (const args of [
      ['diff', '--name-only', '--diff-filter=ACMR', base, 'HEAD'],
      ['diff', '--name-only', '--diff-filter=ACMR'],
      ['diff', '--name-only', '--cached', '--diff-filter=ACMR'],
      ['ls-files', '--others', '--exclude-standard'],
    ]) {
      const out = git(args)
      if (out === null) continue
      for (const file of out.split('\n').filter(Boolean)) changed.add(toPosix(file))
    }
  }
  if (!changed.size) return 'all'
  for (const file of changed) {
    if (
      file === 'nx.json' ||
      file === 'package.json' ||
      file === 'pnpm-workspace.yaml' ||
      file.startsWith('tools/design/') ||
      file.startsWith('design/') ||
      /^libs\/[^/]+\/(?:spec|design)\//.test(file)
    ) {
      return 'all'
    }
  }
  const packages = new Set()
  for (const file of changed) {
    const pkg = packageOf(file)
    if (pkg && isWorkspaceProject(pkg)) packages.add(pkg)
  }
  return [...packages].sort()
}

/**
 * Resolve the scan target from flags. `--all` wins over `--affected` over
 * `--project`; with no selection flag the whole workspace is scanned.
 *
 * @param {Record<string, any>} flags
 * @returns {{ scope: 'all'|'affected'|'project', entries: Array<{ file: string, package: string }>, skipped: Array<{ file: string, reason: string }>, packages: string[] }}
 */
export function collectEntries(flags, root = REPO_ROOT) {
  const hasProject = Array.isArray(flags.project) && flags.project.length > 0
  const scope = flags.all ? 'all' : flags.affected ? 'affected' : hasProject ? 'project' : 'all'
  if (scope === 'all') {
    const entries = discoverProjects(root)
    return {
      scope,
      entries,
      skipped: [],
      packages: [...new Set(entries.map((e) => e.package))].sort(),
    }
  }
  if (scope === 'affected') {
    const targets = affectedProjects()
    if (targets === 'all') {
      const entries = discoverProjects(root)
      return {
        scope,
        entries,
        skipped: [],
        packages: [...new Set(entries.map((e) => e.package))].sort(),
      }
    }
    const all = discoverProjects(root)
    const entries = all.filter((entry) => targets.includes(entry.package))
    return {
      scope,
      entries,
      skipped: [],
      packages: [...new Set(entries.map((e) => e.package))].sort(),
    }
  }
  const merged = { entries: [], skipped: [], packages: [] }
  for (const raw of flags.project) {
    if (typeof raw !== 'string' || !raw.trim()) throw new UsageError('--project 需要一个目录')
    const abs = path.resolve(process.cwd(), raw)
    const got = entriesUnderDir(abs)
    merged.entries.push(...got.entries)
    merged.skipped.push(...got.skipped)
  }
  merged.entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  merged.packages = [...new Set(merged.entries.map((e) => e.package))].sort()
  return { scope, ...merged }
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

let cachedModel = null

/**
 * Build the model from `design/ui-spec.json`; when the source is mid-edit (or
 * broken), fall back to the committed `design/model.json` so the CLI keeps
 * working and says so on stderr.
 */
export function loadModel({ quiet = false } = {}) {
  if (cachedModel) return cachedModel
  try {
    cachedModel = buildModel(DESIGN_SYSTEM_DIR)
    return cachedModel
  } catch (error) {
    const fallback = path.join(DESIGN_SYSTEM_DIR, MODEL_PATH)
    try {
      cachedModel = JSON.parse(fs.readFileSync(fallback, 'utf8'))
      if (!quiet) {
        emit(`提示：buildModel 失败（${error.message}），已回退到 ${MODEL_PATH}`, process.stderr)
      }
      return cachedModel
    } catch (fallbackError) {
      throw new Error(
        `无法构建模型（${error.message}），也没有可用的 ${MODEL_PATH}（${fallbackError.message}）`,
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Lint pipeline
// ---------------------------------------------------------------------------

function normalizeViolation(violation, file, source) {
  const rule = String(violation?.rule ?? '')
  if (!RULES.includes(rule)) {
    throw new UsageError(`规则 "${rule}" 不在 contracts.RULES 里（${file}）`)
  }
  const edit =
    violation?.edit && typeof violation.edit === 'object'
      ? {
          start: numberOr(violation.edit.start, 0),
          end: numberOr(violation.edit.end, 0),
          text: String(violation.edit.text ?? ''),
        }
      : undefined
  let line = numberOr(violation?.line, 0)
  if (line < 1 && edit) line = lineAt(source, edit.start)
  if (line < 1) line = 1
  return {
    file: String(violation?.file ?? file),
    line,
    rule,
    message: String(violation?.message ?? rule),
    ...(violation?.suggestion ? { suggestion: String(violation.suggestion) } : {}),
    confidence: Math.max(0, Math.min(1, numberOr(violation?.confidence, 0))),
    fixable: violation?.fixable === true,
    ...(violation?.tier ? { tier: String(violation.tier) } : {}),
    ...(violation?.colorTier ? { colorTier: String(violation.colorTier) } : {}),
    ...(Number.isFinite(violation?.alpha) ? { alpha: Number(violation.alpha) } : {}),
    ...(Number.isFinite(violation?.literalCount) ? { literalCount: Number(violation.literalCount) } : {}),
    ...(Number.isFinite(violation?.delta) ? { delta: Number(violation.delta) } : {}),
    ...(edit ? { edit } : {}),
  }
}

/**
 * Extract + run rules over the selected files.
 *
 * @returns {{
 *   files: string[],
 *   issues: Array<import('./contracts.mjs').Violation>,
 *   texts: Map<string, string>,
 *   blocks: Map<string, import('./contracts.mjs').StyleBlock[]>,
 *   errors: Array<{ file: string, error: string }>
 * }}
 */
export function scan(entries, options = {}) {
  const model = options.model ?? loadModel(options)
  const files = []
  const issues = []
  const texts = new Map()
  const blocks = new Map()
  const errors = []
  for (const entry of entries) {
    let text
    try {
      text = readRepoFile(entry.file)
    } catch (error) {
      errors.push({ file: entry.file, error: `读不了文件：${error.message}` })
      continue
    }
    files.push(entry.file)
    texts.set(entry.file, text)
    let found
    try {
      const extracted = extractFile(entry.file, text)
      blocks.set(entry.file, extracted)
      found = runRules({ model, file: entry.file, blocks: extracted, source: text })
    } catch (error) {
      throw new Error(`规则在 ${entry.file} 上出错：${error.message}`)
    }
    for (const violation of found ?? [])
      issues.push(normalizeViolation(violation, entry.file, text))
  }
  issues.sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  )
  return { files, issues, texts, blocks, errors }
}

/**
 * Apply `design/lint-allow.json`: one valid entry exempts one finding of the
 * same package + rule, in file/line order, first come first served. Entries that
 * are missing `reason`/`owner`/`until` (or use an unknown rule) are invalid and
 * exempt nothing; entries past `until` are expired and exempt nothing.
 *
 * @param {Array<import('./contracts.mjs').Violation>} issues
 * @param {{ root?: string, today?: string }} [options]
 */
export function applyAllowlist(issues, options = {}) {
  const root = options.root ?? REPO_ROOT
  const today = options.today ?? new Date().toISOString().slice(0, 10)
  const file = path.join(root, ALLOWLIST_PATH)
  let parsed = null
  let error = null
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (readError) {
    if (readError.code !== 'ENOENT') error = `例外清单读不了：${readError.message}`
  }
  const rawPackages =
    parsed && typeof parsed === 'object' && parsed.packages && typeof parsed.packages === 'object'
      ? parsed.packages
      : {}

  const entries = []
  for (const pkg of Object.keys(rawPackages).sort()) {
    const rules = rawPackages[pkg]?.rules
    if (!rules || typeof rules !== 'object') continue
    for (const rule of Object.keys(rules).sort()) {
      const list = rules[rule]
      if (!Array.isArray(list)) continue
      list.forEach((entry, index) => {
        const raw = entry && typeof entry === 'object' ? entry : {}
        let status = 'active'
        let invalidReason = null
        if (!String(raw.reason ?? '').trim()) {
          status = 'invalid'
          invalidReason = 'reason 缺失'
        } else if (!String(raw.owner ?? '').trim()) {
          status = 'invalid'
          invalidReason = 'owner 缺失'
        } else if (!isIsoDate(raw.until)) {
          status = 'invalid'
          invalidReason = 'until 不是合法日期'
        } else if (!RULES.includes(rule)) {
          status = 'invalid'
          invalidReason = `规则 "${rule}" 不在 RULES 里`
        } else if (String(raw.until) < today) {
          status = 'expired'
        }
        entries.push({
          package: pkg,
          rule,
          index,
          status,
          ...(invalidReason ? { invalidReason } : {}),
          reason: String(raw.reason ?? ''),
          owner: String(raw.owner ?? ''),
          until: String(raw.until ?? ''),
        })
      })
    }
  }

  const exempt = new Set()
  const groups = new Map()
  for (const entry of entries) {
    if (entry.status !== 'active') continue
    const key = `${entry.package}\u0000${entry.rule}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }
  for (const [key, activeEntries] of groups) {
    const [pkg, rule] = key.split('\u0000')
    const candidates = issues
      .filter((issue) => (packageOf(issue.file) ?? '') === pkg && issue.rule === rule)
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line)
    const count = Math.min(activeEntries.length, candidates.length)
    for (let i = 0; i < count; i++) {
      exempt.add(candidates[i])
    }
    for (let i = 0; i < activeEntries.length; i++) {
      activeEntries[i].matched =
        i < count ? { file: candidates[i].file, line: candidates[i].line } : null
    }
  }

  const kept = issues.filter((issue) => !exempt.has(issue))
  const status = (value) => entries.filter((entry) => entry.status === value).length
  return {
    path: toPosix(path.relative(root, file)),
    exists: parsed !== null,
    error,
    entries,
    kept,
    exempted: issues.length - kept.length,
    invalid: status('invalid'),
    expired: status('expired'),
    active: status('active'),
    today,
  }
}

/** Lint result built from full (already allow-filtered) issues plus a display cap. */
export function buildResult(files, issues, max = 0) {
  const byRule = {}
  const byFile = {}
  for (const issue of issues) {
    byRule[issue.rule] = (byRule[issue.rule] ?? 0) + 1
    byFile[issue.file] = (byFile[issue.file] ?? 0) + 1
  }
  const sortedRule = {}
  for (const key of Object.keys(byRule).sort()) sortedRule[key] = byRule[key]
  const sortedFile = {}
  for (const key of Object.keys(byFile).sort()) sortedFile[key] = byFile[key]
  const limit = numberOr(max, 0)
  const shown = limit > 0 ? issues.slice(0, Math.trunc(limit)) : issues
  return {
    total: issues.length,
    files: [...files],
    byRule: sortedRule,
    byFile: sortedFile,
    issues: shown,
    omitted: issues.length - shown.length,
    // Aggregates from the full list, so `--max` only trims the listing.
    stats: summarize(issues),
  }
}

/** Everything lint/fix/baseline/report share: entries → scan → allowlist. */
function prepare(flags) {
  const selection = collectEntries(flags)
  const scanResult = scan(selection.entries, { quiet: flags.quiet })
  const allow = applyAllowlist(scanResult.issues)
  return { selection, scan: scanResult, allow }
}

function formatOf(flags, fallback = 'agent') {
  if (typeof flags.format === 'string' && flags.format) return String(flags.format).toLowerCase()
  return flags.json ? 'json' : fallback
}

// ---------------------------------------------------------------------------
// lint
// ---------------------------------------------------------------------------

function baselineScope(selection, baseline) {
  const pkgs = selection?.packages || []
  if (!pkgs.length) return new Set()
  const known = new Set(Object.keys(baseline.packages || {}))
  const workspacePkg = pkgs.some((p) => isWorkspaceProject(p))
  if (!workspacePkg && !pkgs.some((p) => known.has(p))) return new Set()
  return new Set(pkgs)
}

function lintPolicyFail(flags, fullIssues, result, baseline, scope = null) {
  if (!flags.fail) return { fail: false, reason: null }
  if (scope && scope.size === 0) {
    return {
      fail: result.total > 0,
      reason: result.total > 0 ? `共 ${result.total} 条违规（非工作区包，全部计入）` : null,
    }
  }
  if (baseline.exists && !baseline.error) {
    const comparison = compare(countsOf(fullIssues), baseline.packages, scope)
    if (comparison.increased.length) {
      return {
        fail: true,
        reason: `较基线新增 ${comparison.increasedTotal} 条（${comparison.increased.length} 处）`,
      }
    }
    // A baseline exists and nothing got worse: existing debt is accepted.
    return { fail: false, reason: null }
  }
  return {
    fail: result.total > 0,
    reason: result.total > 0 ? `共 ${result.total} 条违规（没有基线，全部计入）` : null,
  }
}

async function cmdLint(flags) {
  const { selection, scan: scanResult, allow } = prepare(flags)
  const format = formatOf(flags)
  if (format !== 'markdown' && !FORMATS.includes(format) && format !== 'md') {
    throw new UsageError(`未知格式 ${format}（可用 ${FORMATS.join(' / ')}）`)
  }
  const result = buildResult(scanResult.files, allow.kept, flags.max)
  const baseline = readBaseline(REPO_ROOT)
  if (baseline.error) throw new Error(baseline.error)
  const scope = baseline.exists && !baseline.error ? baselineScope(selection, baseline) : null
  const policy = lintPolicyFail(flags, allow.kept, result, baseline, scope)

  const comparison =
    baseline.exists && !baseline.error
      ? compare(countsOf(allow.kept), baseline.packages, scope)
      : undefined

  const allowInfo =
    allow.entries.length || allow.error
      ? {
          exempted: allow.exempted,
          invalid: allow.invalid,
          expired: allow.expired,
          entries: allow.entries,
        }
      : undefined

  let text = render(result, {
    format: format === 'md' ? 'markdown' : format,
    max: flags.max,
    allow: allowInfo,
    baseline: comparison,
  })

  // `lint --all` also gates entry consistency: module.json pages, the K13
  // catalog, page markers and visual targets must agree. Structured output
  // (json/sarif) keeps stdout valid and sends the entries report to stderr.
  let entriesFail = false
  let entriesCount = 0
  let entriesSummary = ''
  if (selection.scope === 'all') {
    const entries = await checkEntries({ root: REPO_ROOT })
    if (!entries.ok) {
      entriesFail = true
      entriesCount = entries.issues.length + entries.errors.length
      entriesSummary = formatEntries(entries)
    }
  }
  if (entriesFail) {
    if (format === 'json' || format === 'sarif') emit(entriesSummary, process.stderr)
    else text = `${text}\n\n${entriesSummary}`
  }
  emit(text)

  for (const error of scanResult.errors)
    emit(`提示：跳过 ${error.file}（${error.error}）`, process.stderr)
  if (allow.error) emit(`提示：${allow.error}`, process.stderr)
  const reasons = []
  if (policy.fail) reasons.push(policy.reason)
  if (entriesFail && flags.fail) reasons.push(`入口一致性 ${entriesCount} 项未通过`)
  if (reasons.length) emit(`✖ lint 失败：${reasons.join('；')}`, process.stderr)
  return reasons.length ? 1 : 0
}

// ---------------------------------------------------------------------------
// fix
// ---------------------------------------------------------------------------

/**
 * Regression guard for `fix --write`: re-lint every rewritten file and refuse
 * (restoring the originals) when any file's finding count went **up**. A fix that
 * raises the count means a mapping picked the wrong replacement.
 */
function countPerFile(entries, options) {
  const found = scan(entries, options)
  const perFile = {}
  for (const issue of found.issues) perFile[issue.file] = (perFile[issue.file] ?? 0) + 1
  return { scanResult: found, perFile }
}

function changedLinesOf(file) {
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--', file])
  if (untracked && untracked.split('\n').includes(file)) {
    const text = fs.readFileSync(repoPath(file), 'utf8')
    return Array.from({ length: text.split('\n').length }, (_, index) => index + 1)
  }
  const lines = []
  let sawDiff = false
  for (const args of [
    ['diff', '--unified=0', '--no-color', '--', file],
    ['diff', '--cached', '--unified=0', '--no-color', '--', file],
  ]) {
    const out = git(args)
    if (out === null) continue
    sawDiff = true
    for (const line of out.split('\n')) {
      const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (!match) continue
      const start = Number(match[1])
      const count = match[2] === undefined ? 1 : Number(match[2])
      for (let i = 0; i < count; i++) lines.push(start + i)
    }
  }
  return sawDiff ? [...new Set(lines)].sort((a, b) => a - b) : null
}

async function cmdFix(flags) {
  const write = flags.write === true && flags['dry-run'] !== true
  const { selection, scan: scanResult, allow } = prepare(flags)
  const filter = normalizeRuleFilter(flags.rules)
  const minConfidence = numberOr(flags['min-confidence'], MIN_CONFIDENCE)
  const plans = []
  const skippedGenerated = []
  const skippedReasons = {}

  for (const entry of selection.entries) {
    if (isGenerated(entry.file)) {
      skippedGenerated.push(entry.file)
      continue
    }
    const text = scanResult.texts.get(entry.file)
    if (text === undefined) continue
    const fileIssues = allow.kept.filter((issue) => issue.file === entry.file)
    if (!fileIssues.length) continue
    const blocks = scanResult.blocks.get(entry.file) ?? []
    const dynamicRanges = blocks.flatMap((block) => block.dynamic ?? [])
    const changedLines = flags['changed-lines'] ? (changedLinesOf(entry.file) ?? []) : undefined
    const plan = planFixes(text, fileIssues, {
      minConfidence,
      rules: filter,
      dynamicRanges,
      policy: DEFAULT_FIX_POLICY,
      ...(changedLines ? { changedLines } : {}),
    })
    const diff = unifiedDiff(entry.file, text, plan.text)
    for (const skipped of plan.skipped) {
      skippedReasons[skipped.reason] = (skippedReasons[skipped.reason] ?? 0) + 1
    }
    if (!plan.applied.length) continue
    plans.push({ file: entry.file, package: entry.package, plan, diff, original: text })
  }

  const appliedTotal = plans.reduce((sum, item) => sum + item.plan.applied.length, 0)
  const skippedTotal = Object.values(skippedReasons).reduce((sum, n) => sum + n, 0)

  const report = {
    mode: write ? 'write' : 'dry-run',
    changedLines: flags['changed-lines'] === true,
    minConfidence,
    rules: filter,
    files: plans.map((item) => {
      const counts = {}
      for (const skipped of item.plan.skipped) {
        counts[skipped.reason] = (counts[skipped.reason] ?? 0) + 1
      }
      const skippedByReason = {}
      for (const reason of Object.keys(counts).sort()) skippedByReason[reason] = counts[reason]
      return {
        file: item.file,
        edits: item.plan.applied.length,
        skipped: skippedByReason,
        diff: item.diff,
      }
    }),
    appliedTotal,
    skippedTotal,
    skippedReasons,
    generatedSkipped: skippedGenerated,
    written: [],
    regression: null,
  }

  if (!flags.json) {
    for (const item of plans) {
      for (const applied of item.plan.applied) {
        const issue = applied.violation ?? {}
        emit(
          `${item.file}:${numberOr(issue.line, 1)} ${issue.rule ?? ''}  ` +
            `${JSON.stringify(applied.before)} → ${JSON.stringify(applied.after)}`,
        )
      }
      emit(item.diff)
    }
    const head = write ? '写入预览（--write）' : 'dry-run（加 --write 才落盘）'
    emit(
      `${plans.length ? head : '没有可自动修复的违规。'}  ` +
        `文件 ${plans.length}，改写 ${appliedTotal} 处，跳过 ${skippedTotal} 处` +
        (skippedTotal
          ? `（${Object.entries(skippedReasons)
              .map(([k, v]) => `${k}×${v}`)
              .join('、')}）`
          : ''),
    )
    if (skippedGenerated.length) {
      emit(`跳过生成物 ${skippedGenerated.length} 个：${skippedGenerated.join(', ')}`)
    }
  }

  if (!write) {
    if (flags.json) emit(stableJson(report))
    return 0
  }

  if (!plans.length) {
    if (flags.json) emit(stableJson(report))
    return 0
  }

  const backups = new Map()
  try {
    for (const item of plans) {
      backups.set(item.file, item.original)
      atomicWrite(repoPath(item.file), item.plan.text)
      report.written.push(item.file)
    }
  } catch (error) {
    for (const [file, content] of backups) {
      try {
        atomicWrite(repoPath(file), content)
      } catch {
        /* best effort */
      }
    }
    throw new Error(`写入失败，已回滚：${error.message}`)
  }

  // Raw (pre-allowlist) counts on both sides, so an exempted finding that survives
  // the rewrite can never look like a regression.
  const before = {}
  for (const issue of scanResult.issues) before[issue.file] = (before[issue.file] ?? 0) + 1
  const after = countPerFile(
    plans.map((item) => ({ file: item.file, package: item.package })),
    { quiet: flags.quiet },
  )
  const regressions = Object.keys(before)
    .filter((file) => (after.perFile[file] ?? 0) > before[file])
    .map((file) => ({ file, before: before[file], after: after.perFile[file] ?? 0 }))

  if (regressions.length) {
    for (const [file, content] of backups) {
      try {
        atomicWrite(repoPath(file), content)
      } catch {
        /* best effort */
      }
    }
    report.written = []
    report.regression = { files: regressions, rolledBack: true }
    if (flags.json) emit(stableJson(report))
    else {
      emit(`✖ 回归检查失败，已回滚：`, process.stderr)
      for (const item of regressions)
        emit(`  ${item.file}：${item.before} → ${item.after}`, process.stderr)
    }
    return 1
  }

  report.after = after.perFile
  if (flags.json) emit(stableJson(report))
  else {
    emit(
      `✔ 已写入 ${plans.length} 个文件，改写 ${appliedTotal} 处；重跑 lint 计数未上升。重跑：` +
        '`node tools/design/cli.mjs lint --all --fail`',
    )
  }
  return 0
}

// ---------------------------------------------------------------------------
// baseline
// ---------------------------------------------------------------------------

async function cmdBaseline(flags) {
  const { selection, scan: scanResult, allow } = prepare(flags)
  const current = countsOf(allow.kept)
  const existing = readBaseline(REPO_ROOT)
  if (existing.error) throw new Error(existing.error)
  const scopedPackages = scopedPackagesOf(current, selection.packages)
  const scoped = flags.project?.length || flags.affected ? scopedPackages : null

  if (flags.check) {
    if (!existing.exists) {
      emit('✖ 基线检查失败：还没有基线文件；先运行 baseline --update。', process.stderr)
      return 1
    }
    const comparison = compare(current, existing.packages, scoped ? new Set(scoped) : null)
    if (flags.json) emit(stableJson({ ok: !comparison.increased.length && !comparison.decreased.length, baseline: comparison }))
    else {
      emit(`基线检查：${summaryOf(comparison)}`)
      if (comparison.increased.length) {
        emit('✖ 新增违规（基线未收紧）：', process.stderr)
        for (const entry of comparison.increased) emit(`  ${entry.package} ${entry.rule}: ${entry.baseline} → ${entry.current}`, process.stderr)
      }
      if (comparison.decreased.length) {
        emit('✖ 基线有陈旧条目（当前计数低于基线），请运行 baseline --update 收紧：', process.stderr)
        for (const entry of comparison.decreased) emit(`  ${entry.package} ${entry.rule}: ${entry.baseline} → ${entry.current}`, process.stderr)
      }
    }
    return comparison.increased.length || comparison.decreased.length ? 1 : 0
  }

  if (flags.update) {
    const next = scoped ? mergeScoped(existing.packages, current, scoped) : current
    const comparison = compare(next, existing.packages)
    // First `--update` has nothing to loosen (no file yet), so it never needs --force.
    if (comparison.increased.length && !flags.force && existing.exists) {
      const detail = comparison.increased
        .map((entry) => `  ${entry.package} ${entry.rule}: ${entry.baseline} → ${entry.current}`)
        .join('\n')
      emit(
        `✖ 基线提升（会放宽 ratchet）：\n${detail}\n加 --force 才能写入；也可以先修掉这些违规。`,
        process.stderr,
      )
      if (flags.json) {
        emit(
          stableJson({
            update: 'refused',
            path: toPosix(path.relative(REPO_ROOT, existing.path)),
            comparison,
          }),
        )
      }
      return 1
    }
    const file = writeBaseline(next, REPO_ROOT)
    const summary = summaryOf(comparison)
    if (flags.json) {
      emit(
        stableJson({
          update: 'written',
          path: toPosix(path.relative(REPO_ROOT, file)),
          comparison,
          baseline: next,
        }),
      )
    } else {
      const label = toPosix(path.relative(REPO_ROOT, file))
      if (!existing.exists) {
        const packages = Object.keys(next).length
        const total = Object.values(next).reduce(
          (sum, rules) => sum + Object.values(rules).reduce((s, n) => s + n, 0),
          0,
        )
        emit(`✔ 已创建基线 ${label}（${total} 条，覆盖 ${packages} 个包）`)
      } else {
        emit(`✔ 已更新基线 ${label}（${summary}）`)
      }
      if (comparison.decreased.length) {
        emit(`提示：${comparison.decreased.length} 处下降已一并收紧；之后的新增会重新被拦。`)
      }
    }
    return 0
  }

  const comparison = compare(current, existing.packages)
  if (flags.json) {
    emit(
      stableJson({
        update: null,
        path: toPosix(path.relative(REPO_ROOT, existing.path)),
        exists: existing.exists,
        comparison,
      }),
    )
  } else {
    if (!existing.exists)
      emit(
        `提示：还没有基线（${toPosix(
          path.relative(REPO_ROOT, existing.path),
        )}）；先 baseline --update。`,
      )
    emit(
      `基线比较：${summaryOf(comparison)}` +
        (comparison.increased.length
          ? ''
          : existing.exists
          ? '；没有新增，通过。'
          : '；以上全部计为新增。'),
    )
    for (const entry of comparison.increased) {
      emit(
        `  ✖ ${entry.package} ${entry.rule}: ${entry.baseline} → ${entry.current}（+${entry.delta}）`,
      )
    }
    for (const entry of comparison.decreased) {
      emit(
        `  ↓ ${entry.package} ${entry.rule}: ${entry.baseline} → ${
          entry.current
        }（-${-entry.delta}）`,
      )
    }
    if (comparison.increased.length) {
      emit(
        '✖ baseline 失败：只拦新增；修掉上面这些，或确认后 baseline --update --force。',
        process.stderr,
      )
    }
  }
  if (scanResult.errors.length) {
    for (const error of scanResult.errors)
      emit(`提示：跳过 ${error.file}（${error.error}）`, process.stderr)
  }
  return comparison.increased.length ? 1 : 0
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

async function cmdReport(flags) {
  const format = formatOf(flags, 'markdown')
  if (format !== 'markdown' && format !== 'md' && !FORMATS.includes(format)) {
    throw new UsageError(`未知格式 ${format}（可用 ${FORMATS.join(' / ')}）`)
  }
  const { selection, scan: scanResult, allow } = prepare(flags)
  const result = buildResult(scanResult.files, allow.kept, flags.max)
  const baseline = readBaseline(REPO_ROOT)
  if (baseline.error) throw new Error(baseline.error)
  const scope = baseline.exists ? baselineScope(selection, baseline) : null
  const comparison = baseline.exists
    ? compare(countsOf(allow.kept), baseline.packages, scope)
    : undefined
  const allowInfo =
    allow.entries.length || allow.error
      ? {
          exempted: allow.exempted,
          invalid: allow.invalid,
          expired: allow.expired,
          entries: allow.entries,
        }
      : undefined
  // DSG7 §1.4: persist the `@dsh-harness/ui-react` adoption view in the report
  // (imports → 51 contracts, per-module, and the page-level migration state).
  const adoption = uiReactAdoption({ root: REPO_ROOT, findings: allow.kept })

  const text = render(result, {
    format: format === 'md' ? 'markdown' : format,
    max: flags.max,
    allow: allowInfo,
    baseline: comparison,
    adoption,
  })

  if (typeof flags.out === 'string' && flags.out) {
    const outPath = path.resolve(process.cwd(), flags.out)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, text)
    const relOut = toPosix(path.relative(process.cwd(), outPath))
    const label = relOut.startsWith('..') ? toPosix(outPath) : relOut
    emit(`已写入 ${label}（${format}，${result.total} 条违规）`)
    return 0
  }
  emit(text)
  return 0
}

// ---------------------------------------------------------------------------
// entries
// ---------------------------------------------------------------------------

/**
 * Entry consistency: module.json pages ↔ root markers ↔ K13 page catalog ↔
 * visual targets. `--check` is the default (and the only mode); exit 1 when any
 * surface disagrees.
 */
async function cmdEntries(flags) {
  const root =
    typeof flags.root === 'string' && flags.root
      ? path.resolve(process.cwd(), flags.root)
      : REPO_ROOT
  const result = await checkEntries({ root })
  const json = flags.json === true || String(flags.format ?? '').toLowerCase() === 'json'
  if (json) {
    emit(JSON.stringify(result, null, 2))
    // stdout stays machine-readable; the human summary goes to stderr.
    if (!result.ok) emit(formatEntries(result), process.stderr)
  } else {
    emit(formatEntries(result))
  }
  return result.ok ? 0 : 1
}

// ---------------------------------------------------------------------------
// model
// ---------------------------------------------------------------------------

async function cmdModel(flags) {
  const outPath =
    typeof flags.out === 'string' && flags.out
      ? path.resolve(process.cwd(), flags.out)
      : path.join(DESIGN_SYSTEM_DIR, MODEL_PATH)
  if (flags.check) {
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null
    const model = buildModel(DESIGN_SYSTEM_DIR)
    const expected = stableJson(model)
    if (current === null) {
      emit(
        `✖ ${toPosix(path.relative(REPO_ROOT, outPath))} 不存在；先 model --out <file>`,
        process.stderr,
      )
      return 1
    }
    if (current !== expected) {
      emit(
        `✖ ${toPosix(path.relative(REPO_ROOT, outPath))} 已过期；先 model --out <file>`,
        process.stderr,
      )
      return 1
    }
    emit(`✔ ${toPosix(path.relative(REPO_ROOT, outPath))} 与 ui-spec/designs/kit.css 一致。`)
    return 0
  }
  const { model, outPath: written } = writeModel(DESIGN_SYSTEM_DIR, outPath)
  const relOut = toPosix(path.relative(REPO_ROOT, written))
  const summary = {
    out: relOut.startsWith('..') ? toPosix(written) : relOut,
    active: model.active,
    designs: model.designs,
    roles: Object.keys(model.roles ?? {}).length,
    scales: Object.keys(model.scales ?? {}).length,
    components: Object.keys(model.components ?? {}).length,
    kitClasses: (model.kitClasses ?? []).length,
  }
  emit(stableJson(summary))
  return 0
}

// ---------------------------------------------------------------------------
// help / dispatch
// ---------------------------------------------------------------------------

export const USAGE = `tools/design —— DSH 设计检查器

用法:
  node tools/design/cli.mjs ${CLI.lint}
  node tools/design/cli.mjs ${CLI.fix}
  node tools/design/cli.mjs ${CLI.baseline}
  node tools/design/cli.mjs ${CLI.report}
  node tools/design/cli.mjs entries [--check] [--json] [--root <dir>]
  node tools/design/cli.mjs ${CLI.model}

lint    --all（默认）| --affected（git merge-base origin/main）| --project <dir>（可重复）
        --json 等同 --format=json；--fail 在"违规未被有效例外/基线覆盖"时退 1；
        --format=agent|markdown|sarif|json；--max N 只截断输出，计数仍完整
fix     默认 dry-run（打印 unified diff，不写盘）；--write 才落盘并做回归检查；
        --rules=color,scale|fs,radius,ctl|<规则 id>；只改 fixable && confidence ≥ 0.8；
        --changed-lines 只改当前 git diff 的新增/修改行；默认策略把视觉意图规则降为 suggestion
baseline 无 --update：比对 design/lint-baseline.json，有新增退 1；--check：有新增或陈旧条目退 1（CI 用）；
        --update：写入当前计数（放宽已有条目要再加 --force，放宽须显式）
report  --format（默认 markdown）| --out <file>；内容同 lint 的统计口径
entries 入口一致性：module.json pages ↔ data-harness-page 根标记 ↔ K13 page-catalog ↔
        visual/targets.json（按 key / module / label / order 比对）；--check 为默认；
        --root <dir> 指向同布局的测试目录；不一致退 1
model   --out <file>（默认 libs/ui/design/model.json）；--check 校验是否过期

退出码：0 通过 / 1 策略失败（lint --fail、基线新增、fix 回归）/ 2 用法或内部错误。
lint --all 会顺带跑 entries 检查：条目不一致时 --fail 退 1；JSON/SARIF 输出保持合法（entries 报告走 stderr）。
扫描面：packages/<name>、libs/<name>（当前 libs/ui、libs/ui-react，src/**）、modules/<id>（src/client/**）；每个项目一份基线。
生成物（lib/**、dist/**、generated/**、panel/index.html 等）不扫也不改。`

async function dispatch(command, flags) {
  switch (command) {
    case 'lint':
      return cmdLint(flags)
    case 'fix':
      return cmdFix(flags)
    case 'baseline':
      return cmdBaseline(flags)
    case 'report':
      return cmdReport(flags)
    case 'entries':
      return cmdEntries(flags)
    case 'model':
      return cmdModel(flags)
    case 'help':
      emit(USAGE)
      return 0
    default:
      throw new UsageError(`未知子命令 ${command}`, USAGE)
  }
}

/**
 * Entry point. Returns the process exit code; never calls `process.exit` so
 * stdout/stderr flush under a pipe.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv = process.argv.slice(2)) {
  const { flags, positionals, errors } = parseArgs(argv)
  for (const error of errors) emit(`✖ ${error}`, process.stderr)
  if (errors.length && !flags.help) {
    !flags.quiet && emit(USAGE, process.stderr)
    return 2
  }
  if (!positionals.length) {
    emit(USAGE)
    return flags.help ? 0 : 1
  }
  const command = positionals[0]
  if (flags.help) {
    emit(USAGE)
    return 0
  }
  try {
    return await dispatch(command, flags)
  } catch (error) {
    if (error instanceof UsageError) {
      emit(`✖ ${error.message}`, process.stderr)
      if (error.hint) emit(error.hint, process.stderr)
      return 2
    }
    emit(`✖ ${error instanceof Error ? error.message : String(error)}`, process.stderr)
    if (error?.stack && flags.trace) emit(error.stack, process.stderr)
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
