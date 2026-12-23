/**
 * provider 的内部助手（从 provider.ts 的 `createProvider` 里原样拆出，见 provider.ts 的组装与返回）。
 *
 * 为什么拆：CR1 检查指出 provider.ts（545 行）超过「单文件 ≤ 400 行」的约定。按职责拆成四份：
 *   - provider-internals.ts（本文件）：原来 `createProvider` 里那批闭包助手 —— warn / readLegacySafely /
 *     writablePrecheck / readyForWrite / writableView / credentialMetadata / emitRefIfValid /
 *     recordSummary / pageEnsureReady / ensureReadyForRead / resolveInternal / readRecordInternal /
 *     listRecordsInternal / fallbackRecordForMutation，以及模块级的 legacyReadable / unavailable；
 *   - provider-seam.ts：DSH credential seam 的方法（start / dispose / ensureReady / refresh / status /
 *     setReadOnly / resolve / describe / set / unset / readRecord / describeRecord / listRecords /
 *     modifyRecord / deleteRecord）；
 *   - provider-page.ts：页面 API 的方法（listCredentials / revealCredential / createCredential /
 *     updateCredential / deleteCredential / listPrivateRecords / getPrivateRecord）；
 *   - provider.ts：只留 createProvider 的 options 解析、config/policy/legacy/session 组装与返回值拼装。
 *
 * 函数体与注释逐字保留。原来这些助手靠闭包拿 config / session / policy / legacy / env / logger / emitRef /
 * emitRecord；现在改成一个 deps 对象解构（值完全相同：`session` 在 createProvider 里建好后不再重新赋值，
 * 所以按引用传入与闭包读取等价），行为不变。
 */
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
  isTransientError,
} from './errors.ts'
import { resolveEnvFallback } from './fallbacks.ts'
import { cloneRecord, isCredentialRefName } from './records.ts'

/** createProvider 手里的运行期依赖（session/policy/legacy 等对象引用）。 */
export interface ProviderContext {
  readonly config: any
  readonly session: any
  readonly policy: any
  readonly legacy: any
  readonly env: any
  readonly logger: any
  readonly emitRef: any
  readonly emitRecord: any
}

/** 内部助手 + 依赖：seam 与页面 API 两份方法组都从它取闭包。 */
export interface ProviderInternals extends ProviderContext {
  warn(message: any): void
  readLegacySafely(): Promise<any>
  writablePrecheck(): Promise<void>
  readyForWrite(): Promise<void>
  writableView(): boolean
  credentialMetadata(entry: any): any
  emitRefIfValid(key: any): void
  recordSummary(record: any): any
  pageEnsureReady(): Promise<void>
  ensureReadyForRead(): Promise<boolean>
  resolveInternal(ref: any): Promise<any>
  readRecordInternal(key: any): Promise<any>
  listRecordsInternal(): Promise<any>
  fallbackRecordForMutation(key: any): Promise<any>
}

function legacyReadable(policyState: any, transientFailure: any) {
  if (policyState.legacyImported === true) return false
  if (policyState.readOnly === true) return true
  return transientFailure === true
}

function unavailable() {
  return new VaultwardenError(ERROR_CODES.UNAVAILABLE)
}

export { legacyReadable, unavailable }

export function createProviderInternals(deps: ProviderContext): ProviderInternals {
  const { config, session, policy, legacy, env, logger, emitRef } = deps

  function warn(message: any) {
    try { logger?.warn?.(`credentials-vaultwarden: ${message}`) } catch {}
  }

  async function readLegacySafely() {
    try {
      const document = await legacy.read()
      return document.exists ? document : undefined
    } catch (error: any) {
      warn(`legacy fallback skipped: ${asVaultwardenError(error).code}`)
      return undefined
    }
  }

  async function writablePrecheck() {
    await policy.ready()
    if (policy.getState().readOnly === true) throw new VaultwardenError(ERROR_CODES.READ_ONLY)
  }

  async function readyForWrite() {
    try {
      await session.ensureReady()
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (isTransientError(err) || err.code === ERROR_CODES.UNAVAILABLE) throw unavailable()
      throw err
    }
  }

  function writableView() {
    return session.state === 'ready' && policy.getState().readOnly !== true
  }

  function credentialMetadata(entry: any) {
    const metadata: any = {
      key: entry.key,
      description: typeof entry.description === 'string' ? entry.description : '',
      hasValue: typeof entry.value === 'string' && entry.value.length > 0,
    }
    if (typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0) {
      metadata.updatedAt = entry.revisionDate
    }
    return metadata
  }

  function emitRefIfValid(key: any) {
    if (!isCredentialRefName(key)) return
    try { emitRef(key) } catch {}
  }

  function recordSummary(record: any) {
    if (record.kind === 'api-key') {
      const envNames = record.env !== undefined && record.env !== null
        ? Object.keys(record.env).sort()
        : []
      return {
        hasKey: typeof record.key === 'string' && record.key.length > 0,
        hasEnv: envNames.length > 0,
        envNames,
      }
    }
    return { hasKey: false, hasEnv: false, envNames: [] }
  }

  async function pageEnsureReady() {
    try {
      await session.ensureReady()
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (isTransientError(err) || err.code === ERROR_CODES.UNAVAILABLE) throw unavailable()
      throw err
    }
  }

  async function ensureReadyForRead() {
    try {
      await session.ensureReady()
      return false
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (!isTransientError(err) && err.code !== ERROR_CODES.UNAVAILABLE) throw err
      return true
    }
  }

  async function resolveInternal(ref: any) {
    if (!config.configured) {
      const envHit = resolveEnvFallback(env, ref)
      return envHit === undefined ? undefined : { value: envHit.value, source: envHit.source }
    }
    let transient = false
    try {
      await session.ensureReady()
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (!isTransientError(err)) throw err
      transient = true
    }
    const stored = session.getRef(ref)
    if (stored !== undefined) return { value: stored, source: 'file' }
    if (legacyReadable(policy.getState(), transient)) {
      const document = await readLegacySafely()
      const value = document?.refs.get(ref)
      if (typeof value === 'string' && value.length > 0) return { value, source: 'file' }
    }
    const envHit = resolveEnvFallback(env, ref)
    if (envHit !== undefined) return { value: envHit.value, source: envHit.source }
    return undefined
  }

  async function readRecordInternal(key: any) {
    if (!config.configured) return undefined
    let transient = false
    try {
      await session.ensureReady()
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (!isTransientError(err)) throw err
      transient = true
    }
    const stored = session.getRecord(key)
    if (stored !== undefined) return stored
    if (legacyReadable(policy.getState(), transient)) {
      const document = await readLegacySafely()
      const record = document?.records.get(key)
      if (record !== undefined) return cloneRecord(record)
    }
    return undefined
  }

  async function listRecordsInternal() {
    if (!config.configured) return []
    let transient = false
    try {
      await session.ensureReady()
    } catch (error: any) {
      const err = asVaultwardenError(error)
      if (!isTransientError(err)) throw err
      transient = true
    }
    const seen = new Map()
    for (const entry of session.listRecordEntries()) seen.set(entry.key, entry.kind)
    if (legacyReadable(policy.getState(), transient)) {
      const document = await readLegacySafely()
      if (document !== undefined) {
        for (const [key, record] of document.records) {
          if (!seen.has(key)) seen.set(key, record.kind)
        }
      }
    }
    return [...seen.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, kind]) => ({ key, kind }))
  }

  async function fallbackRecordForMutation(key: any) {
    const snapshot = session.getRecord(key)
    if (snapshot !== undefined) return snapshot
    const policyState = policy.getState()
    if (legacyReadable(policyState, true)) {
      const document = await readLegacySafely()
      const record = document?.records.get(key)
      if (record !== undefined) return cloneRecord(record)
    }
    return undefined
  }

  return {
    ...deps,
    warn,
    readLegacySafely,
    writablePrecheck,
    readyForWrite,
    writableView,
    credentialMetadata,
    emitRefIfValid,
    recordSummary,
    pageEnsureReady,
    ensureReadyForRead,
    resolveInternal,
    readRecordInternal,
    listRecordsInternal,
    fallbackRecordForMutation,
  }
}
