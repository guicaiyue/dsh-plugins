/**
 * Entry consistency check: `modules/<id>/module.json` `pages[]` is the single
 * source of truth, and every surface that lists pages must agree with it.
 *
 * Three surfaces are compared by page key:
 *
 * 1. **root marker** — `data-harness-page="<module>:<key>"` in
 *    `modules/<module>/src/client/**` (the page root the harness mounts);
 * 2. **K13 catalog** — `PAGE_CATALOG` in
 *    `packages/dsh-harness/tests/pages/page-catalog.mjs` (key / label / order);
 * 3. **visual targets** — `targets[]` in `tools/design/visual/targets.json`
 *    (key / module / label / order).
 *
 * Missing or stale entries on any surface are reported; the check never writes.
 * `--root <dir>` points it at a fixture tree with the same layout.
 */

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { REPO_ROOT } from './discover.mjs'

const SKIP_DIRS = new Set(['node_modules', 'dist', 'lib', '.git', '.nx', 'coverage'])

function toPosix(value) {
  return String(value).split(path.sep).join('/')
}

/**
 * Normalize a module reference to the directory id: the K13 catalog records
 * `modules/memory`, while `module.json` pages and the visual targets use
 * `memory`. Both name the same module.
 */
function moduleIdOf(value) {
  const raw = String(value ?? '').trim()
  return raw.startsWith('modules/') ? raw.slice('modules/'.length) : raw
}

function walkFiles(absDir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walkFiles(path.join(absDir, entry.name), out)
    } else if (entry.isFile()) {
      out.push(path.join(absDir, entry.name))
    }
  }
  return out
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/**
 * Read every `modules/<id>/module.json` and flatten its `pages[]`.
 *
 * @param {string} root
 * @returns {{ modules: Array<{ id: string, file: string, pages: Array<{ module: string, key: string, label: string, order: number|null, component: string }> }>, errors: Array<{ surface: string, message: string, file?: string }> }}
 */
export function readModulePages(root = REPO_ROOT) {
  const modules = []
  const errors = []
  const modulesDir = path.join(root, 'modules')
  let dirs = []
  try {
    dirs = fs
      .readdirSync(modulesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return { modules, errors }
  }
  for (const id of dirs) {
    const rel = `modules/${id}/module.json`
    const file = path.join(root, rel)
    if (!fs.existsSync(file)) continue
    let parsed
    try {
      parsed = readJson(file)
    } catch (error) {
      errors.push({ surface: 'module', file: rel, message: `module.json 解析失败：${error.message}` })
      continue
    }
    const rawPages = Array.isArray(parsed?.pages) ? parsed.pages : []
    const pages = []
    for (const raw of rawPages) {
      const key = String(raw?.key ?? '').trim()
      if (!key) {
        errors.push({ surface: 'module', file: rel, message: 'pages[] 有条目缺 key' })
        continue
      }
      const order = raw?.order === undefined || raw?.order === null ? null : Number(raw.order)
      pages.push({
        module: id,
        key,
        label: String(raw?.label ?? ''),
        order: Number.isFinite(order) ? order : null,
        component: String(raw?.component ?? ''),
      })
    }
    modules.push({ id, file: rel, pages })
  }
  return { modules, errors }
}

const MARKER_RE = /data-harness-page['"]?\s*(?:=|:)\s*(['"])([^'"]+)\1/g

/**
 * `data-harness-page` markers under `modules/<id>/src/client/**`.
 *
 * @param {string} root
 * @param {string} id module directory name
 * @returns {{ markers: Map<string, { file: string, line: number }>, errors: Array<{ surface: string, message: string, file?: string }> }}
 */
export function readMarkers(root, id) {
  const markers = new Map()
  const errors = []
  const dir = path.join(root, 'modules', id, 'src', 'client')
  for (const abs of walkFiles(dir)) {
    if (!/\.(?:ts|tsx|js|jsx|mjs)$/.test(abs)) continue
    let text
    try {
      text = fs.readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    const rel = toPosix(path.relative(root, abs))
    for (const match of text.matchAll(MARKER_RE)) {
      const value = match[2]
      const colon = value.indexOf(':')
      if (colon <= 0) continue
      const module = value.slice(0, colon)
      const key = value.slice(colon + 1)
      if (module !== id || !key) continue
      if (!markers.has(key)) {
        markers.set(key, { file: rel, line: lineAt(text, match.index) })
      }
    }
  }
  return { markers, errors }
}

/**
 * `PAGE_CATALOG` from the K13 page catalog module.
 *
 * @param {string} root
 */
export async function readCatalog(root) {
  const rel = 'packages/dsh-harness/tests/pages/page-catalog.mjs'
  const file = path.join(root, rel)
  if (!fs.existsSync(file)) {
    return { exists: false, file: rel, entries: [], error: `找不到 ${rel}` }
  }
  try {
    const mtime = fs.statSync(file).mtimeMs
    const mod = await import(`${pathToFileURL(file).href}?t=${Math.trunc(mtime)}`)
    const list = Array.isArray(mod.PAGE_CATALOG) ? mod.PAGE_CATALOG : []
    const entries = list.map((entry) => ({
      key: String(entry?.key ?? ''),
      label: String(entry?.label ?? ''),
      order:
        entry?.order !== undefined
          ? Number(entry.order)
          : entry?.declaredOrder !== undefined
            ? Number(entry.declaredOrder)
            : null,
      module: entry?.module === undefined ? null : String(entry.module),
    }))
    return { exists: true, file: rel, entries, error: null }
  } catch (error) {
    return { exists: true, file: rel, entries: [], error: `page-catalog 读不了：${error.message}` }
  }
}

/**
 * `targets[]` from the visual check's targets file.
 *
 * @param {string} root
 */
export function readVisualTargets(root) {
  const rel = 'tools/design/visual/targets.json'
  const file = path.join(root, rel)
  if (!fs.existsSync(file)) {
    return { exists: false, file: rel, entries: [], keyless: 0, error: `找不到 ${rel}` }
  }
  try {
    const parsed = readJson(file)
    const list = Array.isArray(parsed?.targets)
      ? parsed.targets
      : Array.isArray(parsed)
        ? parsed
        : []
    const entries = list.map((raw) => ({
      key: raw?.key === undefined ? null : String(raw.key),
      module: raw?.module === undefined ? null : String(raw.module),
      label: raw?.label === undefined ? null : String(raw.label),
      order: raw?.order === undefined ? null : Number(raw.order),
      package: raw?.package === undefined ? null : String(raw.package),
    }))
    const keyless = entries.filter((entry) => !entry.key).length
    return { exists: true, file: rel, entries, keyless, error: null }
  } catch (error) {
    return {
      exists: true,
      file: rel,
      entries: [],
      keyless: 0,
      error: `targets.json 读不了：${error.message}`,
    }
  }
}

/**
 * Run the entry consistency check.
 *
 * @param {{ root?: string }} [options]
 */
export async function checkEntries(options = {}) {
  const root = path.resolve(options.root ?? REPO_ROOT)
  const issues = []
  const errors = []

  const { modules, errors: moduleErrors } = readModulePages(root)
  errors.push(...moduleErrors)
  const pages = modules.flatMap((mod) => mod.pages)
  const pageByKey = new Map()
  for (const page of pages) {
    if (pageByKey.has(page.key)) {
      issues.push({
        surface: 'module',
        module: page.module,
        key: page.key,
        message: `module.json 重复登记页面 key=${page.key}（${pageByKey.get(page.key).module} 与 ${page.module}）`,
      })
    } else {
      pageByKey.set(page.key, page)
    }
  }

  const catalog = await readCatalog(root)
  const targets = readVisualTargets(root)
  if (catalog.error) errors.push({ surface: 'catalog', file: catalog.file, message: catalog.error })
  if (targets.error) errors.push({ surface: 'visual', file: targets.file, message: targets.error })
  const catalogByKey = new Map()
  for (const entry of catalog.entries) {
    if (!entry.key) {
      issues.push({
        surface: 'catalog',
        file: catalog.file,
        key: '',
        message: 'PAGE_CATALOG 有条目缺 key',
      })
      continue
    }
    catalogByKey.set(entry.key, entry)
  }
  const targetByKey = new Map()
  for (const entry of targets.entries) {
    if (!entry.key) continue
    targetByKey.set(entry.key, entry)
  }
  const keylessTargets = targets.entries.filter((entry) => !entry.key)

  const markerCache = new Map()
  for (const mod of modules) {
    markerCache.set(mod.id, readMarkers(root, mod.id).markers)
  }

  const rows = []
  for (const page of pages) {
    const row = {
      module: page.module,
      key: page.key,
      label: page.label,
      order: page.order,
      component: page.component,
      marker: null,
      catalog: null,
      visual: null,
      issues: [],
    }
    const push = (issue) => {
      issues.push(issue)
      row.issues.push(issue)
    }

    // 1. root marker
    const marker = markerCache.get(page.module)?.get(page.key)
    if (marker) row.marker = marker
    else {
      push({
        surface: 'marker',
        module: page.module,
        key: page.key,
        message: `页面 ${page.module}:${page.key} 在 modules/${page.module}/src/client/** 里没有 data-harness-page="${page.module}:${page.key}" 根标记`,
      })
    }

    // 2. K13 catalog
    const cat = catalogByKey.get(page.key)
    if (cat) {
      row.catalog = cat
      if (page.label && cat.label !== page.label) {
        push({
          surface: 'catalog',
          module: page.module,
          key: page.key,
          file: catalog.file,
          message: `K13 page-catalog 的 label 与 module.json 不一致：${JSON.stringify(cat.label)} ≠ ${JSON.stringify(page.label)}`,
        })
      }
      if (cat.order === null) {
        push({
          surface: 'catalog',
          module: page.module,
          key: page.key,
          file: catalog.file,
          message: `K13 page-catalog 的 key=${page.key} 缺 order/declaredOrder`,
        })
      } else if (page.order !== null && cat.order !== page.order) {
        push({
          surface: 'catalog',
          module: page.module,
          key: page.key,
          file: catalog.file,
          message: `K13 page-catalog 的 order 与 module.json 不一致：${cat.order} ≠ ${page.order}`,
        })
      }
      if (cat.module !== null && moduleIdOf(cat.module) !== page.module) {
        push({
          surface: 'catalog',
          module: page.module,
          key: page.key,
          file: catalog.file,
          message: `K13 page-catalog 的 module 与 module.json 不一致：${cat.module} ≠ ${page.module}`,
        })
      }
    } else if (catalog.exists && !catalog.error) {
      push({
        surface: 'catalog',
        module: page.module,
        key: page.key,
        file: catalog.file,
        message: `K13 page-catalog 没登记 key=${page.key}（label「${page.label}」，order ${page.order ?? '?'}）`,
      })
    }

    // 3. visual targets
    const target = targetByKey.get(page.key)
    if (target) {
      row.visual = target
      if (target.module === null) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 key=${page.key} 缺 module 字段`,
        })
      } else if (moduleIdOf(target.module) !== page.module) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 module 与 module.json 不一致：${target.module} ≠ ${page.module}`,
        })
      }
      if (target.label === null) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 key=${page.key} 缺 label 字段`,
        })
      } else if (page.label && target.label !== page.label) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 label 与 module.json 不一致：${JSON.stringify(target.label)} ≠ ${JSON.stringify(page.label)}`,
        })
      }
      if (target.order === null) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 key=${page.key} 缺 order 字段`,
        })
      } else if (page.order !== null && target.order !== page.order) {
        push({
          surface: 'visual',
          module: page.module,
          key: page.key,
          file: targets.file,
          message: `visual/targets.json 的 order 与 module.json 不一致：${target.order} ≠ ${page.order}`,
        })
      }
    } else if (targets.exists && !targets.error) {
      const sameLabel = keylessTargets.filter(
        (entry) => entry.label && entry.label === page.label,
      )
      push({
        surface: 'visual',
        module: page.module,
        key: page.key,
        file: targets.file,
        message: `visual/targets.json 没有登记 key=${page.key} 的视觉目标${
          sameLabel.length
            ? `（有 ${sameLabel.length} 个同 label 条目缺 key 字段，无法按 key 匹配）`
            : targets.keyless
              ? `（targets.json 另有 ${targets.keyless} 个条目缺 key 字段）`
              : ''
        }`,
      })
    }

    rows.push(row)
  }

  // Stale entries on the derived surfaces.
  for (const entry of catalog.entries) {
    if (!entry.key || pageByKey.has(entry.key)) continue
    issues.push({
      surface: 'catalog',
      file: catalog.file,
      key: entry.key,
      message: `K13 page-catalog 多了 key=${entry.key}（module.json 没有这个页面）`,
    })
  }
  for (const entry of targets.entries) {
    if (!entry.key || pageByKey.has(entry.key)) continue
    issues.push({
      surface: 'visual',
      file: targets.file,
      key: entry.key,
      message: `visual/targets.json 多了 key=${entry.key}（module.json 没有这个页面）`,
    })
  }
  for (const mod of modules) {
    for (const key of markerCache.get(mod.id)?.keys() ?? []) {
      if (pageByKey.has(key)) continue
      const marker = markerCache.get(mod.id).get(key)
      issues.push({
        surface: 'marker',
        module: mod.id,
        key,
        file: marker.file,
        line: marker.line,
        message: `根标记 ${mod.id}:${key} 没有对应的 module.json 页面`,
      })
    }
  }

  return {
    root: toPosix(root),
    ok: issues.length === 0 && errors.length === 0,
    total: pages.length,
    modules: modules.map((mod) => ({
      id: mod.id,
      file: mod.file,
      pages: mod.pages.map((page) => page.key),
    })),
    surfaces: {
      markers: rows.filter((row) => row.marker).length,
      catalog: rows.filter((row) => row.catalog).length,
      visual: rows.filter((row) => row.visual).length,
      catalogExists: catalog.exists,
      targetsExists: targets.exists,
      keylessTargets: targets.keyless,
    },
    pages: rows,
    issues,
    errors,
  }
}

/**
 * Human-readable rendering of one `checkEntries` result.
 *
 * @param {Awaited<ReturnType<typeof checkEntries>>} result
 */
export function formatEntries(result) {
  const lines = []
  lines.push(
    `入口一致性：${result.total} 个页面（根标记 ${result.surfaces.markers}/${result.total}，K13 目录 ${result.surfaces.catalog}/${result.total}，视觉目标 ${result.surfaces.visual}/${result.total}）`,
  )
  if (result.errors.length) {
    lines.push('✖ 读取失败：')
    for (const error of result.errors) {
      lines.push(`  ${error.file ? `${error.file}: ` : ''}${error.message}`)
    }
  }
  if (result.issues.length) {
    lines.push(`✖ 待清项 ${result.issues.length} 条：`)
    for (const issue of result.issues) {
      const where = issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''} ` : ''
      lines.push(`  [${issue.surface}] ${where}${issue.message}`)
    }
  }
  if (result.ok) lines.push('✔ 所有入口表面一致')
  else lines.push('✖ 入口一致性检查未通过（补 module.json / 根标记 / page-catalog / visual targets 后重跑）')
  return lines.join('\n')
}
