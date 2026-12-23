// 仓库现状读取：模块清单、路径、以及「新模块/新页面会不会撞车」的检查。
//
// 只读：这些函数不写盘。写盘一律走 Nx 的 tree（见 add-module / add-page），
// 这样 `--dry-run` 才真的不落盘。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const MODULES_DIR = 'modules'
export const HARNESS_DIR = 'packages/dsh-harness'
export const WORKSPACE_FILE = 'pnpm-workspace.yaml'

/** 模块目录的仓库相对路径（正斜杠）。 */
export function moduleDirRel(id) {
  return `${MODULES_DIR}/${id}`
}

/** 已存在的模块目录名（有 module.json 的目录才认）。 */
export function listModuleIds(root = ROOT) {
  const modulesRoot = path.join(root, MODULES_DIR)
  if (!fs.existsSync(modulesRoot)) return []
  return fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => fs.existsSync(path.join(modulesRoot, entry.name, 'module.json')))
    .map((entry) => entry.name)
    .sort()
}

/** 读一个模块的 module.json；不存在返回 null。 */
export function readModuleManifest(id, root = ROOT) {
  const file = path.join(root, MODULES_DIR, id, 'module.json')
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/** 读全部模块清单（磁盘现状；读不懂的直接抛，不猜）。 */
export function readAllManifests(root = ROOT) {
  return listModuleIds(root).map((id) => readModuleManifest(id, root))
}

/**
 * 收集全仓已经在用的名字，用来给新模块/新页面查重。
 * @returns {{ rowIds: Set<string>, subpaths: Set<string>, pageKeys: Set<string>, componentBases: Set<string>, maxOrder: number }}
 */
export function collectUsage({ root = ROOT, exceptModuleId = null } = {}) {
  const usage = {
    rowIds: new Set(),
    subpaths: new Set(),
    pageKeys: new Set(),
    componentBases: new Set(),
    maxOrder: 0,
  }
  for (const manifest of readAllManifests(root)) {
    if (manifest.id === exceptModuleId) continue
    for (const row of manifest.hostRows ?? []) {
      if (typeof row.id === 'string') usage.rowIds.add(row.id)
      if (typeof row.subpath === 'string') usage.subpaths.add(row.subpath)
    }
    for (const page of manifest.pages ?? []) {
      if (typeof page.key === 'string') usage.pageKeys.add(page.key)
      if (typeof page.component === 'string') {
        usage.componentBases.add(path.basename(page.component).replace(/\.[^.]+$/, ''))
      }
      if (typeof page.order === 'number' && page.order > usage.maxOrder) usage.maxOrder = page.order
    }
  }
  return usage
}

/** 下一个页面 order（现有最大值 + 1）。 */
export function nextPageOrder(root = ROOT, exceptModuleId = null) {
  return collectUsage({ root, exceptModuleId }).maxOrder + 1
}

/** `pnpm-workspace.yaml` 是否已经把 `modules/*` 纳进来（模块目录必须被 pnpm 认成 workspace 包，Nx 才建项目）。 */
export function hasModulesWorkspacePattern(text) {
  return /^\s*-\s*modules\/\*\s*$/m.test(text)
}
