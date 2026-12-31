/** GitNexus 监视路由的受控错误：HTTP 层按 `status` / `code` / `message` 折成 fetch 响应。 */
export class GitNexusWatchError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'GitNexusWatchError'
    this.status = status
    this.code = code
  }
}

/** 把任意抛出物转成可读消息（不依赖 Error 的 instanceof 跨 realm 行为）。 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
