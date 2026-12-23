/**
 * VaultSession 的「lifecycle」方法组（从 session.ts 原样拆出，见 session.ts 末尾的原型装配）。
 *
 * 为什么拆：CR1 检查指出 session.ts 超过「单文件 ≤ 400 行」的约定。这里搬走的是原先留在
 * 类体里的生命周期那段 —— 旧包 lib/session.js 的 start / ensureReady / _startInit /
 * _waitFor / _initialize / _recordFailure / _settle / refresh / _startPollTimer /
 * _stopPollTimer / _pollSync / dispose，方法体逐字保留（含原注释），只是放进对象字面量并
 * 用 `this: any` 声明接收者。装配方式与 session-auth/-sync/-write/-state/-legacy 完全一致：
 * session.ts 末尾 Object.assign 回 VaultSession.prototype，所以原型链与 `this` 绑定不变。
 *
 * `this` 就是 VaultSession 实例；实例字段（readyTimeoutMs / syncIntervalMs / _inflight …）
 * 仍由 session.ts 的构造函数赋值。
 */
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
} from './errors.ts'
import {
  BACKOFF_BASE_MS, BACKOFF_MAX_MS,
} from './session-shared.ts'

export const lifecycleMethods: Record<string, any> = {
  start(this: any) {
    this.ensureReady().catch(() => {})
  },

  async ensureReady(this: any, { timeoutMs = this.readyTimeoutMs }: any = {}) {
    if (!this.config.configured) throw new VaultwardenError(ERROR_CODES.UNCONFIGURED)
    await this.policy.ready()
    this._assertNotDisposed()
    if (this._state === 'ready') return
    if (this._inflight) return this._waitFor(this._inflight, timeoutMs)
    if (this._lastFailure && this.now() < this._retryAfter) throw this._lastFailure
    return this._waitFor(this._startInit(), timeoutMs)
  },

  _startInit(this: any) {
    this._state = 'connecting'
    this._lastFailure = null
    this._lastError = null
    const p = this._initialize()
    this._inflight = p
    const clear = () => { if (this._inflight === p) this._inflight = null }
    p.then(clear, clear)
    return p
  },

  _waitFor(this: any, promise: any, timeoutMs: any) {
    return new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new VaultwardenError(ERROR_CODES.TIMEOUT, { transient: true, message: 'timed out waiting for Vaultwarden to become ready' }))
      }, Math.max(0, timeoutMs))
      // The wait timer is cleared on settlement; keeping it ref'ed ensures a
      // process with no other handles still observes the timeout.
      promise.then(
        (value: any) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(value)
        },
        (error: any) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  },

  async _initialize(this: any) {
    this._assertNotDisposed()
    try {
      await this._login()
      await this._syncOnce({ emitChanges: false })
      await this._maybeImportLegacy()
      await this._maybeMigrateOldRefs()
      this._assertNotDisposed()
      this._state = 'ready'
      this._lastError = null
      this._lastFailure = null
      this._retryAfter = 0
      this._attempts = 0
      this._startPollTimer()
    } catch (error) {
      const err = asVaultwardenError(error)
      this._recordFailure(err)
      throw err
    }
  },

  _recordFailure(this: any, error: any, { countAttempt = true }: any = {}) {
    const err = asVaultwardenError(error)
    if (countAttempt) this._attempts += 1
    const exponent = Math.min(Math.max(this._attempts - 1, 0), 5)
    const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent)
    this._lastFailure = err
    this._retryAfter = this.now() + backoff
    this._lastError = { code: err.code, message: err.message }
    this._state = err.transient ? 'degraded' : 'error'
  },

  async _settle(this: any, promise: any) {
    try { await promise } catch {}
  },

  async refresh(this: any) {
    await this.policy.ready()
    if (this._disposed) return this.status()
    this._retryAfter = 0
    this._lastFailure = null
    try {
      if (this._inflight) await this._settle(this._inflight)
      this._retryAfter = 0
      this._lastFailure = null
      if (this._state !== 'ready') {
        await this.ensureReady()
      } else {
        try {
          await this._syncOnce({ emitChanges: true })
          await this._maybeMigrateOldRefs()
          this._state = 'ready'
          this._lastError = null
          this._lastFailure = null
          this._retryAfter = 0
          this._attempts = 0
          this._startPollTimer()
        } catch (error) {
          this._recordFailure(asVaultwardenError(error))
        }
      }
    } catch {
      // _initialize already recorded the failure and state.
    }
    return this.status()
  },

  _startPollTimer(this: any) {
    if (this._pollTimer !== null || this.syncIntervalMs <= 0) return
    this._pollTimer = setInterval(() => {
      if (this._disposed) return
      this._pollSync().catch(() => {})
    }, this.syncIntervalMs)
    this._pollTimer.unref?.()
  },

  _stopPollTimer(this: any) {
    if (this._pollTimer !== null) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  },

  async _pollSync(this: any) {
    try {
      await this._syncOnce({ emitChanges: true })
      await this._maybeMigrateOldRefs()
      this._state = 'ready'
      this._lastError = null
      this._lastFailure = null
      this._retryAfter = 0
      this._attempts = 0
    } catch (error) {
      this._recordFailure(asVaultwardenError(error))
    }
  },

  async dispose(this: any) {
    if (this._disposed) return
    this._disposed = true
    this._stopPollTimer()
    const pending = [this._inflight, this._syncInflight, this._tokenInflight].filter(Boolean)
    await Promise.allSettled(pending)
    if (this._userKey) this._userKey.fill(0)
    for (const key of this._retiredKeys) key.fill(0)
    this._retiredKeys = []
    this._userKey = null
    this._accessToken = null
    this._refreshToken = null
    this._expiresAt = 0
    this._snapshot.clear()
    this._lastMutation.clear()
  },
}
