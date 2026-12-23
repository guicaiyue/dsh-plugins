/**
 * Minimal Vaultwarden client for the endpoints this provider uses.
 * Protocol baseline: Vaultwarden 1.37.5 (Bitwarden client API).
 *
 * - Password grant (prelogin + password hash + refresh_token) — no API key.
 * - Cipher soft delete is ONLY `PUT /api/ciphers/{id}/delete`; in Vaultwarden
 *   1.37.5 `POST /api/ciphers/{id}/delete` and `DELETE /api/ciphers/{id}` are
 *   permanent deletes and are never called here.
 * - `Bitwarden-Client-Version` is sent as a harmless compatibility header; the
 *   target Vaultwarden 1.37.5 instance does not require it.
 * - Request/response bodies and Authorization headers are never logged or
 *   included in error messages.
 */

import {
  CLIENT_ID,
  CLIENT_VERSION,
  DEVICE_NAME,
  DEVICE_TYPE,
  FOLDER_NAME,
} from './config.ts'
import { ERROR_CODES, VaultwardenError } from './errors.ts'

export const DEFAULT_TIMEOUT_MS = 15_000
export const TOKEN_SCOPE = 'api offline_access'
const TOKEN_ENDPOINT = '/identity/connect/token'
const JSON_CONTENT_TYPE = 'application/json'
const RETRYABLE_STATUS = 429

function sleepDefault(ms: any) {
  // Ref'ed while a retry wait is in progress; a retry is pending work.
  return new Promise(resolve => setTimeout(resolve, ms))
}

function asRecord(value: any) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function bodyMentionsTwoFactor(data: any) {
  const record = asRecord(data)
  if (record === undefined) return false
  if (record.TwoFactorProviders !== undefined || record.twoFactorProviders !== undefined) return true
  const text = [record.error, record.error_description, record.message]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  return text.includes('two factor') || text.includes('two-factor')
}

function bodyMentionsConflict(data: any) {
  const record = asRecord(data)
  if (record === undefined) return false
  const text = [record.error, record.error_description, record.message]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  return text.includes('client copy of this cipher is out of date')
}

export class VaultwardenClient {  declare baseUrl: any
  declare device: any
  declare fetchImpl: any
  declare sleep: any
  declare timeoutMs: any

  /**
   * @param {object} options
   * @param {string} options.baseUrl - normalized https base URL.
   * @param {number} [options.timeoutMs]
   * @param {typeof fetch} [options.fetchImpl]
   * @param {{ identifier: string, name: string, type: number }} [options.device]
   * @param {(ms: number) => Promise<void>} [options.sleep]
   */
  constructor({ baseUrl, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch, device, sleep = sleepDefault }: any) {
    if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
      throw new VaultwardenError(ERROR_CODES.CONFIG_INVALID, { message: 'serverUrl is required for Vaultwarden' })
    }
    if (typeof fetchImpl !== 'function') {
      throw new VaultwardenError(ERROR_CODES.CONFIG_INVALID, { message: 'no fetch implementation is available' })
    }
    this.baseUrl = baseUrl
    this.timeoutMs = timeoutMs
    this.fetchImpl = fetchImpl
    this.sleep = sleep
    this.device = device ?? { identifier: 'dsh-credentials-vaultwarden', name: DEVICE_NAME, type: DEVICE_TYPE }
  }

  _url(path: any) {
    return `${this.baseUrl}${path}`
  }

  _headers(token: any, hasJsonBody: any) {
    const headers: any = {
      accept: JSON_CONTENT_TYPE,
      'bitwarden-client-version': CLIENT_VERSION,
      'device-type': String(this.device.type ?? DEVICE_TYPE),
    }
    if (hasJsonBody) headers['content-type'] = JSON_CONTENT_TYPE
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    return headers
  }

  async _request(path: any, { method = 'GET', token, json, form, retryable = false }: any = {}) {
    const attempts = retryable ? 2 : 1
    let lastRateLimit
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const result = await this._requestOnce(path, { method, token, json, form })
      if (result.rateLimited !== undefined) {
        lastRateLimit = result.rateLimited
        if (attempt + 1 < attempts) {
          await this.sleep(Math.min(Math.max(0, result.rateLimited), 2000))
          continue
        }
        throw new VaultwardenError(ERROR_CODES.RATE_LIMITED, {
          transient: true,
          status: 429,
          retryAfterMs: result.rateLimited,
        })
      }
      return result.body
    }
    throw new VaultwardenError(ERROR_CODES.RATE_LIMITED, {
      transient: true,
      status: 429,
      retryAfterMs: lastRateLimit,
    })
  }

  async _requestOnce(path: any, { method, token, json, form }: any) {
    const headers = this._headers(token, json !== undefined)
    let body
    if (json !== undefined) body = JSON.stringify(json)
    else if (form !== undefined) {
      body = new URLSearchParams(form).toString()
      headers['content-type'] = 'application/x-www-form-urlencoded'
    }
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    timer.unref?.()
    let response
    try {
      response = await this.fetchImpl(this._url(path), {
        method,
        headers,
        body,
        redirect: 'error',
        signal: controller.signal,
      })
    } catch (error: any) {
      if (timedOut || error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        throw new VaultwardenError(ERROR_CODES.TIMEOUT, { transient: true })
      }
      throw new VaultwardenError(ERROR_CODES.NETWORK, { transient: true })
    } finally {
      clearTimeout(timer)
    }

    let text = ''
    try {
      text = await response.text()
    } catch {
      throw new VaultwardenError(ERROR_CODES.NETWORK, { transient: true })
    }
    const status = response.status
    if (status === RETRYABLE_STATUS) {
      const parsed = parseRetryAfter(response.headers.get('retry-after'))
      return { rateLimited: parsed }
    }
    if (status === 401) {
      throw new VaultwardenError(ERROR_CODES.AUTH_FAILED, { status: 401 })
    }
    if (status >= 500) {
      throw new VaultwardenError(ERROR_CODES.HTTP, { status, transient: true })
    }
    const contentType = response.headers.get('content-type') ?? ''
    const isJson = contentType.toLowerCase().includes(JSON_CONTENT_TYPE)
    let parsedBody
    if (text.trim().length > 0) {
      if (!isJson) {
        if (!response.ok) throw new VaultwardenError(ERROR_CODES.HTTP, { status })
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      try {
        parsedBody = JSON.parse(text)
      } catch {
        if (!response.ok) throw new VaultwardenError(ERROR_CODES.HTTP, { status })
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
    }
    if (!response.ok) {
      if (bodyMentionsTwoFactor(parsedBody)) {
        throw new VaultwardenError(ERROR_CODES.TWO_FACTOR_REQUIRED, { status })
      }
      if (bodyMentionsConflict(parsedBody)) {
        throw new VaultwardenError(ERROR_CODES.CONFLICT, { status })
      }
      // Vaultwarden reports wrong credentials / a rejected refresh token as
      // HTTP 400 {"error":"invalid_grant"} on the token endpoint.
      if (path === TOKEN_ENDPOINT && asRecord(parsedBody)?.error === 'invalid_grant') {
        throw new VaultwardenError(ERROR_CODES.AUTH_FAILED, { status })
      }
      throw new VaultwardenError(ERROR_CODES.HTTP, { status })
    }
    if (status === 204 || text.trim().length === 0) return { body: null }
    if (!isJson) throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    return { body: parsedBody }
  }

  async prelogin(account: any) {
    const body = { email: account }
    try {
      return await this._request('/identity/accounts/prelogin', { method: 'POST', json: body, retryable: true })
    } catch (error: any) {
      if (error instanceof VaultwardenError && (error.status === 404 || error.status === 405)) {
        return this._request('/identity/accounts/prelogin/password', { method: 'POST', json: body, retryable: true })
      }
      throw error
    }
  }

  async tokenPassword({ account, passwordHash }: any) {
    return this._request(TOKEN_ENDPOINT, {
      method: 'POST',
      form: {
        grant_type: 'password',
        client_id: CLIENT_ID,
        username: account,
        password: passwordHash,
        scope: TOKEN_SCOPE,
        device_identifier: this.device.identifier,
        device_name: this.device.name,
        device_type: String(this.device.type),
      },
      retryable: true,
    })
  }

  async tokenRefresh({ refreshToken }: any) {
    return this._request(TOKEN_ENDPOINT, {
      method: 'POST',
      form: {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: CLIENT_ID,
      },
      retryable: true,
    })
  }

  async sync({ token }: any) {
    return this._request('/api/sync?excludeDomains=true', { token, retryable: true })
  }

  async profile({ token }: any) {
    return this._request('/api/accounts/profile', { token, retryable: true })
  }

  async getCipher({ token, id }: any) {
    return this._request(`/api/ciphers/${encodeURIComponent(id)}`, { token, retryable: true })
  }

  async createCipher({ token, cipher }: any) {
    return this._request('/api/ciphers', { method: 'POST', token, json: cipher })
  }

  async updateCipher({ token, id, cipher }: any) {
    return this._request(`/api/ciphers/${encodeURIComponent(id)}`, { method: 'PUT', token, json: cipher })
  }

  /** Soft delete: the only delete endpoint this provider calls. */
  async trashCipher({ token, id }: any) {
    return this._request(`/api/ciphers/${encodeURIComponent(id)}/delete`, { method: 'PUT', token })
  }

  async createFolder({ token, folder }: any) {
    return this._request('/api/folders', { method: 'POST', token, json: folder })
  }
}

export { FOLDER_NAME }

function parseRetryAfter(value: any) {
  if (typeof value !== 'string' || value.trim().length === 0) return 1000
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const date = Date.parse(value)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return 1000
}
