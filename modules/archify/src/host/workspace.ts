/**
 * 插件工作区：一个真实目录 + 一条 DSH workspace 记录。
 *
 * 为什么要注册进 `ctx.workspaceRegistry`：每次运行都会在该工作区里起会话，
 * 注册之后这些会话在 DSH 的会话列表里归到同一个工作区，用户能找回来。
 * 取不到 registry 服务时只建目录，功能不受影响（只是会话不归组）。
 */

import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { projectDir, workspaceRoot, type ResolvedConfig } from './config.js'
import {
  serviceOf,
  type HostContext,
  type WorkspaceLike,
  type WorkspaceRegistryLike,
} from './context.js'

/** 工作区现状。 */
export interface WorkspaceInfo {
  readonly root: string
  readonly workspaceId: string | null
}

/** 确保目录存在并尽量拿到注册表里的 workspace 记录。 */
export async function ensureWorkspace(
  ctx: HostContext,
  config: ResolvedConfig,
  logger: { warn(message: string): void },
): Promise<WorkspaceInfo> {
  const root = workspaceRoot(config)
  await mkdir(root, { recursive: true })

  const registry = serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry')
  if (registry === undefined) {
    logger.warn(`工作区注册表不可用：会话不会归组，产物目录仍是 ${root}`)
    return { root, workspaceId: null }
  }

  try {
    const existing = await findRegisteredWorkspace(registry, root)
    if (existing !== undefined) return { root, workspaceId: existing.id }
    const created = await registry.create(root, 'Archify Projects')
    return { root, workspaceId: created.id }
  } catch (err) {
    logger.warn(`注册工作区失败（不致命）：${describe(err)}`)
    return { root, workspaceId: null }
  }
}

/**
 * 找已登记的、目录就是 `root` 的工作区。
 *
 * DSH 0.4 起工作区不再自带目录（`path` 已删，目录挪到它拥有的环境里），
 * 所以按能力探测依次试：`resolveByPath`（0.3.0-rc.1 就有，且内部自己走 realpath 规范化）
 * → 逐个工作区用 `environments.mainDirectory(defaultEnvironmentId)` 取目录比较 →
 * 更早宿主才用的 `w.path`。不按版本号分支，旧宿主行为不变。
 */
async function findRegisteredWorkspace(
  registry: WorkspaceRegistryLike,
  root: string,
): Promise<WorkspaceLike | undefined> {
  if (typeof registry.resolveByPath === 'function') {
    try {
      return await registry.resolveByPath(root)
    } catch {
      // 目录解析失败（路径不存在等）时继续往下试，别让一次查找失败阻断登记
    }
  }

  const target = path.resolve(root)
  const environments = registry.environments
  if (environments !== undefined && typeof environments.mainDirectory === 'function') {
    for (const workspace of registry.list()) {
      const environmentId = workspace.defaultEnvironmentId
      if (environmentId === undefined) continue
      try {
        // 单个工作区取不到主目录（环境记录缺失等）就跳过它，不影响其它工作区
        if (path.resolve(environments.mainDirectory(environmentId)) === target) return workspace
      } catch {
        continue
      }
    }
    return undefined
  }

  return registry
    .list()
    .find((workspace) => workspace.path !== undefined && path.resolve(workspace.path) === target)
}

/** 确保单个项目的工作目录存在，并返回绝对路径。 */
export async function ensureProjectWorkspace(
  config: ResolvedConfig,
  projectId: string,
): Promise<string> {
  const dir = projectDir(config, projectId)
  await mkdir(dir, { recursive: true })
  return dir
}

/** 目录存在性检查（创建项目时用于路径校验）。 */
export async function isDirectory(target: string): Promise<boolean> {
  try {
    const info = await stat(target)
    return info.isDirectory()
  } catch {
    return false
  }
}

/** 把路径限制在一个根目录内，防穿越。返回 null 表示越界。 */
export function confineToRoot(root: string, candidate: string): string | null {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(root, candidate)
  const rel = path.relative(resolvedRoot, resolved)
  if (rel.length === 0) return resolved
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return resolved
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
