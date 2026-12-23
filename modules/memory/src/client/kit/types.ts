/**
 * 记忆模块浏览器侧的共享类型面（`import type` 不进产物，入口与各页面块共用）。
 */
import type { ComponentType, ReactNode } from 'react'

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

/** `GET /status` 载荷（页面只读 `local`；其它字段原样保留）。 */
export interface StatusPayload {
  readonly local?: LocalState | undefined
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
}

/** `GET /maintenance/manual` 的返回。 */
export interface MaintenanceManual {
  readonly path?: string
  readonly content?: string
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

/** 入口块发布在 `globalThis.__dshMemoryKit` 上的套件（页面块按此类型读）。 */
export interface HoronKit {
  readonly t: Translate
  readonly api: Api
  readonly Field: ComponentType<FieldProps>
  readonly TextField: ComponentType<TextFieldProps>
  readonly TextArea: ComponentType<TextAreaProps>
  readonly SelectField: ComponentType<SelectFieldProps>
  readonly LocalStatus: ComponentType<LocalStatusProps>
  readonly MaintenanceResult: ComponentType<MaintenanceResultProps>
  readonly maintenanceRun: (command: string, args: readonly string[]) => Promise<MaintenanceOutcome>
  readonly tokensOf: (value: unknown) => string[]
  readonly commandPreview: (command: string, args: readonly string[]) => string
  readonly commandSummary: (command: string, args: readonly string[]) => string
}
