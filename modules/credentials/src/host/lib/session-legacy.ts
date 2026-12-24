/**
 * VaultSession 的「legacy」操作：旧 `.credentials.yaml` 自动导入、旧 Login ref 迁移、status()
 * （旧包 lib/session.js 原样拆出）。
 *
 * F2：`this` 换成显式的 `session` 参数；legacy 文档与快照条目都是类型化模型。
 */
import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME } from './config.ts'
import { ERROR_CODES, asVaultwardenError } from './errors.ts'
import { isCredentialRefName } from './records.ts'
import type { RefEntry } from './item-codec.ts'
import type { SessionStatus } from './session-shared.ts'
import type { VaultSession } from './session.ts'
import { reconcileIdentityFresh, writeWithConflictRetries } from './session-write.ts'

/** Import legacy `.credentials.yaml` values once; a present vault value always wins. */
export async function maybeImportLegacy(session: VaultSession): Promise<void> {
  await session.policy.ready()
  const state = session.policy.getState()
  if (state.legacyImported === true || state.readOnly === true) return
  if (session._disposed) return
  let exists: boolean
  try {
    exists = await session.legacy.exists()
  } catch {
    return
  }
  if (!exists) return
  let document
  try {
    document = await session.legacy.read()
  } catch (error) {
    session._warn(`legacy import skipped: ${asVaultwardenError(error).code}`)
    return
  }
  if (!document.exists) return
  if (Array.isArray(document.ignoredKeys) && document.ignoredKeys.length > 0) {
    session._warn(`legacy file has ${document.ignoredKeys.length} ignored top-level keys`)
  }
  let imported = 0
  let skipped = 0
  try {
    for (const [ref, value] of document.refs) {
      const identity = session.codec.identityForCredential(ref)
      // A value already present in the vault (new credential or a not-yet-
      // migrated legacy Login ref) always wins over the old local file.
      if (session._snapshot.has(identity) || session._snapshot.has(session.codec.identityForRef(ref))) {
        skipped += 1
        continue
      }
      await session.policy.withIdentityLock(identity, () =>
        writeWithConflictRetries(session, identity, async existing => {
          if (existing) return { kind: 'noop' }
          return {
            kind: 'upsert',
            mode: 'create',
            build: folderId => session.codec.encodeCredentialItem({
              key: ref,
              value,
              description: '',
              userKey: session._userKey,
              folderId,
              encryptedFor: session._userId,
            }),
          }
        }, { folderName: CREDENTIAL_FOLDER_NAME }),
      )
      imported += 1
    }
    for (const [key, record] of document.records) {
      const identity = session.codec.identityForRecord(key)
      if (session._snapshot.has(identity)) {
        skipped += 1
        continue
      }
      await session.policy.withIdentityLock(identity, () =>
        writeWithConflictRetries(session, identity, async existing => {
          if (existing) return { kind: 'noop' }
          return {
            kind: 'upsert',
            mode: 'create',
            build: folderId => session.codec.encodeRecordItem({
              key,
              record,
              userKey: session._userKey,
              folderId,
              encryptedFor: session._userId,
            }),
          }
        }),
      )
      imported += 1
    }
  } catch (error) {
    const err = asVaultwardenError(error)
    if (err.code === ERROR_CODES.READ_ONLY) {
      session._warn('legacy import skipped: provider is read-only')
      return
    }
    session._warn(`legacy import incomplete: ${err.code}`)
    // Fail readiness so the next ensureReady retries; partial items stay in
    // the snapshot and are skipped by identity on the retry.
    throw err
  }
  for (const ref of document.refs.keys()) {
    if (!session._snapshot.has(session.codec.identityForCredential(ref))
      && !session._snapshot.has(session.codec.identityForRef(ref))) {
      session._warn('legacy import did not produce the expected snapshot entries')
      return
    }
  }
  for (const key of document.records.keys()) {
    if (!session._snapshot.has(session.codec.identityForRecord(key))) {
      session._warn('legacy import did not produce the expected snapshot entries')
      return
    }
  }
  try {
    await session.policy.setLegacyImported(true, new Date(session.now()).toISOString())
    session._warn(`legacy import completed: ${imported} imported, ${skipped} already present`)
  } catch {
    session._warn('legacy import marker could not be persisted')
  }
}

export async function tryImportLegacy(session: VaultSession): Promise<void> {
  await session.policy.ready()
  const state = session.policy.getState()
  if (state.readOnly === true || session._state !== 'ready' || session._disposed) return
  try {
    await maybeImportLegacy(session)
  } catch (error) {
    session._warn(`legacy import failed: ${asVaultwardenError(error).code}`)
  }
}

/** Move one legacy Login ref into an `Agent Credentials` Secure Note, then soft-delete the Login. */
export async function migrateOneOldRef(session: VaultSession, entry: RefEntry): Promise<boolean> {
  const ref = entry.ref
  const credentialIdentity = session.codec.identityForCredential(ref)
  const refIdentity = session.codec.identityForRef(ref)
  return session.policy.withIdentityLock(credentialIdentity, () =>
    session.policy.withIdentityLock(refIdentity, async () => {
      // Re-read the old Login under its lock so a concurrent unset/migration
      // cannot leave us creating a credential from a deleted item.
      const current = await reconcileIdentityFresh(session, refIdentity)
      if (!current || current.type !== 'ref') return false
      await writeWithConflictRetries(session, credentialIdentity, async existing => {
        // A target already present wins; do not overwrite its value/description.
        if (existing) return { kind: 'noop' }
        return {
          kind: 'upsert',
          mode: 'create',
          build: folderId => session.codec.encodeCredentialItem({
            key: ref,
            value: current.value,
            description: '',
            userKey: session._userKey,
            folderId,
            encryptedFor: session._userId,
          }),
        }
      }, { folderName: CREDENTIAL_FOLDER_NAME })
      // The credential write may have triggered a fresh sync; make sure the
      // old Login is still the one we read and only then soft-delete it.
      const stillOld = await reconcileIdentityFresh(session, refIdentity)
      if (!stillOld || stillOld.type !== 'ref' || stillOld.value !== current.value) return true
      // Only after the new Secure Note is committed may the old Login go.
      await writeWithConflictRetries(session, refIdentity, async existing => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ), { folderName: FOLDER_NAME })
      return true
    }),
  )
}

export async function maybeMigrateOldRefs(session: VaultSession): Promise<void> {
  await session.policy.ready()
  const state = session.policy.getState()
  if (state.readOnly === true) return
  if (session._disposed) return
  const oldRefs = [...session._snapshot.values()].filter((entry): entry is RefEntry => entry.type === 'ref')
  if (oldRefs.length === 0) {
    if (state.credentialFormatVersion < 1) {
      try { await session.policy.setCredentialFormatVersion(1) } catch {
        session._warn('credential format marker could not be persisted')
      }
    }
    return
  }
  let migrated = 0
  try {
    for (const entry of oldRefs) {
      if (await migrateOneOldRef(session, entry)) migrated += 1
    }
  } catch (error) {
    const err = asVaultwardenError(error)
    if (err.code === ERROR_CODES.READ_ONLY) {
      session._warn('credential format migration skipped: provider is read-only')
      return
    }
    session._warn(`credential format migration incomplete: ${err.code}`)
    // Keep the provider ready and retry on the next refresh/poll. Old Login
    // items remain intact, so no value is lost.
    return
  }
  try {
    await session.policy.setCredentialFormatVersion(1)
    session._warn(`credential format migration completed: ${migrated} refs migrated`)
  } catch {
    session._warn('credential format marker could not be persisted')
  }
}

export async function tryMigrateOldRefs(session: VaultSession): Promise<void> {
  await session.policy.ready()
  const state = session.policy.getState()
  if (state.readOnly === true || session._state !== 'ready' || session._disposed) return
  try {
    await maybeMigrateOldRefs(session)
  } catch (error) {
    session._warn(`credential format migration failed: ${asVaultwardenError(error).code}`)
  }
}

export async function status(session: VaultSession): Promise<SessionStatus> {
  await session.policy.ready()
  const policyState = session.policy.getState()
  let legacyAvailable = false
  try {
    legacyAvailable = await session.legacy.exists()
  } catch {}
  let refs = 0
  let credentials = 0
  let records = 0
  for (const entry of session._snapshot.values()) {
    if (entry.type === 'credential') {
      credentials += 1
      if (isCredentialRefName(entry.key)) refs += 1
    } else if (entry.type === 'ref') refs += 1
    else if (entry.type === 'record') records += 1
  }
  return {
    state: session.state,
    configured: session.config.configured,
    serverUrl: session.config.serverUrl,
    account: session.config.account,
    writable: session.state === 'ready' && policyState.readOnly !== true,
    readOnly: policyState.readOnly === true,
    lastSyncAt: session._lastSyncAtMs === null ? null : new Date(session._lastSyncAtMs).toISOString(),
    lastError: session._lastError === null ? null : { code: session._lastError.code, message: session._lastError.message },
    counts: { refs, credentials, records },
    credentialFormatVersion: policyState.credentialFormatVersion,
    legacy: {
      available: legacyAvailable,
      imported: policyState.legacyImported === true,
      importedAt: policyState.legacyImportAt,
    },
  }
}
