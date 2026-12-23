/**
 * Authenticated Host routes backing the credential vault page and the
 * settings status section. Every route is registered inside
 * `connection.fetch.register`'s owner fence; only the DSH owner principal can
 * call them.
 *
 * Security boundary:
 * - list/describe/state/errors/logs/URLs never include credential values,
 *   record payloads, Vaultwarden passwords or access tokens;
 * - the only plaintext value response is the explicit POST `credentials/reveal`
 *   route, and every response is `cache-control: no-store`;
 * - private-record details return only a non-secret summary
 *   (`hasKey` / `hasEnv` / `envNames`), never payload or env values.
 */

import { VaultwardenError, ERROR_CODES, safeErrorView } from './errors.ts'
import {
  isCredentialKey,
  isCredentialName,
  MAX_CREDENTIAL_DESCRIPTION_LENGTH,
  MAX_CREDENTIAL_VALUE_BYTES,
} from './records.ts'

export const STATE_PATH = '/api/credentials-vaultwarden/state'
export const CREDENTIALS_PATH = '/api/credentials-vaultwarden/credentials'
export const CREDENTIAL_REVEAL_PATH = '/api/credentials-vaultwarden/credentials/reveal'
export const CREDENTIAL_CREATE_PATH = '/api/credentials-vaultwarden/credentials/create'
export const CREDENTIAL_UPDATE_PATH = '/api/credentials-vaultwarden/credentials/update'
export const CREDENTIAL_DELETE_PATH = '/api/credentials-vaultwarden/credentials/delete'
export const PRIVATE_RECORDS_PATH = '/api/credentials-vaultwarden/private-records'
export const PRIVATE_RECORD_GET_PATH = '/api/credentials-vaultwarden/private-records/get'

class PageError extends Error {  declare code: any
  declare status: any

  constructor(code: any, message: any, status = 400) {
    super(message)
    this.name = 'PageError'
    this.code = code
    this.status = status
  }
}

function pageError(code: any, message: any, status = 400) {
  return new PageError(code, message, status)
}

function json(payload: any, status = 200, headers: any = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

function ok(value: any) {
  return json({ ok: true, value })
}

function methodNotAllowed(allow: any) {
  return json(
    { ok: false, error: { code: 'method-not-allowed', message: 'method not allowed' } },
    405,
    { allow },
  )
}

function failure(error: any, status = 500) {
  const view = error instanceof VaultwardenError
    ? safeErrorView(error)
    : { code: 'internal', message: 'unexpected credentials-vaultwarden error' }
  return json({ ok: false, error: view }, status)
}

function pageFailure(error: any) {
  if (error instanceof PageError) {
    return json({ ok: false, error: { code: error.code, message: error.message } }, error.status)
  }
  if (error instanceof VaultwardenError) {
    const mapped = mapPageError(error)
    return json({ ok: false, error: mapped.error }, mapped.status)
  }
  return json({ ok: false, error: { code: 'vaultwarden-unavailable', message: 'Vaultwarden is unavailable' } }, 503)
}

function mapPageError(error: any) {
  switch (error.code) {
    case ERROR_CODES.CREDENTIAL_EXISTS:
      return { status: 409, error: { code: 'credential-exists', message: 'a credential with this key already exists' } }
    case ERROR_CODES.CREDENTIAL_NOT_FOUND:
      return { status: 404, error: { code: 'credential-not-found', message: 'the requested credential does not exist' } }
    case ERROR_CODES.DUPLICATE_ITEM:
      return { status: 409, error: { code: 'credential-exists', message: 'duplicate credential keys exist in Vaultwarden' } }
    case ERROR_CODES.READ_ONLY:
      return { status: 409, error: { code: 'read-only', message: 'Vaultwarden credentials are read-only' } }
    case ERROR_CODES.CONFLICT:
      return { status: 409, error: { code: 'vaultwarden-conflict', message: 'the credential changed while saving; refresh and retry' } }
    case ERROR_CODES.AUTH_FAILED:
    case ERROR_CODES.TWO_FACTOR_REQUIRED:
      return { status: 502, error: { code: 'vaultwarden-auth-failed', message: 'Vaultwarden authentication failed' } }
    case ERROR_CODES.UNAVAILABLE:
    case ERROR_CODES.NETWORK:
    case ERROR_CODES.TIMEOUT:
    case ERROR_CODES.RATE_LIMITED:
    case ERROR_CODES.HTTP:
    case ERROR_CODES.LOCK_TIMEOUT:
    case ERROR_CODES.UNCONFIGURED:
    case ERROR_CODES.CONFIG_INVALID:
    case ERROR_CODES.KDF_UNSUPPORTED:
    case ERROR_CODES.KDF_MISMATCH:
    case ERROR_CODES.RESPONSE_INVALID:
    case ERROR_CODES.CRYPTO:
    case ERROR_CODES.CORRUPT_ITEM:
    case ERROR_CODES.UNSUPPORTED_ENCRYPTION:
    case ERROR_CODES.LEGACY_INVALID:
    case ERROR_CODES.INTERNAL:
      return { status: 503, error: { code: 'vaultwarden-unavailable', message: 'Vaultwarden is unavailable' } }
    case ERROR_CODES.INVALID_VALUE:
      return { status: 400, error: { code: 'invalid-request', message: 'invalid credential field' } }
    default:
      return { status: 503, error: { code: 'vaultwarden-unavailable', message: 'Vaultwarden is unavailable' } }
  }
}

async function readJsonObject(request: any) {
  let body
  try {
    body = await request.json()
  } catch {
    throw pageError('invalid-request', 'request body must be JSON')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw pageError('invalid-request', 'request body must be a JSON object')
  }
  return body
}

function hasOwn(object: any, key: any) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function allowKeys(body: any, allowed: any) {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw pageError('invalid-request', 'unexpected field')
  }
}

function parseCredentialKeyField(body: any) {
  if (!hasOwn(body, 'key')) throw pageError('invalid-request', 'key is required')
  if (typeof body.key !== 'string') throw pageError('invalid-key', 'key must be a string')
  const key = body.key.trim()
  if (!isCredentialName(key)) {
    throw pageError('invalid-key', 'key must be 1-128 characters matching ^[A-Za-z_][A-Za-z0-9._-]*$')
  }
  return key
}

function parseValueField(body: any) {
  if (!hasOwn(body, 'value')) throw pageError('invalid-request', 'value is required')
  const value = body.value
  if (typeof value !== 'string') throw pageError('invalid-value', 'value must be a string')
  if (value.length === 0) throw pageError('invalid-value', 'value must be non-empty')
  if (Buffer.byteLength(value, 'utf8') > MAX_CREDENTIAL_VALUE_BYTES) {
    throw pageError('invalid-value', 'value is too large')
  }
  return value
}

function parseDescriptionField(body: any) {
  if (!hasOwn(body, 'description')) return undefined
  const description = body.description
  if (typeof description !== 'string') throw pageError('invalid-description', 'description must be a string')
  if (/[\r\n]/.test(description)) throw pageError('invalid-description', 'description must be single-line')
  if (description.length > MAX_CREDENTIAL_DESCRIPTION_LENGTH) {
    throw pageError('invalid-description', 'description is too long')
  }
  return description
}

function parseRecordKeyField(body: any) {
  if (!hasOwn(body, 'key')) throw pageError('invalid-request', 'key is required')
  if (typeof body.key !== 'string' || !isCredentialKey(body.key)) {
    throw pageError('invalid-request', 'invalid private record key')
  }
  return body.key
}

export async function handleStateRequest(request: any, core: any) {
  const method = request.method
  if (method === 'GET') {
    try {
      return ok(await core.status())
    } catch (error: any) {
      return failure(error)
    }
  }
  if (method !== 'POST') return methodNotAllowed('GET, POST')
  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: { code: 'invalid-request', message: 'request body must be JSON' } }, 400)
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return json({ ok: false, error: { code: 'invalid-request', message: 'request body must be a JSON object' } }, 400)
  }
  try {
    if (body.action === 'refresh') {
      return ok(await core.refresh())
    }
    if (body.action === 'setReadOnly') {
      if (typeof body.readOnly !== 'boolean') {
        return json({ ok: false, error: { code: 'invalid-request', message: 'readOnly must be a boolean' } }, 400)
      }
      return ok(await core.setReadOnly(body.readOnly))
    }
    return json({ ok: false, error: { code: 'invalid-request', message: 'unknown action' } }, 400)
  } catch (error: any) {
    return failure(error)
  }
}

export async function handleCredentialsListRequest(request: any, core: any) {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  try {
    return ok(await core.listCredentials())
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handleCredentialRevealRequest(request: any, core: any) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const body = await readJsonObject(request)
    allowKeys(body, ['key'])
    const key = parseCredentialKeyField(body)
    return ok(await core.revealCredential(key))
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handleCredentialCreateRequest(request: any, core: any) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const body = await readJsonObject(request)
    allowKeys(body, ['key', 'value', 'description'])
    const key = parseCredentialKeyField(body)
    const value = parseValueField(body)
    const description = parseDescriptionField(body)
    return ok(await core.createCredential({ key, value, description: description === undefined ? '' : description }))
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handleCredentialUpdateRequest(request: any, core: any) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const body = await readJsonObject(request)
    allowKeys(body, ['key', 'value', 'description'])
    const key = parseCredentialKeyField(body)
    const hasValue = hasOwn(body, 'value')
    const hasDescription = hasOwn(body, 'description')
    if (!hasValue && !hasDescription) {
      throw pageError('invalid-request', 'at least one of value or description is required')
    }
    const input: any = { key }
    if (hasValue) input.value = parseValueField(body)
    if (hasDescription) input.description = parseDescriptionField(body)
    return ok(await core.updateCredential(input))
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handleCredentialDeleteRequest(request: any, core: any) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const body = await readJsonObject(request)
    allowKeys(body, ['key'])
    const key = parseCredentialKeyField(body)
    return ok(await core.deleteCredential(key))
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handlePrivateRecordsListRequest(request: any, core: any) {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  try {
    return ok(await core.listPrivateRecords())
  } catch (error: any) {
    return pageFailure(error)
  }
}

export async function handlePrivateRecordGetRequest(request: any, core: any) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const body = await readJsonObject(request)
    allowKeys(body, ['key'])
    const key = parseRecordKeyField(body)
    return ok(await core.getPrivateRecord(key))
  } catch (error: any) {
    return pageFailure(error)
  }
}

const ROUTES = [
  { path: STATE_PATH, methods: ['GET', 'POST'], handler: handleStateRequest, label: 'state' },
  { path: CREDENTIALS_PATH, methods: ['GET'], handler: handleCredentialsListRequest, label: 'credentials list' },
  { path: CREDENTIAL_REVEAL_PATH, methods: ['POST'], handler: handleCredentialRevealRequest, label: 'credential reveal' },
  { path: CREDENTIAL_CREATE_PATH, methods: ['POST'], handler: handleCredentialCreateRequest, label: 'credential create' },
  { path: CREDENTIAL_UPDATE_PATH, methods: ['POST'], handler: handleCredentialUpdateRequest, label: 'credential update' },
  { path: CREDENTIAL_DELETE_PATH, methods: ['POST'], handler: handleCredentialDeleteRequest, label: 'credential delete' },
  { path: PRIVATE_RECORDS_PATH, methods: ['GET'], handler: handlePrivateRecordsListRequest, label: 'private records list' },
  { path: PRIVATE_RECORD_GET_PATH, methods: ['POST'], handler: handlePrivateRecordGetRequest, label: 'private record get' },
]

export function registerStateRoute(ctx: any, core: any, logger: any) {
  ctx.inject(['connection'], (scoped: any) => {
    const conn = scoped.connection
    if (conn === undefined || conn === null || conn.fetch === undefined) return
    const effect = typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    for (const route of ROUTES) {
      try {
        effect(
          () => conn.fetch.register({
            path: route.path,
            methods: route.methods,
            requestBody: 'buffered',
            fetch: (request: any) => route.handler(request, core),
          }),
          `credentials-vaultwarden: ${route.label} route`,
        )
      } catch {
        try { logger?.warn?.(`credentials-vaultwarden: ${route.label} route registration skipped`) } catch {}
      }
    }
  })
}

export { ROUTES }
