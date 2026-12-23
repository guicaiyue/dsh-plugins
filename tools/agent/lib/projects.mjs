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

/** 读 tools/baseline/verify-baseline.json；缺失或坏掉时返回 null（调用方降级） */
export function loadVerifyBaseline() {
  const baseline = readJson('tools/baseline/verify-baseline.json')
  if (!baseline || typeof baseline !== 'object') return null
  const expectedPerPackage = baseline.expectedPerPackage ?? {}
  const fromPackages = Object.fromEntries(
    (Array.isArray(baseline.packages) ? baseline.packages : []).map((pkg) => [pkg.name, pkg.tests]),
  )
  const expected = Object.keys(expectedPerPackage).length > 0 ? expectedPerPackage : fromPackages
  return {
    file: 'tools/baseline/verify-baseline.json',
    recordedAt: baseline.recordedAt ?? null,
    worktree: baseline.worktree ?? null,
    expectedPerPackage: expected,
    expectedTotals: baseline.expectedBaseline ?? null,
    recordedTotals: baseline.totals ?? null,
    packageOrder: Object.keys(expected),
  }
}
