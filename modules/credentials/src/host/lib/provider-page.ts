/**
 * provider 的页面 API 方法组（从 provider.ts 的返回对象里原样拆出）。
 *
 * 为什么拆：CR1 检查指出 provider.ts（545 行）超过「单文件 ≤ 400 行」的约定。这里搬走的是
 * `provider.ts` 里 `// ---- page APIs` 那一段的 7 个页面方法（listCredentials / revealCredential /
 * createCredential / updateCredential / deleteCredential / listPrivateRecords / getPrivateRecord）——
 * 也就是 `page-api.ts`、`lib/http.ts` 的 8 条路由背后真正干活的那层。方法体与注释逐字保留。
 *
 * 原来这些方法体在 `createProvider` 的返回对象里直接闭包访问 config / session / policy 与内部助手；
 * 现在由 createPageMethods 接收 provider-internals.ts 组好的 internals（同一批对象引用，只是改成参数
 * 传入），行为不变。方法体本身不用 `this`（原样如此）。
 */
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
  isTransientError,
} from './errors.ts'
import {
  assertCredentialValue,
  assertCredentialKey,
  assertCredentialName,
  normalizeCredentialDescription,
} from './records.ts'
import { legacyReadable, unavailable, type ProviderInternals } from './provider-internals.ts'

export function createPageMethods(internals: ProviderInternals) {
  const { config, session, policy } = internals
  const {
    writablePrecheck,
    ensureReadyForRead,
    readLegacySafely,
    credentialMetadata,
    recordSummary,
    emitRefIfValid,
  } = internals

  return {
    // ------------------------------------------------------------------ page APIs

    async listCredentials() {
      if (!config.configured) return []
      await ensureReadyForRead()
      const rows = new Map()
      for (const entry of session.listCredentialEntries()) {
        rows.set(entry.key, entry)
      }
      // Before the one-time migration completes (read-only or offline), old
      // Login refs are still live DSH credentials; show them as read-only
      // entries unless a new-format credential with the same key exists.
      for (const entry of session.listLegacyRefEntries()) {
        if (!rows.has(entry.key)) rows.set(entry.key, entry)
      }
      return [...rows.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(entry => {
        const row: any = {
          key: entry.key,
          description: typeof entry.description === 'string' ? entry.description : '',
          hasValue: typeof entry.value === 'string' && entry.value.length > 0,
        }
        if (typeof entry.updatedAt === 'string' && entry.updatedAt.length > 0) row.updatedAt = entry.updatedAt
        return row
      })
    },

    async revealCredential(key: any) {
      assertCredentialName(key)
      if (!config.configured) throw new VaultwardenError(ERROR_CODES.UNCONFIGURED)
      await ensureReadyForRead()
      let entry = session.getCredentialEntry(key)
      if (entry === undefined) {
        const legacy = session.getRef(key)
        if (legacy !== undefined) entry = { key, value: legacy }
      }
      if (entry === undefined) {
        throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'credential not found' })
      }
      return { key: entry.key, value: entry.value }
    },

    async createCredential(input: any = {}) {
      await writablePrecheck()
      const { key, value } = input
      assertCredentialName(key)
      assertCredentialValue(value)
      const description = input.description === undefined ? '' : input.description
      if (typeof description !== 'string') {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'credential description must be a string' })
      }
      normalizeCredentialDescription(description)
      let entry
      try {
        entry = await session.createCredential({ key, value, description })
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      emitRefIfValid(key)
      return credentialMetadata(entry)
    },

    async updateCredential(input: any = {}) {
      await writablePrecheck()
      const { key } = input
      assertCredentialName(key)
      const patch: any = {}
      if (input.value !== undefined) {
        assertCredentialValue(input.value)
        patch.value = input.value
      }
      if (input.description !== undefined) {
        if (typeof input.description !== 'string') {
          throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'credential description must be a string' })
        }
        normalizeCredentialDescription(input.description)
        patch.description = input.description
      }
      let result
      try {
        result = await session.updateCredential(key, patch)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (result.changed) emitRefIfValid(key)
      return credentialMetadata(result.entry)
    },

    async deleteCredential(key: any) {
      await writablePrecheck()
      assertCredentialName(key)
      try {
        await session.deleteCredential(key)
      } catch (error: any) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      emitRefIfValid(key)
      return { deleted: true }
    },

    async listPrivateRecords() {
      if (!config.configured) return []
      const transient = await ensureReadyForRead()
      const seen = new Map()
      for (const entry of session.listRecordEntries()) {
        const row: any = { key: entry.key, kind: entry.kind }
        if (typeof entry.updatedAt === 'string' && entry.updatedAt.length > 0) row.updatedAt = entry.updatedAt
        seen.set(entry.key, row)
      }
      if (legacyReadable(policy.getState(), transient)) {
        const document = await readLegacySafely()
        if (document !== undefined) {
          for (const [key, record] of document.records) {
            if (!seen.has(key)) seen.set(key, { key, kind: record.kind })
          }
        }
      }
      return [...seen.values()].sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    },

    async getPrivateRecord(key: any) {
      assertCredentialKey(key)
      if (!config.configured) throw new VaultwardenError(ERROR_CODES.UNCONFIGURED)
      const transient = await ensureReadyForRead()
      const entry = session.getRecordEntry(key)
      if (entry !== undefined) {
        const row: any = { key: entry.key, kind: entry.kind, summary: recordSummary(entry.record) }
        if (typeof entry.updatedAt === 'string' && entry.updatedAt.length > 0) row.updatedAt = entry.updatedAt
        return row
      }
      if (legacyReadable(policy.getState(), transient)) {
        const document = await readLegacySafely()
        const record = document?.records.get(key)
        if (record !== undefined) {
          return { key, kind: record.kind, summary: recordSummary(record) }
        }
      }
      throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'private record not found' })
    },
  }
}
