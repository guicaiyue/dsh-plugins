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
  /** 清单优先用当前预设投影；缺投影时可能只知道创建时预设。 */
  readonly agentPreset?: string
  readonly presetName?: string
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

/** 一条扁平注入正文段（对应一条注入消息的一个段；连续正文按时间升序排列）。 */
export interface ObserveInjectionMessage {
  readonly time?: number
  readonly kind: string
  /** 中文名（未知 kind 回退为原始 kind）。 */
  readonly label: string
  readonly category: ObserveInjectionCategory
  /** 来源插件（已知 kind 按映射给出，或 source.plugin 字段）。 */
  readonly sourcePlugin: string
  readonly sectionName?: string
  readonly text: string
  readonly bytes: number
  readonly truncated?: boolean
}

export interface ObserveInjectionsSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  /** source.kind 非字符串或 content 形状无法识别的非 user 消息条数。 */
  readonly unrecognizedCount: number
  /** 各分类实际收到的注入消息条数（一条多段消息只计 1 条）。 */
  readonly groupMessageCounts: { readonly context: number; readonly notice: number; readonly unclassified: number }
  /** 全部注入段扁平列表（不再只留最近 20 条），按时间升序、同时间保持事件先后顺序（无时间视为最早）。 */
  readonly messages: readonly ObserveInjectionMessage[]
}

/** 用户消息来源标识：`user` = `source.kind === 'user'`；`unlabeled` = 无 source 标注（任务 prompt 常见形状）。 */
export type ObserveUserMessageSource = 'user' | 'unlabeled'

/** 一条投递给模型的用户消息（含任务提示词；不含自动注入的系统提醒）。 */
export interface ObserveUserMessageItem {
  /** 折叠事件里的先后序号（1 起）。 */
  readonly index: number
  readonly time?: number
  /** 所属轮次：`data.turn` 优先，否则按折叠事件里此前出现的 `turn/start` 条数推定；都没有时省略。 */
  readonly turn?: number
  readonly sourceKind: ObserveUserMessageSource
  /** 中文来源标签（「用户输入」/「任务输入」）。 */
  readonly label: string
  readonly text: string
  /** 原文 UTF-8 字节数（截断前）。 */
  readonly bytes: number
  readonly truncated?: boolean
}

export interface ObserveUserMessagesSection {
  readonly complete: boolean
  readonly reasons: readonly string[]
  /** role 不是 user、或 content 既不是数组也不是字符串的消息条数。 */
  readonly unrecognizedCount: number
  /** 按事件先后顺序排列的已提交用户消息。 */
  readonly items: readonly ObserveUserMessageItem[]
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

/** `GET /observe/skill` 返回值：读取失败/找不到/服务缺失也走 available:false + reason，不抛 500。 */
export interface ObserveSkillDetail {
  readonly available: boolean
  readonly reason?: string
  readonly name?: string
  readonly description?: string
  readonly whenToUse?: string
  readonly content?: string
  readonly bytes?: number
  readonly truncated?: boolean
  readonly provider?: string
  readonly source?: string
  readonly path?: string
}

export interface ObserveSessionMeta {
  readonly sessionId: string
  readonly kind: ObserveSessionKind
  readonly running: boolean
  readonly title?: string
  /** 会话头 header.agentPreset（创建时初始预设，不随后续首轮前切换更新；当前预设见 /observe/preset）。 */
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
  /** 投递给模型的用户消息与任务提示词（与 `injections` 互斥，不重复计入同一条消息）。 */
  readonly userMessages: ObserveUserMessagesSection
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

export type ObservePresetSource = 'header' | 'selection-event' | 'unrecorded'

export interface ObservePresetSelectionItem {
  readonly agentPreset: string
  readonly time?: number
  readonly seq?: number
  /** true = 在首个 turn/start 之前记录；false = 首轮开始后（如恢复/子代理补记路径）。 */
  readonly beforeFirstTurn: boolean
}

export interface ObservePresetTargetCheck {
  readonly id: string
  readonly roles: readonly ('initial' | 'current')[]
  /** 宿主当前是否注册该预设；agentPresets 清单不可读时为 null。 */
  readonly registered: boolean | null
  readonly name?: string
  readonly description?: string
  readonly isDefault?: boolean
  readonly broken?: string
  /** 自定义 Preset（hc- 或命中本模块 agents.json）在本 Profile 配置库里的核对结果。 */
  readonly custom?: {
    readonly inStore: boolean
    readonly name?: string
    readonly version?: number
    readonly presetId?: string
  }
  /** 宿主 compositionInventory 可读时附声明插件行统计。 */
  readonly composition?: {
    readonly rowCount: number
    readonly enabledCount: number
    readonly disabledCount: number
  }
}

export interface ObservePresetFinding {
  readonly tone: 'ok' | 'info' | 'warn' | 'danger'
  readonly text: string
}

/** `GET /observe/preset` 返回值：只读核对会话的初始预设、当前预设与宿主注册状态。 */
export interface ObservePresetCheckResult {
  readonly sessionId: string
  readonly running: boolean
  /** 会话头冻结的创建时预设（header.agentPreset，后续切换不改它）。 */
  readonly headerPreset?: string
  /** 最开始预设：优先会话头 headerPreset，缺失时回退首条 agent-preset/selected。 */
  readonly initialPreset?: string
  readonly initialSource: ObservePresetSource
  /** 折叠全部 agent-preset/selected 后的当前记录预设（与宿主 presetForSession 投影规则一致）。 */
  readonly currentPreset?: string
  readonly currentSource: ObservePresetSource
  /** 运行中会话实时读到的预设（presetForSession / composedPreset）。 */
  readonly livePreset?: string
  readonly liveSource?: 'presetForSession' | 'composedPreset'
  readonly started: boolean
  readonly selectable: boolean
  readonly changed: boolean
  readonly selections: readonly ObservePresetSelectionItem[]
  readonly selectionTotal: number
  readonly selectionsTruncated: boolean
  readonly globalDefaultPreset?: string
  readonly globalDefaultStatus: 'resolved' | 'not-configured' | 'unavailable'
  readonly agentPresetsAvailable: boolean
  readonly targets: readonly ObservePresetTargetCheck[]
  readonly findings: readonly ObservePresetFinding[]
  readonly complete: boolean
  readonly reasons: readonly string[]
  readonly readSource: string
  readonly observedAt: string
}
