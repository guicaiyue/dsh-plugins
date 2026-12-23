/**
 * Pure-logic DSH credential provider facade.
 *
 * Implements the CredentialProvider seam semantics over a VaultSession:
 * resolve/describe/set/unset for references, read/describe/list/modify/delete
 * for records, source:'file' for stored values, local masking rules, env
 * fallback, and the legacy read-only migration window.
 */

import {
  deviceFor,
  normalizeConfig,
  resolveLegacyPath,
  resolveStateDir,
} from './config.ts'
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
  isTransientError,
} from './errors.ts'
import { maskCredential } from './mask.ts'
import { resolveEnvFallback } from './fallbacks.ts'
import { createLegacyStore } from './legacy.ts'
import {
  assertCredentialName,
  assertCredentialKey,
  assertCredentialValue,
  assertRefName,
  cloneRecord,
  isCredentialKey,
  isCredentialRefName,
  normalizeCredentialDescription,
} from './records.ts'
import { createPolicy } from './policy.ts'
import { VaultSession, READY_TIMEOUT_MS, SYNC_INTERVAL_MS } from './session.ts'
import { VaultwardenClient, DEFAULT_TIMEOUT_MS } from './vault-client.ts'

function legacyReadable(policyState: any, transientFailure: any) {
  if (policyState.legacyImported === true) return false
  if (policyState.readOnly === true) return true
  return transientFailure === true
}

function unavailable() {
  return new VaultwardenError(ERROR_CODES.UNAVAILABLE)
}

export function createProvider(options: any = {}) {
  const rawConfig = options.config
  const config = rawConfig && typeof rawConfig.configured === 'boolean' && typeof rawConfig.serverUrl === 'string'
    ? rawConfig
    : normalizeConfig(rawConfig)
  const env = options.env
  const logger = options.logger ?? { warn() {} }
  const now = options.now ?? (() => Date.now())
  const emitRef = options.emitRef ?? (() => {})
  const emitRecord = options.emitRecord ?? (() => {})
  const stateDir = options.stateDir ?? resolveStateDir()
  const legacyPath = options.legacyPath ?? resolveLegacyPath()
  const policy = options.policy ?? createPolicy({ stateDir, ...(options.policyOptions ?? {}) })
  const legacy = options.legacyStore ?? createLegacyStore({ file: legacyPath })

  let session = options.session
  if (session === undefined) {
    const client = options.client ?? new VaultwardenClient({
      baseUrl: config.configured ? config.serverUrl : 'https://unconfigured.invalid',
      timeoutMs: options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.clientOptions ?? {}),
      device: config.configured ? deviceFor(config.serverUrl, config.account) : undefined,
    })
    session = new VaultSession({
      config,
      client,
      policy,
      legacy,
      logger,
      now,
      emitRef,
      emitRecord,
      readyTimeoutMs: options.readyTimeoutMs ?? READY_TIMEOUT_MS,
      syncIntervalMs: options.syncIntervalMs ?? SYNC_INTERVAL_MS,
    })
  }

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
    config,
    policy,
    session,
    legacy,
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

export { isCredentialKey }
