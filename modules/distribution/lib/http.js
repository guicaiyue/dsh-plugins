/** Authenticated Host fetch route for the plugin updater tab. */

export const STATE_PATH = '/api/plugin-updater/state'

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

export async function handleStateRequest(request, updater) {
  const method = String(request?.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'POST') {
    return json(
      { ok: false, error: { code: 'method-not-allowed', message: 'GET or POST only' } },
      405,
    )
  }
  let force = false
  if (method === 'GET') {
    try {
      force = new URL(request.url).searchParams.get('refresh') === '1'
    } catch {
      force = false
    }
  } else {
    let body = null
    try {
      body = await request.json()
    } catch {
      return json({ ok: false, error: { code: 'invalid-body', message: 'body must be JSON' } }, 400)
    }
    force = body?.refresh === true
  }
  try {
    return json({ ok: true, value: await updater.state({ force }) })
  } catch (error) {
    return json({ ok: false, error: { code: 'state-failed', message: messageOf(error) } }, 500)
  }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {ReturnType<import('./updater.js').createUpdater>} updater
 * @param {{ warn: (message: string) => void }} logger
 */
export function registerHttp(ctx, updater, logger) {
  ctx.inject(['connection'], (scoped) => {
    const conn = scoped.connection
    if (conn === undefined || conn === null || conn.fetch === undefined) return
    const effect =
      typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    try {
      effect(
        () =>
          conn.fetch.register({
            path: STATE_PATH,
            methods: ['GET', 'POST'],
            requestBody: 'buffered',
            fetch: (request) => handleStateRequest(request, updater),
          }),
        'plugin-updater: state route',
      )
    } catch (error) {
      logger.warn(`state route registration skipped: ${messageOf(error)}`)
    }
  })
}
