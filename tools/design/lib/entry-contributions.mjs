/**
 * Entry-level permanent contributions (入口级常驻贡献文件).
 *
 * Definition: files reachable from a module's static-import closure rooted at
 * `modules/<id>/src/client/install.ts`, that are **not** page components
 * (`modules/<id>/module.json` `pages[].component`). Shell's `cockpit/` /
 * `theme/` / `leftpanel/` and its `install.ts` stay entry-level as before.
 *
 * Why this exemption exists: the harness entry (`packages/dsh-harness`
 * `dist/client.js`) statically imports every module's `install.ts` closure, so
 * those files land in the **entry chunk**. The entry chunk may only `require`
 * the host's `react` / `react/jsx-runtime` (frozen constraint:
 * `packages/dsh-harness/test/entry.test.mjs` — one shared chunk for pages
 * breaks it). Entry code therefore cannot import `@dsh-harness/ui-react` page
 * components; it can only use host primitives plus the `.ds-*` kit classes
 * (which *are* the shared appearance). Raw `<button className="ds-btn">` in an
 * entry contribution is not a self-made skin, so `no-custom-component` must not
 * flag it.
 *
 * Page blocks (SkillsPage / SkillPresetManagerPage / PresetEditor / the six
 * memory pages / shell's design page) are **not** entry contributions and stay
 * under the rule.
 */

import fs from 'node:fs'
import path from 'node:path'

import { REPO_ROOT } from './discover.mjs'

const cache = new Map()

function toPosix(value) {
  return String(value).split(path.sep).join('/')
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * Static module specifiers in one file: `import …` and re-exports
 * (`export … from '…'`), both of which are entry-chunk dependencies. `import
 * type …` / `export type …` are erased at compile time and are skipped; package
 * specifiers (`react`, `@dsh-harness/ui-react`, …) are returned too, so callers
 * can inspect them, but the closure only descends into `./` / `../`.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function staticImportSpecifiers(source) {
  const specs = []
  const pattern = /(?:^|\n)[ \t]*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g
  let match
  while ((match = pattern.exec(String(source ?? ''))) !== null) specs.push(match[1])
  return specs
}

/** Resolve a relative specifier (with or without extension) to an existing file. */
function resolveRelative(fromAbs, specifier) {
  const base = path.resolve(path.dirname(fromAbs), specifier)
  const candidates = [base]
  if (!path.extname(base)) {
    for (const suffix of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']) candidates.push(base + suffix)
    for (const suffix of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']) {
      candidates.push(path.join(base, `index${suffix}`))
    }
  }
  return candidates.find(isFile) ?? null
}

/** Static-import closure of one entry file (absolute paths). */
function closureOf(entryAbs) {
  const seen = new Set()
  const queue = [entryAbs]
  while (queue.length > 0) {
    const abs = queue.shift()
    if (seen.has(abs)) continue
    seen.add(abs)
    for (const spec of staticImportSpecifiers(readText(abs))) {
      if (!spec.startsWith('.')) continue
      const next = resolveRelative(abs, spec)
      if (next !== null && !seen.has(next)) queue.push(next)
    }
  }
  return seen
}

/**
 * Every entry-level permanent contribution file, repo-relative (posix).
 *
 * Derived from the tree each call (cached per root): any `modules/<id>` with a
 * `src/client/install.ts` contributes its static-import closure, minus that
 * module's `module.json` `pages[].component` files. New modules with the same
 * layout are picked up automatically — no per-file allowlist.
 *
 * @param {string} [root]
 * @returns {Set<string>}
 */
export function entryContributionFiles(root = REPO_ROOT) {
  const key = path.resolve(String(root ?? REPO_ROOT))
  const cached = cache.get(key)
  if (cached !== undefined) return cached

  const files = new Set()
  const modulesDir = path.join(key, 'modules')
  let dirs = []
  try {
    dirs = fs
      .readdirSync(modulesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    dirs = []
  }
  for (const dir of dirs) {
    const moduleAbs = path.join(modulesDir, dir)
    const entryAbs = path.join(moduleAbs, 'src', 'client', 'install.ts')
    if (!isFile(entryAbs)) continue

    // Page components are page blocks, never entry contributions.
    const pageFiles = new Set()
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(moduleAbs, 'module.json'), 'utf8'))
      for (const page of manifest?.pages ?? []) {
        if (typeof page?.component !== 'string' || page.component === '') continue
        pageFiles.add(toPosix(path.relative(key, path.resolve(moduleAbs, page.component))))
      }
    } catch {
      // No manifest / bad JSON: keep going with the closure alone.
    }

    for (const abs of closureOf(entryAbs)) {
      const rel = toPosix(path.relative(key, abs))
      if (!rel.startsWith('modules/')) continue
      if (pageFiles.has(rel)) continue
      files.add(rel)
    }
  }
  cache.set(key, files)
  return files
}

/**
 * Is this file an entry-level permanent contribution?
 *
 * Shell's `cockpit/` `theme/` `leftpanel/` and `install.ts` are entry-level by
 * construction (mounted at boot from `src/client/install.ts`); everything else
 * is derived from the install-closure scan above.
 *
 * @param {string} file repo-relative posix path (what the rules receive)
 * @param {string} [root]
 * @returns {boolean}
 */
export function isEntryContributionFile(file, root = REPO_ROOT) {
  const rel = toPosix(String(file ?? ''))
  if (/^modules\/shell\/src\/client\/(?:cockpit|theme|leftpanel)\//.test(rel)) return true
  if (rel === 'modules/shell/src/client/install.ts') return true
  return entryContributionFiles(root).has(rel)
}
