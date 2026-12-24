/**
 * SessionCore 的「auth」操作（旧包 lib/session.js 原样拆出）。
 *
 * F2：方法体逐字保留，`this` 换成显式的 `session` 参数；不再由 Object.assign 装回原型。
 */
import { ERROR_CODES, VaultwardenError, asVaultwardenError } from './errors.ts'
import {
  deriveMasterKey,
  deriveMasterPasswordHash,
  parsePreloginKdf,
  validateLoginKdf,
} from './crypto/kdf.ts'
import { decryptUserKey } from './crypto/keys.ts'
import { TOKEN_REFRESH_SKEW_MS, requireRecord } from './session-shared.ts'
import type { SessionCore } from './session-shared.ts'

/** Password login: prelogin KDF → password hash → decrypt the user key. */
export async function login(session: SessionCore): Promise<void> {
  const prelogin = await session.client.prelogin(session.config.account)
  const kdf = parsePreloginKdf(prelogin)
  const masterKey = await deriveMasterKey(session.config.password, session.config.account, kdf.iterations)
  try {
    const passwordHash = deriveMasterPasswordHash(masterKey, session.config.password)
    const response = await session.client.tokenPassword({
      account: session.config.account,
      passwordHash,
    })
    const body = requireRecord(response)
    validateLoginKdf(body, kdf)
    const accessToken = body.access_token
    const refreshToken = body.refresh_token
    const encryptedUserKey = body.Key
    if (typeof accessToken !== 'string' || accessToken.length === 0
      || typeof refreshToken !== 'string' || refreshToken.length === 0) {
      if (body.TwoFactorToken !== undefined || body.twoFactorToken !== undefined) {
        throw new VaultwardenError(ERROR_CODES.TWO_FACTOR_REQUIRED)
      }
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    if (typeof encryptedUserKey !== 'string' || encryptedUserKey.length === 0) {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    const userKey = decryptUserKey(masterKey, encryptedUserKey)
    if (session._userKey) session._retiredKeys.push(session._userKey)
    session._userKey = userKey
    session._accessToken = accessToken
    session._refreshToken = refreshToken
    const expiresIn = Number(body.expires_in)
    session._expiresAt = session.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 0)
  } finally {
    masterKey.fill(0)
  }
}

/** Refresh the access token (single-flight); an auth-ish refresh failure falls back to login. */
export function refreshOrRelogin(session: SessionCore): Promise<void> {
  if (session._tokenInflight) return session._tokenInflight
  const p = (async () => {
    if (session._refreshToken) {
      try {
        const body = requireRecord(await session.client.tokenRefresh({ refreshToken: session._refreshToken }))
        if (typeof body.access_token !== 'string') {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
        }
        session._accessToken = body.access_token
        if (typeof body.refresh_token === 'string' && body.refresh_token.length > 0) {
          session._refreshToken = body.refresh_token
        }
        const expiresIn = Number(body.expires_in)
        session._expiresAt = session.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 0)
        return
      } catch (error) {
        const err = asVaultwardenError(error)
        const authish = err.code === ERROR_CODES.AUTH_FAILED || err.status === 400 || err.status === 401 || err.status === 403
        if (!authish) throw err
        session._refreshToken = null
      }
    }
    await login(session)
  })()
  session._tokenInflight = p
  const clear = () => { if (session._tokenInflight === p) session._tokenInflight = null }
  p.then(clear, clear)
  return p
}

/** Refresh when there is no token or it is about to expire. */
export async function ensureTokenFresh(session: SessionCore): Promise<void> {
  if (typeof session._accessToken !== 'string' || session._accessToken.length === 0) {
    await refreshOrRelogin(session)
    return
  }
  if (session._expiresAt > 0 && session.now() >= session._expiresAt - TOKEN_REFRESH_SKEW_MS) {
    await refreshOrRelogin(session)
  }
}

/** Run one authenticated request; a 401 refreshes once and retries the request. */
export async function withAuth<T>(session: SessionCore, fn: (token: string | null) => Promise<T>): Promise<T> {
  await ensureTokenFresh(session)
  const token = session._accessToken
  try {
    return await fn(token)
  } catch (error) {
    const err = asVaultwardenError(error)
    if (err.status === 401 || err.code === ERROR_CODES.AUTH_FAILED) {
      if (session._accessToken === token) await refreshOrRelogin(session)
      try {
        return await fn(session._accessToken)
      } catch (retryError) {
        const retried = asVaultwardenError(retryError)
        if (retried.status === 401 || retried.code === ERROR_CODES.AUTH_FAILED) {
          throw new VaultwardenError(ERROR_CODES.AUTH_FAILED, { status: retried.status })
        }
        throw retried
      }
    }
    throw err
  }
}
