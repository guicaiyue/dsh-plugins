/**
 * Lint baseline: `package -> rule -> count`, plus the comparison that only
 * refuses **increases**.
 *
 * The baseline is a ratchet, not a blocker for existing debt: a package may keep
 * its known violations (`design/lint-baseline.json`) while new ones fail `verify`.
 * Decreasing counts pass silently and are never tightened automatically — relaxing
 * the ratchet (writing a higher count) is an explicit `baseline --update`, and
 * raising an existing entry needs `--force` on top so the loosening is on record.
 *
 * Shape (contracts.mjs `Baseline`):
 *
 *   { "packages/dsh-horon": { "no-raw-color": 12, "fs-on-scale": 3 }, ... }
 *
 * The file holds that map verbatim (no `version` wrapper), so a diff of the file
 * reads as "this package moved from 12 raw colours to 9".
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { BASELINE_PATH, packageOf, stableJson } from './contracts.mjs'

/** Repository root, derived from this module's location (tools/design/lib). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** Package key used for findings outside `packages/*` (e.g. a stray tools file). */
export const OUTSIDE_PACKAGE = 'other'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isCount(value) {
  return Number.isFinite(value) && value >= 0
}

function sortedCounts(value) {
  const out = {}
  for (const key of Object.keys(value ?? {}).sort()) {
    const n = Number(value[key])
    out[key] = Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
  }
  return out
}

/**
 * Absolute path of the baseline inside `root`.
 *
 * @param {string} [root]
 * @returns {string}
 */
export function baselinePath(root = REPO_ROOT) {
  return path.join(root, BASELINE_PATH)
}

/**
 * Read the baseline. A missing file is not an error (`exists: false`,
 * empty map) — first run of `baseline --update` has nothing to read.
 *
 * @param {string} [root]
 * @returns {{ path: string, exists: boolean, packages: import('./contracts.mjs').Baseline, error: string|null }}
 */
export function readBaseline(root = REPO_ROOT) {
  const file = baselinePath(root)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return { path: file, exists: false, packages: {}, error: null }
  }
  try {
    return { path: file, exists: true, packages: normalizeBaseline(JSON.parse(raw)), error: null }
  } catch (error) {
    return {
      path: file,
      exists: true,
      packages: {},
      error: `读不了基线 ${path.relative(process.cwd(), file) || file}：${error.message}`,
    }
  }
}

/**
 * Validate/normalize a parsed baseline: drop non-objects, coerce counts,
 * keep only positive entries (a zero entry and a missing entry are the same).
 *
 * @param {unknown} value
 * @returns {import('./contracts.mjs').Baseline}
 */
export function normalizeBaseline(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const source =
    value.packages && typeof value.packages === 'object' && !Array.isArray(value.packages)
      ? value.packages
      : value
  const out = {}
  for (const pkg of Object.keys(source).sort()) {
    const rules = source[pkg]
    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) continue
    const counts = sortedCounts(rules)
    for (const rule of Object.keys(counts)) if (counts[rule] === 0) delete counts[rule]
    if (Object.keys(counts).length) out[pkg] = counts
  }
  return out
}

/**
 * Write the baseline (stable JSON, 2-space, trailing newline).
 *
 * @param {import('./contracts.mjs').Baseline} baseline
 * @param {string} [root]
 * @returns {string} absolute path written
 */
export function writeBaseline(baseline, root = REPO_ROOT) {
  const file = baselinePath(root)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, stableJson(normalizeBaseline(baseline)))
  return file
}

/**
 * Group violations into the baseline shape.
 *
 * @param {Array<{ file: string, rule: string }>} issues
 * @returns {import('./contracts.mjs').Baseline}
 */
export function countsOf(issues) {
  const counts = {}
  for (const issue of issues ?? []) {
    const pkg = packageOf(String(issue?.file ?? '')) ?? OUTSIDE_PACKAGE
    const rule = String(issue?.rule ?? 'unknown')
    counts[pkg] = counts[pkg] ?? {}
    counts[pkg][rule] = (counts[pkg][rule] ?? 0) + 1
  }
  const out = {}
  for (const pkg of Object.keys(counts).sort()) out[pkg] = sortedCounts(counts[pkg])
  return out
}

/** Total findings recorded in a baseline map. */
export function totalOf(baseline) {
  let total = 0
  for (const rules of Object.values(baseline ?? {})) {
    for (const n of Object.values(rules ?? {})) total += Number(n) || 0
  }
  return total
}

/**
 * Compare current counts against the baseline. Only `increased` is a refusal;
 * `decreased` is informational (the baseline could be tightened, but tightening
 * is explicit).
 *
 * Both `increased` and `decreased` entries are `{ package, rule, current, baseline, delta }`
 * sorted by package then rule, so report output is stable.
 *
 * @param {import('./contracts.mjs').Baseline} current
 * @param {import('./contracts.mjs').Baseline} baseline
 * @returns {{
 *   increased: Array<{ package: string, rule: string, current: number, baseline: number, delta: number }>,
 *   decreased: Array<{ package: string, rule: string, current: number, baseline: number, delta: number }>,
 *   increasedTotal: number,
 *   decreasedTotal: number,
 *   currentTotal: number,
 *   baselineTotal: number,
 *   equal: number
 * }}
 */
export function compare(current, baseline, scope = null) {
  const cur = normalizeBaseline(current)
  const base = normalizeBaseline(baseline)
  const increased = []
  const decreased = []
  let equal = 0
  const only = scope ? new Set(scope) : null
  const packages = [...new Set([...Object.keys(cur), ...Object.keys(base)])]
    .filter((pkg) => !only || only.has(pkg))
    .sort()
  for (const pkg of packages) {
    const rules = [...new Set([...Object.keys(cur[pkg] ?? {}), ...Object.keys(base[pkg] ?? {})])]
    rules.sort()
    for (const rule of rules) {
      const now = Number(cur[pkg]?.[rule] ?? 0)
      const was = Number(base[pkg]?.[rule] ?? 0)
      if (now === was) {
        equal++
        continue
      }
      const delta = now - was
      const entry = { package: pkg, rule, current: now, baseline: was, delta }
      if (delta > 0) increased.push(entry)
      else decreased.push(entry)
    }
  }
  return {
    increased,
    decreased,
    increasedTotal: increased.reduce((sum, entry) => sum + entry.delta, 0),
    decreasedTotal: decreased.reduce((sum, entry) => sum - entry.delta, 0),
    currentTotal: totalOf(cur),
    baselineTotal: totalOf(base),
    equal,
  }
}

/**
 * Replace the baseline entries of `scopedPackages` with the current counts and
 * keep every other package as it was. A package that now has zero findings loses
 * its key, so scoping a ratchet to one package cannot silently inflate the rest.
 *
 * @param {import('./contracts.mjs').Baseline} baseline existing map
 * @param {import('./contracts.mjs').Baseline} current counts for the scanned scope
 * @param {string[]} scopedPackages package dirs (e.g. `packages/dsh-horon`)
 * @returns {import('./contracts.mjs').Baseline}
 */
export function mergeScoped(baseline, current, scopedPackages) {
  const out = { ...normalizeBaseline(baseline) }
  const cur = normalizeBaseline(current)
  for (const pkg of scopedPackages) {
    if (cur[pkg]) out[pkg] = cur[pkg]
    else delete out[pkg]
  }
  // Any current package in scope must land even when the caller passed no list.
  for (const pkg of Object.keys(cur)) {
    if (scopedPackages.includes(pkg)) out[pkg] = cur[pkg]
  }
  return normalizeBaseline(out)
}

/**
 * The packages a scoped scan touched: any package key in the current counts, plus
 * the ones passed explicitly (so a package that dropped to zero is cleared).
 *
 * @param {import('./contracts.mjs').Baseline} current
 * @param {string[]} [explicit]
 * @returns {string[]}
 */
export function scopedPackagesOf(current, explicit = []) {
  return [...new Set([...Object.keys(normalizeBaseline(current)), ...explicit])].sort()
}

/** Is this a readable ISO date (`YYYY-MM-DD`) and a real calendar day? */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

/**
 * Compare and render a short human summary; shared by the CLI and reports so the
 * numbers never disagree.
 *
 * @param {ReturnType<typeof compare>} result
 * @returns {string}
 */
export function summaryOf(result) {
  const parts = [`基线 ${result.baselineTotal} 条`, `当前 ${result.currentTotal} 条`]
  if (result.increased.length)
    parts.push(`新增 ${result.increasedTotal} 条（${result.increased.length} 处）`)
  if (result.decreased.length)
    parts.push(`下降 ${result.decreasedTotal} 条（${result.decreased.length} 处）`)
  if (!result.increased.length && !result.decreased.length) parts.push('无变化')
  return parts.join('；')
}
