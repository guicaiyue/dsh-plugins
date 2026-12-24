/**
 * VaultSession 的「sync」操作与快照读取（旧包 lib/session.js 原样拆出）。
 *
 * F2：`this` 换成显式的 `session` 参数；vault 响应按 unknown 进入，在边界收成类型化 Entry。
 */
import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME } from './config.ts'
import { ERROR_CODES, VaultwardenError, asVaultwardenError } from './errors.ts'
import { cloneRecord } from './records.ts'
import { asRecord, requireRecord } from './session-shared.ts'
import type { Entry } from './item-codec.ts'
import type { CredentialRecord } from './records.ts'
import type { RemoteView } from './session-shared.ts'
import type { VaultSession } from './session.ts'
import { withAuth } from './session-auth.ts'
import { settle } from './session-lifecycle.ts'
import { applyRemote } from './session-snapshot.ts'

/** One credential row for the page list (metadata + masked-by-caller value). */
export interface CredentialSummary {
  key: string
  value: string
  description: string
  updatedAt?: string | undefined
}

/** One private-record row for the page list (metadata only). */
export interface RecordSummary {
  key: string
  kind: string
  updatedAt?: string | undefined
}

/** One private-record detail row (record payload is returned to the caller only). */
export interface RecordEntryView {
  key: string
  kind: string
  record: CredentialRecord
  updatedAt?: string | undefined
}

/** Run one sync; concurrent callers share the in-flight promise. */
export async function syncOnce(session: VaultSession, { emitChanges = false }: { emitChanges?: boolean } = {}): Promise<void> {
  if (session._syncInflight) return session._syncInflight
  const startEpoch = session._mutationEpoch
  const p = (async () => {
    const remote = await fetchRemote(session)
    applyRemote(session, remote, { startEpoch, emitChanges })
    session._lastSyncAtMs = session.now()
  })()
  session._syncInflight = p
  const clear = () => { if (session._syncInflight === p) session._syncInflight = null }
  p.then(clear, clear)
  return p
}

export async function syncFresh(session: VaultSession): Promise<void> {
  if (session._syncInflight) await settle(session, session._syncInflight)
  return syncOnce(session, { emitChanges: session._state === 'ready' })
}

/** Fetch and decode the vault's DSH folders/ciphers into a typed remote view. */
export async function fetchRemote(session: VaultSession): Promise<RemoteView> {
  const data = requireRecord(await withAuth(session, token => session.client.sync({ token })))
  let userId: string | null = null
  const profile = asRecord(data.profile)
  if (profile !== undefined && typeof profile.id === 'string') userId = profile.id
  if (userId === null || userId.length === 0) {
    const profileResponse = requireRecord(await withAuth(session, token => session.client.profile({ token })))
    if (typeof profileResponse.id !== 'string' || profileResponse.id.length === 0) {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    userId = profileResponse.id
  }
  const userKey = session._userKey
  if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)

  const folders: unknown[] = Array.isArray(data.folders) ? data.folders : []
  const ciphers: unknown[] = Array.isArray(data.ciphers) ? data.ciphers : []
  const folderIdsByName = new Map<string, string[]>()
  for (const raw of folders) {
    const folder = asRecord(raw)
    if (folder === undefined) continue
    if (typeof folder.id !== 'string' || typeof folder.name !== 'string') continue
    let name: string
    try {
      name = session.codec.decodeFolderName(folder, userKey)
    } catch (error) {
      throw asVaultwardenError(error)
    }
    if (name !== FOLDER_NAME && name !== CREDENTIAL_FOLDER_NAME) continue
    const ids = folderIdsByName.get(name) ?? []
    ids.push(folder.id)
    folderIdsByName.set(name, ids)
  }
  const folderIds = new Map<string, string>()
  for (const [name, ids] of folderIdsByName) {
    ids.sort()
    if (ids.length > 1) session._warn(`multiple ${name} folders found; using the first`)
    const first = ids[0]
    if (first !== undefined) folderIds.set(name, first)
  }

  const entries = new Map<string, Entry>()
  const addEntries = (folderId: string | undefined, decode: (cipher: Record<string, unknown>) => Entry | null, label: string) => {
    if (folderId === null || folderId === undefined) return
    for (const raw of ciphers) {
      const cipher = asRecord(raw)
      if (cipher === undefined) continue
      if (cipher.folderId !== folderId) continue
      if (typeof cipher.deletedDate === 'string' && cipher.deletedDate.length > 0) continue
      let entry: Entry | null
      try {
        entry = decode(cipher)
      } catch (error) {
        throw asVaultwardenError(error)
      }
      if (entry === null) continue
      if (entries.has(entry.identity)) {
        const existing = entries.get(entry.identity)
        const ids = [existing?.itemId, entry.itemId].filter(value => typeof value === 'string').join(', ')
        throw new VaultwardenError(ERROR_CODES.DUPLICATE_ITEM, {
          message: `duplicate ${label}: ${ids || 'unknown ids'}`,
        })
      }
      entries.set(entry.identity, entry)
    }
  }
  addEntries(folderIds.get(FOLDER_NAME), cipher => session.codec.decodeDshCipher(cipher, userKey), 'DSH items')
  addEntries(folderIds.get(CREDENTIAL_FOLDER_NAME), cipher => session.codec.decodeCredentialCipher(cipher, userKey), 'user credentials')
  return { userId, folderIds, entries }
}

export function getRef(session: VaultSession, ref: string): string | undefined {
  // New user credentials win; the legacy Login ref is the pre-migration
  // fallback. Empty values count as absent for the DSH seam.
  const credential = session._snapshot.get(session.codec.identityForCredential(ref))
  if (credential && credential.type === 'credential' && credential.value.length > 0) return credential.value
  const entry = session._snapshot.get(session.codec.identityForRef(ref))
  return entry && entry.type === 'ref' && entry.value.length > 0 ? entry.value : undefined
}

export function getCredentialEntry(session: VaultSession, key: string): CredentialSummary | undefined {
  const entry = session._snapshot.get(session.codec.identityForCredential(key))
  return entry && entry.type === 'credential' ? { ...entry } : undefined
}

export function listCredentialEntries(session: VaultSession): CredentialSummary[] {
  const entries: CredentialSummary[] = []
  for (const entry of session._snapshot.values()) {
    if (entry.type === 'credential') {
      entries.push({
        key: entry.key,
        value: entry.value,
        description: entry.description,
        updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
      })
    }
  }
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return entries
}

export function listLegacyRefEntries(session: VaultSession): CredentialSummary[] {
  const entries: CredentialSummary[] = []
  for (const entry of session._snapshot.values()) {
    if (entry.type === 'ref') {
      entries.push({
        key: entry.ref,
        value: entry.value,
        description: '',
        updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
      })
    }
  }
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return entries
}

export function getRecord(session: VaultSession, key: string): CredentialRecord | undefined {
  const entry = session._snapshot.get(session.codec.identityForRecord(key))
  return entry && entry.type === 'record' ? cloneRecord(entry.record) : undefined
}

export function getRecordEntry(session: VaultSession, key: string): RecordEntryView | undefined {
  const entry = session._snapshot.get(session.codec.identityForRecord(key))
  if (!entry || entry.type !== 'record') return undefined
  return {
    key: entry.key,
    kind: entry.kind,
    record: cloneRecord(entry.record),
    updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
  }
}

export function listRecordEntries(session: VaultSession): RecordSummary[] {
  const entries: RecordSummary[] = []
  for (const entry of session._snapshot.values()) {
    if (entry.type === 'record') {
      entries.push({
        key: entry.key,
        kind: entry.kind,
        updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
      })
    }
  }
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return entries
}

export function hasIdentity(session: VaultSession, identity: string): boolean {
  return session._snapshot.has(identity)
}
