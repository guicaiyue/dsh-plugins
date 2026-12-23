/**
 * 凭证模块宿主侧的公共类型与接口方法清单。
 *
 * `CREDENTIAL_METHODS` 是 DSH `credentials` 服务（`@deepseek-ai/dsh-credentials` 的抽象类
 * `CredentialProvider`）要求实现的方法面；门面按它转发，`self-check.ts` 按它自检。
 */

/** `credentials` 服务的 9 个接口方法（与 DSH 抽象类一一对应，顺序一致）。 */
export const CREDENTIAL_METHODS = [
  'resolve',
  'describe',
  'set',
  'unset',
  'readRecord',
  'describeRecord',
  'listRecords',
  'modifyRecord',
  'deleteRecord',
] as const

export type CredentialMethod = (typeof CREDENTIAL_METHODS)[number]

/** 写方法：门面把它们串行化，并在切换后端前保证排空。 */
export const CREDENTIAL_WRITE_METHODS: readonly CredentialMethod[] = ['set', 'unset', 'modifyRecord', 'deleteRecord']

/** 一个凭证引用（POSIX 环境变量名形状的字符串）。 */
export type CredentialRef = string

/** 一条存储记录的地址（`<scope>/<id>`）。 */
export type CredentialKey = string

/** `resolve()` 的结果：值 + 来源（注入层名字或 `file`）。 */
export interface ResolvedCredential {
  readonly value: string
  readonly source: string
}

/**
 * 后端要实现的调用面。
 *
 * 返回值故意收成 `any`：本地后端是 DSH 内置类（真实 `CredentialProvider`），Vaultwarden 后端是
 * 旧包 `createProvider()` 的返回对象，两者签名各自演进；门面只负责原样转发，不做二次解释。
 */
export interface CredentialBackend {
  resolve(ref: CredentialRef): any
  describe(ref: CredentialRef): any
  set(ref: CredentialRef, value: string): any
  unset(ref: CredentialRef): any
  readRecord(key: CredentialKey): any
  describeRecord(key: CredentialKey): any
  listRecords(): any
  modifyRecord(key: CredentialKey, mutate: (current: any) => any): any
  deleteRecord(key: CredentialKey): any
}

/** 一个已激活的后端：门面持有它的委托指针，切换时用它拆旧后端。 */
export interface BackendHandle {
  readonly id: string
  readonly backend: CredentialBackend
  readonly dispose?: (() => Promise<void> | void) | undefined
}

/** 只依赖 `warn`，不引入 DSH 的 logger 类型。 */
export interface LoggerLike {
  warn?(message: string): void
}

/** 门面自述状态（设置页/CR2 页面与测试读它，不参与 9 个接口方法）。 */
export interface FacadeStatus {
  readonly row: string
  readonly backend: string | null
  readonly generation: number
  readonly backendError: string | null
  readonly pendingBackend: string | null
  readonly forwarded: number
  readonly noBackend: number
  readonly unsupportedMethods: readonly string[]
}
