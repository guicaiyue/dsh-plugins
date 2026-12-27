/**
 * JSX `style={{ … }}` literals.
 *
 * A JSX style object is CSS in another syntax, so each property becomes one
 * declaration line (`marginTop: 8` → `margin-top: 8;`) and one block. One block
 * per property keeps `start`/`line` on the property itself, which is the only
 * place a finding can point at — the synthesized text is not a slice of the file,
 * so edits must never be derived from `block.start + index` for kind `jsx`.
 *
 * `style={name}` is followed one hop into the same file when `name` resolves to
 * an object literal (`const style: CSSProperties = { display: 'block' }`), which
 * is the same inline-style surface written through a variable.
 */

import ts from 'typescript'
import { lineAt } from '../parse.mjs'
import { SENTINEL, isCssProperty } from './css.mjs'
import { templateStatic } from './template.mjs'

/** `style` is the one JSX attribute whose value is CSS. */
const STYLE_ATTR = 'style'

/** `marginTop` → `margin-top`; `msOverflowStyle` → `-ms-overflow-style`. */
export function kebabCase(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/^ms([A-Z])/, '-ms-$1')
    .toLowerCase()
}

function propertyName(sf, name) {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text
  }
  return ''
}

/**
 * Synthesized declaration text plus the absolute ranges that became sentinels.
 *
 * @returns {{ text: string, dynamic: Array<[number, number]> } | null}
 */
function valueText(sf, text, node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { text: node.text, dynamic: [] }
  }
  if (ts.isNumericLiteral(node)) return { text: node.text, dynamic: [] }
  if (ts.isTemplateExpression(node)) {
    const stat = templateStatic(sf, text, node)
    return { text: stat.text, dynamic: stat.dynamic }
  }
  // Anything dynamic (identifiers, calls, arithmetic) becomes one sentinel: the
  // value is only known at runtime, so no rule may rewrite it.
  return { text: SENTINEL, dynamic: [[node.getStart(sf), node.getEnd(sf)]] }
}

/** Unwrap parentheses / `as` / `satisfies` around an expression. */
export function unwrapExpression(node) {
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

function styleObject(expression, resolve) {
  const value = unwrapExpression(expression)
  if (!value) return null
  if (ts.isObjectLiteralExpression(value)) return value
  if (ts.isIdentifier(value) && resolve) {
    const initializer = resolve(value.text)
    if (initializer) {
      const resolved = unwrapExpression(initializer)
      if (ts.isObjectLiteralExpression(resolved)) return resolved
    }
  }
  return null
}

/**
 * CSS blocks for one style object. Returns `[]` when no property name reads as a
 * CSS property, so unrelated objects are never mistaken for styles.
 */
export function styleObjectBlocks(sf, text, object) {
  const properties = object.properties.filter((property) => ts.isPropertyAssignment(property))
  const named = properties
    .map((property) => ({ property, name: propertyName(sf, property.name) }))
    .filter((item) => item.name)
  if (!named.some((item) => isCssProperty(kebabCase(item.name)))) return []

  const blocks = []
  for (const { property, name } of named) {
    const value = valueText(sf, text, property.initializer)
    if (!value || !value.text.trim()) continue
    const start = property.getStart(sf)
    blocks.push({
      kind: 'jsx',
      text: `${kebabCase(name)}: ${value.text};`,
      start,
      line: lineAt(text, start),
      dynamic: value.dynamic,
    })
  }
  return blocks
}

/**
 * CSS blocks for one JSX attribute (returns `[]` unless it is `style`).
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function jsxBlocks(sf, text, node, resolve) {
  if (!ts.isJsxAttribute(node)) return []
  if (node.name.getText(sf) !== STYLE_ATTR) return []
  const initializer = node.initializer
  if (!initializer || !ts.isJsxExpression(initializer) || !initializer.expression) return []
  const object = styleObject(initializer.expression, resolve)
  if (!object) return []
  return styleObjectBlocks(sf, text, object)
}
