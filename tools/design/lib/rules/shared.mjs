/**
 * Shared plumbing for the program rules: declaration/selector maps with exact
 * block-local offsets, colour-literal scanning, length tokens, control-selector
 * detection, and the single place a `Violation` is built.
 *
 * Offsets: a `StyleBlock` is a static slice of the file, so `block.start + index`
 * is a file offset — except across `${…}` expressions, where the block text
 * holds one sentinel per expression and `fileOffsetOf` (extract/index.mjs)
 * replays the recorded ranges to restore the real position. Rules therefore
 * address things *block-locally* and let this module translate. Synthesized
 * blocks (`jsx`, `attr`, `dom`, `element`) have no editable file position, so
 * they never carry an `edit`.
 *
 * PostCSS gives `source.start.offset`, which is already a block-local offset —
 * the parser is fed the block text itself, one block at a time.
 */

import { lineAt, tryParseCss } from '../parse.mjs'
import { isSynthesizedKind } from '../extract/css.mjs'
import { CONTROL_TAGS, DIALOG_ROLES } from '../extract/element.mjs'
import { fileOffsetOf } from '../extract/index.mjs'
import { NAMED_COLORS } from '../map/color-data.mjs'

/** Sentinel standing in for one dynamic expression inside static block text. */
export const SENTINEL = '\u0000'

/** Re-exported so rules can test block kinds without another import path. */
export { isSynthesizedKind }

const parsedCache = new WeakMap()

/** Parse block text once per block object (sentinels become one `x`, 1:1 in length). */
function rootOf(block) {
  if (parsedCache.has(block)) return parsedCache.get(block)
  const text = String(block?.text ?? '')
  const root = text.trim() ? tryParseCss(text.split(SENTINEL).join('x')) : null
  parsedCache.set(block, root)
  return root
}

/**
 * Declarations of a block, block-local offsets.
 *
 * @param {import('../contracts.mjs').StyleBlock} block
 * @returns {Array<{ prop: string, selector: string, start: number, end: number, text: string }>}
 */
export function declarationsOf(block) {
  const root = rootOf(block)
  if (!root) return []
  const out = []
  root.walkDecls((decl) => {
    const start = decl.source?.start?.offset
    const end = decl.source?.end?.offset
    if (typeof start !== 'number' || typeof end !== 'number') return
    out.push({
      prop: String(decl.prop ?? '').trim(),
      selector:
        decl.parent && decl.parent.type === 'rule' ? String(decl.parent.selector ?? '') : '',
      start,
      end,
      text: String(block.text ?? '').slice(start, end),
    })
  })
  return out
}

/**
 * Style rules of a block (nested `@media` / `@supports` rules included).
 *
 * @param {import('../contracts.mjs').StyleBlock} block
 * @returns {Array<{ selector: string, start: number, end: number }>}
 */
export function rulesOf(block) {
  const root = rootOf(block)
  if (!root) return []
  const out = []
  root.walkRules((rule) => {
    const start = rule.source?.start?.offset
    const end = rule.source?.end?.offset
    if (typeof start !== 'number') return
    out.push({
      selector: String(rule.selector ?? ''),
      start,
      end: typeof end === 'number' ? end : start,
    })
  })
  return out
}

/**
 * The value part of one declaration: from after the `:` to before `;` /
 * `!important`, block-local and offset-exact.
 *
 * @param {import('../contracts.mjs').StyleBlock} block
 * @param {{ start: number, end: number, text: string }} decl
 * @returns {{ text: string, start: number, end: number } | null}
 */
export function valueOf(block, decl) {
  const source = String(block.text ?? '')
  const slice = source.slice(decl.start, decl.end)
  const colon = slice.indexOf(':')
  if (colon < 0) return null
  const base = decl.start + colon + 1
  const raw = source.slice(base, decl.end)
  let i = 0
  while (i < raw.length && /\s/.test(raw[i])) i++
  let j = raw.length
  while (j > i && (/\s/.test(raw[j - 1]) || raw[j - 1] === ';')) j--
  const important = raw.slice(i, j).match(/!important\s*$/i)
  if (important) {
    j = i + important.index
    while (j > i && /\s/.test(raw[j - 1])) j--
  }
  if (j <= i) return null
  return { text: source.slice(base + i, base + j), start: base + i, end: base + j }
}

/** File-absolute offset of a block-local index (identity for `jsx` blocks). */
export function fileOffset(block, local) {
  return fileOffsetOf(block, local)
}

/**
 * 1-based file line of a block-local index.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @param {import('../contracts.mjs').StyleBlock} block
 * @param {number} local
 * @returns {number}
 */
export function lineOf(ctx, block, local) {
  if (isSynthesizedKind(block.kind)) return Number(block.line) || 1
  if (ctx.source) return lineAt(ctx.source, fileOffsetOf(block, local))
  return (Number(block.line) || 1) + lineAt(String(block.text ?? ''), local) - 1
}

/** Clamp a confidence into 0..1 with two decimals. */
export function confidenceOf(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0.5
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100
}

/**
 * Build one Violation. `edit` is attached only when `fixable` is true, so a
 * report can never show a "fix" for something the fixer will skip.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @param {import('../contracts.mjs').StyleBlock} block
 * @param {number} local block-local index the finding points at
 * @param {{ rule: string, message: string, suggestion?: string, confidence?: number, fixable?: boolean, edit?: {start:number,end:number,text:string} }} fields
 * @returns {import('../contracts.mjs').Violation}
 */
export function violation(ctx, block, local, fields) {
  const finding = {
    file: ctx.file,
    line: lineOf(ctx, block, local),
    rule: fields.rule,
    message: fields.message,
    suggestion: fields.suggestion ?? '',
    confidence: confidenceOf(fields.confidence ?? 0.9),
    fixable: Boolean(fields.fixable),
  }
  if (finding.fixable && fields.edit && !isSynthesizedKind(block.kind)) finding.edit = fields.edit
  for (const key of ['tier', 'colorTier', 'alpha', 'literalCount', 'delta']) {
    if (fields[key] !== undefined && fields[key] !== null) finding[key] = fields[key]
  }
  return finding
}

/** Index of the `)` matching the `(` at `open`, quote-aware; `-1` when unbalanced. */
function closingParen(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      i++
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') i++
        i++
      }
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** Spans of `url(…)`, quoted strings and comments inside a declaration value. */
function maskedSpans(value) {
  const text = String(value ?? '')
  const spans = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const to = end < 0 ? text.length : end + 2
      spans.push([i, to])
      i = to
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      let j = i + 1
      while (j < text.length && text[j] !== quote && text[j] !== '\n') {
        if (text[j] === '\\') j++
        j++
      }
      const to = j < text.length && text[j] === quote ? j + 1 : j
      spans.push([i, to])
      i = to
      continue
    }
    if (
      (ch === 'u' || ch === 'U') &&
      !/[\w-]/.test(text[i - 1] ?? '') &&
      /^url\s*\(/i.test(text.slice(i, i + 8))
    ) {
      const m = text.slice(i).match(/^url\s*\(/i)
      const open = i + m[0].length - 1
      const close = closingParen(text, open)
      const to = close < 0 ? text.length : close + 1
      spans.push([i, to])
      i = to
      continue
    }
    i++
  }
  return spans
}

/** Is `index` inside any `[from, to)` span? */
function inside(spans, index) {
  return spans.some(([from, to]) => index >= from && index < to)
}

/** Colour functions that take a single colour and can be reported as a literal. */
const COLOR_FN_NAMES = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'oklch',
  'oklab',
  'lab',
  'lch',
  'color',
])
const MIX_FN_NAMES = new Set(['color-mix', 'light-dark'])
const RELATIVE_FN_NAMES = COLOR_FN_NAMES

/** Colour spaces accepted for `color()`: anything else is not a colour literal. */
const COLOR_SPACE =
  /^\s*(srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz|xyz-d50|xyz-d65)(?=[\s/]|$)/i

const HEX = /^#([0-9a-fA-F]{3,8})(?![\w-])/

function isIdentStart(ch) {
  return ch !== undefined && /[a-zA-Z]/.test(ch)
}

function isIdentChar(ch) {
  return ch !== undefined && /[a-zA-Z0-9_-]/.test(ch)
}

function isRelativeBody(body) {
  return /^\s*from\b/i.test(String(body ?? ''))
}

/** First comma at paren depth 0 in `[from, to)`, or -1. */
function firstTopLevelComma(text, from, to) {
  let depth = 0
  for (let i = from; i < to; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) return i
  }
  return -1
}

/**
 * Scan `[from, to)` for colour literals. `color-mix`/`light-dark` contribute
 * their inner literals; relative colours contribute their literal origin (if
 * any) but not the derived expression; `var()` only contributes a fallback
 * literal after its first top-level comma.
 */
function scanColorLiterals(text, from, to, masked, found) {
  let i = from
  while (i < to) {
    if (inside(masked, i)) {
      i++
      continue
    }
    const ch = text[i]
    if (ch === '#') {
      const m = text.slice(i, to).match(HEX)
      if (m) {
        if ([3, 4, 6, 8].includes(m[1].length)) {
          found.push({ text: text.slice(i, i + m[0].length), start: i, end: i + m[0].length })
        }
        i += m[0].length
      } else {
        i++
      }
      continue
    }
    if (isIdentStart(ch) && !isIdentChar(text[i - 1]) && text[i - 1] !== '#') {
      let j = i + 1
      while (j < to && isIdentChar(text[j])) j++
      const ident = text.slice(i, j)
      const lower = ident.toLowerCase()
      let k = j
      while (k < to && /\s/.test(text[k])) k++
      if (text[k] === '(') {
        const close = closingParen(text, k)
        if (close < 0 || close >= to) {
          i = j
          continue
        }
        const body = text.slice(k + 1, close)
        if (lower === 'url') {
          i = close + 1
          continue
        }
        if (lower === 'var') {
          const comma = firstTopLevelComma(text, k + 1, close)
          if (comma >= 0) scanColorLiterals(text, comma + 1, close, masked, found)
          i = close + 1
          continue
        }
        if (RELATIVE_FN_NAMES.has(lower) && isRelativeBody(body)) {
          // The derived expression is not a raw literal; a literal origin
          // (rgb(from #fff r g b)) still is one.
          scanColorLiterals(text, k + 1, close, masked, found)
          i = close + 1
          continue
        }
        if (MIX_FN_NAMES.has(lower)) {
          scanColorLiterals(text, k + 1, close, masked, found)
          i = close + 1
          continue
        }
        if (COLOR_FN_NAMES.has(lower)) {
          if (lower === 'color' && !COLOR_SPACE.test(body)) {
            i = close + 1
            continue
          }
          found.push({ text: text.slice(i, close + 1), start: i, end: close + 1 })
          i = close + 1
          continue
        }
        // Unknown function (gradient, etc.): descend into its body.
        i = j
        continue
      }
      if (lower !== 'transparent' && lower !== 'currentcolor' && NAMED_COLORS[lower]) {
        found.push({ text: ident, start: i, end: j })
      }
      i = j
      continue
    }
    i++
  }
}

/**
 * Colour literals inside a declaration value, with local offsets.
 * `url(…)` contents, quoted strings and comments are masked (an SVG id or a
 * string that happens to look like a hex is not a colour). CSS Color 4 syntax
 * is recognised: named colours, `lab()/lch()`, `color(display-p3 …)`,
 * `color-mix()` and `light-dark()` (their inner raw colours surface),
 * `var()` fallbacks, and relative colours (only a literal origin surfaces).
 *
 * @param {string} value
 * @returns {Array<{ text: string, start: number, end: number }>}
 */
export function colorLiterals(value) {
  const text = String(value ?? '')
  if (!text) return []
  const masked = maskedSpans(text)
  const found = []
  scanColorLiterals(text, 0, text.length, masked, found)
  return found.sort((a, b) => a.start - b.start || b.end - a.end)
}

/**
 * Which compound-colour constructs a declaration value contains. The fix layer
 * uses this to keep `color-mix()`, `light-dark()`, relative colours and
 * gradients suggestion-only even when only one inner literal surfaced.
 *
 * @param {string} value
 * @returns {{ colorMix: boolean, lightDark: boolean, relative: boolean, gradient: boolean }}
 */
export function colorContext(value) {
  const text = String(value ?? '')
  const masked = maskedSpans(text)
  const has = (re) => {
    for (const m of text.matchAll(re)) {
      if (!inside(masked, m.index)) return true
    }
    return false
  }
  return {
    colorMix: has(/(?:^|[^a-z0-9_-])color-mix\s*\(/gi),
    lightDark: has(/(?:^|[^a-z0-9_-])light-dark\s*\(/gi),
    relative: has(/(?:^|[^a-z0-9_-])(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\s*\(\s*from\b/gi),
    gradient: has(/(?:^|[^a-z0-9_])(?:-[a-z]+-)?(?:repeating-)?(?:[a-z]+-)?gradient\s*\(/gi),
  }
}

/**
 * `var(…)` fallback ranges: a literal after the first top-level comma inside a
 * `var()` is a *fallback*, which the design system documents as structurally
 * legitimate (host token not injected yet) — reported, never auto-fixed.
 *
 * @param {string} value
 * @returns {Array<{ from: number, to: number, comma: number }>}
 */
export function varSpans(value) {
  const text = String(value ?? '')
  const spans = []
  for (const m of text.matchAll(/var\s*\(/gi)) {
    const open = m.index + m[0].length - 1
    const close = closingParen(text, open)
    if (close < 0) continue
    let depth = 0
    let comma = -1
    for (let i = open + 1; i < close; i++) {
      const ch = text[i]
      if (ch === '(') depth++
      else if (ch === ')') depth--
      else if (ch === ',' && depth === 0) {
        comma = i
        break
      }
    }
    spans.push({ from: open, to: close, comma })
  }
  return spans
}

/** Is the literal at `index` a `var()` fallback rather than a direct value? */
export function isFallback(value, index) {
  return varSpans(value).some(
    (span) => index > span.from && index < span.to && span.comma >= 0 && index > span.comma,
  )
}

/** Absolute lengths with local offsets (`13px`, `0.85rem`, `-2px`). */
const LENGTH = /-?(?:\d*\.\d+|\d+)(px|rem|em|pt)(?![\w-])/gi

/**
 * Length tokens inside a value, px-resolved. Quoted strings and `url()` are
 * masked so `content: "24px"` is not read as a size.
 *
 * @param {string} value
 * @returns {Array<{ text: string, start: number, end: number, px: number }>}
 */
export function lengthTokens(value) {
  const text = String(value ?? '')
  const masked = maskedSpans(text)
  const unitPx = { px: 1, rem: 16, em: 16, pt: 4 / 3 }
  const out = []
  for (const m of text.matchAll(LENGTH)) {
    if (inside(masked, m.index)) continue
    const n = parseFloat(m[0])
    if (!Number.isFinite(n)) continue
    out.push({
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      px: n * unitPx[m[1].toLowerCase()],
    })
  }
  return out
}

/** Does the value contain a dynamic fragment (one sentinel per `${…}`)? */
export function hasSentinel(value) {
  return String(value ?? '').includes(SENTINEL)
}

/**
 * Does the value contain a runtime length expression? `calc()`/`min()`/… only
 * resolve at layout time, so no step can be compared against them. A plain
 * `var(--x)` never reaches a rule as a length token in the first place, which
 * is why `var()` is *not* part of this test — a `font` shorthand carries the
 * font family in a `var()` and its size position is still judgable.
 */
export function hasMath(value) {
  return /calc\s*\(|clamp\s*\(|min\s*\(|max\s*\(/i.test(String(value ?? ''))
}

/** Dynamic in either sense — what the size rules skip. */
export function isDynamic(value) {
  return hasSentinel(value) || hasMath(value)
}

/** Class names in a selector (`:not(.x)` arguments included). */
export function classesIn(selector) {
  return [...String(selector ?? '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1])
}

/** Component nouns that make a class a *control* (height/line-height scaling). */
export const CONTROL_SEGMENTS = new Set([
  'btn',
  'button',
  'input',
  'chip',
  'seg',
  'segment',
  'switch',
  'tab',
  'select',
  'toggle',
  'field',
])

/** HTML tags that are controls even without a class (`extract/element.mjs`). */
export { CONTROL_TAGS, DIALOG_ROLES }

/** Last compound selector of each comma-separated selector part. */
export function lastCompounds(selector) {
  return String(selector ?? '')
    .split(',')
    .map(
      (part) =>
        part
          .replace(/::?[\w-]+(?:\(([^()]*)\))?/g, '')
          .split(/[\s>+~]+/)
          .filter(Boolean)
          .pop() ?? '',
    )
}

/**
 * Is this selector a control (so its `height` / `min-height` must sit on the
 * ctl scale)?
 *
 * Covers `.ds-btn` and any hand-written class whose last segment is a control
 * noun, plus bare `button`/`input`/`select`/`textarea` selectors.
 *
 * @param {string} selector
 * @returns {boolean}
 */
export function isControlSelector(selector) {
  return lastCompounds(selector).some((compound) => {
    const tag = String(compound)
      .match(/^[a-z]+/i)?.[0]
      ?.toLowerCase()
    if (tag && CONTROL_TAGS.has(tag)) return true
    return classesIn(compound).some((name) => CONTROL_SEGMENTS.has(lastClassSegment(name)))
  })
}

/** Last segment of a class block, mirroring map/class.mjs (local copy, no cross-import). */
function lastClassSegment(name) {
  const block = String(name ?? '')
    .split('__')[0]
    .replace(/--.*$/, '')
  const segments = block.split(/[-_]/).filter(Boolean)
  return segments[segments.length - 1] ?? ''
}

/** File-absolute `[start, end)` of a whole block, for text-level scans. */
export function blockRange(block) {
  if (!block || isSynthesizedKind(block.kind)) return null
  const start = Number(block.start) || 0
  return [start, fileOffsetOf(block, String(block.text ?? '').length)]
}

/** Is this file part of the design system itself (`libs/ui`, `libs/ui-react`)? */
export function isDesignSystemFile(file) {
  return /^libs\/ui(?:-[a-z]+)?\//.test(String(file ?? ''))
}

/**
 * Is this a business frontend file? `no-shared-override` only fires here: the
 * design system owns `.ds-*` and the role/scale variables, so `libs/ui*` is out
 * of scope (and non-frontend files never carry styles anyway).
 */
export function isBusinessFile(file) {
  const path = String(file ?? '')
  if (isDesignSystemFile(path)) return false
  if (!/^(?:modules|packages)\/[^/]+\//.test(path)) return false
  return path.endsWith('/client.js') || /\/(?:src\/client|client|web)\//.test(path)
}

/**
 * Selector that establishes a global theme root: `:root`, `html[…]`,
 * `body:not([data-ds-dark-theme])` and the `:where(body…)` / `:where(:root)`
 * variants the generated theme uses. A role/scale variable may only be
 * (re)defined there — never under a component/class scope.
 */
export function isGlobalThemeRoot(selector) {
  return String(selector ?? '')
    .split(',')
    .some((part) => {
      const first = part.trim().split(/[\s>+~]+/)[0] ?? ''
      if (!first) return false
      const bare = first.replace(/^:where\(/, '').replace(/\)$/, '')
      return /^(?::root|html|body)(?:\b|$|[\[.:])/.test(bare)
    })
}

/**
 * Every variable name the model reserves as a role or a scale step: the
 * `--bg`/`--text`/… role variables and the `--fs-*`/`--r-*`/`--sp-*`/`--ctl-*`
 * steps. `--dsw-*` host variables are deliberately not in this set.
 *
 * @param {import('../contracts.mjs').Model} model
 * @returns {Set<string>}
 */
export function forbiddenVariableNames(model) {
  const names = new Set()
  for (const key of Object.keys(model?.roles ?? {})) names.add(`--${key}`)
  for (const scale of Object.values(model?.scales ?? {})) {
    const prefix = String(scale?.var ?? '')
    if (!prefix) continue
    for (const step of Object.keys(scale?.steps ?? {})) names.add(`--${prefix}-${step}`)
  }
  return names
}
