// JSON client for the console page. Endpoints live under ./api/ (same origin),
// answered by the plugin's /dsh-horon/api/* route (console_api.py).

const BASE = 'api/'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function request(path, options) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { accept: 'application/json', ...(options?.headers ?? {}) },
  })
  const text = await res.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) {
    const detail = body && typeof body.detail === 'string' ? body.detail : text.slice(0, 300)
    throw new ApiError(res.status, detail || `HTTP ${res.status}`)
  }
  return body
}

const sessionQuery = (session) => `session_id=${encodeURIComponent(session ?? '')}`

export const api = {
  sessions: () => request('sessions'),
  graph: (session) => request(`graph?${sessionQuery(session)}`),
  concept: (id, session) => request(`concepts/${encodeURIComponent(id)}?${sessionQuery(session)}`),
  neighborhood: (id, session) => request(`neighborhood/${encodeURIComponent(id)}?${sessionQuery(session)}`),
  search: (q) => request(`concepts/search?q=${encodeURIComponent(q)}`),
  reviews: () => request('reviews'),
  approve: (id) => request(`reviews/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
  rollback: (id) => request(`reviews/${encodeURIComponent(id)}/rollback`, { method: 'POST' }),
  audit: () => request('audit', { method: 'POST' }),
}
