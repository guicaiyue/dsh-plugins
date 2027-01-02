import type { WorkspaceAtlas } from '../shared/protocol.js'
import { allDiagrams } from '../shared/types.js'
import { serviceOf, type HostContext, type WorkspaceRegistryLike } from './context.js'
import { BadRequest } from './http.js'
import type { ProjectStore } from './store.js'

/** 会话归属由 DSH 决定。只比对登记的完整路径，不从 cwd、Git 或目录层级推测项目。 */
export async function workspaceProjects(ctx: HostContext, store: ProjectStore, params: URLSearchParams): Promise<WorkspaceAtlas[]> {
  const sessionId = params.get('sessionId')
  if (!sessionId?.trim()) throw new BadRequest('请提供会话 sessionId')
  const registry = serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry')
  const workspace = registry?.list().find(w => w.sessionIds?.includes(sessionId))
  if (!workspace?.defaultEnvironmentId || !registry?.environments) return []
  const directory = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  if (!directory) return []

  return (await store.list()).filter(p => p.repoPath === directory).map(project => {
    const diagrams = allDiagrams(project).filter(d => d.status === 'ready' && d.htmlPath)
    const referenced = new Set(diagrams.flatMap(d => d.conceptIds))
    return {
      id: project.id, name: project.name, repoPath: project.repoPath, diagrams,
      concepts: project.concepts.filter(c => referenced.has(c.id)),
    }
  })
}
