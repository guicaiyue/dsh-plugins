import { isAgentOwner, isAgentSameOrigin } from '../agents/access.ts'
import { readSkillCatalog } from '../catalog.ts'
import { PRESET_SKILL_NAME, sessionPresetOf } from '../preset-hide.ts'
import { loggerOf, type HostCtx } from '../types.ts'
import { fail, ok, type HandlerMap, type HttpDeps, type HttpHandler, type HttpRequest, type HttpResponse } from './types.ts'

const staleBinding = Symbol('stale skill preset binding')

const retired: HttpHandler = async (_req, res) => fail(
  res, 410, 'skill-preset-retired', '会话技能名单已退役。请在 Preset 的技能分组配置或复制历史名单。',
)

function canRecover(req: HttpRequest, res: HttpResponse, peer: unknown): boolean {
  if (!isAgentOwner(peer)) {
    fail(res, 403, 'agent-owner-required', '只有宿主所有者可以管理历史技能限制。')
    return false
  }
  if (req.method === 'POST' && !isAgentSameOrigin(req)) {
    fail(res, 403, 'origin-forbidden', '仅接受同源的恢复请求。')
    return false
  }
  return true
}

export function createPresetHandlers(ctx: HostCtx, deps: HttpDeps): HandlerMap {
  const { store, presetMasker } = deps
  const log = loggerOf(deps.logger ?? ctx.logger)

  const handlers: HandlerMap = {
    'POST /preset-skills/toggle': async (req, res, _url, body, peer) => {
      const name = typeof body?.name === 'string' ? body.name : ''
      if (!PRESET_SKILL_NAME.test(name) && !store.document().hiddenPresetSkills.includes(name)) {
        fail(res, 400, 'bad-request', 'name must be a kebab-case skill name')
        return
      }
      if (body?.enabled !== true) {
        fail(res, 410, 'preset-skill-hide-retired', '全局软隐藏仅可恢复历史记录。请在 Preset 的技能分组配置技能。')
        return
      }
      if (!canRecover(req, res, peer)) return
      await store.mutate((doc) => {
        doc.hiddenPresetSkills = doc.hiddenPresetSkills.filter((row) => row !== name)
      }, 'preset-skills')
      await presetMasker?.applyAll?.()
      ok(res, { name, enabled: true, mask: presetMasker?.status?.() ?? null })
    },

    'GET /presets': async (req, res, url, _body, peer) => {
      const sessionId = url.searchParams.get('sessionId') ?? ''
      if (url.searchParams.get('binding') === '1') {
        if (!canRecover(req, res, peer)) return
        const doc = await store.read()
        const binding = Object.hasOwn(doc.sessionPresets, sessionId) ? sessionPresetOf(doc, sessionId) : null
        ok(res, { binding })
        return
      }
      const doc = store.document()
      const selected = sessionId && Object.hasOwn(doc.sessionPresets ?? {}, sessionId) ? doc.sessionPresets[sessionId] ?? '' : ''
      // 每条预设里有多少隐藏项是真的能在标准模式会话看到的；0 表示这个预设对标准会话没有效果。
      // 读目录失败就不给这个字段，页面退回只显示隐藏条数，不拿 0 冒充结论。
      let standardNames: Set<string> | null = null
      try {
        const merged = await readSkillCatalog(ctx)
        standardNames = new Set(
          (merged.skills ?? [])
            .filter((skill) => {
              const scopes = Array.isArray(skill.scopes) ? skill.scopes : []
              return scopes.length === 0 || scopes.includes('*') || scopes.includes('standard')
            })
            .map((skill) => skill.name),
        )
      } catch (error) {
        log('warn', `presets: reading catalog failed: ${(error as Error)?.message ?? String(error)}`)
      }
      ok(res, {
        presets: (doc.skillPresets ?? []).map((preset) => {
          const keep = [...(Array.isArray(preset.keep) ? preset.keep : Array.isArray(preset.hidden) ? preset.hidden : [])]
          return {
            id: preset.id,
            name: preset.name,
            ...(typeof preset.description === 'string' && preset.description !== ''
              ? { description: preset.description }
              : {}),
            keep,
            at: preset.at,
            ...(standardNames === null
              ? {}
              : { standardKeep: keep.filter((name) => standardNames.has(name)).length }),
          }
        }),
        selected,
      })
    },

    'POST /presets/save': retired,
    'POST /presets/delete': retired,

    'POST /session-preset': async (req, res, _url, body, peer) => {
      const { sessionId, presetId, expectedPresetId } = body ?? {}
      if (typeof sessionId !== 'string' || sessionId === '') {
        fail(res, 400, 'bad-request', 'sessionId is required')
        return
      }
      if (presetId !== '') {
        if (typeof presetId === 'string') await retired(req, res, _url, body, peer)
        else fail(res, 400, 'bad-request', '明确传入空 presetId 才能解除历史名单。')
        return
      }
      if (!canRecover(req, res, peer)) return
      if (typeof expectedPresetId !== 'string' || expectedPresetId === '') {
        fail(res, 400, 'bad-request', '请先读取历史名单绑定，确认后解除。')
        return
      }
      try {
        await store.mutate((doc) => {
          if (!Object.hasOwn(doc.sessionPresets, sessionId) || doc.sessionPresets[sessionId] !== expectedPresetId) throw staleBinding
          delete doc.sessionPresets[sessionId]
        }, 'session-presets')
      } catch (error) {
        if (error !== staleBinding) throw error
        fail(res, 409, 'legacy-binding-changed', '历史名单绑定已变化，请重新读取。')
        return
      }
      await presetMasker?.applyAll?.()
      ok(res, { sessionId, presetId, mask: presetMasker?.status?.() ?? null })
    },
  }
  return handlers
}
