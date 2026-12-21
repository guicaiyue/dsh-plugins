/**
 * Patch generation for the design lint.
 *
 * A fixable {@link import('../contracts.mjs').Violation} carries `edit` — an
 * absolute range in the file plus the replacement text (see contracts.mjs). This
 * module turns those ranges into one deterministic rewrite:
 *
 *   planFixes(text, violations, opts) -> { text, applied, skipped }
 *
 * Rules the layer enforces (a violation that fails one is reported as skipped,
 * never "guessed" into a rewrite):
 *
 * - `fixable === true` — a finding without a decided replacement is report-only.
 * - `confidence >= 0.8` — the threshold the docs promise for `--write`.
 * - exactly one edit, absolute offsets inside the file, non-inverted range.
 * - no overlap with an extracted dynamic span (`block.dynamic`): a value that
 *   came from a template expression must never be replaced by static text.
 * - no sentinel in the replacement: the sentinel is an extraction artifact and
 *   would corrupt the file if written back.
 * - no two edits claiming the same characters: the later (higher-offset) edit is
 *   dropped, because applying both would move the earlier one off its range.
 * - diff scope, when `options.changedLines` is provided: an edit whose
 *   `violation.line` or computed start/end line is not inside the changed-line
 *   set is skipped (`out-of-diff`), so a PR-scoped fix never rewrites untouched
 *   lines.
 * - per-rule policy, when `options.policy` is provided: a `suggest` rule (or a
 *   finding its predicate marks suggestion-only) is skipped (`suggestion-only`);
 *   see `./policy.mjs` and {@link DEFAULT_FIX_POLICY}.
 *
 * Edits are applied descending by offset, so earlier offsets stay valid while
 * later ones are rewritten. When nothing survives, the original text object is
 * returned unchanged — callers can compare identity (`out.text === text`) and
 * must not rewrite the file.
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

import { RULES } from '../contracts.mjs'
import { lineAt } from '../parse.mjs'
import { DEFAULT_FIX_POLICY, resolveRulePolicy } from './policy.mjs'

export { DEFAULT_FIX_POLICY, resolveRulePolicy }

/** Minimum confidence for an automatic write (RULES.md: ≥0.9 放心，0.8 起可写。). */
export const MIN_CONFIDENCE = 0.8

/** The sentinel extraction substitutes for a `${…}` expression. */
const SENTINEL = '\u0000'

/** Upper bound on DP cells for the line diff before it degrades to a coarse hunk. */
const DIFF_CELL_LIMIT = 4_000_000

function toPosix(value) {
  return String(value ?? '').replace(/\\/g, '/')
}

function numberOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Does `[start, end)` touch any of the dynamic ranges?
 *
 * Half-open ranges, so an edit that ends exactly where an expression begins does
 * not collide with it.
 *
 * @param {number} start
 * @param {number} end
 * @param {Array<[number, number]>} ranges absolute ranges
 */
export function overlapsDynamic(start, end, ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return false
  for (const range of ranges) {
    if (!Array.isArray(range)) continue
    const [from, to] = range
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue
    if (start < to && end > from) return true
    // A zero-width insertion sitting strictly inside an expression also touches it.
    if (start === end && start > from && start < to) return true
  }
  return false
}

/** Rule ids a `--rules=color,scale` style filter selects (aliases included). */
const RULE_ALIASES = {
  color: ['no-raw-color'],
  colours: ['no-raw-color'],
  colors: ['no-raw-color'],
  raw: ['no-raw-color'],
  fs: ['fs-on-scale'],
  font: ['fs-on-scale'],
  'font-size': ['fs-on-scale'],
  radius: ['radius-on-scale'],
  'border-radius': ['radius-on-scale'],
  ctl: ['ctl-on-scale'],
  control: ['ctl-on-scale'],
  height: ['ctl-on-scale'],
  scale: ['fs-on-scale', 'radius-on-scale', 'ctl-on-scale'],
  scales: ['fs-on-scale', 'radius-on-scale', 'ctl-on-scale'],
  custom: ['no-custom-component'],
  component: ['no-custom-component'],
  inline: ['no-inline-style-literal'],
  tw: ['no-tw-arbitrary'],
  tailwind: ['no-tw-arbitrary'],
  width: ['no-fixed-width'],
}

/**
 * Resolve a comma-separated rule filter into concrete rule ids.
 *
 * `--rules=color,scale` (the documented shorthand) expands through
 * {@link RULE_ALIASES}; unknown names are kept verbatim so an exact rule id
 * always works and a typo filters everything out loudly (visible as "no fixes").
 *
 * @param {string|string[]|null|undefined} spec
 * @returns {string[]} empty = no filter
 */
export function normalizeRuleFilter(spec) {
  if (!spec) return []
  const parts = (Array.isArray(spec) ? spec : [spec])
    .flatMap((value) => String(value).split(','))
    .map((value) => value.trim())
    .filter(Boolean)
  const out = new Set()
  for (const part of parts) {
    const alias = RULE_ALIASES[part]
    if (alias) {
      for (const id of alias) out.add(id)
      continue
    }
    out.add(part)
  }
  return [...out].sort()
}

/**
 * 1-based line number of an absolute offset inside `text` (clamped to the file).
 *
 * @param {string} text
 * @param {number} offset
 * @returns {number}
 */
export function lineAtOffset(text, offset) {
  return lineAt(String(text ?? ''), offset)
}

const CHANGED_LINES = Symbol('changedLines')

/**
 * Normalize `options.changedLines` into a merged interval set.
 *
 * Accepts an array of 1-based line numbers and/or `[start, end]` ranges (inclusive
 * on both ends; reversed pairs are swapped). `null`/`undefined` means "no diff
 * gate" and returns `null`; an empty array is an empty set (every line is out of
 * diff). The returned object has `intervals` and `has(line)`.
 *
 * @param {null|undefined|Array<number|[number, number]>|{ intervals: Array<[number, number]>, has: (line: number) => boolean }} spec
 * @returns {{ intervals: Array<[number, number]>, has: (line: number) => boolean } | null}
 */
export function normalizeChangedLines(spec) {
  if (spec === null || spec === undefined) return null
  if (typeof spec === 'object' && spec[CHANGED_LINES] === true) return spec
  const items = Array.isArray(spec) ? spec : [spec]
  const ranges = []
  for (const item of items) {
    if (typeof item === 'number' || (typeof item === 'string' && item.trim() !== '')) {
      const line = Math.trunc(Number(item))
      if (Number.isFinite(line) && line >= 1) ranges.push([line, line])
      continue
    }
    if (Array.isArray(item) && item.length >= 2) {
      const a = Number(item[0])
      const b = Number(item[1])
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue
      const lo = Math.max(1, Math.trunc(Math.min(a, b)))
      const hi = Math.max(1, Math.trunc(Math.max(a, b)))
      if (hi >= lo) ranges.push([lo, hi])
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const intervals = []
  for (const [lo, hi] of ranges) {
    const last = intervals[intervals.length - 1]
    if (last && lo <= last[1] + 1) {
      if (hi > last[1]) last[1] = hi
    } else {
      intervals.push([lo, hi])
    }
  }
  const normalized = {
    intervals,
    has(line) {
      const n = Math.trunc(Number(line))
      if (!Number.isFinite(n) || n < 1) return false
      let low = 0
      let high = intervals.length - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        const [from, to] = intervals[mid]
        if (n < from) high = mid - 1
        else if (n > to) low = mid + 1
        else return true
      }
      return false
    },
  }
  Object.defineProperty(normalized, CHANGED_LINES, { value: true })
  return normalized
}

/**
 * Is every known anchor of this edit inside the changed-line set?
 *
 * Anchors are `violation.line` (when present) plus the edit's computed start
 * and end lines. Being conservative — all anchors must be in-diff — means a
 * stale line number or a multi-line edit reaching outside the diff is skipped.
 */
function editInsideChangedLines(text, violation, edit, changedLines) {
  const anchors = []
  const line = Number(violation?.line)
  if (Number.isFinite(line) && line >= 1) anchors.push(Math.trunc(line))
  if (typeof text === 'string') {
    const lastOffset = edit.end > edit.start ? edit.end - 1 : edit.start
    anchors.push(lineAtOffset(text, edit.start), lineAtOffset(text, lastOffset))
  }
  if (!anchors.length) return false
  return anchors.every((value) => changedLines.has(value))
}

/**
 * Validate one violation and turn it into an edit candidate.
 *
 * @param {{ confidence?: number, fixable?: boolean, edit?: { start: number, end: number, text: string }, rule?: string, line?: number }} violation
 * @param {{ minConfidence: number, rules: string[], dynamicRanges: Array<[number, number]>, textLength: number, text?: string, changedLines?: any, policy?: any }} options
 * @returns {{ edit: { start: number, end: number, text: string }, reason: null } | { edit: null, reason: string }}
 */
export function checkViolation(violation, options) {
  if (!violation || typeof violation !== 'object') return { edit: null, reason: 'empty' }
  const rule = String(violation.rule ?? '')
  const rules = options.rules ?? []
  if (rules.length && !rules.includes(rule)) return { edit: null, reason: 'rule-filter' }
  if (violation.fixable !== true) return { edit: null, reason: 'not-fixable' }
  const confidence = numberOr(violation.confidence, 0)
  if (confidence < options.minConfidence) return { edit: null, reason: 'low-confidence' }
  const edit = violation.edit
  if (!edit || typeof edit !== 'object') return { edit: null, reason: 'no-edit' }
  const start = numberOr(edit.start, NaN)
  const end = numberOr(edit.end, NaN)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { edit: null, reason: 'no-edit' }
  if (start < 0 || end < start) return { edit: null, reason: 'out-of-range' }
  if (end > options.textLength) return { edit: null, reason: 'out-of-range' }
  const text = typeof edit.text === 'string' ? edit.text : null
  if (text === null) return { edit: null, reason: 'no-edit' }
  if (text.includes(SENTINEL)) return { edit: null, reason: 'sentinel-in-replacement' }
  if (overlapsDynamic(start, end, options.dynamicRanges)) {
    return { edit: null, reason: 'dynamic-span' }
  }
  const changedLines = normalizeChangedLines(options.changedLines)
  if (changedLines && !editInsideChangedLines(options.text, violation, { start, end }, changedLines)) {
    return { edit: null, reason: 'out-of-diff' }
  }
  if (options.policy !== null && options.policy !== undefined) {
    const mode = resolveRulePolicy(options.policy, violation)
    if (mode !== 'auto') return { edit: null, reason: 'suggestion-only' }
  }
  return { edit: { start, end, text }, reason: null }
}

/**
 * Edits a violation set would produce, in ascending offset order.
 *
 * @param {string} text file contents (only its length matters here)
 * @param {Array<object>} violations
 * @param {{ minConfidence?: number, rules?: string[], dynamicRanges?: Array<[number, number]>, textLength?: number, changedLines?: any, policy?: any }} [options]
 * @returns {{ edits: Array<{ violation: object, start: number, end: number, text: string }>, skipped: Array<{ violation: object, reason: string }> }}
 */
export function buildEdits(text, violations, options = {}) {
  const source = String(text ?? '')
  const opts = {
    minConfidence: numberOr(options.minConfidence, MIN_CONFIDENCE),
    rules: Array.isArray(options.rules) ? options.rules : [],
    dynamicRanges: Array.isArray(options.dynamicRanges) ? options.dynamicRanges : [],
    textLength: numberOr(options.textLength, source.length),
    text: source,
    changedLines: normalizeChangedLines(options.changedLines),
    policy: options.policy === undefined ? null : options.policy,
  }
  const edits = []
  const skipped = []
  const seen = new Set()
  for (const violation of violations ?? []) {
    if (!violation || seen.has(violation)) continue
    seen.add(violation)
    const verdict = checkViolation(violation, opts)
    if (!verdict.edit) {
      skipped.push({ violation, reason: verdict.reason })
      continue
    }
    edits.push({ violation, ...verdict.edit })
  }
  edits.sort((a, b) => a.start - b.start || a.end - b.end)
  return { edits, skipped }
}

/**
 * Apply validated edits, descending by offset. Overlapping later edits are
 * dropped (reason `overlap`); descending order keeps every pending offset valid.
 *
 * @param {string} text
 * @param {Array<{ violation: object, start: number, end: number, text: string }>} edits
 * @param {Array<{ violation: object, reason: string }>} [skipped]
 * @returns {{ text: string, applied: Array<{ violation: object, start: number, end: number, before: string, after: string }>, skipped: Array<{ violation: object, reason: string }> }}
 */
export function applyEdits(text, edits, skipped = []) {
  const source = String(text ?? '')
  const out = { text: source, applied: [], skipped }
  if (!edits?.length) return out
  let limit = source.length
  for (const edit of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
    if (edit.end > limit) {
      out.skipped.push({ violation: edit.violation, reason: 'overlap' })
      continue
    }
    const before = out.text.slice(edit.start, edit.end)
    out.text = out.text.slice(0, edit.start) + edit.text + out.text.slice(edit.end)
    limit = edit.start
    out.applied.push({
      violation: edit.violation,
      start: edit.start,
      end: edit.end,
      before,
      after: edit.text,
    })
  }
  out.applied.sort((a, b) => a.start - b.start)
  return out
}

/**
 * One file in, patched text out. Pure: never touches the filesystem.
 *
 * @param {string} text
 * @param {Array<object>} violations
 * @param {{ minConfidence?: number, rules?: string[], dynamicRanges?: Array<[number, number]>, changedLines?: any, policy?: any }} [options]
 * @returns {{ text: string, applied: Array<object>, skipped: Array<{ violation: object, reason: string }> }}
 */
export function planFixes(text, violations, options = {}) {
  const source = String(text ?? '')
  const { edits, skipped } = buildEdits(source, violations, options)
  const result = applyEdits(source, edits, skipped)
  if (!result.applied.length) {
    // Identity, not equality: callers must be able to see "nothing was rewritten".
    return { text: source, applied: [], skipped: result.skipped }
  }
  return result
}

/** Split into lines without inventing a phantom empty line for a trailing `\n`. */
export function splitLines(text) {
  const source = String(text ?? '')
  if (!source.length) return []
  const lines = source.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function commonPrefix(a, b) {
  let i = 0
  const max = Math.min(a.length, b.length)
  while (i < max && a[i] === b[i]) i++
  return i
}

function commonSuffix(a, b) {
  let i = 0
  const max = Math.min(a.length, b.length)
  while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

/**
 * Line diff (LCS). Common prefix/suffix are trimmed first, so the DP only runs
 * over the differing middle of a file. A pathologically large middle degrades to
 * ["all removed", "all added"] rather than exhausting memory.
 */
function diffLines(a, b) {
  const prefix = commonPrefix(a, b)
  const suffix = commonSuffix(a.slice(prefix), b.slice(prefix))
  const aMid = a.slice(prefix, a.length - suffix)
  const bMid = b.slice(prefix, b.length - suffix)
  const ops = []
  for (let i = 0; i < prefix; i++) ops.push({ type: ' ', text: a[i] })
  for (const op of midOps(aMid, bMid)) ops.push(op)
  for (let i = a.length - suffix; i < a.length; i++) ops.push({ type: ' ', text: a[i] })
  return ops
}

function midOps(a, b) {
  if (!a.length || !b.length) {
    return [...a.map((text) => ({ type: '-', text })), ...b.map((text) => ({ type: '+', text }))]
  }
  if (a.length * b.length > DIFF_CELL_LIMIT) {
    return [...a.map((text) => ({ type: '-', text })), ...b.map((text) => ({ type: '+', text }))]
  }
  // dp[i][j] = LCS length of a[i:] / b[j:]
  const dp = new Array(a.length + 1)
  for (let i = a.length; i >= 0; i--) {
    dp[i] = new Int32Array(b.length + 1)
    if (i === a.length) continue
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', text: a[i] })
      i++
      j++
      continue
    }
    if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', text: a[i] })
      i++
      continue
    }
    ops.push({ type: '+', text: b[j] })
    j++
  }
  while (i < a.length) ops.push({ type: '-', text: a[i++] })
  while (j < b.length) ops.push({ type: '+', text: b[j++] })
  return ops
}

/**
 * Group the ops into unified hunks with `context` unchanged lines around each
 * change. Changes closer than two context windows share one hunk.
 */
function groupHunks(ops, context) {
  const oldBefore = []
  const newBefore = []
  let oldNo = 1
  let newNo = 1
  for (const op of ops) {
    oldBefore.push(oldNo)
    newBefore.push(newNo)
    if (op.type !== '+') oldNo++
    if (op.type !== '-') newNo++
  }
  const changes = []
  for (let i = 0; i < ops.length; i++) if (ops[i].type !== ' ') changes.push(i)
  if (!changes.length) return []
  const groups = []
  let start = changes[0]
  let end = changes[0]
  for (const idx of changes.slice(1)) {
    if (idx - end <= 2 * context + 1) {
      end = idx
      continue
    }
    groups.push([start, end])
    start = idx
    end = idx
  }
  groups.push([start, end])

  const hunks = []
  for (const [fromChange, toChange] of groups) {
    const from = Math.max(0, fromChange - context)
    const to = Math.min(ops.length - 1, toChange + context)
    const items = ops.slice(from, to + 1)
    const oldCount = items.filter((op) => op.type !== '+').length
    const newCount = items.filter((op) => op.type !== '-').length
    const oldStart = oldCount === 0 ? Math.max(0, oldBefore[from] - 1) : oldBefore[from]
    const newStart = newCount === 0 ? Math.max(0, newBefore[from] - 1) : newBefore[from]
    const body = items.map((op) => `${op.type}${op.text}`).join('\n')
    hunks.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${body}\n`)
  }
  return hunks
}

/**
 * Unified diff of two texts. Empty string when nothing changed, so a caller can
 * print it unconditionally.
 *
 * @param {string} file repo-relative path (header label)
 * @param {string} before
 * @param {string} after
 * @param {{ context?: number, header?: boolean }} [options]
 * @returns {string}
 */
export function unifiedDiff(file, before, after, options = {}) {
  if (String(before) === String(after)) return ''
  const context = Number.isInteger(options.context) ? options.context : 3
  const hunks = groupHunks(diffLines(splitLines(before), splitLines(after)), context)
  if (!hunks.length) return ''
  const label = toPosix(file || 'file')
  const header = options.header === false ? '' : `--- a/${label}\n+++ b/${label}\n`
  return `${header}${hunks.join('')}`
}

/**
 * Count the edits a plan applied, per rule — used by `fix --json` summaries.
 *
 * @param {Array<{ violation: object }>} applied
 * @returns {Record<string, number>}
 */
export function countApplied(applied) {
  const counts = {}
  for (const item of applied ?? []) {
    const rule = String(item?.violation?.rule ?? 'unknown')
    counts[rule] = (counts[rule] ?? 0) + 1
  }
  return counts
}

/** All rule ids this layer knows about (exposed so callers can validate filters). */
export const RULE_IDS = [...RULES]

/**
 * 1-based line of an edit start, for violations that did not carry a line.
 *
 * @param {string} text
 * @param {{ start?: number, edit?: { start?: number } }} violation
 * @param {number} [fallback]
 */
export function lineOfViolation(text, violation, fallback = 1) {
  const offset = numberOr(violation?.edit?.start, NaN)
  if (!Number.isFinite(offset)) return numberOr(violation?.line, fallback)
  return lineAt(text, offset)
}

/**
 * Write `text` to `file` atomically: a sibling temp file in the same directory
 * is written, given the existing file's mode, and renamed over the target.
 * Rename within one directory is atomic on POSIX, so readers see either the old
 * or the new contents, never a partial file. Any failure removes the temp file
 * and leaves the target untouched.
 *
 * @param {string} file target path
 * @param {string} text full new contents
 * @returns {string} resolved target path
 */
export function atomicWrite(file, text) {
  const target = path.resolve(String(file))
  const dir = path.dirname(target)
  let mode = null
  try {
    const stat = fs.statSync(target)
    if (stat.isFile()) mode = stat.mode & 0o7777
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  const temp = path.join(
    dir,
    `.dsh-atomic-${process.pid}-${randomBytes(6).toString('hex')}.tmp`,
  )
  let fd = null
  let ownsTemp = false
  try {
    fd = fs.openSync(temp, 'wx', mode ?? 0o666)
    ownsTemp = true
    fs.writeFileSync(fd, typeof text === 'string' ? text : String(text ?? ''), 'utf8')
    if (mode !== null) fs.fchmodSync(fd, mode)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(temp, target)
    ownsTemp = false
    return target
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        /* already closed / unwritable */
      }
    }
    if (ownsTemp) {
      try {
        fs.unlinkSync(temp)
      } catch {
        /* best effort cleanup */
      }
    }
    throw error
  }
}
