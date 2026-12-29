import { isAgentId, isRecord, validVersion } from '../../shared/agents/validation.ts'
import type { AgentRef } from '../../shared/agents/types.ts'
import { isAgentOwner, isAgentSameOrigin, resolveAgentDirectory } from '../agents/access.ts'
import { AgentError, badAgentRequest } from '../agents/errors.ts'
import type { AgentService } from '../agents/service.ts'
import type { HostCtx } from '../types.ts'
import type { HandlerMap, HttpHandler } from './types.ts'
import { fail, ok } from './types.ts'

export const AGENTS_API_PREFIX = '/context-domains/api/agents'

function id(value: unknown): string {
  if (!isAgentId(value)) throw badAgentRequest('Preset ID 格式无效。')
  return value
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,160}$/.test(value)) {
    throw badAgentRequest('标识格式无效。')
  }
  return value
}

function version(value: unknown): number {
  if (!validVersion(value)) throw badAgentRequest('Preset 版本号无效。')
  return value
}

function ref(value: unknown): AgentRef {
  if (!isRecord(value)) throw badAgentRequest('请选择 Preset 版本。')
  return { id: id(value.id), version: version(value.version) }
}

function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw badAgentRequest('需要提供草稿修订号。')
  }
  return value
}

function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw badAgentRequest('需要有效的预览摘要。')
  }
  return value
}

function prompt(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value, 'utf8') > 16384 || value.includes('\u0000')) {
    throw badAgentRequest('请提供不超过 16 KiB 的任务文字。')
  }
  return value
}

export function createAgentHandlers(ctx: HostCtx, service: AgentService | undefined): HandlerMap {
  if (!service) return {}
  const directory = (input: { cwd?: unknown; workspaceId?: unknown }) =>
    input.cwd === undefined && input.workspaceId === undefined ? undefined : resolveAgentDirectory(ctx, input)

  const handle = (
    task: (url: URL, body: Record<string, unknown>) => unknown | Promise<unknown>,
  ): HttpHandler => async (req, res, url, raw, peer) => {
    if (!isAgentOwner(peer)) {
      fail(res, 403, 'agent-owner-required', '只有宿主所有者可以访问自定义 Preset。')
      return
    }
    if ((req.method === 'POST' || url.pathname === `${AGENTS_API_PREFIX}/profiles`) && !isAgentSameOrigin(req)) {
      fail(res, 403, 'origin-forbidden', '此自定义 Preset 接口仅接受同源请求。')
      return
    }
    try {
      if (!isRecord(raw)) throw badAgentRequest('请求需要一个 JSON 对象。')
      ok(res, await task(url, raw))
    } catch (error) {
      if (error instanceof AgentError) fail(res, error.status, error.code, error.message)
      else fail(res, 500, 'internal', '无法处理自定义 Preset 请求。')
    }
  }

  return {
    'GET /agents/catalog': handle(async (url) => {
      const session = url.searchParams.get('sessionId')
      if (session === null) return service.catalog()
      return service.catalog(undefined, identifier(session))
    }),
    'POST /agents/catalog': handle(async (_url, body) => service.catalog(await directory(body))),
    'GET /agents/list': handle(() => service.list()),
    'GET /agents/profiles': handle(() => service.profiles()),
    'POST /agents/create-profile': handle((_url, body) => {
      if (Object.keys(body).some((key) => key !== 'name')) throw badAgentRequest('创建 Profile 只接受名称。')
      return service.createProfile(body.name)
    }),
    'POST /agents/copy-to-profile': handle((_url, body) => service.copyToProfile(
      id(body.id), revision(body.expectedRevision), body.targetProfile,
      body.version === undefined ? undefined : version(body.version),
    )),
    'GET /agents/detail': handle((url) => {
      const selected = url.searchParams.get('version')
      return service.detail(id(url.searchParams.get('id')), selected === null ? undefined : version(Number(selected)))
    }),
    'POST /agents/preview': handle(async (_url, body) => service.preview(body.definition, await directory(body))),
    'POST /agents/save': handle((_url, body) => service.save(body.definition, revision(body.expectedRevision), body.source === 'agent' ? 'agent' : 'human')),
    'POST /agents/import': handle((_url, body) => service.copyPreset(identifier(body.presetId), id(body.id))),
    'POST /agents/activate': handle((_url, body) => {
      const args = [id(body.id), revision(body.expectedRevision), digest(body.digest)] as const
      return service.once('activate', identifier(body.requestId), args, () => service.activate(...args))
    }),
    'POST /agents/archive': handle((_url, body) => service.change(id(body.id), revision(body.expectedRevision), 'archive')),
    'POST /agents/restore': handle((_url, body) => service.change(id(body.id), revision(body.expectedRevision), 'restore',
      body.version === undefined ? undefined : version(body.version))),
    'POST /agents/delete': handle((_url, body) => service.change(id(body.id), revision(body.expectedRevision), 'delete')),
    'POST /agents/launch': handle((_url, body) => {
      const target = { id: id(body.id), version: version(body.version) }
      const directoryInput = { cwd: body.cwd, workspaceId: body.workspaceId }
      const requestId = identifier(body.requestId)
      return service.once('launch', requestId, { target, directoryInput }, async () =>
        service.launch(requestId, target, await resolveAgentDirectory(ctx, directoryInput)))
    }),
    'POST /agents/try-child': handle((_url, body) => {
      if (body.parent === undefined) {
        const args = [identifier(body.parentSessionId), ref(body.child), prompt(body.prompt)] as const
        return service.once('try-child', identifier(body.requestId), args, () => service.dynamicTrial(...args))
      }
      const args = [identifier(body.parentSessionId), ref(body.parent), ref(body.child), prompt(body.prompt)] as const
      return service.once('try-child', identifier(body.requestId), args, () => service.trial(...args))
    }),
    'GET /agents/sessions': handle((url) => {
      const child = url.searchParams.get('child')
      return child === null ? service.sessions()
        : service.trialParents({ id: id(child), version: version(Number(url.searchParams.get('version'))) })
    }),
    'GET /agents/inspect': handle((url) => service.inspect(identifier(url.searchParams.get('sessionId')))),
    'GET /agents/workspaces': handle(() => service.workspaces()),
    'POST /agents/workspace-preset': handle((_url, body) => {
      const preset = body.presetId === undefined || body.presetId === null ? null : body.presetId
      if (preset !== null && typeof preset !== 'string') throw badAgentRequest('Preset 标识无效。')
      return service.setWorkspacePreset(workspaceKey(body.workspaceId), preset)
    }),
  }
}

function workspaceKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(value)) {
    throw badAgentRequest('工作区标识无效。')
  }
  return value
}
