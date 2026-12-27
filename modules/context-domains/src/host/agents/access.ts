import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { readRequestHeader, type NodeRequestLike } from '@dsh-harness/kernel'
import { serviceOf, type HostCtx } from '../types.ts'
import { AgentError } from './errors.ts'

interface WorkspaceRegistry {
  get(id: string): { status(): Promise<string> } | undefined
}

export type AgentDirectory = { cwd: string } | { workspaceId: string }

export function isAgentOwner(peer: unknown): boolean {
  if (typeof peer !== 'object' || peer === null) return false
  const principal = (peer as { principal?: unknown }).principal
  return typeof principal === 'object' && principal !== null && (principal as { kind?: unknown }).kind === 'owner'
}

export function isAgentSameOrigin(req: NodeRequestLike): boolean {
  const site = readRequestHeader(req, 'sec-fetch-site')
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  const origin = readRequestHeader(req, 'origin')
  if (origin === undefined) return true
  const host = readRequestHeader(req, 'host')
  if (host === undefined || !/^[a-z0-9.:[\]-]+$/i.test(host)) return false
  try {
    const url = new URL(origin)
    if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false
    const { socket } = req as NodeRequestLike & { socket?: { encrypted?: boolean } }
    const protocol = socket?.encrypted === true ? 'https:' : 'http:'
    if (site !== 'same-origin' && protocol !== url.protocol) return false
    return new URL(`${url.protocol}//${host}`).origin === origin
  } catch {
    return false
  }
}

export async function resolveAgentDirectory(
  ctx: HostCtx,
  input: { cwd?: unknown; workspaceId?: unknown },
): Promise<AgentDirectory> {
  const { cwd, workspaceId } = input
  if ((cwd === undefined) === (workspaceId === undefined)) {
    throw new AgentError(400, 'bad-request', '请选择一个工作区或输入一个目录。')
  }
  if (workspaceId !== undefined) {
    if (typeof workspaceId !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(workspaceId)) {
      throw new AgentError(400, 'bad-request', '工作区标识无效。')
    }
    const registry = serviceOf<WorkspaceRegistry>(ctx, 'workspaceRegistry')
    if (typeof registry?.get !== 'function') {
      throw new AgentError(503, 'host-unavailable', '宿主工作区服务暂不可用。')
    }
    const workspace = registry.get(workspaceId)
    if (workspace === undefined) throw new AgentError(404, 'not-found', '找不到所选工作区。')
    if (typeof workspace.status !== 'function' || await workspace.status().catch(() => undefined) !== 'ok') {
      throw new AgentError(422, 'directory-unavailable', '所选工作区目录不可用。')
    }
    return { workspaceId }
  }
  if (typeof cwd !== 'string' || cwd.length > 4096 || cwd.includes('\0') || !isAbsolute(cwd)) {
    throw new AgentError(400, 'bad-request', '请输入绝对目录路径。')
  }
  try {
    const canonical = await realpath(cwd)
    if ((await stat(canonical)).isDirectory()) return { cwd: canonical }
  } catch {
    // Return the same diagnostic for inaccessible and missing directories.
  }
  throw new AgentError(422, 'directory-unavailable', '所选目录不存在或不可访问。')
}
