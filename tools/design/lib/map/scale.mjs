/**
 * Scale mapping: a px value → the nearest step of a design scale.
 *
 * The model stores scales as `{ var: 'fs', steps: { sm: '13px', … } }`, so the
 * variable a rule should suggest is `--${scale.var}-${step}` (`--fs-sm`,
 * `--r-md`, `--ctl-lg`). Rules never guess those names; they come from here.
 *
 * Rounding policy: ties go to the **smaller** step. A font size or control
 * height that lands exactly between two steps should shrink rather than grow —
 * growing text overflows a layout far more often than shrinking it does.
 *
 * Accepted units are px, rem/em (16px base) and pt; percentages, `auto`,
 * `calc()` and `var()` are not lengths a step can be compared against.
 */

/** px per unit for the lengths a scale step may be expressed in. */
const UNIT_PX = { px: 1, rem: 16, em: 16, pt: 4 / 3 }

/**
 * Parse one CSS length token to px.
 *
 * @param {string} token e.g. `13px`, `0.85rem`, `-2px`
 * @returns {number | null} px value, or `null` when it is not an absolute length
 */
export function toPx(token) {
  const m = String(token ?? '')
    .trim()
    .match(/^(-?\d*\.?\d+)(px|rem|em|pt)$/i)
  if (!m) return null
  const n = parseFloat(m[1])
  if (!Number.isFinite(n)) return null
  return n * UNIT_PX[m[2].toLowerCase()]
}

/** Stable px formatting for messages: `13px`, `13.6px`. */
export function formatPx(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ''
  const rounded = Math.round(n * 100) / 100
  return `${rounded}px`
}

/**
 * Normalise a scale to `[{ step, value, px }]`.
 *
 * Accepts the model shape (`{ var, steps: {step: '13px'} }`), a bare steps
 * object, or an already-normalised array — tests and callers use all three.
 *
 * @param {import('../contracts.mjs').Model['scales'][string] | Record<string,string> | Array<any>} scale
 * @returns {Array<{ step: string, value: string, px: number | null }>}
 */
export function stepList(scale) {
  if (Array.isArray(scale)) {
    return scale.map((item) => ({
      step: String(item?.step ?? ''),
      value: String(item?.value ?? item?.px ?? ''),
      px: typeof item?.px === 'number' ? item.px : toPx(item?.value),
    }))
  }
  const steps = scale && typeof scale === 'object' ? scale.steps ?? scale : {}
  return Object.entries(steps ?? {}).map(([step, value]) => ({
    step: String(step),
    value: String(value ?? ''),
    px: toPx(value),
  }))
}

/** The CSS variable name of one step: `--fs-sm`, `--r-md`, `--ctl-lg`. */
export function stepVar(scale, step) {
  const prefix = typeof scale?.var === 'string' && scale.var ? scale.var : 'step'
  return `--${prefix}-${step}`
}

/**
 * Nearest step to a px value.
 *
 * @param {import('../contracts.mjs').Model['scales'][string]} scale
 * @param {number} px
 * @returns {{ step: string, value: string, px: number|null, varName: string, delta: number, confidence: number } | null}
 */
export function nearestStep(scale, px) {
  const target = Number(px)
  if (!Number.isFinite(target)) return null
  const list = stepList(scale).filter((item) => item.px !== null && Number.isFinite(item.px))
  if (!list.length) return null

  let best = null
  for (const item of list) {
    const delta = Math.abs(item.px - target)
    // `<` keeps the first (smallest) step on a perfect tie.
    if (!best || delta < best.delta - 1e-9) best = { ...item, delta }
  }

  const delta = Math.round(best.delta * 100) / 100
  let confidence
  if (delta <= 1e-9) confidence = 0.95
  else if (delta <= 0.5) confidence = 0.9
  else if (delta <= 1) confidence = 0.85
  else if (delta <= 2) confidence = 0.75
  else if (delta <= 3) confidence = 0.62
  else confidence = 0.45

  return {
    step: best.step,
    value: best.value,
    px: best.px,
    varName: stepVar(scale, best.step),
    delta,
    confidence,
  }
}

/**
 * Is this px value exactly on the scale?
 *
 * @param {import('../contracts.mjs').Model['scales'][string]} scale
 * @param {number} px
 * @returns {boolean}
 */
export function onScale(scale, px) {
  const target = Number(px)
  if (!Number.isFinite(target)) return false
  return stepList(scale).some((item) => item.px !== null && Math.abs(item.px - target) < 1e-9)
}
