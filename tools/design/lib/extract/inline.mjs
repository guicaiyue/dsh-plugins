/**
 * `style.textContent = …` writes: the surface every DSH client uses to inject
 * its stylesheet.
 *
 * The right-hand side is resolved through `value.mjs`, so all of these are
 * found: a template literal inline, a plain string, a `const` holding a template
 * literal, an array of per-section stylesheets, and an array joined with `'\n'`.
 * The resolved region keeps its own offsets — an identifier does not get a
 * synthetic block of its own, it points at the CSS that already exists.
 */

import ts from 'typescript'
import { cssValueBlocks } from './value.mjs'

/** Properties through which a client injects a stylesheet. */
export const STYLE_WRITE_PROPS = new Set(['textContent', 'innerHTML', 'cssText'])

/**
 * Is this node `X.textContent = …` (or `innerHTML` / `cssText`)?
 *
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
export function isStyleWrite(node) {
  if (!ts.isBinaryExpression(node)) return false
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false
  const left = node.left
  if (!ts.isPropertyAccessExpression(left)) return false
  return STYLE_WRITE_PROPS.has(left.name.getText())
}

/**
 * Per-file `name -> initializer` map for `const`/`let`/`var` declarations.
 * The first declaration of a name wins, matching how `const CSS` shadows itself
 * across the nested closures these clients use.
 *
 * @param {import('typescript').SourceFile} sf
 * @returns {(name: string) => import('typescript').Node | undefined}
 */
export function createResolver(sf) {
  const initializers = new Map()
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (!initializers.has(node.name.text)) initializers.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return (name) => initializers.get(name)
}

/**
 * CSS blocks produced by one style write.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function inlineBlocks(sf, text, node, resolve) {
  if (!isStyleWrite(node)) return []
  return cssValueBlocks(sf, text, node.right, 'inline', resolve)
}
