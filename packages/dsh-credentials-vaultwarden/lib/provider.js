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
} from './config.js'
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
  isTransientError,
} from './errors.js'
import { maskCredential } from './mask.js'
import { resolveEnvFallback } from './fallbacks.js'
import { createLegacyStore } from './legacy.js'
import {
  assertCredentialKey,
  assertRefName,
  cloneRecord,
  isCredentialKey,
} from './records.js'
import { createPolicy } from './policy.js'
import { VaultSession, READY_TIMEOUT_MS, SYNC_INTERVAL_MS } from './session.js'
import { VaultwardenClient, DEFAULT_TIMEOUT_MS } from './vault-client.js'

function legacyReadable(policyState, transientFailure) {
  if (policyState.legacyImported === true) return false
  if (policyState.readOnly === true) return true
  return transientFailure === true
}

function unavailable() {
  return new VaultwardenError(ERROR_CODES.UNAVAILABLE)
}

export function createProvider(options = {}) {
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

  function warn(message) {
    try { logger?.warn?.(`credentials-vaultwarden: ${message}`) } catch {}
  }

  async function readLegacySafely() {
    try {
      const document = await legacy.read()
      return document.exists ? document : undefined
    } catch (error) {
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
    } catch (error) {
      const err = asVaultwardenError(error)
      if (isTransientError(err) || err.code === ERROR_CODES.UNAVAILABLE) throw unavailable()
      throw err
    }
  }

  function writableView() {
    return session.state === 'ready' && policy.getState().readOnly !== true
  }

  async function resolveInternal(ref) {
    if (!config.configured) {
      const envHit = resolveEnvFallback(env, ref)
      return envHit === undefined ? undefined : { value: envHit.value, source: envHit.source }
    }
    let transient = false
    try {
      await session.ensureReady()
    } catch (error) {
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

  async function readRecordInternal(key) {
    if (!config.configured) return undefined
    let transient = false
    try {
      await session.ensureReady()
    } catch (error) {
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
    } catch (error) {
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

  async function fallbackRecordForMutation(key) {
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
    async ensureReady(opts) {
      return session.ensureReady(opts)
    },
    async refresh() {
      return session.refresh()
    },
    async status() {
      await policy.ready()
      return session.status()
    },
    async setReadOnly(value) {
      if (typeof value !== 'boolean') {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'readOnly must be a boolean' })
      }
      await policy.ready()
      await policy.setReadOnly(value)
      if (value === false) {
        try { await session.tryImportLegacy?.() } catch {}
      }
      return session.status()
    },

    async resolve(ref) {
      assertRefName(ref)
      return resolveInternal(ref)
    },

    async describe(ref) {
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

    async set(ref, value) {
      await writablePrecheck()
      assertRefName(ref)
      if (typeof value !== 'string' || value.length === 0) {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `empty value cannot be stored for ${ref}; use unset` })
      }
      await readyForWrite()
      try {
        await session.setRef(ref, value)
      } catch (error) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      try { emitRef(ref) } catch {}
    },

    async unset(ref) {
      await writablePrecheck()
      assertRefName(ref)
      await readyForWrite()
      let changed = false
      try {
        changed = await session.unsetRef(ref)
      } catch (error) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (changed) { try { emitRef(ref) } catch {} }
    },

    async readRecord(key) {
      assertCredentialKey(key)
      return readRecordInternal(key)
    },

    async describeRecord(key) {
      assertCredentialKey(key)
      const record = await readRecordInternal(key)
      const writable = writableView()
      if (record === undefined) return { configured: false, writable }
      return { configured: true, kind: record.kind, writable }
    },

    async listRecords() {
      return listRecordsInternal()
    },

    async modifyRecord(key, mutate) {
      await writablePrecheck()
      assertCredentialKey(key)
      if (typeof mutate !== 'function') {
        throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'record mutation must be a function' })
      }
      try {
        await session.ensureReady()
      } catch (error) {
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
      } catch (error) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (result.changed) { try { emitRecord(key) } catch {} }
      return result.record
    },

    async deleteRecord(key) {
      await writablePrecheck()
      assertCredentialKey(key)
      await readyForWrite()
      let changed = false
      try {
        changed = await session.deleteRecord(key)
      } catch (error) {
        const err = asVaultwardenError(error)
        if (isTransientError(err)) throw unavailable()
        throw err
      }
      if (changed) { try { emitRecord(key) } catch {} }
    },
  }
}

export { isCredentialKey }
