/**
 * Project and file discovery for the design lint.
 *
 * Scope is the workspace: every `packages/<name>` that ships browser code. What
 * counts as browser code is `FRONTEND_GLOBS` from contracts.mjs; what must never
 * be linted or rewritten is `GENERATED_PATHS`.
 *
 * Generated vs. source deserves a note, because the two collide in this repo.
 * `GENERATED_PATHS` names build outputs, and `client/client.js` is an output in
 * packages that keep a template (`dsh-design-system/src/client.js` → generated
 * `client/client.js`). Three packages — dsh-leftpanel, dsh-plugin-updater,
 * dsh-credentials-vaultwarden — hand-maintain `client/client.js` as their only
 * source and have no template, so excluding it by path alone would silently skip
 * three real stylesheets. A candidate is therefore treated as generated when it
 * matches `GENERATED_PATHS` **and** either sits in a pure output directory
 * (`lib/`, `dist/`, `panel/index.html`) or has a sibling build template.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EXCLUDED_PROJECTS, FRONTEND_GLOBS, GENERATED_PATHS, VENDORED_PATHS, packageOf } from './contracts.mjs'

/** Repository root, derived from this module's location (tools/design/lib). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** Directories never worth walking. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.nx', '.turbo', 'coverage', '.cache'])

/** Generated locations that are never source in this monorepo. */
const OUTPUT_PATHS = [/lib\//, /dist\//, /panel\/index\.html$/, /\.min\.(?:js|css)$/]

/** Template locations a generated bundle is built from. */
const TEMPLATE_DIRS = ['src', 'scripts']

function toPosix(value) {
  return String(value).replace(/\\/g, '/')
}

function matchesAny(patterns, file) {
  return patterns.some((re) => re.test(file))
}

/** Glob to RegExp, supporting `**` (any depth), `*` (one segment) and `?`. */
export function globToRegExp(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/'
        out += slash ? '(?:[^/]+/)*' : '.*'
        i += slash ? 2 : 1
      } else {
        out += '[^/]*'
      }
      continue
    }
    if (ch === '?') {
      out += '[^/]'
      continue
    }
    out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`)
}

const FRONTEND_MATCHERS = FRONTEND_GLOBS.map(globToRegExp)

/** Is this package-relative path a browser-source candidate? */
export function isFrontendSource(file) {
  const rel = toPosix(file)
  return FRONTEND_MATCHERS.some((re) => re.test(rel))
}

/** Raw `GENERATED_PATHS` match (contract semantics, no source heuristics). */
export function isGeneratedPath(file) {
  return matchesAny(GENERATED_PATHS, toPosix(file))
}

/** A location that is generated even when a frontend glob also matches it. */
export function isOutputPath(file) {
  return matchesAny(OUTPUT_PATHS, toPosix(file))
}

/** A generated artifact copied in verbatim from another package. */
export function isVendored(file) {
  return matchesAny(VENDORED_PATHS, toPosix(file))
}

/** Package directory names excluded from the design lint. */
export function isExcludedProject(name) {
  return EXCLUDED_PROJECTS.includes(String(name))
}

function hasBuildTemplate(packageAbs, relFile) {
  const target = toPosix(relFile)
  const base = path.posix.basename(target)
  for (const dir of TEMPLATE_DIRS) {
    const candidate = path.join(packageAbs, dir, base)
    if (fs.existsSync(candidate)) return true
  }
  return false
}

/**
 * Is this file a generated artifact that must be skipped?
 *
 * @param {string} file repo-relative (or absolute) path
 * @param {string} [root]
 * @returns {boolean}
 */
export function isGenerated(file, root = REPO_ROOT) {
  const rel = toPosix(path.isAbsolute(file) ? path.relative(root, file) : file)
  if (!isGeneratedPath(rel)) return false
  if (isOutputPath(rel)) return true
  const pkg = packageOf(rel)
  if (!pkg) return true
  return hasBuildTemplate(path.join(root, pkg), rel.slice(pkg.length + 1))
}

/**
 * `packages/*` directories, in name order.
 *
 * @param {string} [root]
 * @returns {Array<{ name: string, dir: string, abs: string }>}
 */
export function listPackages(root = REPO_ROOT) {
  const base = path.join(root, 'packages')
  let names
  try {
    names = fs.readdirSync(base, { withFileTypes: true })
  } catch {
    return []
  }
  return names
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, dir: `packages/${name}`, abs: path.join(base, name) }))
}

function walk(packageAbs, relDir, out) {
  let entries
  try {
    entries = fs.readdirSync(relDir ? path.join(packageAbs, relDir) : packageAbs, {
      withFileTypes: true,
    })
  } catch {
    return
  }
  for (const entry of entries) {
    const rel = relDir ? path.posix.join(relDir, entry.name) : entry.name
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(packageAbs, rel, out)
      continue
    }
    if (entry.isFile()) out.push(rel)
  }
}

/**
 * Frontend files of one package, package-relative and sorted.
 *
 * @param {string} packageAbs
 * @returns {string[]}
 */
export function findFrontendFiles(packageAbs) {
  const files = []
  walk(packageAbs, '', files)
  return files.filter((rel) => isFrontendSource(rel)).sort()
}

/**
 * Every lintable frontend file in the workspace, as `{ file, package }` entries
 * relative to the repo root, sorted by path.
 *
 * @param {string} [root]
 * @returns {Array<{ file: string, package: string }>}
 */
export function discoverProjects(root = REPO_ROOT) {
  const entries = []
  for (const pkg of listPackages(root)) {
    if (isExcludedProject(pkg.name)) continue
    for (const rel of findFrontendFiles(pkg.abs)) {
      const file = `${pkg.dir}/${rel}`
      if (isVendored(file) || isGenerated(file, root)) continue
      entries.push({ file, package: pkg.dir })
    }
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return entries
}

/**
 * Discovery with the reasons files were dropped — used by the CLI/report layer to
 * explain why a package contributes nothing.
 *
 * @param {string} [root]
 * @returns {{ entries: Array<{ file: string, package: string }>, skipped: Array<{ file: string, reason: string }> }}
 */
export function scanProjects(root = REPO_ROOT) {
  const entries = []
  const skipped = []
  for (const pkg of listPackages(root)) {
    if (isExcludedProject(pkg.name)) {
      skipped.push({ file: pkg.dir, reason: 'excluded-project' })
      continue
    }
    for (const rel of findFrontendFiles(pkg.abs)) {
      const file = `${pkg.dir}/${rel}`
      if (isVendored(file)) {
        skipped.push({ file, reason: 'vendored' })
        continue
      }
      if (isGenerated(file, root)) {
        skipped.push({
          file,
          reason: isOutputPath(file) ? 'generated-output' : 'generated-template',
        })
        continue
      }
      entries.push({ file, package: pkg.dir })
    }
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { entries, skipped }
}
