import { lstat, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { allDiagrams, emptyDiagramState, type DiagramState, type Project } from '../shared/types.js'
import { projectDir, workspaceRoot, type ResolvedConfig } from './config.js'
import { readConcepts } from './runner.js'

// 不穿过项目工作区内的目录软链。缺失的旧产物视为已经清理，其余错误必须上报。
async function directoryExists(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!info) return false
  if (!info.isDirectory()) throw new Error('产物目录无效')
  return true
}

/** 删除当前图的整棵子树。先清文件再提交台账，清理失败时保留入口供重试。 */
export async function purgeDiagram(config: ResolvedConfig, project: Project, target: DiagramState) {
  const ids = new Set([target.id])
  for (const parent of ids) {
    for (const child of project.custom) if (child.parentId === parent) ids.add(child.id)
  }
  const diagrams = { ...project.diagrams }
  if (target.kind !== 'custom') diagrams[target.kind] = emptyDiagramState(target.kind)
  const runs = project.runs.flatMap((run) => {
    const diagramIds = run.diagramIds.filter((id) => !ids.has(id))
    if (diagramIds.length === run.diagramIds.length) return [run]
    return diagramIds.length ? [{ ...run, diagramIds }] : []
  })
  const patch = {
    diagrams, runs, lastRun: runs.at(-1) ?? null,
    custom: project.custom.filter((d) => !ids.has(d.id)),
    enabledDiagrams: project.enabledDiagrams.filter((kind) => kind !== target.kind),
    qa: project.qa.filter((q) => !ids.has(q.diagramId)),
    updatedAt: new Date().toISOString(),
  }
  const remaining = allDiagrams({ ...project, ...patch })
  const removed = allDiagrams(project).filter((d) => ids.has(d.id))
  const used = new Set(remaining.flatMap((d) => d.conceptIds))
  const obsolete = new Set(removed.flatMap((d) => d.conceptIds))
  const root = projectDir(config, project.id)
  if (!/^[\w-]+$/.test(project.id) || path.dirname(root) !== workspaceRoot(config)) throw new Error('项目路径无效')
  if (await directoryExists(workspaceRoot(config)) && await directoryExists(root)) {
    await cleanOutputs(root, ids, removed, remaining)
    const keptRuns = new Set(runs.map((r) => r.id))
    const deletedRuns = new Set([...project.runs, project.lastRun].flatMap((r) =>
      r && r.diagramIds.some((id) => ids.has(id)) && !keptRuns.has(r.id) ? [r.id] : []))
    for (const file of await readdir(root, { withFileTypes: true })) {
      const runId = /^concepts-([\w-]+)\.json$/.exec(file.name)?.[1]
      if (!runId || !file.isFile()) continue
      const owner = /^run_\d+_\w{0,4}_for_([\w-]+)$/.exec(runId)?.[1]
      const discard = deletedRuns.has(runId) || remaining.length === 0 || (owner !== undefined && ids.has(owner))
      const set = discard ? obsolete : used
      for (const concept of await readConcepts(config, project.id, runId)) set.add(concept.id)
      if (discard) await rm(path.join(root, file.name), { force: true })
    }
  }
  const concepts = remaining.length === 0 ? [] : project.concepts.filter((c) => !obsolete.has(c.id) || used.has(c.id))
  return { ...patch, concepts }
}

async function cleanOutputs(root: string, ids: Set<string>, removed: DiagramState[], remaining: readonly DiagramState[]) {
  const output = path.join(root, '.archify')
  const paths = (list: readonly DiagramState[]) => new Set(list.flatMap((d) => [d.htmlPath, d.specPath])
    .filter((file): file is string => !!file).map((file) => path.resolve(path.dirname(root), file)))
  const deleted = paths(removed)
  const kept = paths(remaining)
  const protectedDirs = new Set([...kept].map((file) => path.dirname(file)))
  const prefixes = [...ids].map((id) => id.toLowerCase())
  if (ids.has('structure')) prefixes.push('architecture')
  if (await directoryExists(output)) {
    for (const entry of await readdir(output, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = path.join(output, entry.name)
      const name = entry.name.toLowerCase()
      // 同一图重画后 slug 可能改变；只按完整 ID 边界匹配历史版本。
      const owned = prefixes.some((id) => name === id || name.startsWith(`${id}-`)) ||
        [...deleted].some((file) => path.dirname(file) === dir)
      if (!owned || protectedDirs.has(dir)) continue
      await rm(dir, { recursive: true, force: true })
    }
  }
  // 兼容旧版平铺文件和多图共享的目录，只删明确归属的文件，不递归删共享目录。
  for (const file of deleted) {
    if (kept.has(file) || !/\.(html|json)$/i.test(file)) continue
    const dir = path.dirname(file)
    if (dir !== root && dir !== output && path.dirname(dir) !== output) continue
    if (await directoryExists(dir)) await rm(file, { force: true })
  }
}
