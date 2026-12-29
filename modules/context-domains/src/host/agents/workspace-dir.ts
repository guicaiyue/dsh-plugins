/**
 * 工作区主目录。0.4.0-rc.1 删掉了 Workspace.status() 与 Workspace.path，
 * 目录改从 workspaceRegistry.environments.mainDirectory(defaultEnvironmentId) 取；
 * 旧宿主仍走 status()/path。按能力探测选写法，不按版本号，没审核过的宿主也照它真实的形状走。
 */
import { stat } from 'node:fs/promises'

/** 工作区注册表中本模块用到的部分：新旧宿主各提供其中一套。 */
export interface WorkspaceRegistryLike {
  get?(id: string): WorkspaceLike | undefined
  list?(): ReadonlyArray<WorkspaceLike>
  environments?: { mainDirectory?(id: string): string }
}

/** 工作区：旧宿主有 path/status()，0.4 起带 id/title/defaultEnvironmentId/sessionIds。 */
export interface WorkspaceLike {
  id?: string
  title?: string
  path?: string
  status?(): Promise<string>
  defaultEnvironmentId?: string
  sessionIds?: readonly string[]
}

/** 宿主工作区清单（宿主顺序）；注册表不可读或没有 list() 时返回 undefined。 */
export function workspaceEntries(registry: WorkspaceRegistryLike | undefined): WorkspaceLike[] | undefined {
  const list = registry?.list
  if (typeof list !== 'function') return undefined
  try {
    const rows = list.call(registry)
    return Array.isArray(rows)
      ? rows.filter((row): row is WorkspaceLike => row !== null && typeof row === 'object')
      : undefined
  } catch {
    return undefined
  }
}

/** 工作区主目录（不检查磁盘）；新宿主走 environments.mainDirectory，旧宿主退回 path。 */
export function mainDirectoryOf(
  registry: WorkspaceRegistryLike | undefined,
  workspace: WorkspaceLike | undefined,
): string | undefined {
  if (!workspace) return undefined
  const environments = registry?.environments
  const environmentId = workspace.defaultEnvironmentId
  if (environments !== undefined && typeof environments.mainDirectory === 'function' &&
      typeof environmentId === 'string' && environmentId !== '') {
    try {
      const dir = environments.mainDirectory(environmentId)
      return typeof dir === 'string' && dir !== '' ? dir : undefined
    } catch {
      return undefined
    }
  }
  return typeof workspace.path === 'string' && workspace.path !== '' ? workspace.path : undefined
}

/** 工作区目录探测结果。旧宿主只报可用性而不给路径时 path 省略。 */
export type WorkspaceDirectory =
  | { state: 'ready'; path?: string }
  | { state: 'missing' }
  | { state: 'unavailable' }

const missing: WorkspaceDirectory = { state: 'missing' }
const unavailable: WorkspaceDirectory = { state: 'unavailable' }

async function existingDirectory(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory() } catch { return false }
}

/** 工作区主目录或不可用；工作区不存在单列 missing，供调用方保留 404。 */
export async function workspaceDirectory(
  registry: WorkspaceRegistryLike | undefined,
  workspaceId: string,
): Promise<WorkspaceDirectory> {
  const get = registry?.get
  if (typeof get !== 'function') return unavailable
  const workspace = get.call(registry, workspaceId)
  if (workspace === undefined) return missing
  const environments = registry?.environments
  const environmentId = workspace.defaultEnvironmentId
  if (environments !== undefined && typeof environments.mainDirectory === 'function' &&
      typeof environmentId === 'string' && environmentId !== '') {
    let path: string
    try { path = environments.mainDirectory(environmentId) } catch { return unavailable }
    if (typeof path !== 'string' || path === '' || !await existingDirectory(path)) return unavailable
    return { state: 'ready', path }
  }
  if (typeof workspace.status === 'function') {
    const status = await Promise.resolve(workspace.status()).catch(() => undefined)
    if (status !== 'ok') return unavailable
    return typeof workspace.path === 'string' && workspace.path !== '' ? { state: 'ready', path: workspace.path } : { state: 'ready' }
  }
  if (typeof workspace.path === 'string' && workspace.path !== '' && await existingDirectory(workspace.path)) {
    return { state: 'ready', path: workspace.path }
  }
  return unavailable
}
