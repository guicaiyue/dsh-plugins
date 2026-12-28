import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeJsonFile } from '@dsh-harness/kernel'
import type { AgentDefinition, AgentLaunchResult, AgentRef, AgentSource } from '../../shared/agents/types.ts'
import { isAgentId, isRecord, validVersion, validateAgentDefinition } from '../../shared/agents/validation.ts'
import { AGENT_COMPILER_VERSION, nativeToolOptions, presetIdOf } from './compiler.ts'
import { AgentError } from './errors.ts'
import { parseAgentJson } from './json.ts'
import { reviewedProfileTools } from './reviewed-profile-tools.ts'

export interface StoredVersion {
  version: number
  presetId: string
  definition: AgentDefinition
  dependencies: AgentRef[]
  digest: string
  createdAt: string
  source: AgentSource
  compilerVersion: number
  hostVersion: string
  compaction: boolean
  inheritedTools?: string[]
  delegationGuide?: string
}

export interface StoredAgent {
  id: string
  revision: number
  draft: AgentDefinition
  activeVersion: number | null
  nextVersion: number
  versions: StoredVersion[]
  archived: boolean
  source: AgentSource
  updatedAt: string
  failedPublish?: { version: number; code: string }
  copiedFrom?: { profile: string; id: string }
}

export interface PendingPublication {
  id: string
  token: string
  pid: number
  entryRevision: number
  version: StoredVersion
}

export interface AgentLaunchReceipt {
  requestId: string
  digest: string
  createdAt: number
  result?: AgentLaunchResult
}

export interface AgentProfile {
  entries: StoredAgent[]
  pending: PendingPublication[]
  launches?: AgentLaunchReceipt[]
}

interface AgentDocument {
  schemaVersion: number
  revision: number
  profiles: Record<string, AgentProfile>
}

const SCHEMA_VERSION = 1

function brokenFile(): AgentError {
  return new AgentError(503, 'agent-store-unreadable', '无法读取 Preset 配置文件，原文件已保留。')
}

function freshDocument(): AgentDocument {
  return { schemaVersion: SCHEMA_VERSION, revision: 0, profiles: Object.create(null) as AgentDocument['profiles'] }
}

function validDefinition(input: unknown, id: string, published = false): boolean {
  const result = validateAgentDefinition(input)
  if (result.definition?.id !== id) return false
  if (!published) return true
  return !result.diagnostics.some((item) => item.severity === 'error')
}

function validStoredVersion(raw: unknown, id: string): raw is StoredVersion {
  if (!isRecord(raw) || !validVersion(raw.version) || raw.presetId !== presetIdOf(id, raw.version) ||
    !validVersion(raw.compilerVersion) || typeof raw.compaction !== 'boolean' ||
    (raw.delegationGuide !== undefined && (typeof raw.delegationGuide !== 'string' || raw.delegationGuide.length > 20000 || /[{}]/.test(raw.delegationGuide))) ||
    !validDefinition(raw.definition, id, raw.compilerVersion === AGENT_COMPILER_VERSION) ||
    !Array.isArray(raw.dependencies) || !raw.dependencies.every((ref) => isRecord(ref) && isAgentId(ref.id) && validVersion(ref.version)) ||
    typeof raw.digest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.digest) ||
    typeof raw.createdAt !== 'string' || typeof raw.hostVersion !== 'string' ||
    (raw.source !== 'agent' && raw.source !== 'human')) return false
  if (raw.compilerVersion !== AGENT_COMPILER_VERSION) return true
  const definition = raw.definition as AgentDefinition
  const inherited = definition.tools.filter((name) => !nativeToolOptions.some((option) => option.name === name)).sort()
  const recorded = raw.inheritedTools ?? []
  if (!Array.isArray(recorded) || recorded.length !== inherited.length ||
    inherited.some((name, index) => (!reviewedProfileTools.has(name) && !name.startsWith('mcp__')) || name !== recorded[index])) return false
  const expected = definition.delegation.mode === 'spawn' ? definition.delegation.children : []
  return raw.dependencies.length === expected.length && expected.every((ref) =>
    (raw.dependencies as AgentRef[]).some((item) => ref.id === item.id && ref.version === item.version))
}

function validStoredAgent(raw: unknown): raw is StoredAgent {
  if (!isRecord(raw) || !isAgentId(raw.id) || !validVersion(raw.revision) || !validVersion(raw.nextVersion) ||
    !validDefinition(raw.draft, raw.id) || !Array.isArray(raw.versions) || typeof raw.archived !== 'boolean' ||
    typeof raw.updatedAt !== 'string' || (raw.source !== 'agent' && raw.source !== 'human')) return false
  const id = raw.id
  if (!raw.versions.every((version) => validStoredVersion(version, id))) return false
  const versions = new Set(raw.versions.map((version) => version.version))
  const nextVersion = raw.nextVersion
  if (versions.size !== raw.versions.length || [...versions].some((version) => version >= nextVersion)) return false
  if (raw.activeVersion !== null && (!validVersion(raw.activeVersion) || !versions.has(raw.activeVersion))) return false
  const origin = raw.copiedFrom
  if (origin !== undefined && (!isRecord(origin) || typeof origin.profile !== 'string' ||
    origin.profile.length === 0 || !isAgentId(origin.id))) return false
  const failure = raw.failedPublish
  return failure === undefined || (isRecord(failure) && validVersion(failure.version) && typeof failure.code === 'string')
}

function validPending(raw: unknown): raw is PendingPublication {
  return isRecord(raw) && isAgentId(raw.id) && validVersion(raw.entryRevision) && validVersion(raw.pid) &&
    typeof raw.token === 'string' && validStoredVersion(raw.version, raw.id)
}

function validLaunch(raw: unknown): raw is AgentLaunchReceipt {
  if (!isRecord(raw) || typeof raw.requestId !== 'string' || !/^[a-f0-9]{64}$/.test(raw.requestId) ||
    typeof raw.digest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.digest) || !Number.isSafeInteger(raw.createdAt)) return false
  const result = raw.result
  if (result === undefined) return true
  return isRecord(result) && typeof result.sessionId === 'string' && /^[a-zA-Z0-9._-]{1,160}$/.test(result.sessionId) &&
    typeof result.presetId === 'string' && /^hc-[a-z0-9-]+-v[1-9][0-9]*$/.test(result.presetId) &&
    (result.status === 'ready' || result.status === 'unverified') && Array.isArray(result.diagnostics) &&
    result.diagnostics.every((row) => isRecord(row) && typeof row.code === 'string' && typeof row.message === 'string')
}

function normalizeDocument(raw: unknown): AgentDocument {
  if (!isRecord(raw) || !validVersion(raw.schemaVersion) || typeof raw.revision !== 'number' ||
    !Number.isSafeInteger(raw.revision) || raw.revision < 0 || !isRecord(raw.profiles)) throw brokenFile()
  const profiles = freshDocument().profiles
  for (const [name, profile] of Object.entries(raw.profiles)) {
    const valid = isRecord(profile) && Array.isArray(profile.entries) && profile.entries.every(validStoredAgent) &&
      Array.isArray(profile.pending) && profile.pending.every(validPending) &&
      (profile.launches === undefined || (Array.isArray(profile.launches) && profile.launches.every(validLaunch)))
    if (!valid) {
      if (raw.schemaVersion > SCHEMA_VERSION) continue
      throw brokenFile()
    }
    const entries = profile.entries as StoredAgent[]
    const pending = profile.pending as PendingPublication[]
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length ||
      new Set(pending.map((item) => item.id)).size !== pending.length) throw brokenFile()
    profiles[name] = { entries, pending, ...(Array.isArray(profile.launches) ? { launches: profile.launches as AgentLaunchReceipt[] } : {}) }
  }
  return { schemaVersion: raw.schemaVersion, revision: raw.revision, profiles }
}

export function processExited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

export function createAgentStore(file: string, write = writeJsonFile) {
  const lockFile = `${file}.lock`
  let queue = Promise.resolve<unknown>(undefined)

  const read = async (): Promise<AgentDocument> => {
    try {
      const raw = await readFile(file, 'utf8')
      if (Buffer.byteLength(raw, 'utf8') > 16 * 1024 * 1024) throw brokenFile()
      return normalizeDocument(parseAgentJson(raw))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return freshDocument()
      throw brokenFile()
    }
  }

  async function view(profile: string): Promise<AgentProfile> {
    return (await read()).profiles[profile] ?? { entries: [], pending: [] }
  }

  async function destinations(source: string) {
    const { profiles } = await read()
    return Object.entries(profiles).flatMap(([profile, contents]) => contents.entries.flatMap((entry) =>
      entry.copiedFrom?.profile === source
        ? [{ sourceId: entry.copiedFrom.id, profile, id: entry.id, activeVersion: entry.activeVersion, archived: entry.archived }]
        : []))
  }

  function mutateDocument<T>(update: (doc: AgentDocument) => T): Promise<T> {
    const run = async (): Promise<T> => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const lock = await open(lockFile, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new AgentError(409, 'agent-store-busy', '另一个进程正在写入 Preset 配置，或上次写入的锁需要恢复。')
        throw new AgentError(503, 'agent-store-write-failed', '无法锁定 Preset 配置文件。')
      })
      try {
        await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }))
        const doc = await read()
        if (doc.schemaVersion > SCHEMA_VERSION) {
          throw new AgentError(409, 'agent-store-read-only', 'Preset 配置文件的格式版本高于当前支持版本，仅可读取。')
        }
        const result = update(doc)
        doc.revision += 1
        try {
          await write(file, doc, { mode: 0o600 })
        } catch {
          throw new AgentError(503, 'agent-store-write-failed', '无法写入 Preset 配置，原文件已保留。')
        }
        return result
      } finally {
        await lock.close().catch(() => undefined)
        await unlink(lockFile).catch(() => undefined)
      }
    }
    const pending = queue.then(run, run)
    queue = pending
    return pending
  }

  function mutate<T>(profile: string, update: (data: AgentProfile) => T): Promise<T> {
    return mutateDocument((doc) => update(doc.profiles[profile] ??= { entries: [], pending: [] }))
  }

  function copyBetweenProfiles<T>(
    from: string, to: string,
    copy: (source: AgentProfile, target: AgentProfile, idInUse: (id: string) => boolean) => T,
  ): Promise<T> {
    return mutateDocument((doc) => {
      const source = doc.profiles[from] ?? { entries: [], pending: [] }
      const target = (doc.profiles[to] ??= { entries: [], pending: [] })
      return copy(source, target, (id) => Object.values(doc.profiles).some(
        (profile) => profile.entries.some((entry) => entry.id === id),
      ))
    })
  }

  return { view, mutate, copyBetweenProfiles, destinations }
}

export type AgentStore = ReturnType<typeof createAgentStore>

export function readEntry(profile: AgentProfile, id: string): StoredAgent {
  const entry = profile.entries.find((item) => item.id === id)
  if (!entry) throw new AgentError(404, 'agent-not-found', '没有找到此 Preset。')
  return entry
}

export function assertRevision(profile: AgentProfile, entry: StoredAgent, expectedRevision: number): void {
  if (entry.revision !== expectedRevision) {
    throw new AgentError(409, 'revision-conflict', '此 Preset 已更改，请重新读取后比较差异。')
  }
  if (profile.pending.some((item) => item.id === entry.id)) {
    throw new AgentError(409, 'agent-publishing', '此 Preset 正在启用新版本。')
  }
}

export function storedVersion(entry: StoredAgent, version: number): StoredVersion {
  const snapshot = entry.versions.find((item) => item.version === version)
  if (!snapshot) throw new AgentError(404, 'agent-version-not-found', '没有找到此 Preset 版本。')
  return snapshot
}
