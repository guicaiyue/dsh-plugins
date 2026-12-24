/**
 * Non-secret provider state (`state.json`) and the write coordination layer.
 *
 * State: { readOnly, legacyImported, legacyImportAt, credentialFormatVersion }.
 * It lives under
 * `$DSH_HOME/state/credentials-vaultwarden` and never contains secrets.
 *
 * Write coordination: an in-process per-identity queue plus an on-disk lock
 * file per identity. The lock file holds only { pid, at, token }; a contender
 * only removes a lock when its recorded PID is no longer alive. A lock held by
 * a live process is never preempted based on age/mtime, because a modifyRecord
 * callback may legitimately perform a slow network refresh while holding it.
 */

import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { statePaths } from './config.ts'
import { ERROR_CODES, VaultwardenError } from './errors.ts'

export const LOCK_WAIT_MS = 30_000
export const LOCK_POLL_MS = 25
export const LOCK_STALE_MS = 30_000
const DEFAULT_STATE: { readOnly: boolean; legacyImported: boolean; legacyImportAt: string | null; credentialFormatVersion: number } = Object.freeze({
  readOnly: false,
  legacyImported: false,
  legacyImportAt: null,
  credentialFormatVersion: 0,
})

/** Non-secret provider state persisted in `state.json`. */
export interface PolicyState {
  readOnly: boolean
  legacyImported: boolean
  legacyImportAt: string | null
  credentialFormatVersion: number
}

/** One acquired on-disk write lock. */
export interface LockHandle {
  file: string
  token: string
}

/** The state + write-coordination surface a session depends on. */
export interface CredentialPolicy {
  readonly stateDir: string
  readonly stateFile: string
  readonly lockDir: string
  ready(): Promise<PolicyState>
  getState(): PolicyState
  setReadOnly(value: boolean): Promise<PolicyState>
  setLegacyImported(imported: boolean, at?: string | null): Promise<PolicyState>
  setCredentialFormatVersion(version: number): Promise<PolicyState>
  withIdentityLock<T>(identity: string, fn: () => Promise<T>): Promise<T>
  _acquire(identity: string): Promise<LockHandle>
  _release(handle: LockHandle): Promise<void>
  _lockPath(identity: string): string
}

function delay(ms: any) {
  // Deliberately ref'ed: a lock waiter is real pending work, and unref'ing
  // this timer would let a process with no other handles exit while it waits.
  return new Promise(resolve => setTimeout(resolve, ms))
}

function defaultIsAlive(pid: any) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (error: any) {
    return error && (error as any).code === 'EPERM'
  }
}

function stateError(message: any) {
  return new VaultwardenError(ERROR_CODES.INTERNAL, { message })
}

function lockTimeout() {
  return new VaultwardenError(ERROR_CODES.LOCK_TIMEOUT, { transient: true })
}

function sanitizeLoaded(value: any) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_STATE }
  return {
    readOnly: value.readOnly === true,
    legacyImported: value.legacyImported === true,
    legacyImportAt: typeof value.legacyImportAt === 'string' && value.legacyImportAt.length > 0
      ? value.legacyImportAt
      : null,
    credentialFormatVersion: Number.isInteger(value.credentialFormatVersion) && value.credentialFormatVersion >= 0
      ? value.credentialFormatVersion
      : 0,
  }
}

export function createPolicy({
  stateDir,
  lockWaitMs = LOCK_WAIT_MS,
  lockPollMs = LOCK_POLL_MS,
  lockStaleMs = LOCK_STALE_MS,
  pid = process.pid,
  isAlive = defaultIsAlive,
  now = () => Date.now(),
  sleep = delay,
  logger,
}: any): CredentialPolicy {
  if (typeof stateDir !== 'string' || stateDir.length === 0) throw stateError('state directory is required')
  const paths = statePaths(stateDir)
  let current = { ...DEFAULT_STATE }
  let loaded: any
  let stateQueue: Promise<unknown> = Promise.resolve()
  const queues = new Map()

  async function ensureStateDir() {
    await mkdir(paths.stateDir, { recursive: true, mode: 0o700 })
    await mkdir(paths.lockDir, { recursive: true, mode: 0o700 })
  }

  async function load() {
    try {
      await ensureStateDir()
      let text
      try {
        text = await readFile(paths.stateFile, 'utf8')
      } catch (error: any) {
        if (error && error.code === 'ENOENT') return { ...DEFAULT_STATE }
        throw error
      }
      try {
        return sanitizeLoaded(JSON.parse(text))
      } catch {
        try { logger?.warn?.('credentials-vaultwarden: ignoring corrupt state file') } catch {}
        return { ...DEFAULT_STATE }
      }
    } catch {
      try { logger?.warn?.('credentials-vaultwarden: state directory is unavailable') } catch {}
      return { ...DEFAULT_STATE }
    }
  }

  function ready() {
    if (loaded === undefined) loaded = load().then(state => { current = state; return copy() })
    return loaded.then(() => copy())
  }

  function copy() {
    return { ...current }
  }

  function getState() {
    return copy()
  }

  async function persist(next: any) {
    await ensureStateDir()
    const temp = path.join(paths.stateDir, `.state.${pid}.${randomBytes(6).toString('hex')}.tmp`)
    const text = `${JSON.stringify(next, null, 2)}\n`
    try {
      await writeFile(temp, text, { mode: 0o600 })
      await rename(temp, paths.stateFile)
      try { await chmod(paths.stateFile, 0o600) } catch {}
    } catch {
      try { await unlink(temp) } catch {}
      throw stateError('could not persist credentials-vaultwarden state')
    }
  }

  function withStateQueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = stateQueue.catch(() => {}).then(fn)
    stateQueue = run.catch(() => {})
    return run
  }

  async function setReadOnly(value: any) {
    if (typeof value !== 'boolean') {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'readOnly must be a boolean' })
    }
    return withStateQueue(async () => {
      await ready()
      const next = { ...current, readOnly: value }
      await persist(next)
      current = next
      return copy()
    })
  }

  async function setLegacyImported(imported: any, at = null) {
    if (typeof imported !== 'boolean') {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'legacyImported must be a boolean' })
    }
    return withStateQueue(async () => {
      await ready()
      const next = {
        ...current,
        legacyImported: imported,
        legacyImportAt: imported && typeof at === 'string' ? at : null,
      }
      // The in-memory flag is the safety boundary against resurrection; set it
      // even if persistence fails, then surface the write error to the caller.
      current = next
      await persist(next)
      return copy()
    })
  }

  async function setCredentialFormatVersion(version: any) {
    if (!Number.isInteger(version) || version < 0) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: 'credentialFormatVersion must be a non-negative integer' })
    }
    return withStateQueue(async () => {
      await ready()
      const next = { ...current, credentialFormatVersion: version }
      current = next
      await persist(next)
      return copy()
    })
  }

  function lockPath(identity: any) {
    const name = createHash('sha256').update(identity).digest('hex')
    return path.join(paths.lockDir, `${name}.lock`)
  }

  async function tryReadLock(file: any) {
    try {
      const text = await readFile(file, 'utf8')
      try {
        return JSON.parse(text)
      } catch {
        return null
      }
    } catch (error: any) {
      if (error && error.code === 'ENOENT') return undefined
      return null
    }
  }

  async function acquire(identity: any) {
    await ensureStateDir()
    const file = lockPath(identity)
    const token = randomBytes(12).toString('hex')
    const deadline = now() + lockWaitMs
    for (;;) {
      try {
        const handle = await open(file, 'wx', 0o600)
        try {
          await handle.writeFile(JSON.stringify({ pid, at: now(), token }))
        } finally {
          await handle.close()
        }
        return { file, token }
      } catch (error: any) {
        if (!error || error.code !== 'EEXIST') {
          throw stateError('could not create credential write lock')
        }
      }
      const holder = await tryReadLock(file)
      if (holder === undefined) continue // disappeared; retry immediately
      if (holder && typeof holder.pid === 'number') {
        if (!isAlive(holder.pid)) {
          // Re-read before unlinking so a lock freshly acquired by another
          // waiter is not deleted using a stale view.
          const still = await tryReadLock(file)
          if (still && still.pid === holder.pid && still.token === holder.token) {
            try { await unlink(file) } catch {}
          }
          continue
        }
      } else {
        // Unparseable lock without a live PID: only recover it after a full
        // stale window so a concurrent writer's half-written file is not eaten.
        let mtime = 0
        try { mtime = (await stat(file)).mtimeMs } catch {}
        if (mtime > 0 && now() - mtime > lockStaleMs) {
          try { await unlink(file) } catch {}
          continue
        }
      }
      const remaining = deadline - now()
      if (remaining <= 0) throw lockTimeout()
      await sleep(Math.min(Math.max(1, lockPollMs), remaining))
    }
  }

  async function release(handle: any) {
    try {
      const holder = await tryReadLock(handle.file)
      if (holder === undefined) return
      if (holder && holder.token === handle.token) await unlink(handle.file)
    } catch {}
  }

  /**
   * Serialize on one identity: in-process queue first, then the PID-checked
   * cross-process lock file. The lock covers only the operation's own
   * read/reconcile/write work; callers run ensureReady before entering.
   */
  async function withIdentityLock(identity: any, fn: any) {
    const previous = queues.get(identity) ?? Promise.resolve()
    let openGate: any
    const gate = new Promise(resolve => { openGate = resolve })
    const tail = previous.catch(() => {}).then(() => gate)
    queues.set(identity, tail)
    await previous.catch(() => {})
    let handle: any
    try {
      handle = await acquire(identity)
      return await fn()
    } finally {
      if (handle) await release(handle)
      openGate()
      if (queues.get(identity) === tail) queues.delete(identity)
    }
  }

  return {
    stateDir: paths.stateDir,
    stateFile: paths.stateFile,
    lockDir: paths.lockDir,
    ready,
    getState,
    setReadOnly,
    setLegacyImported,
    setCredentialFormatVersion,
    withIdentityLock,
    // exposed for focused tests of lock behavior
    _acquire: acquire,
    _release: release,
    _lockPath: lockPath,
  }
}
