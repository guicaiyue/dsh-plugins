/**
 * The CSS-surface rules: colour literals, font-size / radius / control-height
 * scales, self-made component classes, and fixed widths.
 *
 * Every rule reads the same block-local declaration map from `shared.mjs` and
 * emits `Violation`s with file lines and, where a replacement is provably
 * semantic-preserving, an absolute `edit`. The deciding factor for `fixable` is
 * narrow on purpose: one static declaration, one opaque literal token, an
 * exact/near ΔE-ok2 mapping, and no compound colour expression
 * (`color-mix()` / `light-dark()` / relative colour / gradient). Everything
 * else is reported with `fixable: false` (see RULES.md's confidence/fixable
 * table).
 */

import { nearestRole } from '../map/color.mjs'
import { nearestStep, onScale } from '../map/scale.mjs'
import { classBlock, isComponentSegment, lastSegment, nearestComponent } from '../map/class.mjs'
import { isEntryContributionFile } from '../entry-contributions.mjs'
import { isSynthesizedKind } from '../extract/css.mjs'
import {
  CONTROL_TAGS,
  DIALOG_ROLES,
  colorContext,
  colorLiterals,
  declarationsOf,
  fileOffset,
  hasMath,
  hasSentinel,
  isControlSelector,
  isDesignSystemFile,
  isFallback,
  lengthTokens,
  rulesOf,
  valueOf,
  violation,
} from './shared.mjs'

/** Border-radius properties, including the four-corner longhands. */
const RADIUS_PROP = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/

/** Control height properties (a control's `line-height` counts as well). */
const CTL_PROPS = new Set(['height', 'min-height', 'block-size'])

/** Properties `no-fixed-width` treats as a hard width. */
const WIDTH_PROPS = new Set(['width', 'min-width', 'flex-basis', 'inline-size'])

/** `--fs-lg` → `var(--fs-lg)`: every scale suggestion is a real CSS value. */
function cssVar(name) {
  return `var(${name})`
}

/**
 * Bare numbers on synthesized blocks are px: React's `fontSize: 13` and
 * `borderRadius: 10` (and the equivalent DOM/attribute literal) mean `13px` /
 * `10px`. CSS declarations never get this treatment — a unitless `font-size` is
 * invalid there, not a px value.
 */
function barePxTokens(block, decl, value) {
  if (!isSynthesizedKind(block.kind)) return []
  if (decl.prop !== 'font-size' && !RADIUS_PROP.test(decl.prop)) return []
  if (!/^-?(?:\d*\.\d+|\d+)$/.test(value.text)) return []
  const px = Number.parseFloat(value.text)
  if (!Number.isFinite(px)) return []
  return [{ text: value.text, start: 0, end: value.text.length, px }]
}

/** `ΔE-ok2 …；候选：role·mode（tier，ΔE …） / …` for messages. */
function evidenceBody(role) {
  const parts = []
  if (Number.isFinite(role?.delta)) parts.push(`ΔE-ok2 ${role.delta}`)
  const candidates = Array.isArray(role?.candidates) ? role.candidates : []
  if (candidates.length) {
    parts.push(
      `候选：${candidates
        .map(
          (candidate) =>
            `${candidate.role}·${candidate.mode}（${candidate.tier}，ΔE ${candidate.delta}）`,
        )
        .join(' / ')}`,
    )
  }
  return parts.join('；')
}

/** Parenthesised evidence, or '' when the mapping has nothing to show. */
function evidenceText(role) {
  const body = evidenceBody(role)
  return body ? `（${body}）` : ''
}

/**
 * `no-raw-color`: a declaration carries a colour literal instead of a role.
 *
 * Reported for every literal *position*: a direct value and a `var(--x, #fff)`
 * fallback are different cases — the fallback is documented as a legitimate
 * structural exception (host token may be absent), so it never gets an edit.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noRawColor(ctx) {
  const findings = []
  for (const block of ctx.blocks ?? []) {
    // `jsx` style objects are `no-inline-style-literal`'s surface; `element`
    // blocks carry no declaration.
    if (!block || block.kind === 'jsx' || block.kind === 'element') continue
    const synthesized = isSynthesizedKind(block.kind)
    const surfaceNote =
      block.kind === 'attr'
        ? '；呈现属性不支持 var()，把这条颜色移到 class 声明里（或 fill="currentColor"）'
        : block.kind === 'dom'
          ? '；DOM 写入不自动修改，改走组件或 class'
          : ''
    for (const decl of declarationsOf(block)) {
      const value = valueOf(block, decl)
      if (!value) continue
      const literals = colorLiterals(value.text)
      if (!literals.length) continue

      const literal = literals[0]
      const fallback = isFallback(value.text, literal.start)
      const role = nearestRole(ctx.model, literal.text)
      const context = colorContext(value.text)
      const local = value.start + literal.start
      // A role is only named when the mapping is at least moderately sure; a
      // half-transparent shadow or an off-palette colour gets a generic
      // suggestion instead of a misleading `var(--bg-sidebar)`.
      const named = Boolean(role.role) && role.confidence >= 0.6
      const evidence = evidenceText(role)
      const evidenceInline = evidenceBody(role)
      const roleText = named
        ? `${ctx.model?.active ?? '?'}·${role.mode} ${role.value}${
            evidenceInline ? `；${evidenceInline}` : ''
          }`
        : ''

      if (fallback) {
        findings.push(
          violation(ctx, block, local, {
            rule: 'no-raw-color',
            message: `${decl.prop}: 写死兜底色 ${literal.text}（var() 缺省值）${evidence}`,
            suggestion: named
              ? `兜底字面量结构性合法：需要跟随主题时去掉兜底只用 ${role.suggestion}，或在 design/lint-allow.json 登记例外${surfaceNote}`
              : `兜底字面量结构性合法：保留兜底，或在 design/lint-allow.json 登记例外${surfaceNote}`,
            confidence: role.role ? Math.min(0.75, Math.max(0.62, role.confidence)) : 0.62,
            fixable: false,
            tier: role.tier,
            alpha: role.alpha,
            literalCount: literals.length,
          }),
        )
        continue
      }

      // A role swap is only a semantic no-op for one opaque literal. Compound
      // expressions (mix / light-dark / relative / gradient) and translucent
      // literals compose with their surroundings, so they stay suggestions.
      const suggestionOnly =
        context.colorMix ||
        context.lightDark ||
        context.relative ||
        context.gradient ||
        role.alpha < 0.95
      const canEdit =
        !synthesized &&
        Boolean(role.role) &&
        (role.tier === 'exact' || role.tier === 'near') &&
        role.alpha >= 0.95 &&
        literals.length === 1 &&
        !fallback &&
        !context.colorMix &&
        !context.lightDark &&
        !context.relative &&
        !context.gradient
      findings.push(
        violation(ctx, block, local, {
          rule: 'no-raw-color',
          message: `${decl.prop}: 写死颜色 ${literal.text}${evidence}`,
          suggestion: named
            ? `改用角色变量 ${role.suggestion}（${roleText}）${
                suggestionOnly ? '；复合颜色/渐变/半透明只作建议，不自动修改' : ''
              }${surfaceNote}`
            : `改用角色变量（没有足够接近的角色，先确认语义再改）${
                suggestionOnly ? '；复合颜色/渐变/半透明只作建议，不自动修改' : ''
              }${surfaceNote}`,
          confidence: role.confidence,
          fixable: canEdit,
          tier: role.tier,
          alpha: role.alpha,
          literalCount: literals.length,
          edit: canEdit
            ? {
                start: fileOffset(block, local),
                end: fileOffset(block, local + literal.text.length),
                text: role.suggestion,
              }
            : undefined,
        }),
      )
    }
  }
  return findings
}

/**
 * `fs-on-scale`: `font-size` (or the size position of the `font` shorthand)
 * must be one of the `--fs-*` steps.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function fsOnScale(ctx) {
  const scale = ctx.model?.scales?.fs
  if (!scale) return []
  const findings = []

  for (const block of ctx.blocks ?? []) {
    if (!block || block.kind === 'element') continue
    for (const decl of declarationsOf(block)) {
      if (decl.prop !== 'font-size' && decl.prop !== 'font') continue
      const value = valueOf(block, decl)
      if (!value || hasMath(value.text) || hasSentinel(value.text)) continue

      let tokens = lengthTokens(value.text)
      if (!tokens.length) tokens = barePxTokens(block, decl, value)
      if (!tokens.length) continue
      const token = decl.prop === 'font' ? fontSizeToken(value.text, tokens) : tokens[0]
      if (!token || token.px === 0) continue
      if (onScale(scale, token.px)) continue

      const near = nearestStep(scale, token.px)
      if (!near) continue
      const local = value.start + token.start
      const onlyToken = tokens.length === 1
      const editable = !isSynthesizedKind(block.kind) && (onlyToken || decl.prop === 'font')
      findings.push(
        violation(ctx, block, local, {
          rule: 'fs-on-scale',
          message: `字号 ${token.text} 不在阶梯内`,
          suggestion: `改用 ${cssVar(near.varName)}（${near.value}，差 ${near.delta}px）`,
          confidence: near.confidence,
          fixable: editable,
          edit: editable
              ? {
                  start: fileOffset(block, local),
                  end: fileOffset(block, local + token.text.length),
                  text: cssVar(near.varName),
                }
              : undefined,
        }),
      )
    }
  }
  return findings
}

/**
 * The size token of a `font` shorthand: the length followed by `/` (the
 * font-size/line-height separator), else the first length in the value.
 */
function fontSizeToken(value, tokens) {
  const slash = value.search(/-?(?:\d*\.\d+|\d+)(?:px|rem|em|pt)(?![\w-])\s*\//i)
  if (slash >= 0) {
    const hit = tokens.find((token) => token.start >= slash && token.start < slash + 24)
    if (hit) return hit
  }
  return tokens[0]
}

/**
 * `radius-on-scale`: `border-radius` values must be `--r-*` steps.
 * A token of 0 or >= 99px is skipped (square corners and the pill idiom are
 * both outside the comparison).
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function radiusOnScale(ctx) {
  const scale = ctx.model?.scales?.radius
  if (!scale) return []
  const findings = []

  for (const block of ctx.blocks ?? []) {
    if (!block || block.kind === 'element') continue
    for (const decl of declarationsOf(block)) {
      if (!RADIUS_PROP.test(decl.prop)) continue
      const value = valueOf(block, decl)
      if (!value || hasMath(value.text) || hasSentinel(value.text)) continue

      let tokens = lengthTokens(value.text)
      if (!tokens.length) tokens = barePxTokens(block, decl, value)
      if (!tokens.length) continue
      for (const token of tokens) {
        if (token.px === 0 || token.px >= 99) continue
        if (onScale(scale, token.px)) continue
        const near = nearestStep(scale, token.px)
        if (!near) break
        const local = value.start + token.start
        const single = !isSynthesizedKind(block.kind) && tokens.length === 1
        findings.push(
          violation(ctx, block, local, {
            rule: 'radius-on-scale',
            message: `圆角 ${token.text} 不在阶梯内`,
            suggestion: `改用 ${cssVar(near.varName)}（${near.value}，差 ${near.delta}px）`,
            confidence: near.confidence,
            fixable: single,
            edit: single
              ? {
                  start: fileOffset(block, local),
                  end: fileOffset(block, local + token.text.length),
                  text: cssVar(near.varName),
                }
              : undefined,
          }),
        )
        break
      }
    }
  }
  return findings
}

/**
 * `ctl-on-scale`: a control's `height` / `min-height` (and a px `line-height`)
 * must sit on the `--ctl-*` scale — height comes from the scale, not from
 * padding arithmetic.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function ctlOnScale(ctx) {
  const scale = ctx.model?.scales?.ctl
  if (!scale) return []
  const findings = []

  for (const block of ctx.blocks ?? []) {
    if (!block || block.kind === 'jsx') continue
    for (const decl of declarationsOf(block)) {
      if (!CTL_PROPS.has(decl.prop) && decl.prop !== 'line-height') continue
      if (!decl.selector || !isControlSelector(decl.selector)) continue
      const value = valueOf(block, decl)
      if (!value || hasMath(value.text) || hasSentinel(value.text)) continue

      const tokens = lengthTokens(value.text)
      if (tokens.length !== 1) continue
      const token = tokens[0]
      if (token.px < 16) continue
      if (onScale(scale, token.px)) continue
      const near = nearestStep(scale, token.px)
      if (!near) continue

      const local = value.start + token.start
      const what = decl.prop === 'line-height' ? '控件行高' : '控件高度'
      findings.push(
        violation(ctx, block, local, {
          rule: 'ctl-on-scale',
          message: `${what} ${token.text} 不在阶梯内（${decl.selector}）`,
          suggestion: `改用 ${cssVar(near.varName)}（${near.value}，差 ${near.delta}px）`,
          // A control height off by one step is still an unambiguous finding;
          // a larger jump keeps a lower confidence so a human reviews the swap.
          confidence: near.delta <= 2 ? 0.8 : 0.7,
          fixable: true,
          edit: {
            start: fileOffset(block, local),
            end: fileOffset(block, local + token.text.length),
            text: cssVar(near.varName),
          },
        }),
      )
    }
  }
  return findings
}

/** `@dsh-harness/ui-react` component a raw control maps to (suggestion only). */
const CONTROL_COMPONENT = {
  button: 'Button',
  input: 'Input',
  select: 'Select',
  textarea: 'Textarea',
}

/**
 * Files that legitimately own their elements:
 *
 * - vanilla-DOM adapters (the left panel DOM layer, the harness page host, the
 *   `src/client/entry` boot file);
 * - **entry-level permanent contributions** — files reachable from a module's
 *   `src/client/install.ts` static-import closure that are not page components
 *   (shell's `cockpit/` `theme/` `leftpanel/`, context-domains' `install.ts`
 *   `SkillDock.tsx` `SkillPresetHeroOption.tsx` `kit/*`, memory's `install.ts`
 *   `kit/*`, and any future module with the same layout — see
 *   `lib/entry-contributions.mjs`).
 *
 * Why: those files are bundled into the harness **entry chunk** `dist/client.js`,
 * which may only `require` the host's react (frozen constraint in
 * `packages/dsh-harness/test/entry.test.mjs`); they cannot import
 * `@dsh-harness/ui-react` page components, and the `.ds-*` kit classes they use
 * are the shared appearance. React pages must not write raw controls. Page
 * blocks (SkillsPage / SkillPresetManagerPage / memory's six pages /
 * `DesignSystemPage.tsx` and its `design/**`) are still judged.
 */
function isDomAdapterFile(file) {
  const path = String(file ?? '')
  if (/\/(?:leftpanel|host)\//.test(path) || /\/src\/client\/entry\//.test(path)) return true
  return isEntryContributionFile(path)
}

function uiReactHint(component, extra = '') {
  return `改用 @dsh-harness/ui-react 的 ${component}（import { ${component} } from '@dsh-harness/ui-react'）${extra}`
}

/**
 * `no-custom-component`: a self-made control or component class — a rule that
 * defines a class imitating a kit component (last segment `btn` / `card` /
 * `chip` / …), a raw `<button>`/`<input>`/`<select>`/`<textarea>`, a
 * `role="dialog"` container, a React `createElement('button')` call, or a
 * `className` carrying a component noun.
 *
 * Reported once per file and class; the suggestion is a *candidate* only,
 * because choosing the component is a design decision (`fixable: false`).
 * `libs/ui*` is the design system itself; DOM adapters (`leftpanel/`, host
 * entry, `src/client/entry`) and **entry-level permanent contributions**
 * (anything reachable from a module's `src/client/install.ts` static-import
 * closure that is not a page — see `../entry-contributions.mjs`) are bundled
 * into the harness entry chunk and cannot import ui-react page components, so
 * neither is reported. Page blocks stay under the rule.
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noCustomComponent(ctx) {
  if (isDesignSystemFile(ctx.file)) return []
  const findings = []
  const seen = new Set()
  const kit = new Set(ctx.model?.kitClasses ?? [])
  const elementsAllowed = !isDomAdapterFile(ctx.file)

  const reportClass = (block, local, name) => {
    // One finding per self-made component, not per modifier: a block like
    // `.dap-btn` with `--primary` / `--sm` / `__icon` rules is one class to
    // replace, and the first rule that defines it is its definition.
    const owner = classBlock(name)
    if (name.startsWith('ds-') || kit.has(name) || seen.has(owner)) return
    if (!isComponentSegment(lastSegment(name))) return
    seen.add(owner)

    const candidate = nearestComponent(ctx.model ?? {}, name)
    findings.push(
      violation(ctx, block, local, {
        rule: 'no-custom-component',
        message: `自造组件类 .${name}`,
        suggestion: candidate.className
          ? `改用 .${candidate.className} 组件类（或 @dsh-harness/ui-react 组件）${
              candidate.known ? '' : '；规范里还没有，先补 ui-spec + kit.css'
            }`
          : '改用 .ds-* 组件类或 @dsh-harness/ui-react 组件；规范里没有就先补规范',
        confidence: candidate.confidence,
        fixable: false,
      }),
    )
  }

  for (const block of ctx.blocks ?? []) {
    if (!block) continue
    if (block.kind === 'element') {
      if (!elementsAllowed) continue
      const fact = block.element ?? {}
      const tag = String(fact.tag ?? '')
      const isControl = CONTROL_TAGS.has(tag)
      if (fact.className) {
        // A raw control is already reported as an element; its class would be
        // the same element twice.
        if (isControl) continue
        for (const token of String(fact.className).split(/\s+/)) {
          if (token) reportClass(block, 0, token)
        }
        continue
      }
      if (isControl) {
        const component = CONTROL_COMPONENT[tag] ?? 'Button'
        findings.push(
          violation(ctx, block, 0, {
            rule: 'no-custom-component',
            message: `业务自造控件 <${tag}>`,
            suggestion: uiReactHint(component, '；不要直接写原生控件'),
            confidence: 0.75,
            fixable: false,
          }),
        )
        continue
      }
      if (fact.role && DIALOG_ROLES.has(fact.role)) {
        findings.push(
          violation(ctx, block, 0, {
            rule: 'no-custom-component',
            message: `业务自造弹层 role="${fact.role}"`,
            suggestion: uiReactHint('Dialog', '（或 ConfirmDialog）；不要手写 role="dialog" 容器'),
            confidence: 0.7,
            fixable: false,
          }),
        )
      }
      continue
    }
    if (isSynthesizedKind(block.kind)) continue
    for (const rule of rulesOf(block)) {
      for (const match of rule.selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        reportClass(block, rule.start + match.index, match[1])
      }
    }
  }
  return findings
}

/**
 * `no-fixed-width`: a hard width of 200px or more. Layouts should give the
 * width to the container (`flex`, `grid minmax`, `max-width` + `%`).
 *
 * @param {import('../contracts.mjs').RuleContext} ctx
 * @returns {import('../contracts.mjs').Violation[]}
 */
export function noFixedWidth(ctx) {
  const findings = []

  for (const block of ctx.blocks ?? []) {
    if (!block || block.kind === 'jsx') continue
    for (const decl of declarationsOf(block)) {
      if (!WIDTH_PROPS.has(decl.prop)) continue
      const value = valueOf(block, decl)
      if (!value || hasMath(value.text) || hasSentinel(value.text)) continue

      const tokens = lengthTokens(value.text)
      if (tokens.length !== 1) continue
      const token = tokens[0]
      if (token.px < 200) continue
      const local = value.start + token.start
      findings.push(
        violation(ctx, block, local, {
          rule: 'no-fixed-width',
          message: `${decl.prop}: ${token.text} 写死宽度`,
          suggestion: '改用容器自适应：flex / grid minmax / max-width + 百分比',
          confidence: 0.8,
          fixable: false,
        }),
      )
    }
  }
  return findings
}
