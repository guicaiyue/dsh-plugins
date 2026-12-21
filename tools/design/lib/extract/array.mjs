/**
 * Array-shaped stylesheets: `const CSS = [`.a{…}`, `.b{…}`].join('\n')`.
 *
 * Each array element is a separate contiguous region of the file, so each one
 * becomes its own block (kind `array`) instead of one synthetic concatenation:
 * only that keeps `block.start + index` a real file offset. Consumers that want
 * the joined stylesheet concatenate the blocks in `start` order.
 */

import ts from 'typescript'
import { cssValueBlocks } from './value.mjs'

/**
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function arrayBlocks(sf, text, node, resolve) {
  if (!ts.isArrayLiteralExpression(node)) return []
  return cssValueBlocks(sf, text, node, 'array', resolve)
}
