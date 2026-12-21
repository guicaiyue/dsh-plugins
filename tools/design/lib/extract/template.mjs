/**
 * Template literals (and plain string literals) that carry CSS.
 *
 * The source text of a template literal is never contiguous once it contains
 * `${…}` expressions, so the extractor works in two steps:
 *
 *  1. cut the literal into its *raw* static pieces (raw source slices, so escapes
 *     and CSS-specific backslashes survive untouched);
 *  2. join the pieces with `\u0000`, one sentinel per expression, and record the
 *     absolute source range each sentinel replaced.
 *
 * `start` is the absolute offset of `text[0]`, so an index inside the first
 * piece maps with `start + index`. Past an expression, callers must add the
 * difference between the replaced source length and one sentinel — `fileOffsetOf`
 * in `extract/index.mjs` does exactly that.
 */

import ts from 'typescript'
import { lineAt } from '../parse.mjs'
import { SENTINEL, looksLikeCssFragment } from './css.mjs'

/** True for both flavours of template literal. */
export function isTemplateLiteral(node) {
  return ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)
}

/** Absolute offset of the first static character (just after the backtick). */
export function templateStart(sf, node) {
  return node.getStart(sf) + 1
}

/**
 * Raw static pieces and dynamic ranges of a template literal.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node template literal
 * @returns {{ pieces: Array<[number, number]>, dynamic: Array<[number, number]> }}
 */
export function templatePieces(sf, text, node) {
  const pieces = []
  const dynamic = []
  if (!ts.isTemplateExpression(node)) {
    pieces.push([templateStart(sf, node), node.getEnd(sf) - 1])
    return { pieces, dynamic }
  }
  const spans = node.templateSpans
  let pieceStart = templateStart(sf, node)
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]
    const exprStart = span.expression.getStart(sf)
    // `lastIndexOf` from the expression start finds the `${` that opened it: any
    // `${` inside the expression itself sits *after* that position.
    const dollar = text.lastIndexOf('${', exprStart)
    const open = dollar >= 0 ? dollar : exprStart - 2
    pieces.push([pieceStart, Math.max(pieceStart, open)])
    // The literal token starts on the `}` that closes this expression (so a
    // `${ /* c */ x }` form is covered too) and the next piece starts after it.
    const close = span.literal.getStart(sf)
    dynamic.push([open, close + 1])
    pieceStart = close + 1
  }
  pieces.push([pieceStart, Math.max(pieceStart, node.getEnd(sf) - 1)])
  return { pieces, dynamic }
}

/**
 * Static CSS text of a template literal: raw pieces joined by one sentinel per
 * expression, with absolute dynamic ranges.
 *
 * @returns {{ text: string, start: number, dynamic: Array<[number, number]> }}
 */
export function templateStatic(sf, text, node) {
  const { pieces, dynamic } = templatePieces(sf, text, node)
  const chunks = pieces.map(([from, to]) => text.slice(from, to))
  return {
    text: chunks.join(SENTINEL),
    start: pieces.length ? pieces[0][0] : templateStart(sf, node),
    dynamic,
  }
}

/**
 * A CSS block for one template literal, or `null` when its text is not CSS.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {import('../contracts.mjs').StyleBlock['kind']} kind
 * @returns {import('../contracts.mjs').StyleBlock | null}
 */
export function templateBlock(sf, text, node, kind) {
  const stat = templateStatic(sf, text, node)
  if (!looksLikeCssFragment(stat.text)) return null
  return {
    kind,
    text: stat.text,
    start: stat.start,
    line: lineAt(text, stat.start),
    dynamic: stat.dynamic,
  }
}

/**
 * A CSS block for a single string or template literal, or `null`.
 *
 * String literals are read raw (`'…'` / `"…"` delimiters stripped) so CSS escapes
 * such as `content: "\2014"` stay exactly as written.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {import('../contracts.mjs').StyleBlock['kind']} kind
 * @returns {import('../contracts.mjs').StyleBlock | null}
 */
export function literalCssBlock(sf, text, node, kind) {
  if (isTemplateLiteral(node)) return templateBlock(sf, text, node, kind)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const start = node.getStart(sf) + 1
    const body = text.slice(start, node.getEnd(sf) - 1)
    if (!looksLikeCssFragment(body)) return null
    return { kind, text: body, start, line: lineAt(text, start), dynamic: [] }
  }
  return null
}
