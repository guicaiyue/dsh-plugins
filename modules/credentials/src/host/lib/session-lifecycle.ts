/**
 * VaultSession 的「lifecycle」操作：start / ensureReady / initialize / 失败退避 / refresh / 轮询 / dispose
 * （旧包 lib/session.js 原样拆出）。
 *
 * F2：`this` 换成显式的 `session` 参数；单飞 promise 与失败状态字段都在 VaultSession 上（状态唯一 owner）。
 */
import { ERROR_CODES, VaultwardenError, asVaultwardenError } from './errors.ts'
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS } from './session-shared.ts'
import type { SessionStatus } from './session-shared.ts'
import type { VaultSession } from './session.ts'
import { login } from './session-auth.ts'
import { maybeImportLegacy, maybeMigrateOldRefs, status } from './session-legacy.ts'
import { syncOnce } from './session-sync.ts'

export function start(session: VaultSession): void {
  ensureReady(session).catch(() => {})
}

export async function ensureReady(session: VaultSession, { timeoutMs = session.readyTimeoutMs }: { timeoutMs?: number } = {}): Promise<void> {
  if (!session.config.configured) throw new VaultwardenError(ERROR_CODES.UNCONFIGURED)
  await session.policy.ready()
  session._assertNotDisposed()
  if (session._state === 'ready') return
  if (session._inflight) return waitFor(session, session._inflight, timeoutMs)
  if (session._lastFailure && session.now() < session._retryAfter) throw session._lastFailure
  return waitFor(session, startInit(session), timeoutMs)
}

export function startInit(session: VaultSession): Promise<void> {
  session._state = 'connecting'
  session._lastFailure = null
  session._lastError = null
  const p = initialize(session)
  session._inflight = p
  const clear = () => { if (session._inflight === p) session._inflight = null }
  p.then(clear, clear)
  return p
}

export function waitFor<T>(session: VaultSession, promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new VaultwardenError(ERROR_CODES.TIMEOUT, { transient: true, message: 'timed out waiting for Vaultwarden to become ready' }))
    }, Math.max(0, timeoutMs))
    // The wait timer is cleared on settlement; keeping it ref'ed ensures a
    // process with no other handles still observes the timeout.
    promise.then(
      (value: T) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export async function initialize(session: VaultSession): Promise<void> {
  session._assertNotDisposed()
  try {
    await login(session)
    await syncOnce(session, { emitChanges: false })
    await maybeImportLegacy(session)
    await maybeMigrateOldRefs(session)
    session._assertNotDisposed()
    session._state = 'ready'
    session._lastError = null
    session._lastFailure = null
    session._retryAfter = 0
    session._attempts = 0
    startPollTimer(session)
  } catch (error) {
    const err = asVaultwardenError(error)
    recordFailure(session, err)
    throw err
  }
}

export function recordFailure(session: VaultSession, error: unknown, { countAttempt = true }: { countAttempt?: boolean } = {}): void {
  const err = asVaultwardenError(error)
  if (countAttempt) session._attempts += 1
  const exponent = Math.min(Math.max(session._attempts - 1, 0), 5)
  const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent)
  session._lastFailure = err
  session._retryAfter = session.now() + backoff
  session._lastError = { code: err.code, message: err.message }
  session._state = err.transient ? 'degraded' : 'error'
}

export async function settle(session: VaultSession, promise: Promise<unknown>): Promise<void> {
  try { await promise } catch {}
}

export async function refresh(session: VaultSession): Promise<SessionStatus> {
  await session.policy.ready()
  if (session._disposed) return status(session)
  session._retryAfter = 0
  session._lastFailure = null
  try {
    if (session._inflight) await settle(session, session._inflight)
    session._retryAfter = 0
    session._lastFailure = null
    if (session._state !== 'ready') {
      await ensureReady(session)
    } else {
      try {
        await syncOnce(session, { emitChanges: true })
        await maybeMigrateOldRefs(session)
        session._state = 'ready'
        session._lastError = null
        session._lastFailure = null
        session._retryAfter = 0
        session._attempts = 0
        startPollTimer(session)
      } catch (error) {
        recordFailure(session, asVaultwardenError(error))
      }
    }
  } catch {
    // initialize already recorded the failure and state.
  }
  return status(session)
}

export function startPollTimer(session: VaultSession): void {
  if (session._pollTimer !== null || session.syncIntervalMs <= 0) return
  session._pollTimer = setInterval(() => {
    if (session._disposed) return
    pollSync(session).catch(() => {})
  }, session.syncIntervalMs)
  session._pollTimer.unref?.()
}

export function stopPollTimer(session: VaultSession): void {
  if (session._pollTimer !== null) {
    clearInterval(session._pollTimer)
    session._pollTimer = null
  }
}

export async function pollSync(session: VaultSession): Promise<void> {
  try {
    await syncOnce(session, { emitChanges: true })
    await maybeMigrateOldRefs(session)
    session._state = 'ready'
    session._lastError = null
    session._lastFailure = null
    session._retryAfter = 0
    session._attempts = 0
  } catch (error) {
    recordFailure(session, asVaultwardenError(error))
  }
}

export async function dispose(session: VaultSession): Promise<void> {
  if (session._disposed) return
  session._disposed = true
  stopPollTimer(session)
  const pending = [session._inflight, session._syncInflight, session._tokenInflight]
    .filter((promise): promise is Promise<void> => promise !== null)
  await Promise.allSettled(pending)
  if (session._userKey) session._userKey.fill(0)
  for (const key of session._retiredKeys) key.fill(0)
  session._retiredKeys = []
  session._userKey = null
  session._accessToken = null
  session._refreshToken = null
  session._expiresAt = 0
  session._snapshot.clear()
  session._lastMutation.clear()
}
