/**
 * `no-shared-override`: business code must not restyle the shared `.ds-*`
 * controls or redefine the design system's role / scale variables in a local
 * scope.
 *
 * Two shapes, both reported on business files only (`modules/*`, `packages/*`
 * — `libs/ui` and `libs/ui-react` are the design system itself):
 *
 * 1. a rule whose selector targets `.ds-*` and sets an *appearance* property
 *    (colour, background, border, radius, font, height, shadow, opacity,
 *    padding, …). A rule that only sets layout properties (`width`,
 *    `max-width`, `margin`, `grid-*`, `flex-*`, `display`, `position`, …) is a
 *    legitimate wrapper and is not reported;
 * 2. a declaration that defines a role variable (`--bg`, `--text`, `--accent`,
 *    …) or a scale step (`--fs-*`, `--r-*`, `--sp-*`, `--ctl-*`) under any
 *    selector other than a global theme root (`:root`, `html[…]`,
 *    `body:not([data-ds-dark-theme])`, `:where(body…)`). `--dsw-*` host
 *    variables are never prohibited.
 *
 * Escape hatch: `/* dsh-design-allow no-shared-override: <reason> *\/` placed
 * before the rule / declaration (or at the block head) exempts it; the existing
 * `design/lint-allow.json` entry works as usual through the CLI.
 *
 * `fixable: false` — replacing an override means choosing the component prop /
 * variant or moving the variable into the theme roots, which is a design
 * decision, not a mechanical rewrite.
 */

import {
  classesIn,
  declarationsOf,
  forbiddenVariableNames,
  isBusinessFile,
  isGlobalThemeRoot,
  isSynthesizedKind,
  lastCompounds,
  rulesOf,
  violation,
} from './shared.mjs'

/** Appearance properties a business rule must not set on a shared `.ds-*` control. */
const APPEARANCE_RE =
  /^(?:color|background(?:-.+)?|border(?:-.+)?|box-shadow|text-shadow|outline(?:-.+)?|font(?:-.+)?|letter-spacing|line-height|height|min-height|max-height|padding(?:-.+)?|opacity|filter|backdrop-filter|fill|stroke(?:-.+)?|caret-color|accent-color|text-(?:decoration|transform|emphasis|shadow)(?:-.+)?|transition(?:-.+)?|animation(?:-.+)?|cursor|white-space|user-select)$/

/** Inline allow-comment pattern (`/* dsh-design-allow no-shared-override: 理由 *\/`). */
const ALLOW_RE = /\/\*[\s\S]*?dsh-design-allow\s+no-shared-override\b[\s\S]*?\*\//g

function allowCommentEnds(block) {
  const ends = []
  for (const match of String(block.text ?? '').matchAll(ALLOW_RE)) {
    ends.push(match.index + match[0].length)
  }
  return ends
}

/**
 * Is there an allow comment before `index` (inside the block) or immediately
 * before the block itself (for synthesized blocks / a comment above `const CSS`)?
 */
function isAllowed(ctx, block, ends, index) {
  if (ends.some((end) => end <= index)) return true
  if (!ctx.source) return false
  const blockStart = Number(block.start) || 0
  const from = Math.max(0, blockStart - 400)
  const before = ctx.source.slice(from, blockStart)
  for (const match of before.matchAll(ALLOW_RE)) {
    if (from + match.index + match[0].length <= blockStart) return true
  }
  return false
}

/** An allow comment may sit before the rule or anywhere inside its body. */
function isRuleAllowed(ctx, block, ends, rule) {
  if (ends.some((end) => end >= rule.start && end <= rule.end)) return true
  return isAllowed(ctx, block, ends, rule.start)
}

/**
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noSharedOverride(ctx) {
  if (!isBusinessFile(ctx.file)) return []
  const findings = []
  const forbidden = forbiddenVariableNames(ctx.model)

  for (const block of ctx.blocks ?? []) {
    if (!block || block.kind === 'element') continue
    const synthesized = isSynthesizedKind(block.kind)
    const allowEnds = allowCommentEnds(block)
    const decls = declarationsOf(block)

    if (!synthesized) {
      for (const rule of rulesOf(block)) {
        // Only the *subject* of each selector part can be an override: in
        // `.ds-list .cdx-preset-item` the rule styles the business item inside
        // a shared container, while `.dsg-root .ds-card` styles the control.
        const shared = lastCompounds(rule.selector).flatMap((part) =>
          classesIn(part).filter((name) => name.startsWith('ds-')),
        )
        if (!shared.length) continue
        if (isRuleAllowed(ctx, block, allowEnds, rule)) continue
        const appearance = decls.filter(
          (decl) =>
            decl.start >= rule.start &&
            decl.start < rule.end &&
            APPEARANCE_RE.test(decl.prop),
        )
        if (!appearance.length) continue
        findings.push(
          violation(ctx, block, appearance[0].start, {
            rule: 'no-shared-override',
            message: `覆盖共享控件 .${shared[0]} 外观（${appearance
              .map((decl) => decl.prop)
              .join(', ')}）`,
            suggestion: `改用 @dsh-harness/ui-react 组件的 props/variant；共享控件的外观由 kit 与角色变量决定，不在业务 CSS 里覆盖`,
            confidence: 0.85,
            fixable: false,
          }),
        )
      }
    }

    for (const decl of decls) {
      if (!forbidden.has(decl.prop)) continue
      if (!synthesized && decl.selector && isGlobalThemeRoot(decl.selector)) continue
      if (isAllowed(ctx, block, allowEnds, decl.start)) continue
      findings.push(
        violation(ctx, block, decl.start, {
          rule: 'no-shared-override',
          message: `局部重定义角色/阶梯变量 ${decl.prop}${
            decl.selector ? `（${decl.selector}）` : ''
          }`,
          suggestion:
            '角色/阶梯变量只在主题根（:root / html[data-ds-design] / body:not([data-ds-dark-theme])）定义；业务局部改主题走主题服务，或先补规范角色',
          confidence: 0.85,
          fixable: false,
        }),
      )
    }
  }
  return findings
}
