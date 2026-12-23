/**
 * provider 的 DSH credential seam 方法组（从 provider.ts 的返回对象里原样拆出）。
 *
 * 为什么拆：CR1 检查指出 provider.ts（545 行）超过「单文件 ≤ 400 行」的约定。这里搬走的是
 * DSH `credentials` 服务接口那 9 个方法（resolve / describe / set / unset / readRecord /
 * describeRecord / listRecords / modifyRecord / deleteRecord）以及配套的生命周期与状态方法
 * （start / dispose / ensureReady / refresh / status / setReadOnly）。方法体与注释逐字保留。
 *
 * 原来这些方法体在 `createProvider` 的返回对象里直接闭包访问 session / policy / emitRef / emitRecord
 * 与内部助手；现在由 createSeamMethods 接收 provider-internals.ts 组好的 internals（同一批对象
 * 引用，只是改成参数传入），行为不变。方法体本身不用 `this`（原样如此）。
 */
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
  isTransientError,
} from './errors.ts'
import { maskCredential } from './mask.ts'
import {
  assertCredentialKey,
  assertRefName,
  cloneRecord,
} from './records.ts'
import { unavailable, type ProviderInternals } from './provider-internals.ts'

export function createSeamMethods(internals: ProviderInternals) {
  const { session, policy, emitRef, emitRecord } = internals
  const {
    writablePrecheck,
    readyForWrite,
    writableView,
    resolveInternal,
    readRecordInternal,
    listRecordsInternal,
    fallbackRecordForMutation,
  } = internals

  return {
    start() {
      session.start()
    },
    async dispose() {
      await session.dispose?.()
    },
    async ensureReady(opts: any) {
      return session.ensureReady(opts)
    },
    async refresh() {
      return session.refresh()
    },
    async status() {
      await policy.ready()
      return session.status()
    },
    async setReadOnly(value: any) {
      if (typeof value !== 'boolean') {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'readOnly must be a boolean' })
      }
      await policy.ready()
      await policy.setReadOnly(value)
      if (value === false) {
        try { await session.tryImportLegacy?.() } catch {}
        try { await session.tryMigrateOldRefs?.() } catch {}
      }
      return session.status()
    },

    async resolve(ref: any) {
      assertRefName(ref)
      return resolveInternal(ref)
    },

    async describe(ref: any) {
      assertRefName(ref)
      const resolved = await resolveInternal(ref)
      const writable = writableView()
      if (resolved === undefined) return { configured: false, writable }
      return {
        configured: true,
        source: resolved.source,
        writable,
        ...resolved.source === 'file' ? { masked: maskCredential(resolved.value) } : {},
      }
    },

    async set(ref: any, value: any) {
      await writablePrecheck()
      assertRefName(ref)
      if (typeof value !== 'string' || value.length === 0) {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `empty value cannot be stored for ${ref}; use unset` })
      }
      await readyForWrite()
      try {
        await session.setRef(ref, value)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      try { emitRef(ref) } catch {}
    },

    async unset(ref: any) {
      await writablePrecheck()
      assertRefName(ref)
      await readyForWrite()
      let changed = false
      try {
        changed = await session.unsetRef(ref)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (changed) { try { emitRef(ref) } catch {} }
    },

    async readRecord(key: any) {
      assertCredentialKey(key)
      return readRecordInternal(key)
    },

    async describeRecord(key: any) {
      assertCredentialKey(key)
      const record = await readRecordInternal(key)
      const writable = writableView()
      if (record === undefined) return { configured: false, writable }
      return { configured: true, kind: record.kind, writable }
    },

    async listRecords() {
      return listRecordsInternal()
    },

    async modifyRecord(key: any, mutate: any) {
      await writablePrecheck()
      assertCredentialKey(key)
      if (typeof mutate !== 'function') {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'record mutation must be a function' })
      }
      try {
        await session.ensureReady()
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (!isTransientError(err)) throw err
        const current = await fallbackRecordForMutation(key)
        if (current === undefined) throw unavailable()
        const next = await mutate(cloneRecord(current))
        if (next === undefined) return current
        throw unavailable()
      }
      let result
      try {
        result = await session.modifyRecord(key, mutate)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (result.changed) { try { emitRecord(key) } catch {} }
      return result.record
    },

    async deleteRecord(key: any) {
      await writablePrecheck()
      assertCredentialKey(key)
      await readyForWrite()
      let changed = false
      try {
        changed = await session.deleteRecord(key)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (changed) { try { emitRecord(key) } catch {} }
    },
  }
}
