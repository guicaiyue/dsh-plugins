/**
 * Adoption / drift metrics for the design system.
 *
 * Reads each discovered frontend file through the same AST extractor the lint
 * uses, then counts, per package:
 *
 *   tokenDeclarations    declarations using var(--role) or var(--<scale>-*)
 *   rawColorDeclarations declarations carrying a raw hex / rgb / hsl colour
 *   dsClassUses          `.ds-*` class selectors in extracted style blocks
 *   customClassUses      all non-`.ds-*` class selectors (layout + component)
 *   customComponentUses  non-`.ds-*` classes whose last block is btn/chip/badge/card/tag/...
 *   layoutClassUses      customClassUses - customComponentUses
 *
 * tokenCoverage is tokenDeclarations / (tokenDeclarations +
 * rawColorDeclarations), clamped to 0..1; a package with no colour-related
 * declarations is reported as 1 (no raw-colour debt). classCoverage is the
 * analogous `.ds-*` share against component-like classes only (layout classes are legitimate).
 * This module never writes files.
 */

import fs from 'node:fs'

import { packageOf } from './contracts.mjs'
import { tryParseCss } from './parse.mjs'
import { extractFile } from './extract/index.mjs'

const SENTINEL = '\u0000'
const CLASS_RE = /\.(-?[_a-zA-Z][\w-]*)/g
const RAW_HEX_RE = /(?<![\w-])#[0-9a-fA-F]{3,8}(?![\w-])/
const RAW_COLOR_FN_RE = /\b(?:rgba?|hsla?)\s*\(/i
const VAR_RE = /var\s*\(\s*--([a-zA-Z0-9_-]+)/g

function tokenVarMatcher(model) {
  const roleVars = new Set()
  for (const role of Object.keys(model?.roles ?? {})) {
    const name = role.includes('.') ? role.slice(role.lastIndexOf('.') + 1) : role
    if (name) roleVars.add(name)
  }
  const scalePrefixes = new Set()
  for (const [key, scale] of Object.entries(model?.scales ?? {})) {
    const prefix = String(scale?.var ?? key ?? '')
    if (prefix) scalePrefixes.add(prefix)
  }
  return (name) => {
    if (roleVars.has(name)) return true
    for (const prefix of scalePrefixes) {
      if (name.startsWith(`${prefix}-`)) return true
    }
    return false
  }
}

function stripNonColor(value) {
  return String(value ?? '')
    .replace(/url\s*\([^)]*\)/gi, ' ')
    .replace(/"[^"\n]*"|'[^'\n]*'/g, ' ')
}

function hasRawColor(value) {
  const text = stripNonColor(value)
  return RAW_HEX_RE.test(text) || RAW_COLOR_FN_RE.test(text)
}

function isTokenVar(value, isToken) {
  const text = String(value ?? '')
  for (const match of text.matchAll(VAR_RE)) {
    if (isToken(match[1])) return true
  }
  return false
}

/** Scope/state classes are not hand-written component classes. */
function isCustomClass(name) {
  if (!name || name.startsWith('ds-')) return false
  if (name === 'dsh-ds') return false
  if (/^(?:is|has|js|theme)-/.test(name)) return false
  return true
}

const COMPONENT_SUFFIX_RE = /(?:^|[-_])(btn|button|chip|pill|badge|card|tag|switch|input|select|tab|seg)$/i

/** Component-like local classes: `.cdx-budget-btn`, `.dsh-cv-card`, `.dap-type-tag`. */
function isCustomComponentClass(name) {
  if (!isCustomClass(name)) return false
  const base = String(name).split('__').pop().split('--').shift()
  return COMPONENT_SUFFIX_RE.test(base)
}

function emptyBucket(pkg) {
  return {
    package: pkg,
    files: 0,
    tokenDeclarations: 0,
    rawColorDeclarations: 0,
    dsClassUses: 0,
    customClassUses: 0,
    customComponentUses: 0,
    layoutClassUses: 0,
    tokenCoverage: 1,
    classCoverage: 1,
  }
}

function ratioOf(part, total) {
  if (!total) return 1
  return Math.min(1, Math.max(0, part / total))
}

function finishBucket(bucket) {
  bucket.tokenCoverage = ratioOf(
    bucket.tokenDeclarations,
    bucket.tokenDeclarations + bucket.rawColorDeclarations,
  )
  bucket.layoutClassUses = Math.max(0, bucket.customClassUses - bucket.customComponentUses)
  bucket.classCoverage = ratioOf(
    bucket.dsClassUses,
    bucket.dsClassUses + bucket.customComponentUses,
  )
  return bucket
}

function countBlock(block, isToken, counts) {
  const text = String(block?.text ?? '').split(SENTINEL).join('x')
  if (!text.trim()) return
  const root = tryParseCss(text)
  if (!root) return
  root.walkDecls((decl) => {
    const value = String(decl.value ?? '')
    if (isTokenVar(value, isToken)) counts.tokenDeclarations += 1
    if (hasRawColor(value)) counts.rawColorDeclarations += 1
  })
  root.walkRules((rule) => {
    const selector = String(rule.selector ?? '')
    CLASS_RE.lastIndex = 0
    for (const match of selector.matchAll(CLASS_RE)) {
      const name = match[1]
      if (name.startsWith('ds-')) counts.dsClassUses += 1
      else if (isCustomClass(name)) {
        counts.customClassUses += 1
        if (isCustomComponentClass(name)) counts.customComponentUses += 1
      }
    }
  })
}

/**
 * Build the adoption report for a set of discovered files.
 *
 * @param {{
 *   model: import('./contracts.mjs').Model,
 *   entries: Array<{ file: string, package?: string }>,
 *   readFile?: (file: string) => string
 * }} options
 * @returns {{
 *   packages: Record<string, Record<string, any>>,
 *   totals: Record<string, any>,
 *   errors: Array<{ file: string, message: string }>
 * }}
 */
export function adoptionReport({ model, entries, readFile } = {}) {
  if (!Array.isArray(entries)) {
    throw new TypeError('adoptionReport：entries 必须是数组')
  }
  const read =
    typeof readFile === 'function' ? readFile : (file) => fs.readFileSync(file, 'utf8')
  const isToken = tokenVarMatcher(model)
  const buckets = new Map()
  const errors = []

  for (const entry of entries) {
    const file = String(entry?.file ?? '')
    if (!file) continue
    const pkg = String(entry?.package ?? '') || packageOf(file) || '(unknown)'
    if (!buckets.has(pkg)) buckets.set(pkg, emptyBucket(pkg))
    const bucket = buckets.get(pkg)
    let text
    try {
      text = read(file)
      if (text && typeof text.then === 'function') {
        throw new Error('readFile 必须同步返回字符串')
      }
    } catch (error) {
      errors.push({ file, message: `读不了文件：${error?.message ?? String(error)}` })
      continue
    }
    let blocks
    try {
      blocks = extractFile(file, String(text ?? ''))
    } catch (error) {
      errors.push({ file, message: `提取失败：${error?.message ?? String(error)}` })
      continue
    }
    bucket.files += 1
    for (const block of blocks) countBlock(block, isToken, bucket)
  }

  const packages = {}
  for (const pkg of [...buckets.keys()].sort()) {
    packages[pkg] = finishBucket(buckets.get(pkg))
  }

  const totals = emptyBucket('(total)')
  for (const bucket of Object.values(packages)) {
    totals.files += bucket.files
    totals.tokenDeclarations += bucket.tokenDeclarations
    totals.rawColorDeclarations += bucket.rawColorDeclarations
    totals.dsClassUses += bucket.dsClassUses
    totals.customClassUses += bucket.customClassUses
    totals.customComponentUses += bucket.customComponentUses
  }
  finishBucket(totals)
  totals.packages = Object.keys(packages).length

  return { packages, totals, errors }
}
