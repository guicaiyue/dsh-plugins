/**
 * 凭证库页面的数据类型（旧包 `client/client.js` 里内联在组件中的字符串/对象字面量收拢到这里）。
 *
 * 字段都是「页面真正读到的形状」——服务端可能多给（例如 `counts.credentials`、
 * `credentialFormatVersion`），这里只声明页面用到的那些；缺字段一律按缺失处理（旧页面就是
 * 用 `typeof x === 'string'` / `=== true` 这样防御式读的，行为不变）。
 */
import type { Translate } from './translate.ts'

/** `GET /state` 的返回（页面读到的子集）。 */
export interface VaultState {
  readonly state?: string
  /** CR2：当前生效的后端（`local` / `vaultwarden`）；旧 fixture 没有这个字段时按「不是 local」处理。 */
  readonly backend?: string | null
  readonly configured?: boolean
  readonly serverUrl?: string
  readonly account?: string
  readonly writable?: boolean
  readonly readOnly?: boolean
  readonly lastSyncAt?: string | null
  readonly lastError?: { readonly code?: string; readonly message?: string } | null
  readonly counts?: { readonly refs?: number; readonly records?: number; readonly credentials?: number }
  readonly legacy?: { readonly available?: boolean; readonly imported?: boolean; readonly importedAt?: string | null }
}

/** 凭证列表项（列表永不携带 value）。 */
export interface CredentialItem {
  readonly key: string
  readonly description?: string
  readonly hasValue?: boolean
  readonly updatedAt?: string
}

/** 私有状态列表项（元数据，不含 payload）。 */
export interface RecordItem {
  readonly key: string
  readonly kind?: string
  readonly updatedAt?: string
}

/** 私有状态详情（只有非秘密摘要）。 */
export interface RecordDetail {
  readonly key?: string
  readonly kind?: string
  readonly updatedAt?: string
  readonly summary?: {
    readonly hasKey?: boolean
    readonly hasEnv?: boolean
    readonly envNames?: readonly unknown[]
  }
}

/** 页面顶部的一次性提示（成功或错误）。 */
export interface Notice {
  readonly kind: 'ok' | 'error'
  readonly textKey?: string
  readonly code?: string
}

/** 对话框里的错误：`client` 是本地校验失败（带文案键），`api` 是服务端错误码。 */
export interface DialogError {
  readonly kind: 'client' | 'api'
  readonly textKey?: string
  readonly code?: string
}

/** 对话框状态（旧页面用一个 `dialog` 对象 + `type` 字段；这里收成判别联合）。 */
export interface DialogBase {
  readonly error?: DialogError | null
  readonly busy?: boolean
  readonly dirty?: boolean
  readonly confirmDiscard?: boolean
  readonly revealed?: string | undefined
}

export interface CreateDialog extends DialogBase {
  readonly type: 'create'
  readonly key: string
  readonly value: string
  readonly description: string
}

export interface EditDialog extends DialogBase {
  readonly type: 'edit'
  readonly key: string
  readonly value: string
  readonly description: string
}

export interface ViewDialog extends DialogBase {
  readonly type: 'view'
  readonly key: string
  readonly description: string
}

export interface DeleteDialog extends DialogBase {
  readonly type: 'delete'
  readonly key: string
}

export interface RecordDialog extends DialogBase {
  readonly type: 'record'
  readonly key: string
  readonly detail?: RecordDetail | null
  readonly loading?: boolean
}

export interface SettingsDialog extends DialogBase {
  readonly type: 'settings'
}

export type DialogState =
  | CreateDialog
  | EditDialog
  | ViewDialog
  | DeleteDialog
  | RecordDialog
  | SettingsDialog

/** `patchDialog` 的补丁（只列对话框可能被改的字段）。 */
export interface DialogPatch {
  key?: string
  value?: string
  description?: string
  revealed?: string | undefined
  error?: DialogError | null
  busy?: boolean
  dirty?: boolean
  confirmDiscard?: boolean
  detail?: RecordDetail | null
  loading?: boolean
}

/** 行内操作的忙碌标记（`busy !== null` 时行内链接禁用）。 */
export interface BusyState {
  readonly type: 'reveal' | 'copy' | 'copy-dialog'
  readonly key: string
}

/** 两个标签页的 id。 */
export type TabId = 'credentials' | 'private'

/** `credentialBytes` 等常量（与 Host 的 `records.ts` 一致）。 */
export const KEY_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/
export const MAX_KEY = 128
export const MAX_VALUE_BYTES = 64 * 1024
export const MAX_DESCRIPTION = 500

/** 标签键盘事件的结构类型（React 合成事件与测试里的假事件都满足）。 */
export interface TabKeyEvent {
  readonly key: string
  readonly shiftKey?: boolean
  preventDefault?: () => void
  stopPropagation?: () => void
}

/** 组件公共 props：每个子组件都拿译者与控制器（避免十几个 prop 逐个透传）。 */
export interface TranslateProps {
  readonly t: Translate
}
