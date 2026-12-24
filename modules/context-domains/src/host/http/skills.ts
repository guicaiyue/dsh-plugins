/**
 * `POST /skills/toggle`（用户 skill 目录搬运）、`POST /plugins/toggle`、
 * `POST /plugins/link`（provider↔插件行手工绑定）与 `POST /skill/read`（读 skill 正文）。
 *
 * 插件开关交给宿主 `pluginManager.setPluginEnabled`；本插件只记录「是我关的」
 * （`disabledPlugins`），页面据此能再打开。失败/被覆盖都要如实回错误码，不能假成功。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { presetScopes, readSkillCatalog, readSkills } from '../catalog.ts'
import type { CatalogSkill } from '../catalog.ts'
import { migrateLegacyState, resolveToggleTarget } from '../legacy.ts'
import { listPluginInfos, setPluginEnabled } from '../plugins.ts'
import { disableUserSkill, disabledDir, enableUserSkill } from '../skills.ts'
import type { HostCtx } from '../types.ts'
import { fail, ok, type HandlerMap, type HttpDeps, type HttpRequest, type HttpResponse } from './types.ts'

/** 读一个 skill 的正文：优先磁盘上的 SKILL.md；文件型不到的再走 skill 注册表 `get()`。 */
async function readSkillContent(
  ctx: HostCtx,
  deps: HttpDeps,
  name: string,
  cwd: string,
  res: HttpResponse,
): Promise<void> {
  const merged = await readSkillCatalog(ctx)
  let skill: CatalogSkill | undefined = merged.skills.find((item) => item.name === name)
  // 项目级 skill 不在全局目录里：带 cwd 按 preset 作用域再找一遍
  if (skill === undefined && cwd !== '') {
    for (const scope of [undefined, ...(await presetScopes(ctx)).map((item) => item.key)]) {
      const snapshot = await readSkills(ctx, scope === undefined ? { cwd } : { cwd, scope })
      const hit = snapshot.items.find((item) => item.name === name && item.level === 'project')
      if (hit !== undefined) {
        skill = hit
        break
      }
    }
  }
  if (skill === undefined) {
    // 已关闭的 skill：正文还躺在 disabled 目录里
    const row = (deps.store.document().disabledSkills ?? []).find((item) => item.name === name)
    if (row !== undefined) {
      const file = path.join(disabledDir(row.root), name, 'SKILL.md')
      const content = await fs.readFile(file, 'utf8').catch(() => null)
      if (content !== null) {
        ok(res, { name, path: file, content, source: 'disabled' })
        return
      }
    }
    fail(res, 404, 'skill-not-found', `没有这个 skill：${name}`)
    return
  }
  if (typeof skill.path === 'string' && skill.path !== '') {
    const content = await fs.readFile(skill.path, 'utf8').catch(() => null)
    if (content !== null) {
      ok(res, { name, path: skill.path, content, source: 'file' })
      return
    }
  }
  const skills = ctx.get?.('skills') as
    | { get?: (name: string, options: unknown) => Promise<{ content?: unknown } | undefined> }
    | undefined
  if (skills !== undefined && typeof skills.get === 'function') {
    const wanted = new Set(skill.scopes ?? [])
    const scopes = (await presetScopes(ctx)).filter((scope) => wanted.has(scope.id))
    const candidates: Array<string | undefined> = [...scopes.map((scope) => scope.key), undefined]
    for (const scope of candidates) {
      const definition = await skills
        .get(name, scope === undefined ? {} : { scope })
        .catch(() => undefined)
      if (typeof definition?.content === 'string' && definition.content !== '') {
        ok(res, { name, path: skill.path, content: definition.content, source: 'provider' })
        return
      }
    }
  }
  fail(res, 404, 'skill-unreadable', `${name} 没有可读的正文`)
}

export function createSkillHandlers(ctx: HostCtx, deps: HttpDeps): HandlerMap {
  const { store } = deps
  const handlers: HandlerMap = {
    /** 用户级 skill 开关：搬目录进 / 出 disabled 目录。 */
    'POST /skills/toggle': async (_req, res, _url, body) => {
      const root = typeof body.root === 'string' ? body.root : ''
      const name = typeof body.name === 'string' ? body.name : ''
      const enabled = body.enabled === true
      if (root === '' || name === '') {
        fail(res, 400, 'bad-request', 'root and name are required')
        return
      }
      if (enabled) await enableUserSkill({ root, name })
      else await disableUserSkill({ root, name })
      await store.mutate((doc) => {
        const rows = doc.disabledSkills ?? []
        const index = rows.findIndex((row) => row.root === root && row.name === name)
        if (enabled) {
          if (index >= 0) rows.splice(index, 1)
        } else if (index < 0) {
          rows.push({ root, name, at: Date.now() })
        }
        doc.disabledSkills = rows
      }, 'skills')
      ok(res, { root, name, enabled })
    },

    /** 插件开关：交给宿主插件管理器；本插件只记录「是我关的」，页面据此能再打开。 */
    'POST /plugins/toggle': async (_req, res, _url, body) => {
      const provider = typeof body.provider === 'string' ? body.provider : ''
      const entryId = typeof body.entryId === 'string' ? body.entryId : ''
      const enabled = body.enabled === true
      if (provider === '' || entryId === '') {
        fail(res, 400, 'bad-request', 'provider and entryId are required')
        return
      }
      const moduleName = typeof body.moduleName === 'string' ? body.moduleName : undefined
      // 旧八包的开关先按别名解析到新行（解析成功顺手写回）：旧 provider 与新行都能启停。
      const listed = await listPluginInfos(ctx)
      await migrateLegacyState(store, { infos: listed.infos, pluginsAvailable: listed.available })
      const target = resolveToggleTarget({ provider, entryId, moduleName, enabled, infos: listed.infos })
      if (target.refusal !== undefined) {
        fail(res, 409, 'legacy-shell-conflict', target.refusal)
        return
      }
      // 记录里尽量带上模块名：页面要它显示「哪一行」，解析出的行信息比入参更准。
      const rowModuleName =
        target.moduleName ??
        listed.infos.find((info) => info.entryId === target.entryId)?.moduleName ??
        moduleName
      const result = await setPluginEnabled(ctx, target.entryId, enabled)
      const application = result?.application
      if (application === 'failed' || application === 'cancelled') {
        fail(res, 409, 'plugin-toggle-failed', result?.error?.message ?? '插件管理器拒绝了这次变更')
        return
      }
      if (application === 'overridden') {
        fail(res, 409, 'plugin-toggle-overridden', '这次变更被更高优先级的 profile 覆盖，未生效')
        return
      }
      const pending = application === 'restart-required'
      await store.mutate((doc) => {
        const rows = doc.disabledPlugins ?? []
        // 旧 provider 与解析后的新行是同一个开关：两边都算「同一条记录」。
        const same = new Set([provider, target.provider])
        const index = rows.findIndex((row) => same.has(row.provider))
        const current = rows[index]
        if (enabled) {
          if (index >= 0) rows.splice(index, 1)
        } else if (index < 0) {
          const row: { provider: string; entryId: string; at: number; pending: boolean; moduleName?: string } = {
            provider: target.provider,
            entryId: target.entryId,
            at: Date.now(),
            pending,
          }
          if (rowModuleName !== undefined) row.moduleName = rowModuleName
          rows.push(row)
        } else if (current !== undefined && pending !== (current.pending === true)) {
          rows[index] = { ...current, pending }
        }
        doc.disabledPlugins = rows
      }, 'plugins')
      ok(res, {
        provider,
        enabled,
        pending,
        application,
        restartReason: result?.restartReason,
        result,
        migrated: target.migrated,
        resolved: { provider: target.provider, entryId: target.entryId },
      })
    },

    /**
     * 手工绑定：provider 名和包名对不上时，让用户指定它属于哪个插件行。
     * entryId 传空字符串表示解除绑定。
     */
    'POST /plugins/link': async (_req, res, _url, body) => {
      const provider = typeof body.provider === 'string' ? body.provider : ''
      const entryId = typeof body.entryId === 'string' ? body.entryId : ''
      if (provider === '') {
        fail(res, 400, 'bad-request', 'provider is required')
        return
      }
      // 手工绑定同理解析：旧 provider / 旧 entryId 换成新行，已有新绑定优先。
      const listed = await listPluginInfos(ctx)
      await migrateLegacyState(store, { infos: listed.infos, pluginsAvailable: listed.available })
      const target = resolveToggleTarget({ provider, entryId, enabled: true, infos: listed.infos })
      await store.mutate((doc) => {
        const map = doc.providerPlugins ?? {}
        if (target.entryId === '') {
          delete map[provider]
          delete map[target.provider]
        } else map[target.provider] = target.entryId
        doc.providerPlugins = map
      }, 'plugins')
      ok(res, { provider: target.provider, entryId: target.entryId })
    },

    /**
     * 读一个 skill 的正文：优先读磁盘上的 SKILL.md；文件型不到的（插件 provider 注册的
     * 虚拟 skill）再走 skill 注册表 `get()`。名字必须在当前目录里，或者属于本插件关掉的
     * skill——不接受任意路径。
     */
    'POST /skill/read': async (_req: HttpRequest, res, _url, body) => {
      const name = typeof body.name === 'string' ? body.name : ''
      const cwd = typeof body.cwd === 'string' ? body.cwd : ''
      if (name === '') {
        fail(res, 400, 'bad-request', 'name is required')
        return
      }
      await readSkillContent(ctx, deps, name, cwd, res)
    },
  }
  return handlers
}
