/**
 * Resolve an expression to CSS blocks.
 *
 * A CSS value in DSH plugin clients is rarely a bare literal: it is a `const`
 * holding a template literal, an array of per-component stylesheets joined with
 * `'\n'`, or a chain of the two. This module follows those shapes (literal →
 * array → `.join()` → `const` identifier → tagged template) and returns one
 * block per contiguous source region.
 *
 * Resolution is bounded: it only follows identifiers that point at a variable
 * initializer in the same file, at most `MAX_DEPTH` hops, and never re-enters a
 * node it is already resolving.
 */

import ts from 'typescript'
import { literalCssBlock } from './template.mjs'

const MAX_DEPTH = 4

/**
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node | undefined} node
 * @param {import('../contracts.mjs').StyleBlock['kind']} kind
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @param {number} [depth]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function cssValueBlocks(sf, text, node, kind, resolve, depth = 0) {
  if (!node || depth > MAX_DEPTH) return []

  const literal = literalCssBlock(sf, text, node, kind)
  if (literal) return [literal]

  if (ts.isArrayLiteralExpression(node)) {
    const out = []
    for (const element of node.elements) {
      out.push(...cssValueBlocks(sf, text, element, kind, resolve, depth + 1))
    }
    return out
  }

  if (
    ts.isParenthesizedExpression(node) ||
    ts.isSatisfiesExpression?.(node) ||
    ts.isAsExpression?.(node)
  ) {
    return cssValueBlocks(sf, text, node.expression, kind, resolve, depth + 1)
  }

  if (ts.isIdentifier(node) && resolve) {
    const initializer = resolve(node.text)
    if (initializer && initializer !== node) {
      return cssValueBlocks(sf, text, initializer, kind, resolve, depth + 1)
    }
    return []
  }

  if (ts.isTaggedTemplateExpression(node)) {
    // `String.raw`…`` and friends keep the template as the CSS carrier.
    return cssValueBlocks(sf, text, node.template, kind, resolve, depth + 1)
  }

  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    // Stylesheet assembled by concatenation: both sides are CSS regions.
    return [
      ...cssValueBlocks(sf, text, node.left, kind, resolve, depth + 1),
      ...cssValueBlocks(sf, text, node.right, kind, resolve, depth + 1),
    ]
  }

  if (ts.isCallExpression(node)) {
    const callee = node.expression
    if (ts.isPropertyAccessExpression(callee) && /^(?:join|concat)$/.test(callee.name.text)) {
      // `[…].join('\n')` — the receiver is the stylesheet.
      return cssValueBlocks(sf, text, callee.expression, kind, resolve, depth + 1)
    }
    if (node.arguments.length === 1) {
      return cssValueBlocks(sf, text, node.arguments[0], kind, resolve, depth + 1)
    }
  }

  return []
}

/**
 * Literal nodes reachable from an expression through the same shapes as
 * `cssValueBlocks` (literal → array → `.join()` → `const` → concatenation).
 *
 * Used by HTML-string surfaces (`innerHTML = '<div style="…">'`) that need to
 * scan the raw text of each string/template piece rather than parse it as CSS.
 *
 * @param {import('typescript').Node | undefined} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @param {number} [depth]
 * @returns {Array<import('typescript').StringLiteral | import('typescript').NoSubstitutionTemplateLiteral | import('typescript').TemplateExpression>}
 */
export function stringNodes(node, resolve, depth = 0) {
  if (!node || depth > MAX_DEPTH) return []
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateExpression(node)
  ) {
    return [node]
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.flatMap((element) => stringNodes(element, resolve, depth + 1))
  }
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isSatisfiesExpression?.(node) ||
    ts.isAsExpression?.(node)
  ) {
    return stringNodes(node.expression, resolve, depth + 1)
  }
  if (ts.isIdentifier(node) && resolve) {
    const initializer = resolve(node.text)
    if (initializer && initializer !== node) {
      return stringNodes(initializer, resolve, depth + 1)
    }
    return []
  }
  if (ts.isTaggedTemplateExpression(node)) {
    return stringNodes(node.template, resolve, depth + 1)
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return [
      ...stringNodes(node.left, resolve, depth + 1),
      ...stringNodes(node.right, resolve, depth + 1),
    ]
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression
    if (ts.isPropertyAccessExpression(callee) && /^(?:join|concat)$/.test(callee.name.text)) {
      return stringNodes(callee.expression, resolve, depth + 1)
    }
  }
  return []
}
