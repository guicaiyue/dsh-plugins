// 坏样例（TSX）：DSH 0.4.0-rc.1 删掉的 Workspace.path / Workspace.status() 各命中一处。
declare const workspace: { path?: string; status(): Promise<string> }

export async function readRemovedWorkspace(): Promise<unknown> {
  const dir = workspace.path
  const status = await workspace.status()
  return [dir, status]
}
