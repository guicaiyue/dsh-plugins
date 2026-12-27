/**
 * Control-element facts for `no-custom-component`.
 *
 * The rule must see a hand-made control even when no CSS class names it: a raw
 * `<button>`/`<input>`/`<select>`/`<textarea>`, a `role="dialog"` container, a
 * React `createElement('button', …)` / `h('button', …)` call, and the
 * `className` a component carries. None of those are style declarations, so the
 * extractor emits one synthesized `element` block per fact and the rule decides
 * whether it is business code that should use `@dsh-harness/ui-react`.
 *
 * `className` strings are emitted as facts, not judged here — the component-noun
 * mapping lives in `lib/map/class.mjs` and belongs to the rule layer.
 */

import ts from 'typescript'

import { lineAt } from '../parse.mjs'
import { SENTINEL } from './css.mjs'
import { staticValueText } from './attributes.mjs'
import { styleObjectBlocks, unwrapExpression } from './jsx.mjs'

/** HTML tags that are controls even without a class. */
export const CONTROL_TAGS = new Set(['button', 'input', 'select', 'textarea'])

/** ARIA roles that make a plain container a dialog. */
export const DIALOG_ROLES = new Set(['dialog', 'alertdialog'])

const INTRINSIC_TAG = /^[a-z][a-z0-9-]*$/

function elementBlock(sf, text, node, fields, element) {
  const start = node.getStart(sf)
  return {
    kind: 'element',
    text: fields,
    start,
    line: lineAt(text, start),
    dynamic: [],
    element,
  }
}

function staticString(sf, text, node) {
  const value = staticValueText(sf, text, node)
  if (!value || value.text.includes(SENTINEL)) return ''
  return value.text.trim()
}

/**
 * Element facts for one JSX element node (`<button …>`, `<div role="dialog">`).
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function jsxElementBlocks(sf, text, node) {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return []
  const tag = node.tagName.getText(sf)
  if (!INTRINSIC_TAG.test(tag)) return []

  let role = ''
  let roleAttr = null
  let className = ''
  let classNameAttr = null
  for (const attr of node.attributes.properties) {
    if (!ts.isJsxAttribute(attr)) continue
    const name = attr.name.getText(sf)
    if (name === 'role') {
      const value = staticString(sf, text, attr.initializer)
      if (DIALOG_ROLES.has(value)) {
        role = value
        roleAttr = attr
      }
    } else if (name === 'className') {
      const value = staticString(sf, text, attr.initializer)
      if (value) {
        className = value
        classNameAttr = attr
      }
    }
  }

  const out = []
  const control = CONTROL_TAGS.has(tag)
  if (control) {
    out.push(elementBlock(sf, text, node.tagName, tag, { tag, via: 'jsx' }))
  } else if (role) {
    out.push(
      elementBlock(sf, text, roleAttr, `role=${role}`, { tag, role, via: 'jsx' }),
    )
  }
  if (className) {
    out.push(
      elementBlock(sf, text, classNameAttr, className, {
        tag,
        className,
        via: 'jsx',
      }),
    )
  }
  return out
}

/**
 * Is this a React `createElement('tag', props)` / `h('tag', props)` call?
 * `document.createElement('button')` is a member call and is deliberately not
 * matched — vanilla DOM adapters (the left panel) are not React code.
 */
function createCall(sf, text, node) {
  if (!ts.isCallExpression(node)) return null
  const callee = unwrapExpression(node.expression)
  if (!callee || !ts.isIdentifier(callee)) return null
  if (callee.text !== 'createElement' && callee.text !== 'h') return null
  const tagArg = node.arguments[0]
  const tag = staticString(sf, text, tagArg)
  if (!tag || !INTRINSIC_TAG.test(tag)) return null
  return { tag, props: node.arguments[1] }
}

function propsObject(sf, node, resolve) {
  if (!node) return null
  const value = unwrapExpression(node)
  if (!value) return null
  if (ts.isObjectLiteralExpression(value)) return value
  if (ts.isIdentifier(value) && resolve) {
    const initializer = resolve(value.text)
    const resolved = initializer ? unwrapExpression(initializer) : null
    if (resolved && ts.isObjectLiteralExpression(resolved)) return resolved
  }
  return null
}

function propertyName(sf, property) {
  if (
    ts.isIdentifier(property.name) ||
    ts.isStringLiteral(property.name) ||
    ts.isNoSubstitutionTemplateLiteral(property.name)
  ) {
    return property.name.text
  }
  return ''
}

/**
 * Element + style-object facts for one `createElement`/`h` call.
 *
 * @param {import('typescript').SourceFile} sf
 * @param {string} text whole file text
 * @param {import('typescript').Node} node
 * @param {(name: string) => import('typescript').Node | undefined} [resolve]
 * @returns {import('../contracts.mjs').StyleBlock[]}
 */
export function createElementBlocks(sf, text, node, resolve) {
  const call = createCall(sf, text, node)
  if (!call) return []
  const { tag } = call
  const props = propsObject(sf, call.props, resolve)
  const out = []

  const control = CONTROL_TAGS.has(tag)
  let role = ''
  let roleProp = null
  let className = ''
  let classNameProp = null
  if (props) {
    for (const property of props.properties) {
      if (!ts.isPropertyAssignment(property)) continue
      const name = propertyName(sf, property)
      if (name === 'role') {
        const value = staticString(sf, text, property.initializer)
        if (DIALOG_ROLES.has(value)) {
          role = value
          roleProp = property
        }
      } else if (name === 'className') {
        const value = staticString(sf, text, property.initializer)
        if (value) {
          className = value
          classNameProp = property
        }
      } else if (name === 'style') {
        const object = propsObject(sf, property.initializer, resolve)
        if (object) out.push(...styleObjectBlocks(sf, text, object))
      }
    }
  }

  if (control) {
    out.push(elementBlock(sf, text, node, tag, { tag, via: 'create' }))
  } else if (role) {
    out.push(elementBlock(sf, text, roleProp, `role=${role}`, { tag, role, via: 'create' }))
  }
  if (className) {
    out.push(
      elementBlock(sf, text, classNameProp, className, { tag, className, via: 'create' }),
    )
  }
  return out
}
