/**
 * Colour mapping: CSS Color 4 parsing, perceptual distance, and the nearest
 * *role* of the active design.
 *
 * Why OKLCH: the role palette is a tonal system, and sRGB distance lies about
 * tones (two greys a few hex digits apart can read as different colours and two
 * different hues can read as "close"). OKLCH separates lightness, chroma and
 * hue, so "which role is this literal nearest to" is asked in the same space the
 * palette was authored in.
 *
 * Distance is **ΔE-ok2** — the Oklab Euclidean distance with the two chroma
 * axes weighted ×2 (`sqrt(dL² + (2·da)² + (2·db)²)`). Plain ΔE-ok under-reads
 * chroma differences in small type and UI chrome; the ×2 weighting is the
 * "just noticeable difference" scale used by the 2026-12-21 colour research.
 * `JND = 0.02` is one just-noticeable difference on that scale.
 *
 * Syntax coverage (CSS Color 4):
 *   - hex (3/4/6/8), rgb()/rgba(), hsl()/hsla(), hwb(), oklch()/oklab(),
 *     lab()/lch(), all 148 named colours, and `transparent`
 *   - `color(<space> r g b / a)` for the predefined RGB/XYZ spaces; display-p3
 *     (and the other wide-gamut spaces) are converted to sRGB through linear
 *     light and then **clamped per channel** — an approximation, not a gamut
 *     mapping (out-of-gamut P3 colours lose detail at the sRGB edge)
 *   - `color-mix(in <space>, <color> <pct>, <color> <pct>)` — component colours
 *     are parsed; the mix itself is not evaluated
 *   - `light-dark(<color>, <color>)` — both branches are parsed
 *   - relative colours (`rgb(from var(--x) r g b / a)`) — no concrete colour:
 *     `parseColor` returns null and `parseColors` returns no colour
 *
 * `parseColor()` returns the first concrete colour found in a value (or null);
 * `parseColors()` returns every concrete colour in source order. Neither
 * throws on malformed input.
 *
 * `nearestRole` checks **both** modes of the active design and returns the top
 * two candidates, each with a `tier`: `exact` (ΔE-ok2 ≤ 1 JND), `near`
 * (≤ 2.5 JND) or `unsafe` (above). Confidence is a continuous function of
 * distance (no stepped 0.78/0.88 cliff) and is additionally damped for
 * translucent literals, which compose with whatever is underneath and are not
 * a semantic no-op to swap.
 */

import { NAMED_COLORS } from './color-data.mjs'

/** One just-noticeable difference on the ΔE-ok2 scale. */
export const JND = 0.02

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
  'color-mix',
  'light-dark',
])
const MIX_FN_NAMES = new Set(['color-mix', 'light-dark'])

/** Clamp to an inclusive range. */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/** Round to `digits` decimals (keeps suggestions/confidence stable in tests). */
function round(value, digits = 4) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function hexToRgb(hex) {
  const h = String(hex).toLowerCase().replace(/^#/, '')
  const a = (i, j) => parseInt(h.slice(i, j), 16)
  if (h.length === 3 || h.length === 4) {
    return {
      r: a(0, 1) * 17,
      g: a(1, 2) * 17,
      b: a(2, 3) * 17,
      a: h.length === 4 ? round(a(3, 4) / 255) : 1,
    }
  }
  if (h.length === 6 || h.length === 8) {
    return {
      r: a(0, 2),
      g: a(2, 4),
      b: a(4, 6),
      a: h.length === 8 ? round(a(6, 8) / 255) : 1,
    }
  }
  return null
}

/** `50%` → 127.5; `128` → 128; `none` → 0. */
function channel(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return null
  if (text === 'none') return 0
  if (text.endsWith('%')) {
    const n = parseFloat(text)
    if (!Number.isFinite(n)) return null
    return (n / 100) * 255
  }
  const n = parseFloat(text)
  return Number.isFinite(n) ? n : null
}

/** `0.5` / `50%` → 0.5; an explicit but unreadable alpha (`var(...)`, `calc(...)`) → null. */
function alpha(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return 1
  if (text === 'none') return 0
  if (text.endsWith('%')) {
    const n = parseFloat(text)
    return Number.isFinite(n) ? clamp(n / 100, 0, 1) : null
  }
  const n = parseFloat(text)
  return Number.isFinite(n) ? clamp(n, 0, 1) : null
}

/** Angle token (`30deg`, `0.5turn`, `1rad`) → degrees. `none` → 0. */
function parseAngle(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const m = text.match(/^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/)
  if (!m) return NaN
  const n = parseFloat(m[1])
  if (!Number.isFinite(n)) return NaN
  if (m[2] === 'rad') return (n * 180) / Math.PI
  if (m[2] === 'grad') return n * 0.9
  if (m[2] === 'turn') return n * 360
  return n
}

/** HSL/HWB percentage-ish component: `50%` and `50` both mean 0.5. */
function percentFraction(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const n = parseFloat(text)
  return Number.isFinite(n) ? n / 100 : NaN
}

/** Lab/LCH component: `100%` maps to `percentScale`; numbers are raw. */
function labComponent(token, percentScale) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const n = parseFloat(text)
  if (!Number.isFinite(n)) return NaN
  return text.endsWith('%') ? (n / 100) * percentScale : n
}

/** Oklab/Oklch lightness: `100%` → 1, numbers are raw. */
function oklabLightness(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const n = parseFloat(text)
  if (!Number.isFinite(n)) return NaN
  return text.endsWith('%') ? n / 100 : n
}

/** Oklab a/b: `100%` → 0.4. */
function oklabAB(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const n = parseFloat(text)
  if (!Number.isFinite(n)) return NaN
  return text.endsWith('%') ? (n / 100) * 0.4 : n
}

/** Oklch chroma: `100%` → 0.4. */
function oklchChroma(token) {
  return oklabAB(token)
}

/** `color()` component: `100%` → 1, numbers are raw (out-of-gamut allowed). */
function colorComponent(token) {
  const text = String(token ?? '')
    .trim()
    .toLowerCase()
  if (!text) return NaN
  if (text === 'none') return 0
  const n = parseFloat(text)
  if (!Number.isFinite(n)) return NaN
  return text.endsWith('%') ? n / 100 : n
}

// ------------------------------------------------------------------ syntax helpers

function isIdentStart(ch) {
  return ch !== undefined && /[a-zA-Z]/.test(ch)
}

function isIdentChar(ch) {
  return ch !== undefined && /[a-zA-Z0-9_-]/.test(ch)
}

function skipSpace(text, index) {
  let i = index
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

function skipString(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length && text[i] !== quote && text[i] !== '\n') {
    if (text[i] === '\\') i++
    i++
  }
  return i < text.length && text[i] === quote ? i + 1 : i
}

function skipComment(text, index) {
  const end = text.indexOf('*/', index + 2)
  return end < 0 ? text.length : end + 2
}

/** Index of the `)` matching the `(` at `open`; `-1` when unbalanced. */
function closingParen(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '*') {
      i = skipComment(text, i) - 1
      continue
    }
    if (ch === '"' || ch === "'") {
      i = skipString(text, i) - 1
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

/** First index of `separator` at paren depth 0, or -1. */
function topLevelIndex(text, separator) {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === separator && depth === 0) return i
  }
  return -1
}

/** Split on `separator` at paren depth 0. */
function splitTopLevel(text, separator) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

/** Whitespace-separated tokens, keeping parenthesized groups intact. */
function tokenizeTopLevel(text) {
  const tokens = []
  let depth = 0
  let start = -1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    if (depth === 0 && /\s/.test(ch)) {
      if (start >= 0) {
        tokens.push(text.slice(start, i))
        start = -1
      }
    } else if (start < 0) {
      start = i
    }
  }
  if (start >= 0) tokens.push(text.slice(start))
  return tokens
}

/**
 * Split a function body into its main components and alpha.
 *
 * Covers both syntaxes: the space/slash form (`rgb(20 18 16 / .78)`) and the
 * legacy comma form where alpha is the fourth argument (`rgba(0, 0, 0, .45)`).
 */
function splitFunctionArgs(body, allowImplicitAlpha = false) {
  const text = String(body ?? '').trim()
  const slash = topLevelIndex(text, '/')
  const main = slash >= 0 ? text.slice(0, slash) : text
  const tail = slash >= 0 ? text.slice(slash + 1) : ''
  const parts =
    topLevelIndex(main, ',') >= 0
      ? splitTopLevel(main, ',').map((part) => part.trim())
      : tokenizeTopLevel(main)
  let alphaToken = tail.trim()
  // Legacy comma syntax carries alpha as a fourth argument. `color()` also has
  // four space-separated parts (space + r g b), so only the legacy functions
  // may consume an implicit fourth alpha.
  if (!alphaToken && allowImplicitAlpha && parts.length === 4) alphaToken = parts.pop()
  return { parts, alpha: alphaToken }
}

/** Relative colour syntax starts with `from <origin-color>`. */
function isRelativeBody(body) {
  return /^\s*from\b/i.test(String(body ?? ''))
}

// ------------------------------------------------------------------ conversions

function hslToRgb(h, s, l, a) {
  const hue = ((h % 360) + 360) % 360
  const sat = clamp(s, 0, 1)
  const lig = clamp(l, 0, 1)
  const c = (1 - Math.abs(2 * lig - 1)) * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = lig - c / 2
  const table = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.floor(hue / 60) % 6]
  return {
    r: Math.round((table[0] + m) * 255),
    g: Math.round((table[1] + m) * 255),
    b: Math.round((table[2] + m) * 255),
    a,
  }
}

/** sRGB channel (0..255) → linear light 0..1. */
function srgbToLinear(value) {
  const c = clamp(value, 0, 255) / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Linear light 0..1 → sRGB channel 0..255. */
function linearToSrgb(value) {
  const c = clamp(value, 0, 1)
  return round(clamp(c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055, 0, 1) * 255, 3)
}

/** Extended sRGB transfer for `color(srgb ...)` components (sign-preserving). */
function srgbUnitToLinear(value) {
  const sign = value < 0 ? -1 : 1
  const c = Math.abs(value)
  return sign * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
}

/** CSS Color 4 sample-code matrices (linear light, D65 unless stated). */
const D50_WHITE = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585]
const D50_TO_D65 = [
  [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
  [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
  [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
]
const XYZ_D65_TO_LIN_SRGB = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
]
const LIN_P3_TO_XYZ = [
  [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
  [35783 / 156275, 247089 / 357200, 198249 / 2500400],
  [0, 32229 / 714400, 5220557 / 5000800],
]
const LIN_A98_TO_XYZ = [
  [573536 / 994567, 263643 / 1420810, 187206 / 994567],
  [591459 / 1989134, 6239551 / 9945670, 374412 / 4972835],
  [53769 / 1989134, 351524 / 4972835, 4929758 / 4972835],
]
const LIN_PROPHOTO_TO_XYZ = [
  [0.7977604896723027, 0.13518583717574031, 0.0313493495815248],
  [0.2880711282292934, 0.7118432178101014, 0.00008565396060525902],
  [0, 0, 0.8251046025104601],
]
const LIN_2020_TO_XYZ = [
  [63426534 / 99577255, 20160776 / 139408157, 47086771 / 278816314],
  [26158966 / 99577255, 472592308 / 697040785, 8267143 / 139408157],
  [0, 19567812 / 697040785, 295819943 / 278816314],
]

function mul3(matrix, vector) {
  return matrix.map((row) => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2])
}

/** XYZ (D65) → sRGB, clamping each channel (approximation, not gamut mapping). */
function xyzD65ToRgb(xyz, a) {
  const lin = mul3(XYZ_D65_TO_LIN_SRGB, xyz)
  return { r: linearToSrgb(lin[0]), g: linearToSrgb(lin[1]), b: linearToSrgb(lin[2]), a }
}

/** CIE Lab (D50) → sRGB, adapted to D65 and clamped per channel. */
function labToRgb(lab, a = 1) {
  const { L, a: A, b: B } = lab
  const kappa = 24389 / 27
  const epsilon = 216 / 24389
  const f1 = (L + 16) / 116
  const f0 = A / 500 + f1
  const f2 = f1 - B / 200
  const xr = f0 ** 3 > epsilon ? f0 ** 3 : (116 * f0 - 16) / kappa
  const yr = L > kappa * epsilon ? f1 ** 3 : L / kappa
  const zr = f2 ** 3 > epsilon ? f2 ** 3 : (116 * f2 - 16) / kappa
  const xyzD50 = [xr * D50_WHITE[0], yr * D50_WHITE[1], zr * D50_WHITE[2]]
  const xyzD65 = mul3(D50_TO_D65, xyzD50)
  return xyzD65ToRgb(xyzD65, a)
}

function a98ToLinear(value) {
  return Math.sign(value) * Math.abs(value) ** (563 / 256)
}

function prophotoToLinear(value) {
  const c = Math.abs(value)
  if (c <= 16 / 512) return value / 16
  return Math.sign(value) * c ** 1.8
}

function rec2020ToLinear(value) {
  const alpha = 1.09929682680944
  const beta = 0.018053968510807
  const c = Math.abs(value)
  if (c < beta * 4.5) return value / 4.5
  return Math.sign(value) * ((c + alpha - 1) / alpha) ** (1 / 0.45)
}

/**
 * `color(<space> r g b / a)` → sRGB.
 *
 * Approximation: wide-gamut spaces are converted through linear light with the
 * CSS Color 4 matrices and the result is clamped per channel. There is no
 * gamut mapping (e.g. a saturated P3 colour clips at the sRGB edge instead of
 * being compressed), which is adequate for "which design role is this near".
 */
function colorSpaceToRgb(space, components, a) {
  const [c0, c1, c2] = components
  switch (space) {
    case 'srgb':
      return {
        r: round(clamp(c0, 0, 1) * 255, 3),
        g: round(clamp(c1, 0, 1) * 255, 3),
        b: round(clamp(c2, 0, 1) * 255, 3),
        a,
      }
    case 'srgb-linear':
      return { r: linearToSrgb(c0), g: linearToSrgb(c1), b: linearToSrgb(c2), a }
    case 'display-p3': {
      const xyz = mul3(LIN_P3_TO_XYZ, components.map(srgbUnitToLinear))
      return xyzD65ToRgb(xyz, a)
    }
    case 'a98-rgb': {
      const xyz = mul3(LIN_A98_TO_XYZ, components.map(a98ToLinear))
      return xyzD65ToRgb(xyz, a)
    }
    case 'prophoto-rgb': {
      const xyzD50 = mul3(LIN_PROPHOTO_TO_XYZ, components.map(prophotoToLinear))
      return xyzD65ToRgb(mul3(D50_TO_D65, xyzD50), a)
    }
    case 'rec2020': {
      const xyz = mul3(LIN_2020_TO_XYZ, components.map(rec2020ToLinear))
      return xyzD65ToRgb(xyz, a)
    }
    case 'xyz':
    case 'xyz-d65':
      return xyzD65ToRgb(components, a)
    case 'xyz-d50':
      return xyzD65ToRgb(mul3(D50_TO_D65, components), a)
    default:
      return null
  }
}

// ------------------------------------------------------------------ function parsing

/** Parse a non-relative, non-mix colour function body; null when unreadable. */
function parseSimpleFunction(name, body) {
  if (isRelativeBody(body)) return null
  const implicitAlpha =
    name === 'rgb' || name === 'rgba' || name === 'hsl' || name === 'hsla' || name === 'hwb'
  const { parts, alpha: alphaToken } = splitFunctionArgs(body, implicitAlpha)
  const a = alpha(alphaToken)
  if (a === null) return null

  if (name === 'rgb' || name === 'rgba') {
    if (parts.length < 3) return null
    const [r, g, b] = parts.slice(0, 3).map(channel)
    if (r === null || g === null || b === null) return null
    return {
      r: round(clamp(r, 0, 255), 3),
      g: round(clamp(g, 0, 255), 3),
      b: round(clamp(b, 0, 255), 3),
      a,
    }
  }

  if (name === 'hsl' || name === 'hsla') {
    if (parts.length < 3) return null
    const h = parseAngle(parts[0])
    const s = percentFraction(parts[1])
    const l = percentFraction(parts[2])
    if (![h, s, l].every(Number.isFinite)) return null
    return hslToRgb(h, s, l, a)
  }

  if (name === 'hwb') {
    if (parts.length < 3) return null
    const h = parseAngle(parts[0])
    const w = clamp(percentFraction(parts[1]), 0, 1)
    const bl = clamp(percentFraction(parts[2]), 0, 1)
    if (![h, w, bl].every(Number.isFinite)) return null
    if (w + bl >= 1) {
      const grey = w / (w + bl)
      return { r: Math.round(grey * 255), g: Math.round(grey * 255), b: Math.round(grey * 255), a }
    }
    const base = hslToRgb(h, 1, 0.5, 1)
    const mix = (value) => (value / 255) * (1 - w - bl) + w
    return {
      r: Math.round(mix(base.r) * 255),
      g: Math.round(mix(base.g) * 255),
      b: Math.round(mix(base.b) * 255),
      a,
    }
  }

  if (name === 'oklch' || name === 'oklab') {
    if (parts.length < 3) return null
    const L = oklabLightness(parts[0])
    if (!Number.isFinite(L)) return null
    if (name === 'oklch') {
      const chroma = oklchChroma(parts[1])
      const hue = parseAngle(parts[2])
      if (![chroma, hue].every(Number.isFinite)) return null
      const rad = (hue * Math.PI) / 180
      return { ...oklabToRgb({ L, a: chroma * Math.cos(rad), b: chroma * Math.sin(rad) }), a }
    }
    const A = oklabAB(parts[1])
    const B = oklabAB(parts[2])
    if (![A, B].every(Number.isFinite)) return null
    return { ...oklabToRgb({ L, a: A, b: B }), a }
  }

  if (name === 'lab' || name === 'lch') {
    if (parts.length < 3) return null
    const L = labComponent(parts[0], 100)
    if (!Number.isFinite(L)) return null
    if (name === 'lch') {
      const chroma = labComponent(parts[1], 150)
      const hue = parseAngle(parts[2])
      if (![chroma, hue].every(Number.isFinite)) return null
      const rad = (hue * Math.PI) / 180
      return labToRgb({ L, a: chroma * Math.cos(rad), b: chroma * Math.sin(rad) }, a)
    }
    const A = labComponent(parts[1], 125)
    const B = labComponent(parts[2], 125)
    if (![A, B].every(Number.isFinite)) return null
    return labToRgb({ L, a: A, b: B }, a)
  }

  if (name === 'color') {
    if (parts.length < 4) return null
    const space = parts[0].trim().toLowerCase()
    const components = parts.slice(1, 4).map(colorComponent)
    if (!components.every(Number.isFinite)) return null
    return colorSpaceToRgb(space, components, a)
  }

  return null
}

/**
 * Scan a CSS value for concrete colours, in source order.
 *
 * `var(...)` and `url(...)` are skipped whole (the runtime value is unknown /
 * not a colour), as are strings and comments. Unknown functions are descended
 * into, so `linear-gradient(#fff, #000)` yields both stops. Relative colours
 * and `color-mix`/`light-dark` are handled explicitly: the former has no
 * concrete colour, the latter contribute their component colours.
 */
function scanColors(text) {
  const out = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]

    if (ch === '"' || ch === "'") {
      i = skipString(text, i)
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i = skipComment(text, i)
      continue
    }
    if (ch === '#') {
      const m = text.slice(i).match(/^#([0-9a-fA-F]{3,8})(?![\w-])/)
      if (m) {
        if ([3, 4, 6, 8].includes(m[1].length)) {
          const rgb = hexToRgb(m[1])
          if (rgb) out.push(rgb)
        }
        i += m[0].length
      } else {
        i++
      }
      continue
    }
    if (isIdentStart(ch) && !isIdentChar(text[i - 1]) && text[i - 1] !== '#') {
      let j = i + 1
      while (j < text.length && isIdentChar(text[j])) j++
      const ident = text.slice(i, j)
      const lower = ident.toLowerCase()
      const k = skipSpace(text, j)

      if (text[k] === '(') {
        const close = closingParen(text, k)
        if (close < 0) {
          i = j
          continue
        }
        const body = text.slice(k + 1, close)
        if (lower === 'url' || lower === 'var') {
          i = close + 1
          continue
        }
        if (COLOR_FN_NAMES.has(lower)) {
          if (isRelativeBody(body)) {
            // No concrete colour: the result is derived from the origin colour.
            i = close + 1
            continue
          }
          if (MIX_FN_NAMES.has(lower)) {
            out.push(...scanColors(body))
            i = close + 1
            continue
          }
          const color = parseSimpleFunction(lower, body)
          if (color) out.push(color)
          i = close + 1
          continue
        }
        // Unknown function (gradient, var-like helpers, ...): descend into body.
        i = j
        continue
      }

      if (lower === 'transparent') {
        out.push({ r: 0, g: 0, b: 0, a: 0 })
      } else if (lower !== 'currentcolor') {
        const named = NAMED_COLORS[lower]
        if (named) {
          const rgb = hexToRgb(named)
          if (rgb) out.push(rgb)
        }
      }
      i = j
      continue
    }
    i++
  }
  return out
}

/**
 * Every concrete colour in a CSS value, in source order.
 *
 * `color-mix(...)` yields its component colours (not a computed mix);
 * `light-dark(...)` yields both branches; relative colours yield none; `var()`,
 * `url()`, strings and comments yield none. Malformed input yields `[]`.
 *
 * @param {string} input
 * @returns {Array<{ r: number, g: number, b: number, a: number }>}
 */
export function parseColors(input) {
  try {
    return scanColors(String(input ?? ''))
  } catch {
    return []
  }
}

/**
 * Parse a CSS colour into `{ r, g, b, a }` (channels 0..255, alpha 0..1).
 *
 * Returns the first concrete colour in the value, or `null` when there is
 * none (including `var()`, relative colours and `currentColor`). Never throws.
 *
 * @param {string} input
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
export function parseColor(input) {
  return parseColors(input)[0] ?? null
}

// ------------------------------------------------------------------ colour spaces

/** sRGB `{r,g,b}` → Oklab `{L, a, b}` (Björn Ottosson's matrices). */
export function rgbToOklab(color) {
  const r = srgbToLinear(color.r)
  const g = srgbToLinear(color.g)
  const b = srgbToLinear(color.b)
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
  const l3 = Math.cbrt(l)
  const m3 = Math.cbrt(m)
  const s3 = Math.cbrt(s)
  return {
    L: 0.2104542553 * l3 + 0.793617785 * m3 - 0.0040720468 * s3,
    a: 1.9779984951 * l3 - 2.428592205 * m3 + 0.4505937099 * s3,
    b: 0.0259040371 * l3 + 0.7827717662 * m3 - 0.808675766 * s3,
  }
}

/** Oklab `{L,a,b}` → sRGB `{r,g,b,a}`. */
export function oklabToRgb(lab) {
  const { L, a, b } = lab
  const l3 = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m3 = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s3 = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const r = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3
  const b2 = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3
  return { r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b2), a: 1 }
}

/** Oklab `{L,a,b}` → OKLCH `{ l, c, h }` (hue in degrees, 0..360). */
export function oklabToOklch(lab) {
  const c = Math.hypot(lab.a, lab.b)
  let h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI
  if (h < 0) h += 360
  return { l: lab.L, c, h }
}

/** ΔE-ok2 between two Oklab points: chroma axes weighted ×2. */
function deltaEok2Labs(left, right) {
  const dL = left.L - right.L
  const da = left.a - right.a
  const db = left.b - right.b
  return Math.sqrt(dL * dL + 4 * da * da + 4 * db * db)
}

/**
 * Perceptual distance between two colours: **ΔE-ok2**.
 * `sqrt(dL² + (2·da)² + (2·db)²)` in Oklab.
 *
 * 0 = identical; ≤ `JND` (0.02) = visually the same; > 0.05 = clearly apart.
 *
 * @param {{r:number,g:number,b:number,a?:number}} a
 * @param {{r:number,g:number,b:number,a?:number}} b
 * @returns {number}
 */
export function colorDistance(a, b) {
  return round(deltaEok2Labs(rgbToOklab(a), rgbToOklab(b)), 5)
}

/** OKLCH of a parsed (or string) colour, for reports and suggestions. */
export function oklchOf(input) {
  const color = typeof input === 'string' ? parseColor(input) : input
  if (!color) return null
  const lch = oklabToOklch(rgbToOklab(color))
  return { l: round(lch.l, 4), c: round(lch.c, 4), h: round(lch.h, 1), a: round(color.a ?? 1, 3) }
}

/** `oklch(63.4% 0.02 60)` — a stable human-readable form used in messages. */
export function oklchText(input) {
  const lch = oklchOf(input)
  if (!lch) return ''
  return `oklch(${round(lch.l * 100, 1)}% ${lch.c} ${lch.h}${lch.a < 1 ? ` / ${lch.a}` : ''})`
}

// ------------------------------------------------------------------ role mapping

/**
 * Distance tier on the ΔE-ok2 scale.
 * - `exact`: within one JND (0.02)
 * - `near`: within 2.5 JND (0.05)
 * - `unsafe`: beyond that — report a candidate, never auto-fix it
 */
function tierOf(delta) {
  if (!Number.isFinite(delta)) return 'unsafe'
  if (delta <= JND) return 'exact'
  if (delta <= 2.5 * JND) return 'near'
  return 'unsafe'
}

/** Continuous confidence as a function of ΔE-ok2 (no stepped cliff). */
function confidenceOfDelta(delta) {
  if (!Number.isFinite(delta)) return 0.3
  return round(1 / (1 + (delta / 0.1) ** 2), 3)
}

/** Confidence for one candidate, damped when the literal is translucent. */
function candidateConfidence(delta, alphaValue) {
  let confidence = confidenceOfDelta(delta)
  // A half-transparent literal is a shadow/scrim, not a role: it composes with
  // whatever is underneath, so a role swap is not a semantic no-op.
  if (alphaValue < 0.95) confidence = round(Math.min(confidence, 0.5) * 0.75, 3)
  return confidence
}

/** Role entries of the active design, in `{ role, mode, value }` order. */
function roleSamples(model) {
  const roles = model?.roles ?? {}
  let design = String(model?.active ?? '')
  if (!design) {
    const first = Object.values(roles)[0]
    design = Object.keys(first?.values ?? {})[0] ?? ''
  }
  const samples = []
  for (const [role, entry] of Object.entries(model?.roles ?? {})) {
    const values = entry?.values ?? {}
    const perDesign = values[design] ?? {}
    for (const mode of ['light', 'dark']) {
      const value = String(perDesign?.[mode] ?? '')
      if (!value) continue
      const color = parseColor(value)
      if (!color) continue
      samples.push({ role, mode, value, lab: rgbToOklab(color) })
    }
  }
  return samples
}

/**
 * Nearest roles of the active design for a colour literal.
 *
 * Returns the top two candidates sorted by ΔE-ok2, each with `tier`, `delta`,
 * continuous `confidence`, `suggestion`, `mode` and `value`. The top-level
 * fields mirror the best candidate for backward compatibility.
 *
 * Both modes are candidates: a `#fff` card background is not "wrong in dark
 * mode", it is the light-mode value of `--bg-elev`. A literal whose closest
 * role is `unsafe` (> 2.5 JND) still names the nearest candidate as a hint but
 * must not be auto-fixed (see `rules/css.mjs`).
 *
 * @param {import('../contracts.mjs').Model} model
 * @param {string} colorStr
 * @returns {{
 *   role: string|null, delta: number|null, confidence: number, suggestion: string,
 *   mode: string|null, value: string|null, alpha: number, tier: 'exact'|'near'|'unsafe',
 *   candidates: Array<{ role: string, delta: number, confidence: number, suggestion: string, mode: string, value: string, alpha: number, tier: 'exact'|'near'|'unsafe' }>
 * }}
 */
export function nearestRole(model, colorStr) {
  const empty = {
    role: null,
    delta: null,
    confidence: 0,
    suggestion: '',
    mode: null,
    value: null,
    alpha: 1,
    tier: 'unsafe',
    candidates: [],
  }
  const color = parseColor(colorStr)
  if (!color) return empty
  const alphaValue = round(color.a ?? 1, 3)
  const lab = rgbToOklab(color)
  const samples = roleSamples(model)
  if (!samples.length) return { ...empty, alpha: alphaValue }

  const scored = samples
    .map((sample, index) => {
      const delta = round(deltaEok2Labs(lab, sample.lab), 5)
      return {
        role: sample.role,
        mode: sample.mode,
        value: sample.value,
        delta,
        tier: tierOf(delta),
        confidence: candidateConfidence(delta, alphaValue),
        suggestion: `var(--${sample.role})`,
        alpha: alphaValue,
        index,
      }
    })
    .sort((a, b) => a.delta - b.delta || a.index - b.index)

  const candidates = scored.slice(0, 2).map(({ index, ...candidate }) => candidate)
  const best = candidates[0]

  return {
    role: best.role,
    delta: best.delta,
    confidence: best.confidence,
    suggestion: best.suggestion,
    mode: best.mode,
    value: best.value,
    alpha: alphaValue,
    tier: best.tier,
    candidates,
  }
}
