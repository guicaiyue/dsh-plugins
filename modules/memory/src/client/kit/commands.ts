/**
 * 维护命令的公共口径（逐字搬自旧包 `client.js` 的 `tokensOf` / `maintenanceRun` /
 * `commandPreview` / `commandSummary`）。
 *
 * 四个函数都是纯函数（除 `maintenanceRun` 打 `POST /maintenance/run`），
 * 维护页与图谱页（读取正文）共用同一份实现，所以放在入口套件里。
 */
import { api } from './api.ts'
import type { MaintenanceOutcome } from './types.ts'

/** 空白分隔的 token 表（旧包 `String(value ?? '').trim().split(/\s+/).filter(Boolean)`）。 */
export function tokensOf(value: unknown): string[] {
  return String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * 把一条维护命令渲染成可读的 `horon <command> <args...>`：含空白或 shell 元字符的参数
 * 用 JSON 引号包起来（逐字旧包实现，页面「将执行的完整命令」预览用）。
 */
export function commandPreview(command: string, args: readonly string[]): string {
  return ['horon', command, ...args]
    .map((part) => (part === '' || /[^\p{L}\p{N}_@%+=:,./-]/u.test(part) ? JSON.stringify(part) : part))
    .join(' ')
}

/** 历史条目里的命令摘要（超过 140 字截断成 137 字 + 省略号，旧包同值）。 */
export function commandSummary(command: string, args: readonly string[]): string {
  const full = commandPreview(command, args)
  return full.length > 140 ? `${full.slice(0, 137)}…` : full
}

/** 维护接口调用：`POST /dsh-horon/_dsh/maintenance/run`，body `{ command, args }`。 */
export function maintenanceRun(command: string, args: readonly string[]): Promise<MaintenanceOutcome> {
  return api<MaintenanceOutcome>('/maintenance/run', {
    method: 'POST',
    body: { command, args },
  })
}
