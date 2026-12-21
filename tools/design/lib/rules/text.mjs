/**
 * `no-tw-arbitrary`: Tailwind arbitrary values (`text-[13px]`, `w-[320px]`,
 * `bg-[#fff]`, `rounded-[10px]`).
 *
 * This is the one text-level rule: the value lives in a `className` string, not
 * in a CSS declaration, so it scans `ctx.source` — and skips every extracted
 * style block, because CSS legitimately contains `var(--x-[1])`-shaped text and
 * attribute selectors (`[data-state="open"]`) that a Tailwind-shaped regex can
 * otherwise mistake for an arbitrary value.
 *
 * The bracket body must also look like a CSS value; that is what keeps
 * `data-testid="row-[1]"` and similar non-Tailwind strings out.
 */

import { lineAt } from '../parse.mjs'
import { blockRange } from './shared.mjs'

/**
 * A Tailwind arbitrary value: utility (optionally variant-prefixed) + `-[…]`.
 * The lookbehind keeps it from matching inside identifiers, paths or CSS
 * custom properties (`--x-[1]`).
 */
const ARBITRARY = /(?<![\w$.-])(?:[a-z0-9-]+:)*!?-?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\[[^\]\s'"`]+\]/g

/** Bracket bodies that read as a CSS value rather than an index or a name. */
const VALUE_SHAPE =
  /(?:^|[^a-z])(?:px|rem|em|vh|vw|vmin|vmax|ch|%|#|fr|calc\(|var\(|clamp\(|rgba?\(|hsla?\(|oklch\(|color-mix\()/i
const NUMBER_SHAPE = /^-?\d/

/**
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noTwArbitrary(ctx) {
  const source = String(ctx.source ?? '')
  if (!source) return []
  const ranges = []
  for (const block of ctx.blocks ?? []) {
    const range = blockRange(block)
    if (range) ranges.push(range)
  }
  const inCss = (index) => ranges.some(([from, to]) => index >= from && index < to)

  const findings = []
  const seen = new Set()
  for (const match of source.matchAll(ARBITRARY)) {
    const index = match.index
    if (inCss(index)) continue
    const open = match[0].indexOf('[')
    const body = match[0].slice(open + 1, -1)
    if (!VALUE_SHAPE.test(body) && !NUMBER_SHAPE.test(body)) continue
    const key = `${index}:${match[0]}`
    if (seen.has(key)) continue
    seen.add(key)

    findings.push({
      file: ctx.file,
      line: lineAt(source, index),
      rule: 'no-tw-arbitrary',
      message: `Tailwind 任意值 ${match[0]}`,
      suggestion: '改用主题档位类（text-sm / rounded-md …），或退回角色变量与阶梯变量',
      confidence: 0.95,
      fixable: false,
    })
  }
  return findings
}
