/**
 * Imperative DOM style writes.
 *
 * These are the same style decisions as CSS/JSX, written through the DOM API:
 *
 *   el.style.color = '#fff'                 → `color: #fff;`        (kind `dom`)
 *   el.style['fontSize'] = '15px'           → `font-size: 15px;`    (kind `dom`)
 *   el.style.setProperty('--text', '#fff')  → `--text: #fff;`       (kind `dom`)
 *   el.setAttribute('fill', '#123456')      → `fill: #123456;`      (kind `attr`)
 *   el.setAttribute('style', 'color:#fff')  → `color:#fff`          (kind `dom`)
 *   el.innerHTML = '<i style="color:#fff">' → `color:#fff`          (kind `inline`)
 *
 * `innerHTML`/`outerHTML` HTML strings are scanned for inline `style="…"`
 * attributes only — the raw body is a verbatim slice of the file when it has no
 * `${…}`, so `no-raw-color` can even auto-fix it; with a dynamic fragment the
 * body becomes a synthesized `dom` block.
 *
 * `el.style.cssText = '…'` and `el.textContent = '…'` are already handled by
 * `inline.mjs` (kind `inline`) and are skipped here.
 */

import ts from 'typescript'

import { lineAt } from '../parse.mjs'
import { SENTINEL } from './css.mjs'
import { COLOR_ATTRS, SIZE_ATTRS, staticValueText } from './attributes.mjs'
import { kebabCase } from './jsx.mjs'
import { STYLE_WRITE_PROPS, isStyleWrite } from './inline.mjs'
import { stringNodes } from './value.mjs'

/** Container expressions read as a `CSSStyleDeclaration`: `el.style`, `el['style']`, `this.style`, `style`. */
function isStyleContainer(sf, expr) {
  if (!expr) return false
  if (ts.isIdentifier(expr)) return expr.text === 'style'
  if (ts.isPropertyAccessExpression(expr)) return expr.name.getText(sf) === 'style'
  if (ts.isElementAccessExpression(expr)) {
    const arg = expr.argumentExpression
    return (
      (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) && arg.text === 'style'
    )
  }
  return false
}

function styleAssignment(sf, node) {
  if (!ts.isBinaryExpression(node)) return null
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null
  const left = node.left
  let prop = ''
  if (ts.isPropertyAccessExpression(left)) {
    if (!isStyleContainer(sf, left.expression)) return null
    prop = left.name.getText(sf)
  } else if (ts.isElementAccessExpression(left)) {
    if (!isStyleContainer(sf, left.expression)) return null
    const arg = left.argumentExpression
    if (!ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) return null
    prop = arg.text
  } else {
    return null
  }
  if (!prop || STYLE_WRITE_PROPS.has(prop)) return null
  return { prop: kebabCase(prop), right: node.right }
}

function staticString(sf, text, node) {
  if (!node) return ''
  const value = staticValueText(sf, text, node)
  if (!value || value.text.includes(SENTINEL)) return ''
  return value.text
}

function valueOrSentinel(sf, text, node) {
  const value = staticValueText(sf, text, node)
  if (value) return value
  return { text: SENTINEL, dynamic: [[node.getStart(sf), node.getEnd(sf)]] }
}

/**
 * Blocks for one `el.style.x = …` assignment or DOM style call.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function domWriteBlocks(sf, text, node) {
  const assignment = styleAssignment(sf, node)
  if (assignment) {
    const value = valueOrSentinel(sf, text, assignment.right)
    if (!value.text.trim()) return []
    const start = node.getStart(sf)
    return [
      {
        kind: 'dom',
        text: `${assignment.prop}: ${value.text};`,
        start,
        line: lineAt(text, start),
        dynamic: value.dynamic,
      },
    ]
  }

  if (!ts.isCallExpression(node)) return []
  const callee = node.expression
  if (!ts.isPropertyAccessExpression(callee)) return []
  const method = callee.name.getText(sf)
  const start = node.getStart(sf)

  if (method === 'setProperty') {
    const prop = staticString(sf, text, node.arguments[0])
    if (!prop || !node.arguments[1]) return []
    const value = valueOrSentinel(sf, text, node.arguments[1])
    if (!value.text.trim()) return []
    return [
      {
        kind: 'dom',
        text: `${prop}: ${value.text};`,
        start,
        line: lineAt(text, start),
        dynamic: value.dynamic,
      },
    ]
  }

  if (method === 'setAttribute') {
    const rawName = staticString(sf, text, node.arguments[0])
    if (!rawName || !node.arguments[1]) return []
    const value = staticValueText(sf, text, node.arguments[1])
    if (!value || !value.text.trim()) return []
    if (rawName === 'style') {
      // The attribute value is already a declaration list (`color:#fff; …`).
      return [
        {
          kind: 'dom',
          text: value.text,
          start,
          line: lineAt(text, start),
          dynamic: value.dynamic,
        },
      ]
    }
    const prop = kebabCase(rawName)
    if (!COLOR_ATTRS.has(prop) && !SIZE_ATTRS.has(prop)) return []
    return [
      {
        kind: 'attr',
        text: `${prop}: ${value.text};`,
        start,
        line: lineAt(text, start),
        dynamic: value.dynamic,
      },
    ]
  }

  return []
}

/**
 * Turn each `${…}` in a raw template body into a sentinel, recording absolute
 * ranges so `fileOffsetOf` stays truthful.
 */
function sentinelize(body, base) {
  let out = ''
  const dynamic = []
  let i = 0
  while (i < body.length) {
    if (body[i] === '$' && body[i + 1] === '{') {
      let depth = 1
      let j = i + 2
      while (j < body.length && depth > 0) {
        if (body[j] === '{') depth++
        else if (body[j] === '}') depth--
        j++
      }
      if (depth !== 0) {
        out += body[i]
        i++
        continue
      }
      dynamic.push([base + i, base + j])
      out += SENTINEL
      i = j
      continue
    }
    out += body[i]
    i++
  }
  return { text: out, dynamic }
}

const STYLE_ATTR = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/**
 * Inline `style="…"` attributes inside an `innerHTML`/`outerHTML` string.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function htmlInlineStyleBlocks(sf, text, node, resolve) {
  if (!isStyleWrite(node)) return []
  const prop = node.left.name.getText()
  if (prop !== 'innerHTML' && prop !== 'outerHTML') return []
  const out = []
  for (const literal of stringNodes(node.right, resolve)) {
    const isTemplate = ts.isTemplateExpression(literal)
    const contentStart = literal.getStart(sf) + 1
    const contentEnd = literal.getEnd(sf) - 1
    const raw = text.slice(contentStart, contentEnd)
    for (const match of raw.matchAll(STYLE_ATTR)) {
      const body = match[1] !== undefined ? match[1] : match[2]
      if (!body) continue
      // `match[0]` is `style="<body>"` — drop the trailing quote and the body.
      const bodyStart = contentStart + match.index + match[0].length - body.length - 1
      const line = lineAt(text, bodyStart)
      if (isTemplate && body.includes('${')) {
        const stat = sentinelize(body, bodyStart)
        out.push({
          kind: 'dom',
          text: stat.text,
          start: bodyStart,
          line,
          dynamic: stat.dynamic,
        })
      } else {
        out.push({ kind: 'inline', text: body, start: bodyStart, line, dynamic: [] })
      }
    }
  }
  return out
}
