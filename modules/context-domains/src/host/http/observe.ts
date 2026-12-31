import { isAgentOwner } from '../agents/access.ts'
import { listObserveSessions, readObserveSession, SESSION_ID_PATTERN, readObserveSkillContent, SKILL_NAME_PATTERN } from '../observe/read.ts'
import type { HostCtx } from '../types.ts'
import { fail, ok, type HandlerMap, type HttpHandler } from './types.ts'

/** 会话观测的两条只读路由：仅宿主所有者（isAgentOwner），沿用 `{ ok, value }` 信封。 */
export function createObserveHandlers(ctx: HostCtx, blankCache?: import('../observe/blank-check.ts').BlankVerificationCache, titleCache?: import('../observe/title-fill.ts').TitleCache): HandlerMap {
  const ownerOnly = (task: HttpHandler): HttpHandler => async (req, res, url, body, peer) => {
    if (!isAgentOwner(peer)) {
      fail(res, 403, 'agent-owner-required', '只有宿主所有者可以访问会话观测。')
      return
    }
    try {
      await task(req, res, url, body, peer)
    } catch {
      fail(res, 500, 'internal', '会话观测读取失败。')
    }
  }

  return {
    'GET /observe/sessions': ownerOnly(async (_req, res) => {
      ok(res, await listObserveSessions(ctx, undefined, blankCache !== undefined ? { cache: blankCache } : {}, titleCache !== undefined ? { cache: titleCache } : {}))
    }),
    'GET /observe/session': ownerOnly(async (_req, res, url) => {
      const sessionId = url.searchParams.get('sessionId')
      if (sessionId === null || !SESSION_ID_PATTERN.test(sessionId)) {
        fail(res, 400, 'bad-request', 'sessionId 格式无效。')
        return
      }
      const result = await readObserveSession(ctx, sessionId)
      if (!result.found || result.detail === undefined) {
        fail(res, 404, 'not-found', '找不到指定会话。')
        return
      }
      ok(res, result.detail)
    }),
    'GET /observe/skill': ownerOnly(async (_req, res, url) => {
      const name = url.searchParams.get('name')
      if (name === null || !SKILL_NAME_PATTERN.test(name)) {
        fail(res, 400, 'bad-request', 'name 格式无效（须字母数字开头，仅含字母数字与 . _ -，最长 128 字符）。')
        return
      }
      const cwd = url.searchParams.get('cwd')
      if (cwd !== null && cwd.length > 4096) {
        fail(res, 400, 'bad-request', 'cwd 长度不能超过 4096 字符。')
        return
      }
      ok(res, await readObserveSkillContent(ctx, name, cwd === null ? undefined : cwd))
    }),
    'GET /observe/preset': ownerOnly(async (_req, res, url) => {
      const sessionId = url.searchParams.get('sessionId')
      if (sessionId === null || !SESSION_ID_PATTERN.test(sessionId)) {
        fail(res, 400, 'bad-request', 'sessionId 格式无效。')
        return
      }
      const { readObservePresetCheck } = await import('../observe/preset-check.ts')
      const result = await readObservePresetCheck(ctx, sessionId)
      if (!result.found || result.value === undefined) {
        fail(res, 404, 'not-found', '找不到指定会话。')
        return
      }
      ok(res, result.value)
    }),
  }
}
