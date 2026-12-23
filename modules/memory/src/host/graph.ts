/** 驾驶舱图谱接口（旧包 index.js 的 graph 段）：`graph.py` 直接读 Horon DB，不经 HTTP 服务。 */
import { moduleFile } from './paths.ts'
import { httpError } from './http.ts'
import { log, type Settings } from './config.ts'
import { ensureLocalRuntime, localStatus, runLocalScript } from './local.ts'

const GRAPH_TIMEOUT_MS = 120_000
const GRAPH_SESSION_MAX_CHARS = 128
const GRAPH_STDERR_SNIPPET = 2000
const GRAPH_SESSION_DEFAULT = 'devonly'
// Session ids come from the cockpit query string; accept the same conservative shape as DSH
// session ids (UUIDs, adapter names) and reject separators / control characters.
const GRAPH_SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/

export function graphSession(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') return GRAPH_SESSION_DEFAULT
  if (value.length > GRAPH_SESSION_MAX_CHARS)
    throw httpError(400, `session must be at most ${GRAPH_SESSION_MAX_CHARS} characters`)
  if (!GRAPH_SESSION_RE.test(value)) throw httpError(400, 'session contains unsupported characters')
  return value
}

function stderrSnippet(text: unknown): string {
  const value = typeof text === 'string' ? text.trim() : ''
  if (value.length <= GRAPH_STDERR_SNIPPET) return value
  return `…${value.slice(-GRAPH_STDERR_SNIPPET)}`
}

export async function runGraph(s: Settings, rawSession: unknown): Promise<any> {
  const session = graphSession(rawSession)
  const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
  if (!state.ready) {
    const error = httpError(503, state.notReady ?? 'Horon runtime is not ready') as any
    error.local = localStatus(s.local)
    throw error
  }
  const result = await runLocalScript(
    s.local,
    s.models,
    moduleFile('graph.py'),
    ['--session', session],
    { timeoutMs: GRAPH_TIMEOUT_MS },
  )
  const stderr = stderrSnippet(result.err)
  if (result.timedOut === true) {
    const error = httpError(500, `graph.py timed out after ${GRAPH_TIMEOUT_MS} ms`) as any
    error.details = { code: result.code ?? null, timedOut: true, stderr }
    throw error
  }
  if (result.code !== 0) {
    const error = httpError(
      500,
      `graph.py exited with code ${result.code ?? 'unknown'}${stderr ? `: ${stderr}` : ''}`,
    ) as any
    error.details = { code: result.code ?? null, stderr }
    throw error
  }
  let payload: any
  try {
    payload = JSON.parse(result.out)
  } catch {
    const error = httpError(500, `graph.py returned invalid JSON${stderr ? `: ${stderr}` : ''}`) as any
    error.details = { code: result.code ?? 0, stderr }
    throw error
  }
  if (
    payload === null ||
    typeof payload !== 'object' ||
    !Array.isArray(payload.nodes) ||
    !Array.isArray(payload.links)
  ) {
    const error = httpError(500, 'graph.py returned an unexpected graph shape') as any
    error.details = { code: result.code ?? 0, stderr }
    throw error
  }
  return payload
}
