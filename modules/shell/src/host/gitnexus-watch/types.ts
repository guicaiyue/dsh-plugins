/** GitNexus 监视页的宿主侧对外类型（浏览器半边与测试都按它对齐）。 */

export type WatchStatus = 'stopped' | 'starting' | 'watching' | 'error'

export interface RepositorySnapshot {
  readonly name: string
  /** GitNexus 注册表里的仓库根 canonical 绝对路径。 */
  readonly path: string
  /** 用户 opt-in 的持久化开关（关掉 = 不启动、不恢复）。 */
  readonly enabled: boolean
  readonly status: WatchStatus
  readonly detail?: string
  /** 状态最后一次变化的时间（ISO 8601）；从未变化时省略。 */
  readonly updatedAt?: string
}

export interface WatchSnapshot {
  readonly repositories: readonly RepositorySnapshot[]
  /** 注册表/状态文件不可读或不可信时的说明；正常时省略。 */
  readonly warning?: string
}

export interface LoggerLike {
  warn?(message: string): void
}
