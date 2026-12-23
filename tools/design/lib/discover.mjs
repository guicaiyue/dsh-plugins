/**
 * Project and file discovery for the design lint.
 *
 * Scope is the workspace, and a project is one child directory of
 * `PROJECT_ROOTS` (`packages/*`, `libs/*`, `modules/*`). Each project kind has
 * its own frontend globs, because the three trees lay browser code out
 * differently:
 *
 *   packages/<name>  FRONTEND_GLOBS        `client.js`, `web/**`, `client/**`, `src/client/**`
 *   libs/<name>      LIB_FRONTEND_GLOBS    `src/**` — only for `LIB_PROJECTS` (the browser
 *                                          libraries; `libs/kernel` and `libs/dsh-api` are
 *                                          host/type libraries and stay out)
 *   modules/<id>     MODULE_FRONTEND_GLOBS `src/client/**` (host + shared are node code)
 *
 * `packages/*` keeps exactly the globs it had before the M2 module tree existed,
 * so extending discovery to `libs/` and `modules/` cannot silently pull old
 * package host files into the gate. What must never be linted or rewritten is
 * `GENERATED_PATHS` (which includes every `generated/` directory).
 *
 * Generated vs. source deserves a note, because the two collide in this repo.
 * `GENERATED_PATHS` names build outputs, and `client/client.js` is an output in
 * packages that keep a template (`src/client.js` → generated `client/client.js`;
 * the old `dsh-design-system` was the last one and was deleted in SH5).
 * Several projects — modules/context-domains, dsh-horon, modules/distribution,
 * dsh-credentials-vaultwarden — hand-maintain `client.js` / `client/client.js` as
 * their only source and have no template, so excluding it by path alone would
 * silently skip real stylesheets. A candidate is therefore treated as generated
 * when it matches `GENERATED_PATHS` **and** either sits in a pure output
 * directory (`lib/`, `dist/`, `generated/`, `panel/index.html`) or has a sibling
 * build template.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  EXCLUDED_PROJECTS,
  FRONTEND_GLOBS,
  GENERATED_PATHS,
  LIB_FRONTEND_GLOBS,
  LIB_PROJECTS,
  MODULE_FRONTEND_GLOBS,
  PROJECT_ROOTS,
  VENDORED_PATHS,
  packageOf,
} from './contracts.mjs'

/** Repository root, derived from this module's location (tools/design/lib). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** Directories never worth walking. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.nx', '.turbo', 'coverage', '.cache'])

/** Generated locations that are never source in this monorepo. */
const OUTPUT_PATHS = [
  /lib\//,
  /dist\//,
  /\/generated\//,
  /panel\/index\.html$/,
  /\.min\.(?:js|css)$/,
]

/** Template locations a generated bundle is built from. */
const TEMPLATE_DIRS = ['src', 'scripts']

/** Project kind per workspace root (`libs` → `lib`, `modules` → `module`). */
const KIND_BY_ROOT = { packages: 'package', libs: 'lib', modules: 'module' }

/** Frontend globs per project kind. */
const GLOBS_BY_KIND = {
  package: FRONTEND_GLOBS,
  lib: LIB_FRONTEND_GLOBS,
  module: MODULE_FRONTEND_GLOBS,
}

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

const MATCHERS_BY_KIND = Object.fromEntries(
  Object.entries(GLOBS_BY_KIND).map(([kind, globs]) => [kind, globs.map(globToRegExp)]),
)

/**
 * Project kind of a workspace project directory (`packages/x` → `package`,
 * `libs/x` → `lib`, `modules/x` → `module`). Unknown paths fall back to
 * `package`, which is the pre-M2 behaviour.
 *
 * @param {string} dir repo-relative project directory, e.g. `modules/shell`
 * @returns {'package'|'lib'|'module'}
 */
export function projectKindOf(dir) {
  const root = toPosix(String(dir ?? '')).split('/')[0]
  return KIND_BY_ROOT[root] ?? 'package'
}

/**
 * Is this project-relative path a browser-source candidate?
 *
 * @param {string} file package/project-relative path
 * @param {'package'|'lib'|'module'} [kind] project kind (default: `package`)
 */
export function isFrontendSource(file, kind = 'package') {
  const rel = toPosix(file)
  const matchers = MATCHERS_BY_KIND[kind] ?? MATCHERS_BY_KIND.package
  return matchers.some((re) => re.test(rel))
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

function hasBuildTemplate(projectAbs, relFile) {
  const target = toPosix(relFile)
  const base = path.posix.basename(target)
  for (const dir of TEMPLATE_DIRS) {
    const candidate = path.join(projectAbs, dir, base)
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
  const project = packageOf(rel)
  if (!project) return true
  return hasBuildTemplate(path.join(root, project), rel.slice(project.length + 1))
}

/**
 * Every workspace project directory that the design lint can own, in root then
 * name order: all of `packages/*` and `modules/*`, plus the browser libraries
 * listed in `LIB_PROJECTS` (`libs/ui`). Non-browser `libs/*` are not projects
 * here — their `src/**` is host code.
 *
 * @param {string} [root]
 * @returns {Array<{ name: string, kind: 'package'|'lib'|'module', dir: string, abs: string }>}
 */
export function listProjects(root = REPO_ROOT) {
  const out = []
  for (const tree of PROJECT_ROOTS) {
    const base = path.join(root, tree)
    let names
    try {
      names = fs.readdirSync(base, { withFileTypes: true })
    } catch {
      continue
    }
    for (const name of names
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()) {
      const dir = `${tree}/${name}`
      const kind = KIND_BY_ROOT[tree] ?? 'package'
      if (kind === 'lib' && !LIB_PROJECTS.includes(dir)) continue
      out.push({ name, kind, dir, abs: path.join(base, name) })
    }
  }
  return out
}

/**
 * `packages/*` directories, in name order.
 *
 * @param {string} [root]
 * @returns {Array<{ name: string, dir: string, abs: string }>}
 */
export function listPackages(root = REPO_ROOT) {
  return listProjects(root)
    .filter((project) => project.kind === 'package')
    .map(({ name, dir, abs }) => ({ name, dir, abs }))
}

function walk(projectAbs, relDir, out) {
  let entries
  try {
    entries = fs.readdirSync(relDir ? path.join(projectAbs, relDir) : projectAbs, {
      withFileTypes: true,
    })
  } catch {
    return
  }
  for (const entry of entries) {
    const rel = relDir ? path.posix.join(relDir, entry.name) : entry.name
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(projectAbs, rel, out)
      continue
    }
    if (entry.isFile()) out.push(rel)
  }
}

/**
 * Frontend files of one project, project-relative and sorted.
 *
 * @param {string} projectAbs
 * @param {'package'|'lib'|'module'} [kind]
 * @returns {string[]}
 */
export function findFrontendFiles(projectAbs, kind = 'package') {
  const files = []
  walk(projectAbs, '', files)
  return files.filter((rel) => isFrontendSource(rel, kind)).sort()
}

/**
 * Every lintable frontend file in the workspace, as `{ file, package }` entries
 * relative to the repo root, sorted by path. `package` is the project directory
 * (`packages/x`, `libs/x`, `modules/x`) — the key the baseline and allowlist use.
 *
 * @param {string} [root]
 * @returns {Array<{ file: string, package: string }>}
 */
export function discoverProjects(root = REPO_ROOT) {
  const entries = []
  for (const project of listProjects(root)) {
    if (isExcludedProject(project.name)) continue
    for (const rel of findFrontendFiles(project.abs, project.kind)) {
      const file = `${project.dir}/${rel}`
      if (isVendored(file) || isGenerated(file, root)) continue
      entries.push({ file, package: project.dir })
    }
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return entries
}

/**
 * Discovery with the reasons files were dropped — used by the CLI/report layer to
 * explain why a project contributes nothing.
 *
 * @param {string} [root]
 * @returns {{ entries: Array<{ file: string, package: string }>, skipped: Array<{ file: string, reason: string }> }}
 */
export function scanProjects(root = REPO_ROOT) {
  const entries = []
  const skipped = []
  for (const project of listProjects(root)) {
    if (isExcludedProject(project.name)) {
      skipped.push({ file: project.dir, reason: 'excluded-project' })
      continue
    }
    for (const rel of findFrontendFiles(project.abs, project.kind)) {
      const file = `${project.dir}/${rel}`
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
      entries.push({ file, package: project.dir })
    }
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { entries, skipped }
}
