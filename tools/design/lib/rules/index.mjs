/**
 * Rule registry: the nine program rules from `contracts.RULES`, in one place.
 *
 * `runRules(ctx)` is the single entry point used by the CLI/report/fix layers.
 * Each rule is independent (same `RuleContext` in, `Violation[]` out), so one
 * rule throwing must not take the run down: a failure is contained to that rule
 * for that file, and the other eight still report. The output is sorted
 * deterministically (line, then rule id, then message) so baselines and JSON
 * reports are stable across runs.
 *
 * Nothing here reads the allowlist or the baseline: a program rule states what
 * it sees, and the CLI layer filters (see design/lint-allow.json + RULES.md).
 */

import { RULES } from '../contracts.mjs'
import {
  ctlOnScale,
  fsOnScale,
  noCustomComponent,
  noFixedWidth,
  noRawColor,
  radiusOnScale,
} from './css.mjs'
import { noInlineStyleLiteral } from './jsx.mjs'
import { noTwArbitrary } from './text.mjs'
import { noSharedOverride } from './overrides.mjs'

/**
 * Rule id → implementation. Ids must match `contracts.RULES` exactly; the
 * registry is keyed by id so a missing implementation silently contributes
 * nothing instead of emitting an unknown rule id.
 *
 * @type {Record<string, (ctx: import('../contracts.mjs').RuleContext) => import('../contracts.mjs').Violation[]>}
 */
export const RULE_FNS = {
  'no-raw-color': noRawColor,
  'fs-on-scale': fsOnScale,
  'radius-on-scale': radiusOnScale,
  'ctl-on-scale': ctlOnScale,
  'no-custom-component': noCustomComponent,
  'no-inline-style-literal': noInlineStyleLiteral,
  'no-tw-arbitrary': noTwArbitrary,
  'no-fixed-width': noFixedWidth,
  'no-shared-override': noSharedOverride,
}

/** Deterministic order: file line, then rule id, then message. */
function compareFindings(a, b) {
  if (a.line !== b.line) return a.line - b.line
  if (a.rule !== b.rule) return a.rule < b.rule ? -1 : 1
  if (a.message === b.message) return 0
  return a.message < b.message ? -1 : 1
}

/**
 * Run every program rule over one file's extracted blocks.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function runRules(ctx) {
  if (!ctx || !Array.isArray(ctx.blocks)) return []
  const blocks = ctx.blocks.filter((block) => block && typeof block.text === 'string' && block.text)
  const scoped = blocks.length === ctx.blocks.length ? ctx : { ...ctx, blocks }
  const findings = []

  for (const id of RULES) {
    const rule = RULE_FNS[id]
    if (typeof rule !== 'function') continue
    let produced
    try {
      produced = rule(scoped)
    } catch {
      produced = []
    }
    if (!Array.isArray(produced)) continue
    for (const finding of produced) {
      if (finding && finding.rule === id) findings.push(finding)
    }
  }

  return findings.sort(compareFindings)
}

/** The rule ids this registry actually implements (used by tests/CLI). */
export const IMPLEMENTED_RULES = Object.keys(RULE_FNS)
