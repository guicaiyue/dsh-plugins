/**
 * VaultSession 的「write」操作：冲突重试、文件夹与写入计划（旧包 lib/session.js 原样拆出）。
 *
 * F2：`this` 换成显式的 `session` 参数；写计划/写结果是可判别类型（noop/delete/upsert），
 * 不再靠 `any` 传递 plan 与 result。
 */
import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME } from './config.ts'
import { ERROR_CODES, VaultwardenError, asVaultwardenError } from './errors.ts'
import {
  assertCredentialKey,
  assertCredentialName,
  assertCredentialValue,
  assertRefName,
  cloneRecord,
  isCredentialKey,
  isCredentialRefName,
  normalizeCredentialDescription,
  normalizeRecord,
} from './records.ts'
import { MAX_CONFLICT_RETRIES, invalidValue, requireRecord } from './session-shared.ts'
import type { Entry } from './item-codec.ts'
import type { CredentialRecord } from './records.ts'
import type { VaultSession } from './session.ts'
import { withAuth } from './session-auth.ts'
import {
  commitDeleted,
  commitEntry,
  entryFromCipher,
  folderNameForIdentity,
  updateSnapshotEntry,
} from './session-snapshot.ts'
import { syncFresh } from './session-sync.ts'

/** A write plan produced by a caller's `prepare(existing)` callback. */
export interface WritePlan {
  kind: 'upsert' | 'delete' | 'noop'
  mode?: 'create' | 'update'
  build?: (folderId: string) => Record<string, unknown>
  result?: CredentialRecord
}

/** What one write attempt produced. `entry`/`result` are absent for deletes/noops. */
export interface WriteOutcome {
  changed: boolean
  existing?: Entry | undefined
  entry?: Entry
  result?: CredentialRecord
}

export interface CredentialInput {
  key: string
  value: string
  description?: string
}

export interface CredentialPatch {
  value?: string
  description?: string
}

/** Re-read one identity from the vault before deciding what to write. */
export async function reconcileIdentityFresh(session: VaultSession, identity: string): Promise<Entry | undefined> {
  const folderName = folderNameForIdentity(session, identity)
  const cur = session._snapshot.get(identity)
  if (cur && typeof cur.itemId === 'string' && cur.itemId.length > 0) {
    const itemId = cur.itemId
    let cipher: unknown
    let missing = false
    try {
      cipher = await withAuth(session, token => session.client.getCipher({ token, id: itemId }))
    } catch (error) {
      const err = asVaultwardenError(error)
      if (err.status === 404) missing = true
      else throw err
    }
    if (!missing) {
      const entry = cipher === null || cipher === undefined ? null : entryFromCipher(session, cipher, folderName)
      if (entry !== null && entry !== undefined && entry.identity === identity) {
        updateSnapshotEntry(session, entry)
        return entry
      }
      commitDeleted(session, identity)
    } else {
      commitDeleted(session, identity)
    }
  }
  await syncFresh(session)
  return session._snapshot.get(identity)
}

/** Return the vault folder id for a folder name, creating it under a cross-process lock. */
export async function ensureFolder(session: VaultSession, folderName = FOLDER_NAME): Promise<string> {
  const known = session._folderIds.get(folderName)
  if (typeof known === 'string' && known.length > 0) return known
  // Serialize first-folder creation across identities and processes: a
  // second writer must re-read the vault after the holder created the
  // folder instead of creating a duplicate folder.
  return session.policy.withIdentityLock(`folder:${folderName}`, async () => {
    const current = session._folderIds.get(folderName)
    if (typeof current === 'string' && current.length > 0) return current
    await syncFresh(session)
    const afterSync = session._folderIds.get(folderName)
    if (typeof afterSync === 'string' && afterSync.length > 0) return afterSync
    const userKey = session._userKey
    if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
    const name = session.codec.encodeFolderName(folderName, userKey)
    const response = requireRecord(await withAuth(session, token => session.client.createFolder({ token, folder: { name } })))
    if (typeof response.id !== 'string' || response.id.length === 0) {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    session._folderIds.set(folderName, response.id)
    return response.id
  })
}

/** Run a prepare/write cycle, retrying bounded CONFLICTs against a fresh reconcile. */
export async function writeWithConflictRetries(
  session: VaultSession,
  identity: string,
  prepare: (existing: Entry | undefined) => Promise<WritePlan>,
  { folderName = FOLDER_NAME }: { folderName?: string } = {},
): Promise<WriteOutcome> {
  let retry = 0
  for (;;) {
    const existing = await reconcileIdentityFresh(session, identity)
    const plan = await prepare(existing)
    if (plan.kind === 'noop') {
      return plan.result === undefined
        ? { changed: false, existing }
        : { changed: false, existing, result: plan.result }
    }
    session._assertWritable()
    session._assertNotDisposed()
    try {
      if (plan.kind === 'delete') {
        if (!existing || typeof existing.itemId !== 'string' || existing.itemId.length === 0) {
          return { changed: false, existing }
        }
        const itemId = existing.itemId
        await withAuth(session, token => session.client.trashCipher({ token, id: itemId }))
        commitDeleted(session, identity)
        return { changed: true, existing }
      }
      if (typeof session._userId !== 'string' || session._userId.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden user id is unavailable' })
      }
      const folderId = await ensureFolder(session, folderName)
      if (plan.build === undefined) {
        throw new VaultwardenError(ERROR_CODES.INTERNAL, { message: 'write plan has no cipher builder' })
      }
      const body = plan.build(folderId)
      let response: unknown
      if (plan.mode === 'update') {
        if (!existing || typeof existing.itemId !== 'string' || existing.itemId.length === 0) {
          throw new VaultwardenError(ERROR_CODES.INTERNAL, { message: 'missing Vaultwarden item id for update' })
        }
        if (typeof existing.revisionDate !== 'string' || existing.revisionDate.length === 0) {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'missing Vaultwarden item revision for update' })
        }
        const itemId = existing.itemId
        body.lastKnownRevisionDate = existing.revisionDate
        response = await withAuth(session, token => session.client.updateCipher({ token, id: itemId, cipher: body }))
      } else {
        response = await withAuth(session, token => session.client.createCipher({ token, cipher: body }))
      }
      const entry = entryFromCipher(session, response, folderName)
      if (entry === null || entry === undefined || entry.identity !== identity) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden response did not return the written item' })
      }
      commitEntry(session, identity, entry)
      return plan.result === undefined
        ? { changed: true, entry }
        : { changed: true, entry, result: plan.result }
    } catch (error) {
      const err = asVaultwardenError(error)
      if (err.code === ERROR_CODES.CONFLICT && retry < MAX_CONFLICT_RETRIES) {
        retry += 1
        continue
      }
      throw err
    }
  }
}

export async function setRef(session: VaultSession, ref: string, value: string): Promise<WriteOutcome> {
  assertRefName(ref)
  assertCredentialValue(value)
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  const identity = session.codec.identityForCredential(ref)
  return session.policy.withIdentityLock(identity, () =>
    writeWithConflictRetries(session, identity, async existing => ({
      kind: 'upsert',
      mode: existing ? 'update' : 'create',
      build: folderId => session.codec.encodeCredentialItem({
        key: ref,
        value,
        description: existing && existing.type === 'credential' ? existing.description : '',
        userKey: session._userKey,
        folderId,
        encryptedFor: session._userId,
      }),
    }), { folderName: CREDENTIAL_FOLDER_NAME }),
  )
}

export async function unsetRef(session: VaultSession, ref: string): Promise<boolean> {
  assertRefName(ref)
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  let changed = false
  const credentialIdentity = session.codec.identityForCredential(ref)
  await session.policy.withIdentityLock(credentialIdentity, async () => {
    const result = await writeWithConflictRetries(session, credentialIdentity, async existing => (
      existing ? { kind: 'delete' } : { kind: 'noop' }
    ), { folderName: CREDENTIAL_FOLDER_NAME })
    if (result.changed) changed = true
  })
  const refIdentity = session.codec.identityForRef(ref)
  await session.policy.withIdentityLock(refIdentity, async () => {
    const result = await writeWithConflictRetries(session, refIdentity, async existing => (
      existing ? { kind: 'delete' } : { kind: 'noop' }
    ), { folderName: FOLDER_NAME })
    if (result.changed) changed = true
  })
  return changed
}

export async function createCredential(session: VaultSession, { key, value, description = '' }: CredentialInput): Promise<Entry | undefined> {
  assertCredentialName(key)
  assertCredentialValue(value)
  if (typeof description !== 'string') throw invalidValue('credential description must be a string')
  const normalizedDescription = normalizeCredentialDescription(description)
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  const identity = session.codec.identityForCredential(key)
  const result = await session.policy.withIdentityLock(identity, () =>
    writeWithConflictRetries(session, identity, async existing => {
      if (existing) {
        throw new VaultwardenError(ERROR_CODES.CREDENTIAL_EXISTS, { message: 'credential already exists' })
      }
      if (isCredentialRefName(key)) {
        const oldRef = await reconcileIdentityFresh(session, session.codec.identityForRef(key))
        if (oldRef) {
          throw new VaultwardenError(ERROR_CODES.CREDENTIAL_EXISTS, { message: 'credential already exists' })
        }
      }
      return {
        kind: 'upsert',
        mode: 'create',
        build: folderId => session.codec.encodeCredentialItem({
          key,
          value,
          description: normalizedDescription,
          userKey: session._userKey,
          folderId,
          encryptedFor: session._userId,
        }),
      }
    }, { folderName: CREDENTIAL_FOLDER_NAME }),
  )
  return result.entry
}

export async function updateCredential(
  session: VaultSession,
  key: string,
  patch: CredentialPatch = {},
): Promise<{ entry: Entry | undefined; changed: boolean }> {
  assertCredentialName(key)
  if (patch.value !== undefined) assertCredentialValue(patch.value)
  if (patch.description !== undefined) {
    if (typeof patch.description !== 'string') throw invalidValue('credential description must be a string')
    normalizeCredentialDescription(patch.description)
  }
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  const identity = session.codec.identityForCredential(key)
  const result = await session.policy.withIdentityLock(identity, () =>
    writeWithConflictRetries(session, identity, async existing => {
      let current: { value: string; description: string } | undefined
      if (existing && existing.type === 'credential') {
        current = { value: existing.value, description: existing.description }
      }
      let legacy = false
      if (current === undefined && isCredentialRefName(key)) {
        const oldRef = await reconcileIdentityFresh(session, session.codec.identityForRef(key))
        if (oldRef && oldRef.type === 'ref') {
          current = { value: oldRef.value, description: '' }
          legacy = true
        }
      }
      if (current === undefined) {
        throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'credential not found' })
      }
      const nextValue = patch.value === undefined ? current.value : patch.value
      const nextDescription = patch.description === undefined ? current.description : patch.description
      if (!legacy && nextValue === current.value && nextDescription === current.description) {
        return { kind: 'noop' }
      }
      return {
        kind: 'upsert',
        mode: legacy ? 'create' : 'update',
        build: folderId => session.codec.encodeCredentialItem({
          key,
          value: nextValue,
          description: nextDescription,
          userKey: session._userKey,
          folderId,
          encryptedFor: session._userId,
        }),
      }
    }, { folderName: CREDENTIAL_FOLDER_NAME }),
  )
  return { entry: result.entry ?? result.existing, changed: result.changed }
}

export async function deleteCredential(session: VaultSession, key: string): Promise<boolean> {
  assertCredentialName(key)
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  let changed = false
  const credentialIdentity = session.codec.identityForCredential(key)
  await session.policy.withIdentityLock(credentialIdentity, async () => {
    const result = await writeWithConflictRetries(session, credentialIdentity, async existing => (
      existing ? { kind: 'delete' } : { kind: 'noop' }
    ), { folderName: CREDENTIAL_FOLDER_NAME })
    if (result.changed) changed = true
  })
  if (isCredentialRefName(key)) {
    const refIdentity = session.codec.identityForRef(key)
    await session.policy.withIdentityLock(refIdentity, async () => {
      const result = await writeWithConflictRetries(session, refIdentity, async existing => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ), { folderName: FOLDER_NAME })
      if (result.changed) changed = true
    })
  }
  if (!changed) {
    throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'credential not found' })
  }
  return true
}

export async function modifyRecord(
  session: VaultSession,
  key: string,
  mutate: (current: CredentialRecord | undefined) => unknown,
): Promise<{ record: CredentialRecord | undefined; changed: boolean }> {
  assertCredentialKey(key)
  if (typeof mutate !== 'function') throw invalidValue('record mutation must be a function')
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  const identity = session.codec.identityForRecord(key)
  const result = await session.policy.withIdentityLock(identity, () =>
    writeWithConflictRetries(session, identity, async existing => {
      const current = existing && existing.type === 'record' ? cloneRecord(existing.record) : undefined
      const next = await mutate(current)
      if (next === undefined) return current === undefined ? { kind: 'noop' } : { kind: 'noop', result: current }
      if (!isCredentialKey(key)) throw invalidValue('invalid credential record key')
      const record = normalizeRecord(key, next)
      JSON.parse(JSON.stringify(record))
      return {
        kind: 'upsert',
        mode: existing ? 'update' : 'create',
        build: folderId => session.codec.encodeRecordItem({
          key,
          record,
          userKey: session._userKey,
          folderId,
          encryptedFor: session._userId,
        }),
        result: record,
      }
    }),
  )
  return { record: result.result, changed: result.changed }
}

export async function deleteRecord(session: VaultSession, key: string): Promise<boolean> {
  assertCredentialKey(key)
  await session.policy.ready()
  session._assertWritable()
  await session.ensureReady()
  const identity = session.codec.identityForRecord(key)
  return session.policy.withIdentityLock(identity, async () => {
    const result = await writeWithConflictRetries(session, identity, async existing => (
      existing ? { kind: 'delete' } : { kind: 'noop' }
    ))
    return result.changed
  })
}
