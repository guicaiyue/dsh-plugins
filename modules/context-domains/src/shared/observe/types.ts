/**
 * 「会话观测」响应形状（宿主路由与浏览器页面共用的类型声明，import type 不进产物）。
 *
 * 数据只来自已提交的会话事件折叠（不调用 `systemPrompt.assemble`）；任何一部分读不出来
 * 都返回能读到的部分，并在对应分区带 `complete: false` 与 `reasons`。
 */

export const OBSERVE_SESSION_LIMIT = 300

/** 单条正文展示上限：256 KiB。超出截断并标 `truncated`，`bytes` 保留原文字节数。 */
export const OBSERVE_TEXT_MAX_BYTES = 256 * 1024

export type ObserveSessionKind = 'main' | 'subagent' | 'side' | 'rewind'

export interface ObserveSessionSummary {
  readonly sessionId: string
  readonly kind: ObserveSessionKind
  readonly running: boolean
  readonly title?: string
  readonly cwd?: string
  readonly agentPreset?: string
  readonly updatedAt?: number
  readonly parentSessionId?: string
  readonly origin?: string
  /** true 表示该会话缺少空白元数据、又未能在核实上限内确认是否有轮次（仍照常列出，刷新可继续核实）。 */
  readonly blankUnverified?: boolean
  /** true 表示该会话日志读取失败、无法确认是否为空白（照常列出；10 分钟内不重试，与 blankUnverified 区分）。 */
  readonly blankReadFailed?: boolean
}

export type ObserveListSource =
  | 'sessionController.list'
  | 'sessionQuery.listSessions+readTitleSnapshots'
  | 'agents.list'
  | 'none'

export interface ObserveSessionList {
  readonly sessions: readonly ObserveSessionSummary[]
  /** 过滤空白会话后、截断前的总数。 */
  readonly total: number
  readonly limit: number
  readonly truncated: boolean
  readonly source: ObserveListSource
  readonly degraded: boolean
  readonly warnings: readonly string[]
  readonly observedAt: string
}

export type ObserveSectionState = 'active' | 'empty' | 'retired' | 'incomplete'

export interface ObserveSectionItem {
  readonly name: string
  /** 推定的来源（按段落名前缀）。 */
  readonly source: string
  readonly order?: number
  /** 原文 UTF-8 字节数（截断前）。 */
  readonly bytes: number
  readonly text: string
  readonly truncated?: boolean
  readonly state: ObserveSectionState
}

export interface ObserveSystemPromptSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  readonly items: readonly ObserveSectionItem[]
  readonly activeCount: number
  readonly activeBytes: number
}

export type ObserveInjectionCategory = 'context' | 'notice' | 'unclassified'

export interface ObserveInjectionVersion {
  readonly time?: number
  readonly text: string
  readonly bytes: number
  readonly truncated?: boolean
}

export interface ObserveInjectionItem {
  readonly key: string
  readonly kind: string
  readonly sectionName?: string
  /** 中文名（未知 kind 回退为原始 kind）。 */
  readonly label: string
  readonly category: ObserveInjectionCategory
  /** 来源插件（已知 kind 按映射给出，或 source.plugin 字段）。 */
  readonly sourcePlugin: string
  readonly count: number
  readonly lastTime?: number
  readonly latest: ObserveInjectionVersion
  /** 更早的正文，最新在前，最多 19 条。 */
  readonly earlier: readonly ObserveInjectionVersion[]
}

export interface ObserveInjectionsSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  /** source.kind 非字符串或 content 形状无法识别的非 user 消息条数。 */
  readonly unrecognizedCount: number
  /** 各分组实际收到的注入消息条数（不按 section 重复计数）。 */
  readonly groupMessageCounts: { readonly context: number; readonly notice: number; readonly unclassified: number }
  readonly items: readonly ObserveInjectionItem[]
}

export interface ObserveToolItem {
  readonly name: string
  readonly description: string
  /** 参数 JSON Schema 的格式化字符串（截断后）。 */
  readonly parametersJson: string
  readonly truncated?: boolean
  readonly mcpServer?: string
  /** true 表示服务器名按工具名 `mcp__<server>__` 前缀推定（非宿主 mcpManager 反查）。 */
  readonly mcpServerInferred?: boolean
}

export interface ObserveToolsSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  readonly items: readonly ObserveToolItem[]
  /** 会话里 request/header 总数。 */
  readonly headerCount: number
  /** 最近一次请求头是第几次（1 起；没有请求头时省略）。 */
  readonly lastHeaderIndex?: number
  readonly reason?: string
  readonly time?: number
}

export interface ObserveMcpHostStatus {
  readonly status: string
  readonly toolCount?: number
}

export type ObserveMcpNameBasis = 'host' | 'tool-prefix' | 'prompt'

export interface ObserveMcpServerItem {
  readonly server: string
  /** 服务器名依据：host=mcpManager 反查；tool-prefix=按工具名前缀推定；prompt=来自 mcp: 段落名或资源服务器列表。 */
  readonly nameBasis: ObserveMcpNameBasis
  /** nameBasis === 'tool-prefix' 的兼容布尔（只有工具名前缀推定才为 true）。 */
  readonly serverInferred: boolean
  readonly toolCount: number
  readonly tools: readonly string[]
  readonly promptSection?: ObservePromptExcerpt
  /** 宿主当前连接状态与工具数（不是会话记录）；宿主不可读或服务器未在宿主配置时省略。 */
  readonly host?: ObserveMcpHostStatus
  readonly inResourceServers: boolean
}

export interface ObservePromptExcerpt {
  readonly text: string
  readonly bytes: number
  readonly truncated?: boolean
}

export interface ObserveMcpSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  readonly items: readonly ObserveMcpServerItem[]
  /** `mcp-resource-servers` 段落里列出的资源服务器名。 */
  readonly resourceServers: readonly string[]
  readonly resourceServersText?: string
  readonly resourceServersTruncated?: boolean
  readonly hostAvailable: boolean
  readonly hostReason?: string
}

export interface ObserveSkillItem {
  readonly name: string
  readonly description: string
  readonly invokedCount: number
}

export interface ObserveSkillsSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  readonly items: readonly ObserveSkillItem[]
  readonly incomplete: boolean
  readonly publishedAt?: number
  /** 被显式调用过、但不在最近一条目录条目里的技能。 */
  readonly unlistedInvocations: readonly { readonly name: string; readonly count: number }[]
}

export interface ObserveSessionMeta {
  readonly sessionId: string
  readonly kind: ObserveSessionKind
  readonly running: boolean
  readonly title?: string
  readonly preset?: string
  readonly cwd?: string
  readonly model?: { readonly provider: string; readonly model: string; readonly contextWindow?: number }
  readonly isSeeded: boolean
  readonly origin?: string
  readonly parentSessionId?: string
  readonly delegationDepth?: number
  readonly lastEventTime?: number
}

export interface ObserveSessionDetail {
  readonly session: ObserveSessionMeta
  readonly inheritedEventCount: number
  readonly eventCount: number
  readonly readSource: string
  readonly readWarnings: readonly string[]
  readonly observedAt: string
  readonly systemPrompt: ObserveSystemPromptSection
  readonly injections: ObserveInjectionsSection
  readonly tools: ObserveToolsSection
  readonly mcp: ObserveMcpSection
  readonly skills: ObserveSkillsSection
}

/** 宿主折叠纯函数的输入附加信息（来自会话头或服务读取结果，不由纯函数自己取）。 */
export interface FoldSessionInput {
  readonly sessionId: string
  readonly header?: Readonly<Record<string, unknown>>
  readonly inheritedEventCount?: number
  readonly running?: boolean
  readonly title?: string
  readonly mcpHost: {
    readonly available: boolean
    readonly servers?: readonly { readonly name: string; readonly status: string; readonly toolCount?: number }[]
    readonly reason?: string
  }
}
