/**
 * Authenticated Host route backing the settings status section.
 * `connection.fetch.register` exposes an exact route that only the owner
 * principal can call; this handler never returns credentials, tokens, keys or
 * record payloads.
 */

import { VaultwardenError, safeErrorView } from './errors.js'

export const STATE_PATH = '/api/credentials-vaultwarden/state'

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function failure(error, status = 500) {
  const view = error instanceof VaultwardenError
    ? safeErrorView(error)
    : { code: 'internal', message: 'unexpected credentials-vaultwarden error' }
  return json({ ok: false, error: view }, status)
}

export async function handleStateRequest(request, core) {
  const method = request.method
  if (method === 'GET') {
    try {
      return json({ ok: true, value: await core.status() })
    } catch (error) {
      return failure(error)
    }
  }
  if (method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: { code: 'method-not-allowed', message: 'method not allowed' } }), {
      status: 405,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        allow: 'GET, POST',
      },
    })
  }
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
      return json({ ok: true, value: await core.refresh() })
    }
    if (body.action === 'setReadOnly') {
      if (typeof body.readOnly !== 'boolean') {
        return json({ ok: false, error: { code: 'invalid-request', message: 'readOnly must be a boolean' } }, 400)
      }
      return json({ ok: true, value: await core.setReadOnly(body.readOnly) })
    }
    return json({ ok: false, error: { code: 'invalid-request', message: 'unknown action' } }, 400)
  } catch (error) {
    return failure(error)
  }
}

export function registerStateRoute(ctx, core, logger) {
  ctx.inject(['connection'], (scoped) => {
    const conn = scoped.connection
    if (conn === undefined || conn === null || conn.fetch === undefined) return
    const effect = typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    try {
      effect(
        () => conn.fetch.register({
          path: STATE_PATH,
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: request => handleStateRequest(request, core),
        }),
        'credentials-vaultwarden: state route',
      )
    } catch {
      try { logger?.warn?.('credentials-vaultwarden: state route registration skipped') } catch {}
    }
  })
}
