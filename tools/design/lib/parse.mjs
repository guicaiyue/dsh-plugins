/**
 * Source parsing for tools/design.
 *
 * One module owns the two parsers the tool needs: the TypeScript compiler API
 * for JS/TS/JSX (so extraction is AST-driven, not regex-driven) and PostCSS for
 * CSS. Everything downstream gets nodes/roots from here and must not parse text
 * itself.
 *
 * `lineAt` is the single source of truth for 1-based line numbers: extractors
 * record absolute offsets, consumers turn an offset into a line only through it.
 */

import ts from 'typescript'
import postcss from 'postcss'

const SCRIPT_KIND = new Map([
  ['.js', ts.ScriptKind.JSX],
  ['.mjs', ts.ScriptKind.JSX],
  ['.cjs', ts.ScriptKind.JSX],
  ['.jsx', ts.ScriptKind.JSX],
  ['.ts', ts.ScriptKind.TS],
  ['.mts', ts.ScriptKind.TS],
  ['.cts', ts.ScriptKind.TS],
  ['.tsx', ts.ScriptKind.TSX],
])

const CSS_EXT = /\.(css|scss|less)$/i

/** Lower-case extension of a path (`''` when there is none). */
export function extensionOf(file) {
  const m = String(file).match(/\.[^./\\]+$/)
  return m ? m[0].toLowerCase() : ''
}

/** True for anything the TypeScript parser can read. */
export function isScriptFile(file) {
  return SCRIPT_KIND.has(extensionOf(file))
}

/** True for stylesheet files (`.css` and the two preprocessor dialects). */
export function isCssFile(file) {
  return CSS_EXT.test(String(file))
}

/**
 * ScriptKind for a file name. `.js`/`.mjs`/`.cjs` use JSX on purpose: several
 * plugin clients are plain `.js` yet contain JSX, and the JSX parser is a
 * superset that still rejects nothing we care about (diagnostics are ignored).
 */
export function scriptKindOf(file) {
  return SCRIPT_KIND.get(extensionOf(file)) ?? ts.ScriptKind.JSX
}

/**
 * Parse JS/TS/JSX text into a SourceFile with parent pointers set, so extractors
 * can classify a node by walking up to its parent.
 *
 * @param {string} file path used for diagnostics only
 * @param {string} text
 * @returns {import('typescript').SourceFile}
 */
export function parseSource(file, text) {
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    scriptKindOf(file),
  )
}

/**
 * Parse CSS. Throws on invalid input — callers that probe strings should use
 * `tryParseCss`.
 *
 * @param {string} text
 * @param {string} [from]
 * @returns {import('postcss').Root}
 */
export function parseCss(text, from) {
  return postcss.parse(text, { from: from ?? undefined })
}

/**
 * Parse CSS, returning `null` instead of throwing. Extraction wants to ask
 * "does this look like CSS?" about arbitrary template strings.
 *
 * @param {string} text
 * @param {string} [from]
 * @returns {import('postcss').Root | null}
 */
export function tryParseCss(text, from) {
  try {
    return parseCss(text, from)
  } catch {
    return null
  }
}

/**
 * 1-based line number of `offset` inside `text`.
 *
 * @param {string} text
 * @param {number} offset absolute or block-local character offset
 * @returns {number}
 */
export function lineAt(text, offset) {
  const source = String(text ?? '')
  const end = Math.max(0, Math.min(Number(offset) || 0, source.length))
  let line = 1
  for (let i = 0; i < end; i++) if (source.charCodeAt(i) === 10) line++
  return line
}
