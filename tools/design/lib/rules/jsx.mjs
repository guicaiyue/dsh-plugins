/**
 * `no-inline-style-literal`: inline style literals that hard-code a colour or a
 * size — JSX `style={{ … }}` properties, `createElement`/`h` style objects, and
 * DOM style writes (`el.style.x = '13px'`, `setProperty`).
 *
 * The extractor turns each style property into one block whose text is
 * `margin-top: 8;` — a *synthesized* line, so findings point at `block.line`
 * (the property itself) and never carry an edit: the fix is "move it into a
 * class", which is a structural change a human has to make. A value that is a
 * template expression arrives as a sentinel and is skipped, because the runtime
 * value is unknown.
 */

import { nearestRole } from '../map/color.mjs'
import { colorLiterals, SENTINEL, violation } from './shared.mjs'

/** Colour-bearing inline properties. */
const COLOR_PROPS = new Set([
  'background',
  'background-color',
  'border-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'box-shadow',
  'caret-color',
  'color',
  'fill',
  'outline-color',
  'stroke',
  'text-decoration-color',
  'text-shadow',
])

/** Size-bearing inline properties (px, rem or a bare number = px in React). */
const SIZE_PROPS = new Set([
  'border-radius',
  'column-gap',
  'font-size',
  'gap',
  'height',
  'letter-spacing',
  'line-height',
  'margin',
  'margin-block',
  'margin-bottom',
  'margin-inline',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'padding',
  'padding-block',
  'padding-bottom',
  'padding-inline',
  'padding-left',
  'padding-right',
  'padding-top',
  'row-gap',
  'width',
])

/** `margin-top: 8;` → `{ prop: 'margin-top', value: '8' }`. */
function propertyOf(text) {
  const raw = String(text ?? '').trim()
  const colon = raw.indexOf(':')
  if (colon <= 0) return null
  const prop = raw.slice(0, colon).trim().toLowerCase()
  let value = raw.slice(colon + 1).trim()
  value = value.replace(/;$/, '').trim()
  return prop && value ? { prop, value } : null
}

/** A bare React number that means px (`8`, `-2`, `.5`). */
const NUMBER_RE = /^-?(?:\d*\.\d+|\d+)$/

/** A string value that already carries a px/rem unit (`'13px'`). */
const UNIT_RE = /-?(?:\d*\.\d+|\d+)(?:px|rem|em)(?![\w-])/i

/**
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noInlineStyleLiteral(ctx) {
  const findings = []

  for (const block of ctx.blocks ?? []) {
    // Presentation attributes (`attr`) are `no-raw-color`'s surface; the
    // synthesized `dom` blocks are imperative style writes.
    if (!block || (block.kind !== 'jsx' && block.kind !== 'dom')) continue
    const parsed = propertyOf(block.text)
    if (!parsed) continue
    const { prop, value } = parsed
    if (value.includes(SENTINEL)) continue

    if (COLOR_PROPS.has(prop)) {
      const [literal] = colorLiterals(value)
      if (!literal) continue
      const role = nearestRole(ctx.model, literal.text)
      findings.push(
        violation(ctx, block, 0, {
          rule: 'no-inline-style-literal',
          message: `行内样式 ${prop} 写死颜色 ${literal.text}`,
          suggestion: role.role
            ? `抽成 class 用 ${role.suggestion}；按数据变色时改传 CSS 自定义属性`
            : '抽成 class；确实要按数据变色时改传 CSS 自定义属性',
          confidence: 0.85,
          fixable: false,
        }),
      )
      continue
    }

    if (!SIZE_PROPS.has(prop)) continue
    const isNumber = NUMBER_RE.test(value)
    const hasUnit = UNIT_RE.test(value)
    if (!isNumber && !hasUnit) continue
    const numeric = Number.parseFloat(value)
    if (numeric === 0) continue
    // React lineHeight is a multiplier when unitless (1.5 = 150%), not a px size.
    if (prop === 'line-height' && isNumber && !hasUnit && numeric < 4) continue

    findings.push(
      violation(ctx, block, 0, {
        rule: 'no-inline-style-literal',
        message: `行内样式 ${prop}: ${value} 写死尺寸`,
        suggestion: '抽成 class 用阶梯变量；随数据变化的尺寸用 CSS 自定义属性传入',
        confidence: 0.85,
        fixable: false,
      }),
    )
  }
  return findings
}
