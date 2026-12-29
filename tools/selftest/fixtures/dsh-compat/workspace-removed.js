// 坏样例（JS）：DSH 0.4.0-rc.1 删掉的 Workspace.path / Workspace.status() 各命中一处。
export async function readRemovedWorkspace(workspace) {
  const dir = workspace.path
  const status = await workspace.status()
  return [dir, status]
}
