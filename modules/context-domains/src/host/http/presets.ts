/**
 * 「技能预设」四条 + 预设级 skill 软隐藏开关（`POST /preset-skills/toggle`）。
 *
 * 预设 = 名字 + 可选说明 + 保留名单（`keep`，只限制 skill）；旧客户端可能还发 `hidden`，
 * 兼容读作 `keep`。改预设 / 删预设 / 改会话选择都会立刻重算在线 agent 的遮罩
 * （失败记在 `mask` 状态里，不把这次写入整个回滚）。
 */
import { readSkillCatalog } from '../catalog.ts'
import { PRESET_SKILL_NAME } from '../preset-hide.ts'
import type { SkillPresetRow } from '../store.ts'
import { loggerOf, type HostCtx } from '../types.ts'
import { fail, httpError, ok, type HandlerMap, type HttpDeps } from './types.ts'

/** 技能预设输入校验：名称 / 说明 / 保留名单（keep；旧客户端可能还发 hidden）。 */
function readPresetDraft(body: Record<string, unknown>): { name: string; description: string; keep: string[] } {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (name === '') throw httpError('预设名称不能为空', 400)
  if (name.length > 120) throw httpError('预设名称最长 120 字', 400)
  if (description.length > 500) throw httpError('预设说明最长 500 字', 400)
  const keep: string[] = []
  const source = Array.isArray(body.keep) ? body.keep : Array.isArray(body.hidden) ? body.hidden : []
  for (const item of source) {
    if (typeof item !== 'string') throw httpError('keep 只能包含 skill 名字', 400)
    if (!PRESET_SKILL_NAME.test(item)) throw httpError(`非法的 skill 名：${item}`, 400)
    if (!keep.includes(item)) keep.push(item)
  }
  return { name, description, keep }
}

const newPresetId = (): string =>
  `skill-preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export function createPresetHandlers(ctx: HostCtx, deps: HttpDeps): HandlerMap {
  const { store, presetMasker } = deps
  const log = loggerOf(deps.logger ?? ctx.logger)

  const handlers: HandlerMap = {
    /**
     * 预设级 skill 的软隐藏：不搬文件、不改 preset 声明，只在每个 agent 的 scope 里
     * 重投同名 modelInvocable:false 的 stub。文件仍在盘上（扫描可见）；模型目录与
     * skill 工具看不到；用户 /name 仍拿得到真实正文。
     */
    'POST /preset-skills/toggle': async (_req, res, _url, body) => {
      const name = typeof body.name === 'string' ? body.name : ''
      const enabled = body.enabled === true
      if (!PRESET_SKILL_NAME.test(name)) {
        fail(res, 400, 'bad-request', 'name must be a kebab-case skill name')
        return
      }
      await store.mutate((doc) => {
        const rows = (doc.hiddenPresetSkills ?? []).filter((row): row is string => typeof row === 'string')
        const index = rows.indexOf(name)
        if (enabled) {
          if (index >= 0) rows.splice(index, 1)
        } else if (index < 0) {
          rows.push(name)
        }
        doc.hiddenPresetSkills = rows
      }, 'preset-skills')
      // 立即重算在线 agent 的遮罩；失败记在 status 里，不把这次开关整个回滚。
      await presetMasker?.applyAll?.()
      ok(res, { name, enabled, mask: presetMasker?.status?.() ?? null })
    },

    /** 技能预设列表；带 ?sessionId= 时同时返回该会话选中的预设 id（新会话下拉要用）。 */
    'GET /presets': async (_req, res, url) => {
      const doc = store.document()
      const sessionId = typeof url?.searchParams?.get === 'function' ? url.searchParams.get('sessionId') : null
      const selected =
        typeof sessionId === 'string' && sessionId !== '' ? (doc.sessionPresets?.[sessionId] ?? '') : ''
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

    /** 新建 / 编辑技能预设。id 为空是新建，否则更新对应预设。 */
    'POST /presets/save': async (_req, res, _url, body) => {
      const id = typeof body.id === 'string' ? body.id : ''
      const draft = readPresetDraft(body)
      const saved = await store.mutate((doc) => {
        const rows = (doc.skillPresets ?? []).filter((row) => row !== null && typeof row === 'object')
        const clash = rows.find((row) => row.id !== id && row.name === draft.name)
        if (clash !== undefined) throw httpError(`已有同名预设：${draft.name}`, 409)
        const now = Date.now()
        if (id === '') {
          const preset: SkillPresetRow = {
            id: newPresetId(),
            name: draft.name,
            ...(draft.description === '' ? {} : { description: draft.description }),
            keep: draft.keep,
            at: now,
          }
          doc.skillPresets = [...rows, preset]
          return preset
        }
        const index = rows.findIndex((row) => row.id === id)
        if (index < 0) throw httpError(`预设不存在：${id}`, 404)
        const existing = rows[index]
        const preset: SkillPresetRow = {
          id: existing?.id ?? id,
          name: draft.name,
          ...(draft.description === '' ? {} : { description: draft.description }),
          keep: draft.keep,
          at: existing?.at ?? now,
        }
        doc.skillPresets = rows.map((row, rowIndex) => (rowIndex === index ? preset : row))
        return preset
      }, 'skill-presets')
      await presetMasker?.applyAll?.()
      ok(res, { preset: saved, mask: presetMasker?.status?.() ?? null })
    },

    /** 删除技能预设；挂在它上面的会话选择一并清掉（这些会话会自动回到不限制）。 */
    'POST /presets/delete': async (_req, res, _url, body) => {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') {
        fail(res, 400, 'bad-request', 'id is required')
        return
      }
      const result = await store.mutate((doc) => {
        const rows = (doc.skillPresets ?? []).filter((row) => row?.id !== id)
        if (rows.length === (doc.skillPresets ?? []).length) throw httpError(`预设不存在：${id}`, 404)
        doc.skillPresets = rows
        let removedSessions = 0
        for (const [sessionId, presetId] of Object.entries(doc.sessionPresets ?? {})) {
          if (presetId !== id) continue
          delete doc.sessionPresets[sessionId]
          removedSessions += 1
        }
        return { id, removedSessions }
      }, 'skill-presets')
      await presetMasker?.applyAll?.()
      ok(res, { ...result, mask: presetMasker?.status?.() ?? null })
    },

    /** 新会话选择 / 清除技能预设。改完立刻对在线会话重算遮罩。 */
    'POST /session-preset': async (_req, res, _url, body) => {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
      const presetId = typeof body.presetId === 'string' ? body.presetId : ''
      if (sessionId === '') {
        fail(res, 400, 'bad-request', 'sessionId is required')
        return
      }
      if (presetId !== '') {
        const exists = (store.document().skillPresets ?? []).some((preset) => preset?.id === presetId)
        if (!exists) {
          fail(res, 404, 'preset-not-found', `预设不存在：${presetId}`)
          return
        }
      }
      await store.mutate((doc) => {
        doc.sessionPresets ??= {}
        if (presetId === '') delete doc.sessionPresets[sessionId]
        else doc.sessionPresets[sessionId] = presetId
      }, 'session-presets')
      await presetMasker?.applyAll?.()
      ok(res, { sessionId, presetId })
    },
  }
  return handlers
}
