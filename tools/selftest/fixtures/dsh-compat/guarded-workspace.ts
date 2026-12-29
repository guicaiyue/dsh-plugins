// 守卫样例：先能力探测再访问 Workspace.path / Workspace.status()。原始规则会同时报
// guard（info）与访问/调用（error），由 tools/check-dsh-compat.mjs 按文件 + 守卫种类放行。
declare const workspace: {
  path?: string
  status?: () => Promise<string>
  defaultEnvironmentId?: string
}
declare const environments: { mainDirectory?: (id: string) => string } | undefined

export async function guardedWorkspace(): Promise<unknown> {
  if (typeof workspace.status === 'function') return workspace.status()
  if (typeof workspace.path === 'string') return workspace.path
  if (environments !== undefined && typeof environments.mainDirectory === 'function' &&
      typeof workspace.defaultEnvironmentId === 'string') {
    return environments.mainDirectory(workspace.defaultEnvironmentId)
  }
  return undefined
}
