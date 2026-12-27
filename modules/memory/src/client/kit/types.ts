/**
 * 记忆模块浏览器侧的共享类型面（`import type` 不进产物，入口与各页面块共用）。
 */
import type { ReactNode } from 'react'

/** 文案函数：`t('localReady', { python })`（旧包 `props.t` 的形状）。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string

/** `api(path, options)` 的选项（旧包请求层只用到这两个字段）。 */
export interface ApiOptions {
  readonly method?: string
  readonly body?: unknown
}

/** 请求层：失败时抛带 `message`（与可选 `status`）的 Error。 */
export type Api = <T = any>(path: string, options?: ApiOptions) => Promise<T>

/** `GET /status` 的 `local` 段（本地运行时状态机，字段与旧包一致）。 */
export interface LocalState {
  readonly available?: boolean
  readonly ready?: boolean
  readonly state?: string
  readonly error?: string
  readonly step?: number
  readonly label?: string
  readonly python?: string
  readonly dataDir?: string
}

/** 单个模型服务的外发状态（`/status` 的 `outbound.<svc>` 与兼容字段 `embedding` 同形）。 */
export interface OutboundState {
  readonly mode?: 'off' | 'remote' | string
  readonly configured?: boolean
  readonly degraded?: boolean
  readonly lastError?: string | null
  readonly suppressed?: number
}

/** 兼容 F1a 的导出名：`embedding` 状态与 `OutboundState` 同形。 */
export type EmbeddingState = OutboundState

/** `GET /status` 的 `outbound` 段（embedding / namer / jev 三个模型服务一起）。 */
export interface OutboundStatusMap {
  readonly embedding?: OutboundState | undefined
  readonly namer?: OutboundState | undefined
  readonly jev?: OutboundState | undefined
}

/** `GET /status` 载荷（页面只读 `local`；其它字段原样保留）。 */
export interface StatusPayload {
  readonly local?: LocalState | undefined
  readonly embedding?: EmbeddingState | undefined
  readonly outbound?: OutboundStatusMap | undefined
  readonly hooks?: Record<string, unknown>
  readonly [key: string]: unknown
}

/** `GET /config` 载荷。 */
export interface ConfigPayload {
  readonly config?: Record<string, string>
  readonly resolved?: Record<string, string>
  readonly editable?: boolean
  readonly defaultDataDir?: string
  readonly defaultProxy?: string
  readonly local?: LocalState | undefined
  readonly outbound?: OutboundStatusMap | undefined
  readonly [key: string]: unknown
}

/** `POST /prepare` 的返回（与 `local` 同形）。 */
export type PreparePayload = LocalState

/** `POST /maintenance/run` 的返回。 */
export interface MaintenanceOutcome {
  readonly ok?: boolean
  readonly code?: number | null
  readonly stdout?: string
  readonly stderr?: string
  readonly timedOut?: boolean
  readonly error?: string
  /** 因模型服务关闭而没执行（不 spawn、不外发）。 */
  readonly skipped?: boolean
  /** 给页面的明确提示（「Namer（起名）已关闭（默认）：未发送。…」）。 */
  readonly notice?: string
}

/** `GET /maintenance/manual` 的返回。 */
export interface MaintenanceManual {
  readonly path?: string
  readonly content?: string
}

/* ── 审核 / 解剖两页读的 `/dsh-horon/api/*` 载荷（旧 `web/api.js` 的同形）──────── */

/** 待审快照里的一条字段修改（`get_reviews` 的 `changes[]`）。 */
export interface ReviewChange {
  readonly field?: string
  readonly original_value?: unknown
  readonly current_value?: unknown
  readonly created_at?: string
}

/** 审核页的一条待审快照（`GET /dsh-horon/api/reviews`）。 */
export interface ReviewItem {
  readonly concept_id?: number
  readonly concept_name?: string
  readonly role?: string
  readonly is_creation?: boolean
  readonly is_deleted?: boolean
  readonly created_at?: string
  readonly changes?: readonly ReviewChange[]
}

/** `approve` / `rollback` 的返回（页面只读 `message`）。 */
export interface ReviewResult {
  readonly message?: string
  readonly [key: string]: unknown
}

/** `POST /dsh-horon/api/audit` 的返回（旧控制台只暴露客户端，没有 UI）。 */
export interface AuditResult {
  readonly report?: unknown
  readonly [key: string]: unknown
}

/** `GET /dsh-horon/api/sessions` 的会话条目。 */
export interface SessionItem {
  readonly session_id?: string
  readonly adapter?: string | null
  readonly last_active_at?: string
}

/** 搜索结果里的一条匹配片段（旧 `app.js` 读 `matches[0].snippet`）。 */
export interface SearchMatch {
  readonly snippet?: string
}

/** `GET /dsh-horon/api/concepts/search` 的结果条目（旧 `app.js` 读 `concept_id ?? id`）。 */
export interface SearchItem {
  readonly id?: number
  readonly concept_id?: number
  readonly name?: string
  readonly concept_name?: string
  readonly matches?: readonly SearchMatch[]
}

/** 邻居 / 相关列表里的一条（`neighborhood` 的 neighbors / incoming / suggested_next / members）。 */
export interface NeighborItem {
  readonly id?: number
  readonly concept_id?: number
  readonly name?: string
  readonly concept_name?: string
  readonly role?: string
  readonly is_active?: number | boolean
  readonly when_to_read?: string
  readonly weight?: number
}

/** 解剖详情里的一个传感器钩子（旧 `dissection-view.js` 的 `detail.sensor_hooks[]`）。 */
export interface SensorHook {
  readonly event_type?: string
  readonly tool?: string
  readonly match_pattern?: string
  readonly jev_questions?: readonly string[]
}

/** 解剖详情里的一个工具守卫（旧 `dissection-view.js` 的 `detail.tool_guards[]`）。 */
export interface ToolGuard {
  readonly tool?: string
  readonly args_pattern?: string
}

/** 解剖详情里的一条抑制关系（`inhibitions` / `inhibiting`）。 */
export interface Inhibition {
  readonly inhibitor_name?: string
  readonly inhibitor_concept_id?: number
  readonly target_name?: string
  readonly target_concept_id?: number
}

/** `neighborhood` 的 `focal`（一个概念的解剖详情）。 */
export interface FocalDetail {
  readonly id?: number
  readonly concept_id?: number
  readonly name?: string
  readonly role?: string
  readonly is_active?: number | boolean
  readonly lifespan?: string
  readonly activation_type?: string
  readonly activation_rule?: string
  readonly on_fire?: string
  readonly byte_size?: number
  readonly tags?: readonly string[]
  readonly when_to_read?: string
  readonly aliases?: readonly string[]
  readonly content?: string
  readonly members?: readonly NeighborItem[]
  readonly sensor_hooks?: readonly SensorHook[]
  readonly tool_guards?: readonly ToolGuard[]
  readonly inhibitions?: readonly Inhibition[]
  readonly inhibiting?: readonly Inhibition[]
  readonly suggested_next?: readonly NeighborItem[]
}

/** `GET /dsh-horon/api/neighborhood/{id}` 的返回。 */
export interface Neighborhood {
  readonly focal?: FocalDetail
  readonly neighbors?: readonly NeighborItem[]
  readonly incoming?: readonly NeighborItem[]
  readonly [key: string]: unknown
}

/**
 * 旧控制台 `web/api.js` 的 JSON 客户端：`/dsh-horon/_dsh` 是驾驶舱配置/维护面，
 * 这里的是旧控制台页面的 `/dsh-horon/api/*` 面（审核页与解剖页用）。
 */
export interface ConsoleApi {
  readonly sessions: () => Promise<SessionItem[]>
  readonly concept: (id: number, signal: AbortSignal) => Promise<FocalDetail>
  readonly neighborhood: (id: number | string | undefined, session?: string) => Promise<Neighborhood>
  readonly search: (q: string) => Promise<SearchItem[]>
  readonly reviews: () => Promise<ReviewItem[]>
  readonly approve: (id: number | string | undefined) => Promise<ReviewResult>
  readonly rollback: (id: number | string | undefined) => Promise<ReviewResult>
  readonly audit: () => Promise<AuditResult>
}

/* ── 共享原子组件的 props（入口块里的那一份实现）────────────────────── */

export interface FieldProps {
  readonly label?: ReactNode
  readonly hint?: ReactNode
  readonly children?: ReactNode
}

export interface TextFieldProps {
  readonly label?: string
  readonly value?: string | number | readonly string[] | null | undefined
  readonly placeholder?: string
  readonly hint?: string
  readonly onChange: (value: string) => void
}

export interface TextAreaProps {
  readonly label?: string
  readonly value?: string | undefined
  readonly rows?: number | undefined
  readonly hint?: string
  readonly onChange: (value: string) => void
}

export type SelectOption = string | { readonly value: string; readonly label: string }

export interface SelectFieldProps {
  readonly label?: string
  readonly value?: string | undefined
  readonly options: readonly SelectOption[]
  readonly hint?: string
  readonly onChange: (value: string) => void
}

export interface LocalStatusProps {
  readonly local?: LocalState | undefined
  readonly t: Translate
}

export interface MaintenanceResultProps {
  readonly result?: MaintenanceOutcome | undefined
  readonly t: Translate
}

/** 解剖页里渲染详情（`dissection/detail.tsx`）的 props。 */
export interface DissectionDetailProps {
  readonly nb: Neighborhood
  readonly t: Translate
  readonly onOpen: (id: number | string | undefined) => void
  readonly onBack: () => void
}

/**
 * 入口块发布在 `globalThis.__dshMemoryKit` 上的套件（页面块按此类型读）。
 *
 * 只放非 UI 的共享帮助（翻译、请求层、维护命令口径）——入口块 `dist/client.js` 的
 * `require` 只许 `react` / `react/jsx-runtime`（`packages/dsh-harness/test/entry.test.mjs`），
 * 所以表单/提示/卡片等 React 组件不进套件，由页面直接 import `@dsh-harness/ui-react`
 * 与页面侧共享原子（`kit/atoms.tsx` / `kit/result.tsx`）。
 */
export interface HoronKit {
  readonly t: Translate
  readonly api: Api
  readonly maintenanceRun: (command: string, args: readonly string[]) => Promise<MaintenanceOutcome>
  readonly tokensOf: (value: unknown) => string[]
  readonly commandPreview: (command: string, args: readonly string[]) => string
  readonly commandSummary: (command: string, args: readonly string[]) => string
  readonly consoleApi: ConsoleApi
}

/** 工作台共用一次运行时轮询；独立页面仍能自行读取。 */
export interface WorkspaceRuntime {
  status: StatusPayload | undefined
  update: (local: LocalState) => void
}
