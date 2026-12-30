// Nx 项目地图：从各目录的 project.json / package.json 反推「文件属于哪个 Nx 项目」。
//
// 不走 `nx show project`（每次 1–2 秒、还要 daemon），因为三个命令都只需要名字/根/标签这三个字段；
// 直接读 project.json 与 nx.json 的默认约定即可，读不到时返回 null 而不是报错。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT, isInside, toPosix } from './repo.mjs'

const PROJECT_GROUPS = ['packages', 'apps', 'modules', 'libs', 'tools']

function readJson(relativePath) {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, relativePath), 'utf8'))
  } catch {
    return null
  }
}

function projectJsonPaths() {
  const paths = []
  for (const group of PROJECT_GROUPS) {
    const groupDir = path.join(ROOT, group)
    if (!existsSync(groupDir)) continue
    if (group === 'tools') {
      // tools/ 自己是一个项目（workspace-tools），tools/*/project.json 各自是项目
      if (existsSync(path.join(groupDir, 'project.json'))) paths.push('tools/project.json')
      for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        if (existsSync(path.join(groupDir, entry.name, 'project.json'))) {
          paths.push(`tools/${entry.name}/project.json`)
        }
      }
      continue
    }
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (existsSync(path.join(groupDir, entry.name, 'project.json'))) {
        paths.push(`${group}/${entry.name}/project.json`)
      }
    }
  }
  return paths
}

let cachedProjects = null

/**
 * 全部 Nx 项目，按根路径长度升序（便于「最长根匹配」）。
 * @returns {{ name: string, root: string, tags: string[], targets: string[], packageName: string | null }[]}
 */
export function loadProjects() {
  if (cachedProjects) return cachedProjects
  const projects = []
  for (const projectJsonPath of projectJsonPaths()) {
    const projectJson = readJson(projectJsonPath)
    if (!projectJson || typeof projectJson.name !== 'string') continue
    const root = toPosix(path.dirname(projectJsonPath))
    const packageJson = readJson(`${root}/package.json`)
    projects.push({
      name: projectJson.name,
      root,
      tags: Array.isArray(projectJson.tags) ? projectJson.tags : [],
      targets: Object.keys(projectJson.targets ?? {}),
      packageName: typeof packageJson?.name === 'string' ? packageJson.name : null,
    })
  }
  projects.sort((a, b) => a.root.length - b.root.length)
  cachedProjects = projects
  return projects
}

/** 仓库根相对路径 → 所属项目（最长根匹配）；不在任何项目里返回 null */
export function findProjectForPath(relativePath) {
  const target = toPosix(relativePath)
  let best = null
  for (const project of loadProjects()) {
    if (!isInside(project.root, target)) continue
    if (best === null || project.root.length > best.root.length) best = project
  }
  return best
}

export function findProjectByName(name) {
  return loadProjects().find((project) => project.name === name) ?? null
}

/** workspace 包名 → 包根（bare import 解析用） */
let cachedPackagesByNpmName = null

export function loadWorkspacePackages() {
  if (cachedPackagesByNpmName) return cachedPackagesByNpmName
  const map = new Map()
  for (const group of ['packages', 'apps', 'modules', 'libs']) {
    const groupDir = path.join(ROOT, group)
    if (!existsSync(groupDir)) continue
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const packageJson = readJson(`${group}/${entry.name}/package.json`)
      if (!packageJson || typeof packageJson.name !== 'string') continue
      map.set(packageJson.name, {
        root: `${group}/${entry.name}`,
        main: typeof packageJson.main === 'string' ? packageJson.main : null,
        exports: packageJson.exports ?? null,
      })
    }
  }
  cachedPackagesByNpmName = map
  return map
}

/**
 * 目标名是否是「测试目标」（`test` / `test:unit` 等）。
 * `verify` 常常是 `nx:noop` 聚合目标或只跑 inventory/check 的脚本，不能仅凭名字当作测试目标；
 * `typecheck` / `build` / `lint:design` / `manifest:check` 等非测试 target 显式排除，避免把没跑测试的 target 判成 0。
 */
export function isTestTargetName(target) {
  const name = String(target ?? '').replace(/^["']+|["']+$/g, '')
  return name === 'test' || name.startsWith('test:')
}

/**
 * 解析并校验 verify 基线里的「每包正整数 floors」（唯一真源，供 loadVerifyBaseline 与 recorder 共用）。
 * - 优先 `expectedPerPackage`（非空普通对象）；为空对象/未提供时回退旧版 `packages[].tests`。
 * - 非对象/数组、expectedPerPackage 非对象、floors 为空、或任一项不是正整数 → 返回 null（fail closed，
 *   调用方不能把 null 当成「首次录制」或「无需比 floor」）。
 * @returns {Record<string, number> | null}
 */
export function parseBaselineFloors(baseline) {
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return null
  const explicit = baseline.expectedPerPackage
  if (explicit !== undefined && explicit !== null) {
    if (typeof explicit !== 'object' || Array.isArray(explicit)) return null
    if (Object.keys(explicit).length > 0) {
      const entries = Object.entries(explicit)
      if (entries.some(([name, value]) => !name || !Number.isSafeInteger(value) || value <= 0)) return null
      return Object.fromEntries(entries)
    }
  }
  const list = Array.isArray(baseline.packages) ? baseline.packages : []
  if (list.length === 0) return null
  const floors = new Map()
  for (const pkg of list) {
    if (!pkg || typeof pkg !== 'object' || typeof pkg.name !== 'string' || !pkg.name) return null
    if (!Number.isSafeInteger(pkg.tests) || pkg.tests <= 0 || floors.has(pkg.name)) return null
    floors.set(pkg.name, pkg.tests)
  }
  return Object.fromEntries(floors)
}

/**
 * 读 verify 基线 JSON（默认 tools/baseline/verify-baseline.json）；缺失、坏掉或无有效 floors 时返回 null。
 * 返回 null 时 verify.mjs 的 runVerify 会记 `baseline-missing` 错误并让 agent:verify 失败退出（fail closed）。
 * @param {string} [filePath] 仓库相对路径或绝对路径（测试可传临时文件，不碰仓库真基线）
 */
export function loadVerifyBaseline(filePath = 'tools/baseline/verify-baseline.json') {
  const absFile = path.isAbsolute(filePath) ? filePath : path.join(ROOT, filePath)
  let baseline
  try {
    baseline = JSON.parse(readFileSync(absFile, 'utf8'))
  } catch {
    return null
  }
  const expected = parseBaselineFloors(baseline)
  if (!expected) return null
  return {
    file: filePath,
    recordedAt: baseline.recordedAt ?? null,
    worktree: baseline.worktree ?? null,
    expectedPerPackage: expected,
    expectedTotals: baseline.expectedBaseline ?? baseline.totals ?? null,
    recordedTotals: baseline.totals ?? null,
    packageOrder: Object.keys(expected),
  }
}
