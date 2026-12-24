/**
 * 宿主自检（登记进根行 `harness` 服务的 `registerSelfCheck`，诊断入口 / `harness_diagnostics` 读它）。
 *
 * 与 `self-check.ts` 的「接口面自检」（9 个抽象方法清单）不是一回事：这里查的是**运行态**——
 *   1. `row`：门面行 `harness-credentials` 是否真的 ACTIVE（loader 行状态，或 harness 注册表）；
 *   2. `backend`：行配置 / 门面当前生效的 backend 值是否合法（`local` / `vaultwarden`）；
 *   3. `backend-ready`：当前后端是否就绪；不可用时给脱敏后的短原因。
 *
 * 约束：
 * - 自检**永不抛错**：读服务 / 调门面状态各自 try/catch，失败变成一条中文可读的失败条目；
 * - 只读：不写任何文件、不改配置；
 * - detail 脱敏：绝不输出 `serverUrl` / `account` / `password` 的值，原因文本里的 URL 与
 *   `password=…` 这类片段也替换掉，并截断长度；
 * - 拿不到 loader / harness 服务时 `row` 给 `skipItem`（这次不适用），不是失败也不是「查过了」。
 */
import {
  failItem,
  okItem,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@dsh-harness/kernel'
import { BACKEND_IDS } from './backends.ts'
import { configFieldValue, type CredentialConfig } from './facade.ts'

/** 贡献者 id（与 `module.json` 的模块 id 一致）。 */
export const CREDENTIALS_SELF_CHECK_ID = 'credentials'
/** 贡献者显示名（与 `module.json` 的 `name` 一致）。 */
export const CREDENTIALS_SELF_CHECK_NAME = 'Credentials'
/** 门面行 id（`module.json` 的 `hostRows[0].id`）。 */
export const CREDENTIALS_ROW_ID = 'harness-credentials'

/** 自检要读的门面状态（`FacadeStatus` 的结构子集，测试给假对象时不用凑齐字段）。 */
export interface CredentialsSelfCheckStatus {
  readonly backend?: string | null | undefined
  readonly backendError?: string | null | undefined
  readonly unsupportedMethods?: readonly string[] | undefined
  readonly pendingBackend?: string | null | undefined
}

export interface CredentialsSelfCheckOptions {
  /** 门面行 id；默认 `harness-credentials`。 */
  readonly row?: string | undefined
  /** 行配置（volatile 字段用 `configFieldValue` 解引用）。 */
  readonly config?: CredentialConfig | null | undefined
  /** 门面自述状态（`facade.service.harnessStatus`）；没传时 `backend-ready` 记 skipped。 */
  readonly status?: (() => CredentialsSelfCheckStatus | undefined) | undefined
}

const FIBER_STATE_LABELS = ['PENDING', 'LOADING', 'ACTIVE', 'FAILED', 'DISPOSED', 'UNLOADING'] as const

function fiberStateLabel(state: unknown): string {
  if (typeof state !== 'number' || !Number.isInteger(state)) return '无 fiber'
  return FIBER_STATE_LABELS[state] ?? `state=${String(state)}`
}

/** 取一个可选服务：`ctx.get` 不存在 / 抛错都当拿不到，不向上抛。 */
function safeGet(ctx: unknown, serviceName: string): unknown {
  if (ctx === null || typeof ctx !== 'object') return undefined
  const get = (ctx as { get?: unknown }).get
  if (typeof get !== 'function') return undefined
  try {
    return (get as (name: string) => unknown).call(ctx, serviceName)
  } catch {
    return undefined
  }
}

interface LoaderEntryLike {
  readonly options?: { readonly id?: unknown; readonly name?: unknown } | undefined
  readonly disabled?: unknown
  readonly fiber?: { readonly state?: unknown } | undefined
}

function readLoaderEntries(loader: unknown): LoaderEntryLike[] | null {
  if (loader === null || loader === undefined || typeof loader !== 'object') return null
  const entries = (loader as { entries?: unknown }).entries
  if (typeof entries !== 'function') return null
  try {
    const list = (entries as () => unknown).call(loader)
    if (list === null || list === undefined || typeof (list as Iterable<unknown>)[Symbol.iterator] !== 'function') {
      return null
    }
    return Array.from(list as Iterable<unknown>).filter(
      (entry): entry is LoaderEntryLike => entry !== null && typeof entry === 'object',
    )
  } catch {
    return null
  }
}

interface RegistryRowLike {
  readonly moduleId?: unknown
  readonly name?: unknown
  readonly active?: unknown
}

function readRegistryRows(harness: unknown): RegistryRowLike[] | null {
  if (harness === null || harness === undefined || typeof harness !== 'object') return null
  const getRegistry = (harness as { getRegistry?: unknown }).getRegistry
  if (typeof getRegistry !== 'function') return null
  try {
    const registry = (getRegistry as () => unknown).call(harness) as { rows?: unknown } | null | undefined
    if (registry === null || registry === undefined || !Array.isArray(registry.rows)) return null
    return registry.rows.filter((row): row is RegistryRowLike => row !== null && typeof row === 'object')
  } catch {
    return null
  }
}

interface RowProbe {
  readonly known: boolean
  readonly active: boolean
  readonly detail: string
}

/**
 * 行是否 ACTIVE：先看 loader 的行条目（`disabled !== true && fiber.state === 2`），
 * 拿不到再退到 harness 注册表（`moduleId === 'credentials'` 且 `active`）。
 * 两者都拿不到 → `known: false`（调用方给 skipItem）。
 */
function probeRow(ctx: unknown, row: string): RowProbe {
  const entries = readLoaderEntries(safeGet(ctx, 'loader'))
  if (entries !== null) {
    const entry = entries.find(
      (candidate) => candidate.options?.id === row || candidate.options?.name === row,
    )
    if (entry !== undefined) {
      if (entry.disabled === true) {
        return { known: true, active: false, detail: `行 ${row} 已停用（disabled: true）` }
      }
      const state = entry.fiber?.state
      if (state === 2) return { known: true, active: true, detail: `行 ${row} 处于 ACTIVE` }
      return { known: true, active: false, detail: `行 ${row} 未激活（fiber.state=${fiberStateLabel(state)}）` }
    }
  }
  const rows = readRegistryRows(safeGet(ctx, 'harness'))
  if (rows !== null) {
    const entry = rows.find((candidate) => candidate.moduleId === CREDENTIALS_SELF_CHECK_ID)
    if (entry !== undefined) {
      const name = typeof entry.name === 'string' && entry.name !== '' ? entry.name : row
      if (entry.active === true) {
        return { known: true, active: true, detail: `模块 credentials 的行 ${name} 活跃` }
      }
      return { known: true, active: false, detail: `模块 credentials 的行 ${name} 未活跃` }
    }
  }
  return { known: false, active: false, detail: '' }
}

/**
 * 原因文本脱敏：折叠空白、URL 换 `<url>`、`password=…` 之类换 `<redacted>`，再截断。
 * 自检 detail 里只留「能看懂的原因」，不把配置值 / 凭据片段带出去。
 */
export function sanitizeReason(raw: unknown, maxLength = 160): string {
  const text = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : String(raw ?? '')
  const cleaned = text
    .replace(/\s+/g, ' ')
    .replace(/\b[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+/g, '<url>')
    .replace(/\b(password|token|secret|account|serverUrl|server_url)\s*[=:]\s*\S+/gi, '$1=<redacted>')
    .trim()
  if (cleaned === '') return '未记录原因'
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}…` : cleaned
}

/** backend 值里可能混进用户写的怪东西：短展示 + 去控制字符。 */
function shortValue(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  if (cleaned === '') return '<空>'
  return cleaned.length > 40 ? `${cleaned.slice(0, 40)}…` : cleaned
}

function backendAllowed(value: string): boolean {
  return (BACKEND_IDS as readonly string[]).includes(value)
}

/** 当前 backend 值：行配置优先，其次门面当前生效的后端。 */
function resolveBackend(config: CredentialConfig | null | undefined, status: CredentialsSelfCheckStatus | undefined): string {
  const configured = configFieldValue(config, 'backend').trim()
  if (configured !== '') return configured
  const active = status?.backend
  return typeof active === 'string' ? active.trim() : ''
}

interface StatusProbe {
  readonly ok: boolean
  readonly status: CredentialsSelfCheckStatus | undefined
  readonly reason: string
}

function probeStatus(options: CredentialsSelfCheckOptions): StatusProbe {
  if (typeof options.status !== 'function') return { ok: true, status: undefined, reason: '' }
  try {
    const status = options.status()
    if (status === null || typeof status !== 'object') {
      return { ok: false, status: undefined, reason: '门面返回的状态不是对象' }
    }
    return { ok: true, status, reason: '' }
  } catch (error) {
    return { ok: false, status: undefined, reason: sanitizeReason(error) }
  }
}

function checkRow(ctx: unknown, row: string): SelfCheckItem {
  try {
    const probe = probeRow(ctx, row)
    if (!probe.known) {
      return skipItem('row', `skipped：拿不到 loader 或 harness 服务，无法判断行 ${row} 是否启用`)
    }
    return probe.active ? okItem('row', probe.detail) : failItem('row', probe.detail)
  } catch (error) {
    return failItem('row', `检查行状态时出错：${sanitizeReason(error)}`)
  }
}

function checkBackendValue(backend: string): SelfCheckItem {
  if (backend === '') {
    return failItem('backend', 'backend 缺失：行配置没有 backend，门面也没有激活任何后端')
  }
  if (!backendAllowed(backend)) {
    return failItem('backend', `backend=${shortValue(backend)} 不是合法值（只接受 local / vaultwarden）`)
  }
  return okItem('backend', `backend=${backend}`)
}

function checkBackendReady(
  probe: StatusProbe,
  backend: string,
): SelfCheckItem {
  if (!probe.ok) {
    return failItem('backend-ready', `读取门面状态失败：${probe.reason}`)
  }
  const status = probe.status
  if (status === undefined) {
    return skipItem('backend-ready', 'skipped：没有拿到门面状态，无法判断后端是否就绪')
  }
  const wanted = backend === '' ? '未知' : backend
  const error = status.backendError
  if (typeof error === 'string' && error.trim() !== '') {
    const active = typeof status.backend === 'string' && status.backend !== '' ? status.backend : '无'
    return failItem('backend-ready', `${wanted} 后端不可用（当前生效 ${active}）：${sanitizeReason(error)}`)
  }
  const active = typeof status.backend === 'string' ? status.backend : null
  if (active === null || active === '') {
    return failItem('backend-ready', `${wanted} 后端不可用：门面没有可用后端，且没有记录原因`)
  }
  const missing = Array.isArray(status.unsupportedMethods)
    ? status.unsupportedMethods.filter((name) => typeof name === 'string' && name !== '')
    : []
  if (missing.length > 0) {
    return failItem('backend-ready', `后端 ${active} 缺接口方法：${missing.slice(0, 8).join(', ')}`)
  }
  return okItem('backend-ready', `后端 ${active} 就绪`)
}

/** 跑一遍三条检查（永不抛错：每条自己收容，外面再兜一层）。 */
function runCredentialsSelfCheck(
  ctx: unknown,
  row: string,
  options: CredentialsSelfCheckOptions,
): SelfCheckResult {
  try {
    const statusProbe = probeStatus(options)
    const backend = resolveBackend(options.config, statusProbe.status)
    const items: SelfCheckItem[] = [
      checkRow(ctx, row),
      checkBackendValue(backend),
      checkBackendReady(statusProbe, backend),
    ]
    return selfCheckOf(items)
  } catch (error) {
    return selfCheckOf([failItem('self-check', `凭证自检异常：${sanitizeReason(error)}`)])
  }
}

/**
 * 建凭证模块的宿主自检贡献者：`registerHarnessSelfCheck(ctx, credentialsSelfCheck(ctx, { … }))`。
 *
 * @param ctx 模块行的 ctx（真实 Cordis 或测试桩）
 * @param options 行 id / 行配置 / 门面状态读取函数
 */
export function credentialsSelfCheck(
  ctx: unknown,
  options: CredentialsSelfCheckOptions = {},
): SelfCheckContributor {
  const row = options.row ?? CREDENTIALS_ROW_ID
  return {
    id: CREDENTIALS_SELF_CHECK_ID,
    name: CREDENTIALS_SELF_CHECK_NAME,
    check: (): SelfCheckResult => runCredentialsSelfCheck(ctx, row, options),
  }
}
