/**
 * Per-rule fix policy: which findings the fix layer may write automatically and
 * which are suggestion-only.
 *
 * Mechanical safety (fixable, confidence, offsets, dynamic spans, sentinels,
 * overlap, diff scope) is enforced in `./index.mjs`. Policy is the semantic gate
 * on top: a rule (or one finding of a rule) that needs a human decision is
 * skipped with reason `suggestion-only`.
 *
 * OPT-IN BY DESIGN: `planFixes`/`buildEdits` apply a policy only when
 * `options.policy` is supplied (pass `DEFAULT_FIX_POLICY`, or `policy: true`).
 * With no policy option, the legacy behaviour (every fixable, confidence-qualified
 * edit applies) is preserved for backward compatibility.
 *
 * Policy shape:
 *   Record<ruleId, 'auto' | 'suggest' | boolean | ((violation) => decision)>
 * A partial map falls back to `DEFAULT_FIX_POLICY` per rule; a rule that neither
 * map mentions is conservative (`suggest`). A predicate may return `'auto'` /
 * `'suggest'` (or a boolean).
 */

/** A near-role colour literal is auto-fixable only at or above this alpha. */
export const RAW_COLOR_MIN_ALPHA = 0.95

function numberField(object, keys) {
  for (const key of keys) {
    const value = object?.[key]
    if (value === undefined || value === null || typeof value === 'boolean') continue
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

/** How many colour literals the finding's declaration carries, when known. */
export function colorLiteralCount(violation) {
  if (!violation || typeof violation !== 'object') return null
  const counted = numberField(violation, ['literalCount', 'colorLiteralCount'])
  if (counted !== null) return counted
  for (const key of ['literals', 'colorLiterals']) {
    const value = violation[key]
    if (Array.isArray(value)) return value.length
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  if (violation.singleLiteral === true) return 1
  if (violation.multipleLiterals === true) return 2
  return null
}

/** Alpha of the colour literal (0..1), or `null` when the finding omits it. */
export function colorAlpha(violation) {
  return numberField(violation, ['alpha', 'colorAlpha'])
}

/** `exact` / `near` / `unsafe` distance tier, when the rule provides it. */
function colorTier(violation) {
  const raw = violation?.tier ?? violation?.colorTier ?? violation?.roleTier
  return String(raw ?? '')
    .trim()
    .toLowerCase()
}

/**
 * Default `no-raw-color` gate:
 * - `tier === 'exact'`: auto (the literal is the role value itself);
 * - `tier === 'near'`: auto only for one opaque literal (`alpha >= 0.95` and
 *   exactly one colour literal in the declaration) — a translucent literal or a
 *   compound value (`color-mix()`, gradient, …) composes with its surroundings
 *   and is not a semantic no-op to swap;
 * - anything else (`unsafe`, unknown, missing metadata): suggest.
 *
 * @param {object} violation
 * @returns {'auto'|'suggest'}
 */
export function noRawColorPolicy(violation) {
  const tier = colorTier(violation)
  if (tier === 'exact') return 'auto'
  if (tier !== 'near') return 'suggest'
  const alpha = colorAlpha(violation)
  if (alpha === null || alpha < RAW_COLOR_MIN_ALPHA) return 'suggest'
  return colorLiteralCount(violation) === 1 ? 'auto' : 'suggest'
}

/**
 * The default per-rule policy. Rules absent from this map fall back to
 * `suggest` when an explicit policy is active (`no-tw-arbitrary` never emits a
 * fixable edit today, so it needs no entry).
 *
 * @type {Readonly<Record<string, 'auto'|'suggest'|((violation: object) => 'auto'|'suggest')>>}
 */
export const DEFAULT_FIX_POLICY = Object.freeze({
  'no-raw-color': noRawColorPolicy,
  'fs-on-scale': 'auto',
  'radius-on-scale': 'auto',
  'ctl-on-scale': 'auto',
  'no-custom-component': 'suggest',
  'no-inline-style-literal': 'suggest',
  'no-fixed-width': 'suggest',
})

function normalizeDecision(value) {
  if (value === true) return 'auto'
  if (value === false) return 'suggest'
  if (typeof value === 'string') {
    const mode = value.trim().toLowerCase()
    if (mode === 'auto' || mode === 'suggest') return mode
  }
  return 'suggest'
}

function evaluateEntry(entry, violation) {
  if (entry === undefined || entry === null) return null
  if (typeof entry === 'function') {
    try {
      return normalizeDecision(entry(violation))
    } catch {
      return 'suggest'
    }
  }
  if (typeof entry === 'object') {
    if (entry.mode !== undefined) return evaluateEntry(entry.mode, violation)
    if (entry.auto === true) return 'auto'
    if (entry.auto === false) return 'suggest'
    return 'suggest'
  }
  return normalizeDecision(entry)
}

/**
 * Resolve a policy to `'auto'` or `'suggest'` for one violation.
 *
 * `policy == null` means "no policy gate" (legacy auto). `true` selects
 * {@link DEFAULT_FIX_POLICY}. A partial map falls back to the default map per
 * rule; an unknown rule under an active policy is conservatively `suggest`.
 *
 * @param {null|undefined|boolean|string|Record<string, any>} policy
 * @param {{ rule?: string }} violation
 * @returns {'auto'|'suggest'}
 */
export function resolveRulePolicy(policy, violation) {
  if (policy === null || policy === undefined) return 'auto'
  if (policy === true) return resolveRulePolicy(DEFAULT_FIX_POLICY, violation)
  if (typeof policy === 'string') return normalizeDecision(policy)
  if (typeof policy !== 'object') return 'suggest'
  const rule = String(violation?.rule ?? '')
  const entry = Object.prototype.hasOwnProperty.call(policy, rule)
    ? policy[rule]
    : DEFAULT_FIX_POLICY[rule]
  return evaluateEntry(entry, violation) ?? 'suggest'
}
