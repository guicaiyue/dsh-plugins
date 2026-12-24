/**
 * VaultSession 的「snapshot」操作：远端视图合并进快照、变更归属与提交标记
 * （旧包 lib/session.js 的 _applyRemote / _markChanged / _entryFromCipher / _commit* 原样拆出）。
 *
 * F2：`this` 换成显式的 `session` 参数；vault 响应按 unknown 进入，在边界收成 Entry。
 */
import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME } from './config.ts'
import { ERROR_CODES, VaultwardenError, asVaultwardenError } from './errors.ts'
import { isCredentialRefName } from './records.ts'
import { asRecord, revisionMs, sameEntry } from './session-shared.ts'
import type { Entry } from './item-codec.ts'
import type { RemoteView } from './session-shared.ts'
import type { VaultSession } from './session.ts'

export interface ApplyRemoteOptions {
  startEpoch: number
  emitChanges: boolean
}

/** Merge one sync response into the snapshot; late responses never roll back local writes. */
export function applyRemote(session: VaultSession, remote: RemoteView, { startEpoch, emitChanges }: ApplyRemoteOptions): void {
  const current = session._snapshot
  const remoteEntries = remote.entries
  const next = new Map<string, Entry>()
  const changedRefs = new Set<string>()
  const changedRecords = new Set<string>()

  for (const [identity, remoteEntry] of remoteEntries) {
    const cur = current.get(identity)
    const localEpoch = session._lastMutation.get(identity) ?? -1
    if (cur === undefined) {
      // A local delete/write after this sync started wins over the stale view.
      if (localEpoch > startEpoch) continue
      next.set(identity, remoteEntry)
      if (emitChanges) markChanged(session, identity, changedRefs, changedRecords)
      continue
    }
    const remoteTime = revisionMs(remoteEntry.revisionDate)
    const curTime = revisionMs(cur.revisionDate)
    if (localEpoch > startEpoch && remoteTime <= curTime) {
      next.set(identity, cur)
      continue
    }
    if (remoteTime < curTime) {
      next.set(identity, cur)
      continue
    }
    next.set(identity, remoteEntry)
    if (emitChanges && !sameEntry(cur, remoteEntry)) {
      markChanged(session, identity, changedRefs, changedRecords)
    }
  }

  for (const [identity, cur] of current) {
    if (remoteEntries.has(identity)) continue
    const localEpoch = session._lastMutation.get(identity) ?? -1
    if (localEpoch > startEpoch) {
      next.set(identity, cur)
      continue
    }
    if (emitChanges) markChanged(session, identity, changedRefs, changedRecords)
  }

  session._snapshot = next
  session._folderIds = new Map(remote.folderIds)
  session._userId = remote.userId
  if (emitChanges) {
    for (const ref of changedRefs) {
      try { session.emitRef(ref) } catch {}
    }
    for (const key of changedRecords) {
      try { session.emitRecord(key) } catch {}
    }
  }
}

/** Classify a changed identity into the ref/record event buckets. */
export function markChanged(session: VaultSession, identity: string, refs: Set<string>, records: Set<string>): void {
  const parsed = session.codec.parseIdentity(identity)
  if (parsed === undefined) return
  if (parsed.type === 'ref') refs.add(parsed.ref)
  else if (parsed.type === 'credential') {
    if (isCredentialRefName(parsed.key)) refs.add(parsed.key)
  }
  else records.add(parsed.key)
}

export function folderNameForIdentity(session: VaultSession, identity: string): string {
  const parsed = session.codec.parseIdentity(identity)
  return parsed !== undefined && parsed.type === 'credential' ? CREDENTIAL_FOLDER_NAME : FOLDER_NAME
}

/** Decode one vault cipher into an Entry (or null when it is not a DSH item in this folder). */
export function entryFromCipher(session: VaultSession, cipher: unknown, folderName = FOLDER_NAME): Entry | null {
  const record = asRecord(cipher)
  if (record === undefined) {
    throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
  }
  if (typeof record.deletedDate === 'string' && record.deletedDate.length > 0) return null
  const folderId = session._folderIds.get(folderName)
  if (folderId === undefined || record.folderId !== folderId) return null
  const userKey = session._userKey
  if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
  try {
    return folderName === CREDENTIAL_FOLDER_NAME
      ? session.codec.decodeCredentialCipher(record, userKey)
      : session.codec.decodeDshCipher(record, userKey)
  } catch (error) {
    throw asVaultwardenError(error)
  }
}

/** Commit a locally written entry and mark the identity as locally mutated at this epoch. */
export function commitEntry(session: VaultSession, identity: string, entry: Entry): void {
  session._snapshot.set(identity, entry)
  session._mutationEpoch += 1
  session._lastMutation.set(identity, session._mutationEpoch)
}

export function commitDeleted(session: VaultSession, identity: string): void {
  session._snapshot.delete(identity)
  session._mutationEpoch += 1
  session._lastMutation.set(identity, session._mutationEpoch)
}

export function updateSnapshotEntry(session: VaultSession, entry: Entry): void {
  session._snapshot.set(entry.identity, entry)
}
