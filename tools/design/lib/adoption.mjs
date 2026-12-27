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
import path from 'node:path'

import ts from 'typescript'

import { packageOf } from './contracts.mjs'
import { REPO_ROOT, discoverProjects } from './discover.mjs'
import { readModulePages } from './entries.mjs'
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

// ---------------------------------------------------------------------------
// @dsh-harness/ui-react adoption
// ---------------------------------------------------------------------------

const UI_REACT = '@dsh-harness/ui-react'

function isBusinessFrontend(file) {
  const rel = String(file ?? '')
  if (/^libs\/ui(?:-[a-z]+)?\//.test(rel)) return false
  if (!/^(?:modules|packages)\/[^/]+\//.test(rel)) return false
  return rel.endsWith('/client.js') || /\/(?:src\/client|client|web)\//.test(rel)
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Read the imports of `@dsh-harness/ui-react` in one file: which exported
 * symbols are imported (value imports only), their local aliases, and whether
 * each alias is referenced outside the import statements.
 */
function readUiReactImports(file, text) {
  const result = {
    file,
    imports: [],
    styleImports: 0,
    namespace: false,
    dynamic: false,
  }
  if (!text.includes(UI_REACT)) return result
  let sf
  try {
    sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  } catch {
    return result
  }
  const importRanges = []
  const locals = []
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const specifier = statement.moduleSpecifier.text
      if (specifier !== UI_REACT && !specifier.startsWith(`${UI_REACT}/`)) continue
      importRanges.push([statement.getStart(sf), statement.getEnd(sf)])
      if (specifier !== UI_REACT) {
        result.styleImports += 1
        continue
      }
      const clause = statement.importClause
      if (!clause) continue
      if (clause.isTypeOnly) continue
      if (clause.name) locals.push({ exportName: 'default', local: clause.name.text })
      const bindings = clause.namedBindings
      if (bindings && ts.isNamespaceImport(bindings)) {
        result.namespace = true
        continue
      }
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue
          const imported = element.propertyName ? element.propertyName.text : element.name.text
          locals.push({ exportName: imported, local: element.name.text })
        }
      }
    }
  }
  if (/\bimport\s*\(/.test(text) && /import\s*\(\s*['"]@dsh-harness\/ui-react/.test(text)) {
    result.dynamic = true
  }
  // Mask import statements so an import occurrence is not counted as a use.
  let masked = text
  for (const [start, end] of importRanges) {
    masked = masked.slice(0, start) + ' '.repeat(end - start) + masked.slice(end)
  }
  for (const { exportName, local } of locals) {
    const re = new RegExp(`\\b${escapeRegExp(local)}\\b`, 'g')
    const uses = (masked.match(re) ?? []).length
    result.imports.push({ exportName, local, uses })
  }
  return result
}

/**
 * `@dsh-harness/ui-react` adoption across the business frontend: which modules
 * import shared components, which contracts they use, and which pages have not
 * migrated yet.
 *
 * Only *direct* imports in `modules/<id>/src/client/**` (and `packages/*`
 * frontend) count; a page whose root component imports a sibling that imports
 * ui-react reads as unmigrated here, which is a lower bound on adoption.
 * `styleImports` (`@dsh-harness/ui-react/styles`) are counted separately and
 * never as component usage.
 *
 * @param {{
 *   root?: string,
 *   entries?: Array<{ file: string, package?: string }>,
 *   findings?: Array<{ rule: string, file: string }>,
 *   readFile?: (file: string) => string
 * }} [options]
 */
export function uiReactAdoption(options = {}) {
  const root = path.resolve(options.root ?? REPO_ROOT)
  const readRel = (rel) => {
    if (typeof options.readFile === 'function') return options.readFile(rel)
    return fs.readFileSync(path.join(root, rel), 'utf8')
  }
  const errors = []
  const contracts = { count: 0, byExport: new Map(), byName: new Map() }
  try {
    const parsed = JSON.parse(readRel('libs/ui-react/src/contracts.json'))
    const list = Array.isArray(parsed?.contracts) ? parsed.contracts : []
    contracts.count = list.length
    for (const contract of list) {
      contracts.byName.set(String(contract.name ?? ''), contract)
      // One contract can export several names (`Dialog, ConfirmDialog`).
      for (const exportName of String(contract.export ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)) {
        contracts.byExport.set(exportName, contract)
      }
    }
  } catch (error) {
    errors.push({ file: 'libs/ui-react/src/contracts.json', message: `读不了组件契约：${error.message}` })
  }

  const entries =
    Array.isArray(options.entries) && options.entries.length
      ? options.entries
      : discoverProjects(root)
  const business = entries.filter((entry) => isBusinessFrontend(entry?.file))

  const { modules: modulePages } = readModulePages(root)
  const pagesByModule = new Map(modulePages.map((mod) => [mod.id, mod.pages]))

  const buckets = new Map()
  const bucketOf = (module) => {
    if (!buckets.has(module)) {
      buckets.set(module, {
        module,
        files: 0,
        importingFiles: 0,
        imports: [],
        symbols: new Set(),
        contracts: new Set(),
        unusedSymbols: new Set(),
        unmappedSymbols: new Set(),
        styleImports: 0,
        namespaceImports: 0,
        dynamicImports: 0,
        pages: [],
        migratedPages: [],
        unmigratedPages: [],
        overrideFindings: 0,
      })
    }
    return buckets.get(module)
  }
  for (const id of pagesByModule.keys()) bucketOf(`modules/${id.replace(/^modules\//, '')}`)

  for (const entry of business) {
    const file = String(entry.file)
    const match = /^(modules|packages)\/([^/]+)\//.exec(file)
    if (!match) continue
    const module = `${match[1]}/${match[2]}`
    const bucket = bucketOf(module)
    bucket.files += 1
    let text
    try {
      text = String(readRel(file) ?? '')
    } catch (error) {
      errors.push({ file, message: `读不了文件：${error.message}` })
      continue
    }
    const info = readUiReactImports(file, text)
    bucket.styleImports += info.styleImports
    if (info.namespace) bucket.namespaceImports += 1
    if (info.dynamic) bucket.dynamicImports += 1
    if (!info.imports.length) continue
    bucket.importingFiles += 1
    for (const imported of info.imports) {
      const contract = contracts.byExport.get(imported.exportName)
      if (contract) {
        bucket.symbols.add(imported.exportName)
        if (contract.class) bucket.contracts.add(String(contract.class))
        if (imported.uses === 0) bucket.unusedSymbols.add(imported.exportName)
      } else if (imported.exportName !== 'default') {
        bucket.unmappedSymbols.add(imported.exportName)
      }
      bucket.imports.push({
        file,
        exportName: imported.exportName,
        local: imported.local,
        uses: imported.uses,
        contract: contract ? String(contract.class ?? '') : null,
      })
    }
  }

  // Page-level migration: does the page's own component file import ui-react?
  for (const [module, pages] of pagesByModule) {
    const moduleId = module.replace(/^modules\//, '')
    const bucket = bucketOf(`modules/${moduleId}`)
    for (const page of pages) {
      const component = page.component
        ? `modules/${moduleId}/${page.component.replace(/^\.\//, '')}`
        : null
      let migrated = false
      if (component) {
        try {
          const text = String(readRel(component) ?? '')
          migrated = readUiReactImports(component, text).imports.length > 0
        } catch {
          migrated = false
        }
      }
      bucket.pages.push(page.key)
      if (migrated) bucket.migratedPages.push(page.key)
      else bucket.unmigratedPages.push(page.key)
    }
  }

  for (const finding of options.findings ?? []) {
    if (finding?.rule !== 'no-shared-override') continue
    const match = /^(modules|packages)\/([^/]+)\//.exec(String(finding.file ?? ''))
    if (!match) continue
    bucketOf(`${match[1]}/${match[2]}`).overrideFindings += 1
  }

  const modules = {}
  const totals = {
    modules: 0,
    modulesUsing: 0,
    files: 0,
    importingFiles: 0,
    pages: 0,
    migratedPages: 0,
    unmigratedPages: 0,
    symbols: 0,
    contracts: 0,
    unmappedSymbols: 0,
    overrideFindings: 0,
  }
  const allSymbols = new Set()
  const allContracts = new Set()
  const allUnmapped = new Set()
  for (const module of [...buckets.keys()].sort()) {
    const bucket = buckets.get(module)
    const out = {
      module,
      files: bucket.files,
      importingFiles: bucket.importingFiles,
      imports: bucket.imports,
      symbols: [...bucket.symbols].sort(),
      contracts: [...bucket.contracts].sort(),
      unusedSymbols: [...bucket.unusedSymbols].sort(),
      unmappedSymbols: [...bucket.unmappedSymbols].sort(),
      styleImports: bucket.styleImports,
      namespaceImports: bucket.namespaceImports,
      dynamicImports: bucket.dynamicImports,
      pages: bucket.pages,
      migratedPages: bucket.migratedPages,
      unmigratedPages: bucket.unmigratedPages,
      overrideFindings: bucket.overrideFindings,
      usesUiReact: bucket.importingFiles > 0,
    }
    modules[module] = out
    totals.modules += 1
    if (out.usesUiReact) totals.modulesUsing += 1
    totals.files += out.files
    totals.importingFiles += out.importingFiles
    totals.pages += out.pages.length
    totals.migratedPages += out.migratedPages.length
    totals.unmigratedPages += out.unmigratedPages.length
    totals.overrideFindings += out.overrideFindings
    for (const symbol of out.symbols) allSymbols.add(symbol)
    for (const contract of out.contracts) allContracts.add(contract)
    for (const symbol of out.unmappedSymbols) allUnmapped.add(symbol)
  }
  totals.symbols = allSymbols.size
  totals.contracts = allContracts.size
  totals.unmappedSymbols = allUnmapped.size

  return {
    ok: errors.length === 0,
    contractCount: contracts.count,
    modules,
    totals,
    errors,
  }
}
