/**
 * AST extraction entry point: one file in, `StyleBlock[]` out.
 *
 * Surfaces recognised (see contracts.mjs for the block shape):
 *
 * | source                                   | kind       |
 * |------------------------------------------|------------|
 * | `.css` file                              | `css`      |
 * | template literal holding CSS             | `template` |
 * | string/template literal applied inline   | `inline`   |
 * | element of a CSS array (`[…].join('\n')`) | `array`   |
 * | JSX `style={{…}}` / `createElement` style | `jsx`      |
 * | JSX / `setAttribute` presentation attr    | `attr`     |
 * | `el.style.x = …` / `setProperty` / `innerHTML` style | `dom` |
 * | control element / className fact          | `element`  |
 *
 * Every region is emitted once: the walker visits nodes in source order and a
 * block whose `start` was already claimed is dropped, so `const CSS = …` plus a
 * later `style.textContent = CSS` yields one block, not two.
 *
 * Offsets: `block.start` is the absolute offset of `block.text[0]`; inside the
 * first static piece `start + index` is a file offset, and `fileOffsetOf` maps
 * any index (across sentinels) to the real one.
 */

import ts from 'typescript'
import { isCssFile, isScriptFile, parseSource } from '../parse.mjs'
import { cssFileBlocks } from './css.mjs'
import { arrayBlocks } from './array.mjs'
import { inlineBlocks, createResolver, isStyleWrite } from './inline.mjs'
import { jsxBlocks } from './jsx.mjs'
import { presentationAttrBlocks } from './attributes.mjs'
import { domWriteBlocks, htmlInlineStyleBlocks } from './dom.mjs'
import { createElementBlocks, jsxElementBlocks } from './element.mjs'
import { isTemplateLiteral, templateStart } from './template.mjs'
import { cssValueBlocks } from './value.mjs'

/**
 * Extract every CSS surface of one file.
 *
 * @param {string} file repo-relative path (decides the parser)
 * @param {string} text file contents
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function extractFile(file, text) {
  const source = String(text ?? '')
  if (isCssFile(file)) return cssFileBlocks(file, source)
  if (!isScriptFile(file)) return []
  return extractFromSource(file, source, parseSource(file, source))
}

/**
 * Extract from an already-parsed SourceFile (lets a caller parse once and reuse).
 *
 * @param {string} file
 * @param {string} text
 * @param {import('typescript').SourceFile} sf
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function extractFromSource(file, text, sf) {
  const source = String(text ?? '')
  const resolve = createResolver(sf)
  const blocks = []
  const seen = new Set()
  const claimed = new Set()

  const emit = (block) => {
    if (!block || !block.text || seen.has(block.start)) return
    seen.add(block.start)
    blocks.push(block)
  }

  const walk = (node) => {
    if (ts.isArrayLiteralExpression(node)) {
      for (const block of arrayBlocks(sf, source, node, resolve)) {
        claimed.add(block.start)
        emit(block)
      }
    } else if (ts.isBinaryExpression(node) && isStyleWrite(node)) {
      for (const block of inlineBlocks(sf, source, node, resolve)) emit(block)
      for (const block of htmlInlineStyleBlocks(sf, source, node, resolve)) emit(block)
    } else if (ts.isBinaryExpression(node)) {
      for (const block of domWriteBlocks(sf, source, node)) emit(block)
    } else if (ts.isCallExpression(node)) {
      for (const block of domWriteBlocks(sf, source, node)) emit(block)
      for (const block of createElementBlocks(sf, source, node, resolve)) emit(block)
    } else if (ts.isJsxAttribute(node)) {
      for (const block of jsxBlocks(sf, source, node, resolve)) emit(block)
      for (const block of presentationAttrBlocks(sf, source, node, resolve)) emit(block)
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      for (const block of jsxElementBlocks(sf, source, node)) emit(block)
    }

    if (isTemplateLiteral(node) && !claimed.has(templateStart(sf, node))) {
      const kind = isStyleWrite(node.parent) ? 'inline' : 'template'
      const block = cssValueBlocks(sf, source, node, kind, resolve)
      for (const item of block) emit(item)
    }

    ts.forEachChild(node, walk)
  }

  walk(sf)
  blocks.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind))
  return blocks
}

/**
 * Absolute file offset of `index` inside `block.text`.
 *
 * Sentinels shrink a `${…}` expression to one character, so this replays the
 * recorded dynamic ranges to restore the real position. For kind `jsx` the text
 * is synthesized and has no file position beyond `block.start`.
 *
 * @param {import('../contracts.mjs').StyleBlock} block
 * @param {number} index
 * @returns {number}
 */
export function fileOffsetOf(block, index) {
  const text = String(block?.text ?? '')
  const dynamic = Array.isArray(block?.dynamic) ? block.dynamic : []
  const target = Math.max(0, Math.min(Number(index) || 0, text.length))
  let offset = Number(block?.start) || 0
  let next = 0
  for (let i = 0; i < target; i++) {
    const range = dynamic[next]
    if (text.charCodeAt(i) === 0 && range && range[0] === offset) {
      offset = range[1]
      next++
      continue
    }
    offset++
  }
  return offset
}
