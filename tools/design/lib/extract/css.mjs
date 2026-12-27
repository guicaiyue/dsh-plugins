/**
 * CSS shape detection: what counts as a stylesheet, and the `.css` surface.
 *
 * "Looks like CSS" is decided by parsability plus vocabulary, never by a regex
 * alone: PostCSS happily parses `{"a": 1}` as a rule with a bogus declaration,
 * so a template/string is only treated as CSS when at least one declaration has
 * a real CSS property name. That is what keeps JSON, i18n tables and prompt
 * text out of the extractor.
 */

import { tryParseCss } from '../parse.mjs'

/** Sentinel that stands in for one `${…}` / `{…}` expression inside static CSS. */
export const SENTINEL = '\u0000'

/**
 * Block kinds whose `text` is synthesized rather than a slice of the file.
 *
 * `jsx` = a JSX / `createElement` style-object property, `attr` = a presentation
 * attribute, `dom` = a DOM style write, `element` = a control-element fact.
 * For these, `block.start` is only a source anchor and `block.line` is the real
 * line; rules must never derive an edit from them.
 */
export const SYNTHESIZED_KINDS = new Set(['jsx', 'attr', 'dom', 'element'])

/** @param {string} kind */
export function isSynthesizedKind(kind) {
  return SYNTHESIZED_KINDS.has(String(kind ?? ''))
}

/**
 * CSS properties (plus custom properties) accepted as evidence of a stylesheet.
 * Not exhaustive by design: it only needs to cover real stylesheets and reject
 * non-CSS text.
 */
export const CSS_PROPERTIES = new Set([
  'accent-color',
  'align-content',
  'align-items',
  'align-self',
  'animation',
  'animation-delay',
  'animation-direction',
  'animation-duration',
  'animation-fill-mode',
  'animation-iteration-count',
  'animation-name',
  'animation-play-state',
  'animation-timing-function',
  'appearance',
  'aspect-ratio',
  'backdrop-filter',
  'backface-visibility',
  'background',
  'background-attachment',
  'background-blend-mode',
  'background-clip',
  'background-color',
  'background-image',
  'background-origin',
  'background-position',
  'background-repeat',
  'background-size',
  'block-size',
  'border',
  'border-block',
  'border-block-end',
  'border-block-start',
  'border-bottom',
  'border-bottom-color',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'border-bottom-style',
  'border-bottom-width',
  'border-collapse',
  'border-color',
  'border-inline',
  'border-inline-end',
  'border-inline-start',
  'border-left',
  'border-left-color',
  'border-left-style',
  'border-left-width',
  'border-radius',
  'border-right',
  'border-right-color',
  'border-right-style',
  'border-right-width',
  'border-spacing',
  'border-style',
  'border-top',
  'border-top-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-top-style',
  'border-top-width',
  'border-width',
  'bottom',
  'box-shadow',
  'box-sizing',
  'break-inside',
  'caption-side',
  'caret-color',
  'clear',
  'clip',
  'clip-path',
  'color',
  'color-scheme',
  'column-count',
  'column-gap',
  'column-rule',
  'column-width',
  'columns',
  'contain',
  'container-type',
  'content',
  'content-visibility',
  'counter-reset',
  'cursor',
  'direction',
  'display',
  'empty-cells',
  'fill',
  'filter',
  'flex',
  'flex-basis',
  'flex-direction',
  'flex-flow',
  'flex-grow',
  'flex-shrink',
  'flex-wrap',
  'float',
  'font',
  'font-family',
  'font-feature-settings',
  'font-size',
  'font-stretch',
  'font-style',
  'font-variant',
  'font-variant-numeric',
  'font-weight',
  'gap',
  'grid',
  'grid-area',
  'grid-auto-columns',
  'grid-auto-flow',
  'grid-auto-rows',
  'grid-column',
  'grid-column-end',
  'grid-column-start',
  'grid-row',
  'grid-row-end',
  'grid-row-start',
  'grid-template',
  'grid-template-areas',
  'grid-template-columns',
  'grid-template-rows',
  'height',
  'hyphens',
  'inline-size',
  'inset',
  'inset-block',
  'inset-inline',
  'isolation',
  'justify-content',
  'justify-items',
  'justify-self',
  'left',
  'letter-spacing',
  'line-break',
  'line-clamp',
  'line-height',
  'list-style',
  'list-style-position',
  'list-style-type',
  'margin',
  'margin-block',
  'margin-bottom',
  'margin-inline',
  'margin-left',
  'margin-right',
  'margin-top',
  'mask',
  'max-block-size',
  'max-height',
  'max-inline-size',
  'max-width',
  'min-block-size',
  'min-height',
  'min-inline-size',
  'min-width',
  'mix-blend-mode',
  'object-fit',
  'object-position',
  'opacity',
  'order',
  'outline',
  'outline-color',
  'outline-offset',
  'outline-style',
  'outline-width',
  'overflow',
  'overflow-anchor',
  'overflow-wrap',
  'overflow-x',
  'overflow-y',
  'overscroll-behavior',
  'padding',
  'padding-block',
  'padding-bottom',
  'padding-inline',
  'padding-left',
  'padding-right',
  'padding-top',
  'page-break-after',
  'page-break-inside',
  'place-content',
  'place-items',
  'place-self',
  'pointer-events',
  'position',
  'quotes',
  'resize',
  'right',
  'rotate',
  'row-gap',
  'scale',
  'scroll-behavior',
  'scroll-margin',
  'scroll-padding',
  'scroll-snap-align',
  'scroll-snap-type',
  'scrollbar-color',
  'scrollbar-gutter',
  'scrollbar-width',
  'shape-rendering',
  'stroke',
  'stroke-width',
  'table-layout',
  'tab-size',
  'text-align',
  'text-decoration',
  'text-decoration-color',
  'text-decoration-line',
  'text-decoration-style',
  'text-indent',
  'text-overflow',
  'text-rendering',
  'text-shadow',
  'text-transform',
  'text-underline-offset',
  'text-wrap',
  'top',
  'touch-action',
  'transform',
  'transform-origin',
  'transform-style',
  'transition',
  'transition-delay',
  'transition-duration',
  'transition-property',
  'transition-timing-function',
  'translate',
  'unicode-bidi',
  'user-select',
  'vertical-align',
  'visibility',
  'white-space',
  'width',
  'will-change',
  'word-break',
  'word-spacing',
  'word-wrap',
  'writing-mode',
  'z-index',
  'zoom',
])

/** A declaration property we accept as CSS: a known name or a `--custom` property. */
export function isCssProperty(prop) {
  const name = String(prop ?? '').trim()
  if (!name) return false
  if (name.startsWith('--')) return name.length > 2
  return CSS_PROPERTIES.has(name.toLowerCase())
}

/** Replace sentinels with a harmless identifier so PostCSS can parse the text. */
function normalize(text) {
  return String(text ?? '')
    .split(SENTINEL)
    .join('x')
}

/**
 * Declarations of a CSS string, or `[]` when it does not parse.
 *
 * @param {string} text
 * @returns {Array<{ prop: string, value: string, selector: string }>}
 */
export function cssDeclarations(text) {
  const src = String(text ?? '')
  if (!src.trim()) return []
  const root = tryParseCss(normalize(src))
  if (!root) return []
  const out = []
  root.walkDecls((decl) => {
    const parent = decl.parent
    out.push({
      prop: decl.prop,
      value: decl.value,
      selector: parent && parent.type === 'rule' ? parent.selector : '',
    })
  })
  return out
}

/**
 * A stylesheet needs at least one block (`{ … }`), at least one rule with a
 * selector, and at least one declaration with a real CSS property name.
 *
 * The selector requirement is what rejects JS object literals written as
 * template text (`{ display: flex }` parses as a selector-less rule) and JSON
 * (`{"a": 1}` parses as a bogus rule).
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeCss(text) {
  const src = String(text ?? '')
  if (!src.includes('{') || !src.includes('}')) return false
  const root = tryParseCss(normalize(src))
  if (!root) return false
  let hasSelector = false
  let hasProperty = false
  root.walkRules((rule) => {
    if (String(rule.selector ?? '').trim()) hasSelector = true
  })
  root.walkDecls((decl) => {
    if (isCssProperty(decl.prop)) hasProperty = true
  })
  return hasSelector && hasProperty
}

/**
 * Declaration-only fragments (a string that is a list of declarations with no
 * selector), used for array elements such as `['color: red;', 'display: flex;']`.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeDeclarations(text) {
  const src = String(text ?? '')
  if (!src.trim() || /[{}]/.test(src)) return false
  const decls = cssDeclarations(src)
  return decls.length > 0 && decls.every((decl) => isCssProperty(decl.prop))
}

/** Either shape — what an array element or a resolved constant must satisfy. */
export function looksLikeCssFragment(text) {
  return looksLikeCss(text) || looksLikeDeclarations(text)
}

/**
 * The whole-file CSS surface: one block covering the file, no dynamics.
 *
 * @param {string} file
 * @param {string} text
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function cssFileBlocks(file, text) {
  const source = String(text ?? '')
  if (!source.trim()) return []
  return [{ kind: 'css', text: source, start: 0, line: 1, dynamic: [] }]
}
