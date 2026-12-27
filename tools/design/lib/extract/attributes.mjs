/**
 * JSX presentation attributes that carry a colour or a size literal.
 *
 * `fill="#123456"`, `stroke="rgb(...)"`, `stopColor`, `color`, `floodColor`,
 * `lightingColor` (and the two size attrs `fontSize` / `borderRadius`) are CSS
 * declarations written in another syntax, exactly like a JSX `style` property.
 * Each static value becomes one synthesized `attr` block (`fill: #123456;`) whose
 * `line` is the attribute's real source line.
 *
 * Only whitelisted attribute names are read: `className`, `href`, `data-*`,
 * `id`, `title` and plain text children are never mistaken for styles. Dynamic
 * expressions (`fill={color}`) produce no block, because the value is only known
 * at runtime.
 */

import ts from 'typescript'

import { lineAt } from '../parse.mjs'
import { kebabCase } from './jsx.mjs'
import { templateStatic } from './template.mjs'

/**
 * Presentation attributes that take a colour. CamelCase JSX names are kebabed
 * by `kebabCase` before this lookup (`stopColor` → `stop-color`).
 */
export const COLOR_ATTRS = new Set([
  'fill',
  'stroke',
  'stop-color',
  'color',
  'flood-color',
  'lighting-color',
  'solid-color',
  'caret-color',
  'accent-color',
  'text-decoration-color',
])

/** Presentation attributes that take a design-scale length. */
export const SIZE_ATTRS = new Set(['font-size', 'border-radius'])

/** Unwrap parentheses / `as` / `satisfies` around an expression. */
function unwrap(node) {
  let current = node
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current))
  ) {
    current = current.expression
  }
  return current
}

/**
 * Static value text of one JSX attribute initializer, or `null` when dynamic.
 *
 * A string literal is read raw (between its quotes) so escapes survive; a
 * numeric literal keeps its digits; a template literal keeps its static pieces
 * with sentinels for expressions; anything else is dynamic.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node | undefined} initializer
 * @returns {{ text: string, dynamic: Array<[number, number]> } | null}
 */
export function staticValueText(sf, text, initializer) {
  if (!initializer) return null
  let node = initializer
  if (ts.isJsxExpression(node)) node = unwrap(node.expression)
  if (!node) return null
  node = unwrap(node)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const start = node.getStart(sf) + 1
    return { text: text.slice(start, node.getEnd(sf) - 1), dynamic: [] }
  }
  if (ts.isNumericLiteral(node)) return { text: node.text, dynamic: [] }
  if (ts.isTemplateExpression(node)) {
    const stat = templateStatic(sf, text, node)
    return { text: stat.text, dynamic: stat.dynamic }
  }
  return null
}

/**
 * `attr` blocks for one JSX presentation attribute; `[]` for every other attribute.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function presentationAttrBlocks(sf, text, node, resolve) {
  if (!ts.isJsxAttribute(node)) return []
  const rawName = node.name.getText(sf)
  if (!rawName || rawName.includes(':')) return []
  const prop = kebabCase(rawName)
  if (!COLOR_ATTRS.has(prop) && !SIZE_ATTRS.has(prop)) return []
  let initializer = node.initializer
  // `fill={FOO}` → follow the same-file const when it resolves to a literal.
  if (
    resolve &&
    initializer &&
    ts.isJsxExpression(initializer) &&
    initializer.expression &&
    ts.isIdentifier(unwrap(initializer.expression))
  ) {
    const name = unwrap(initializer.expression).text
    const bound = resolve(name)
    if (bound) initializer = ts.factory.createJsxExpression(undefined, bound)
  }
  const value = staticValueText(sf, text, initializer)
  if (!value || !value.text.trim()) return []
  return [
    {
      kind: 'attr',
      text: `${prop}: ${value.text};`,
      start: node.getStart(sf),
      line: lineAt(text, node.getStart(sf)),
      dynamic: value.dynamic,
    },
  ]
}
