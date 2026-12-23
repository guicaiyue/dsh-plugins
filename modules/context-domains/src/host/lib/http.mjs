// HTTP API：Client 半边没有 typert 代码生成，所以走同源 fetch + 前缀路由
// （dsh-file-activity / horon-web 同款）。全部端点前置信任栅栏。
//
// 端点只有三个：健康检查、skill 目录、压缩阈值。领域（domains）相关的路由随概念一起删除。
import { clampBudgetTokens, MAX_TOKENS, MIN_TOKENS, STEP_TOKENS } from './compaction.mjs'
import { VERSION } from './version.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { countByLevel, presetScopes, readSkillCatalog, readSkills } from './catalog.mjs'
import { disableUserSkill, disabledDir, enableUserSkill, listDisabledOnDisk, locateUserSkill } from './skills.mjs'
import { groupSkillsByPlugin, listPluginInfos, matchPlugin, setPluginEnabled } from './plugins.mjs'
import { liveCwds, projectRootOf } from './projects.mjs'
import { PRESET_SKILL_NAME } from './preset-hide.mjs'

const PREFIX = '/context-domains/api'
const MAX_BODY_BYTES = 512 * 1024

function sendJson(res, status, payload) {
  if (res.headersSent) return
  res.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(payload))
}

const ok = (res, value) => sendJson(res, 200, { ok: true, value })
const fail = (res, status, code, message) =>
  sendJson(res, status, { ok: false, error: { code, message } })

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('body is not valid JSON'), { status: 400 })
  }
}

export function registerHttp(ctx, deps) {
  const { store, budget, presetMasker, logger } = deps
  const log = (level, message) => {
    const fn = logger?.[level]
    if (typeof fn === 'function') fn.call(logger, `[context-domains] ${message}`)
  }

  /** 技能预设输入校验：名称 / 说明 / 保留名单（keep；旧客户端可能还发 hidden）。 */
  function readPresetDraft(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (name === '') throw Object.assign(new Error('预设名称不能为空'), { status: 400 })
    if (name.length > 120) throw Object.assign(new Error('预设名称最长 120 字'), { status: 400 })
    if (description.length > 500) throw Object.assign(new Error('预设说明最长 500 字'), { status: 400 })
    const keep = []
    const source = Array.isArray(body.keep) ? body.keep : Array.isArray(body.hidden) ? body.hidden : []
    for (const item of source) {
      if (typeof item !== 'string') throw Object.assign(new Error('keep 只能包含 skill 名字'), { status: 400 })
      if (!PRESET_SKILL_NAME.test(item))
        throw Object.assign(new Error(`非法的 skill 名：${item}`), { status: 400 })
      if (!keep.includes(item)) keep.push(item)
    }
    return { name, description, keep }
  }

  const newPresetId = () =>
    `skill-preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

  /**
   * skill 目录。第一版只列非项目级（project 由会话 cwd 决定，驾驶舱没有 cwd）；
   * 计数里保留 project 的数量，页面用它提示「另有 N 条项目级未列出」。
   */
  async function catalog(url) {
    const merged = await readSkillCatalog(ctx)
    const counts = countByLevel(merged.skills)
    const skills = merged.skills
      .filter((skill) => skill.level !== 'project')
      .map((skill) =>
        skill.level === 'user' ? { ...skill, root: locateUserSkill(skill.path)?.root ?? 'dsh' } : skill,
      )
    const { available: pluginsAvailable, infos, error: pluginsError } = await listPluginInfos(ctx)
    const doc = store.document()
    // 预设级软隐藏：名单独立于 skill 目录存在，页面据此把开关画成「关」；
    // 目录里已经看不到的名字也保留下来（orphan），否则关掉之后就没有入口再打开。
    const hiddenPreset = new Set(
      (doc.hiddenPresetSkills ?? []).filter((name) => typeof name === 'string' && name !== ''),
    )
    const decoratedSkills = skills.map((skill) =>
      skill.level === 'preset' ? { ...skill, hidden: hiddenPreset.has(skill.name) } : skill,
    )
    const presetNames = new Set(decoratedSkills.filter((skill) => skill.level === 'preset').map((skill) => skill.name))
    const hiddenPresetSkills = [...hiddenPreset].map((name) => ({ name, orphan: !presetNames.has(name) }))
    const overrides = doc.providerPlugins ?? {}
    // 「待重启」不是永久状态：重启后插件真的停了（listPlugins 里 enabled=false），
    // 记录就自动变成「已关闭」；如果它又被别人打开，则退回「待重启」。
    const disabledPlugins = (doc.disabledPlugins ?? []).map((row) => {
      const info = matchPlugin(row.provider, infos)
      if (info?.enabled === false) return { ...row, pending: false }
      if (info?.enabled === true) return { ...row, pending: true }
      return { ...row }
    })
    // 「待重启」的记录不隐藏对应的组：插件还在跑，只是 profile 里已经写了 disabled。
    const pendingProviders = new Set(
      disabledPlugins.filter((row) => row.pending === true).map((row) => row.provider),
    )
    const pluginGroups = groupSkillsByPlugin(
      skills.filter((skill) => skill.level === 'plugin'),
      infos,
      overrides,
    ).map((group) => (pendingProviders.has(group.provider) ? { ...group, pendingDisable: true } : group))
    // 已被本插件搬走的用户 skill：state 里有记录；磁盘上有、state 里没有的也列出来（标记 orphan）。
    const known = new Set((doc.disabledSkills ?? []).map((row) => `${row.root}:${row.name}`))
    const onDisk = await listDisabledOnDisk()
    const disabledSkills = [
      ...(doc.disabledSkills ?? []).map((row) => ({ ...row })),
      ...onDisk
        .filter((row) => !known.has(`${row.root}:${row.name}`))
        .map((row) => ({ ...row, at: 0, orphan: true })),
    ]
    // 项目级：按活着的会话 cwd（或调试用的 ?cwd=）各读一遍项目根
    const cwds = new Set(liveCwds())
    const override = typeof url?.searchParams?.get === 'function' ? url.searchParams.get('cwd') : null
    if (typeof override === 'string' && override !== '') cwds.add(override)
    const projects = []
    for (const cwd of cwds) {
      let projectSkills = []
      try {
        // 全局层在 web profile 里没有 skill provider，项目根必须按 preset 作用域带 cwd 读
        const seen = new Set()
        const scopeKeys = [undefined, ...(await presetScopes(ctx)).map((scope) => scope.key)]
        for (const scope of scopeKeys) {
          const snapshot = await readSkills(ctx, scope === undefined ? { cwd } : { cwd, scope })
          for (const skill of snapshot.items) {
            if (skill.level !== 'project' || seen.has(skill.name)) continue
            seen.add(skill.name)
            projectSkills.push(skill)
          }
        }
      } catch (error) {
        log('warn', `project skills for ${cwd} failed: ${error?.message ?? error}`)
      }
      projects.push({ cwd, root: projectRootOf(cwd), skills: projectSkills })
    }
    return {
      skills: decoratedSkills,
      skillsByLevel: counts,
      hiddenProject: counts.project,
      discoverComplete: merged.complete === true,
      skillsAvailable: merged.available === true,
      presetCount: merged.presetCount ?? 0,
      hiddenPresetSkills,
      skillPresets: (doc.skillPresets ?? []).map((preset) => ({
        id: preset.id,
        name: preset.name,
        ...(typeof preset.description === 'string' && preset.description !== ''
          ? { description: preset.description }
          : {}),
        keep: [...(Array.isArray(preset.keep) ? preset.keep : Array.isArray(preset.hidden) ? preset.hidden : [])],
        at: preset.at,
      })),
      presetMask: presetMasker?.status?.() ?? null,
      compaction: budget?.status?.() ?? null,
      pluginGroups,
      // 未匹配到插件行的组需要用户指定：把可选的插件行列出来（只给页面需要的字段）
      plugins: infos.map((info) => ({
        entryId: info.entryId,
        moduleName: info.moduleName,
        enabled: info.enabled,
        readOnlyReason: info.readOnlyReason,
      })),
      pluginsAvailable,
      pluginsError,
      disabledSkills,
      disabledPlugins,
      projects,
    }
  }

  const handlers = {
    async 'GET /health'(_req, res) {
      ok(res, {
        plugin: 'context-domains',
        version: VERSION,
        stateFile: store.file,
        compaction: budget?.status?.() ?? null,
      })
    },

    async 'GET /catalog'(_req, res, url) {
      ok(res, await catalog(url))
    },

    /**
     * 压缩阈值：页面 counter 写这里。
     * tokens 是「单位 10 万」的整数（最低 2 = 20 万），budgetTokens 是绝对值；两者都可。
     */
    async 'POST /compaction'(_req, res, _url, body) {
      const fromTokens = Number.isFinite(body.tokens) ? body.tokens * STEP_TOKENS : undefined
      const requested = Number.isFinite(body.budgetTokens) ? body.budgetTokens : fromTokens
      if (requested === undefined)
        return fail(res, 400, 'bad-request', 'tokens or budgetTokens is required')
      const budgetTokens = clampBudgetTokens(requested)
      await store.mutate((doc) => {
        doc.compaction = { budgetTokens, at: Date.now() }
      }, 'compaction')
      budget?.refresh?.()
      ok(res, {
        budgetTokens,
        tokens: Math.round(budgetTokens / STEP_TOKENS),
        stepTokens: STEP_TOKENS,
        minTokens: MIN_TOKENS,
        maxTokens: MAX_TOKENS,
        status: budget?.status?.() ?? null,
      })
    },

    /** 用户级 skill 开关：搬目录进 / 出 disabled 目录。 */
    async 'POST /skills/toggle'(_req, res, _url, body) {
      const root = typeof body.root === 'string' ? body.root : ''
      const name = typeof body.name === 'string' ? body.name : ''
      const enabled = body.enabled === true
      if (root === '' || name === '')
        return fail(res, 400, 'bad-request', 'root and name are required')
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

    /**
     * 预设级 skill 的软隐藏：不搬文件、不改 preset 声明，只在每个 agent 的 scope 里
     * 重投同名 modelInvocable:false 的 stub。文件仍在盘上（扫描可见）；模型目录与
     * skill 工具看不到；用户 /name 仍拿得到真实正文。
     */
    async 'POST /preset-skills/toggle'(_req, res, _url, body) {
      const name = typeof body.name === 'string' ? body.name : ''
      const enabled = body.enabled === true
      if (!PRESET_SKILL_NAME.test(name))
        return fail(res, 400, 'bad-request', 'name must be a kebab-case skill name')
      await store.mutate((doc) => {
        const rows = (doc.hiddenPresetSkills ?? []).filter((row) => typeof row === 'string')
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
    async 'GET /presets'(_req, res, url) {
      const doc = store.document()
      const sessionId = typeof url?.searchParams?.get === 'function' ? url.searchParams.get('sessionId') : null
      const selected =
        typeof sessionId === 'string' && sessionId !== '' ? (doc.sessionPresets?.[sessionId] ?? '') : ''
      // 每条预设里有多少隐藏项是真的能在标准模式会话看到的；0 表示这个预设对标准会话没有效果。
      // 读目录失败就不给这个字段，页面退回只显示隐藏条数，不拿 0 冒充结论。
      let standardNames = null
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
        log('warn', `presets: reading catalog failed: ${error?.message ?? error}`)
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
    async 'POST /presets/save'(_req, res, _url, body) {
      const id = typeof body.id === 'string' ? body.id : ''
      const draft = readPresetDraft(body)
      const saved = await store.mutate((doc) => {
        const rows = (doc.skillPresets ?? []).filter((row) => row !== null && typeof row === 'object')
        const clash = rows.find((row) => row.id !== id && row.name === draft.name)
        if (clash !== undefined)
          throw Object.assign(new Error(`已有同名预设：${draft.name}`), { status: 409 })
        const now = Date.now()
        if (id === '') {
          const preset = {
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
        if (index < 0) throw Object.assign(new Error(`预设不存在：${id}`), { status: 404 })
        const preset = {
          id: rows[index].id,
          name: draft.name,
          ...(draft.description === '' ? {} : { description: draft.description }),
          keep: draft.keep,
          at: rows[index].at ?? now,
        }
        doc.skillPresets = rows.map((row, rowIndex) => (rowIndex === index ? preset : row))
        return preset
      }, 'skill-presets')
      await presetMasker?.applyAll?.()
      ok(res, { preset: saved, mask: presetMasker?.status?.() ?? null })
    },

    /** 删除技能预设；挂在它上面的会话选择一并清掉（这些会话会自动回到不限制）。 */
    async 'POST /presets/delete'(_req, res, _url, body) {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') return fail(res, 400, 'bad-request', 'id is required')
      const result = await store.mutate((doc) => {
        const rows = (doc.skillPresets ?? []).filter((row) => row?.id !== id)
        if (rows.length === (doc.skillPresets ?? []).length)
          throw Object.assign(new Error(`预设不存在：${id}`), { status: 404 })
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
    async 'POST /session-preset'(_req, res, _url, body) {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
      const presetId = typeof body.presetId === 'string' ? body.presetId : ''
      if (sessionId === '') return fail(res, 400, 'bad-request', 'sessionId is required')
      if (presetId !== '') {
        const exists = (store.document().skillPresets ?? []).some((preset) => preset?.id === presetId)
        if (!exists) return fail(res, 404, 'preset-not-found', `预设不存在：${presetId}`)
      }
      await store.mutate((doc) => {
        doc.sessionPresets ??= {}
        if (presetId === '') delete doc.sessionPresets[sessionId]
        else doc.sessionPresets[sessionId] = presetId
      }, 'session-presets')
      await presetMasker?.applyAll?.()
      ok(res, { sessionId, presetId })
    },

    /** 插件开关：交给宿主插件管理器；本插件只记录「是我关的」，页面据此能再打开。 */
    async 'POST /plugins/toggle'(_req, res, _url, body) {
      const provider = typeof body.provider === 'string' ? body.provider : ''
      const entryId = typeof body.entryId === 'string' ? body.entryId : ''
      const enabled = body.enabled === true
      if (provider === '' || entryId === '')
        return fail(res, 400, 'bad-request', 'provider and entryId are required')
      const moduleName = typeof body.moduleName === 'string' ? body.moduleName : undefined
      const result = await setPluginEnabled(ctx, entryId, enabled)
      const application = result?.application
      if (application === 'failed' || application === 'cancelled')
        return fail(res, 409, 'plugin-toggle-failed', result?.error?.message ?? '插件管理器拒绝了这次变更')
      if (application === 'overridden')
        return fail(res, 409, 'plugin-toggle-overridden', '这次变更被更高优先级的 profile 覆盖，未生效')
      const pending = application === 'restart-required'
      await store.mutate((doc) => {
        const rows = doc.disabledPlugins ?? []
        const index = rows.findIndex((row) => row.provider === provider)
        if (enabled) {
          if (index >= 0) rows.splice(index, 1)
        } else if (index < 0) {
          const row = { provider, entryId, at: Date.now(), pending }
          if (moduleName !== undefined) row.moduleName = moduleName
          rows.push(row)
        } else if (pending !== (rows[index].pending === true)) {
          rows[index] = { ...rows[index], pending }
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
      })
    },

    /**
     * 手工绑定：provider 名和包名对不上时，让用户指定它属于哪个插件行。
     * entryId 传空字符串表示解除绑定。
     */
    async 'POST /plugins/link'(_req, res, _url, body) {
      const provider = typeof body.provider === 'string' ? body.provider : ''
      const entryId = typeof body.entryId === 'string' ? body.entryId : ''
      if (provider === '') return fail(res, 400, 'bad-request', 'provider is required')
      await store.mutate((doc) => {
        const map = doc.providerPlugins ?? {}
        if (entryId === '') delete map[provider]
        else map[provider] = entryId
        doc.providerPlugins = map
      }, 'plugins')
      ok(res, { provider, entryId })
    },

    /**
     * 读一个 skill 的正文：优先读磁盘上的 SKILL.md；文件型不到的（插件 provider 注册的
     * 虚拟 skill）再走 skill 注册表 `get()`。名字必须在当前目录里，或者属于本插件关掉的
     * skill——不接受任意路径。
     */
    async 'POST /skill/read'(_req, res, _url, body) {
      const name = typeof body.name === 'string' ? body.name : ''
      const cwd = typeof body.cwd === 'string' ? body.cwd : ''
      if (name === '') return fail(res, 400, 'bad-request', 'name is required')
      const merged = await readSkillCatalog(ctx)
      let skill = merged.skills.find((item) => item.name === name)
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
        const row = (store.document().disabledSkills ?? []).find((item) => item.name === name)
        if (row !== undefined) {
          const file = path.join(disabledDir(row.root), name, 'SKILL.md')
          const content = await fs.readFile(file, 'utf8').catch(() => null)
          if (content !== null) return ok(res, { name, path: file, content, source: 'disabled' })
        }
        return fail(res, 404, 'skill-not-found', `没有这个 skill：${name}`)
      }
      if (typeof skill.path === 'string' && skill.path !== '') {
        const content = await fs.readFile(skill.path, 'utf8').catch(() => null)
        if (content !== null) return ok(res, { name, path: skill.path, content, source: 'file' })
      }
      const skills = ctx.get?.('skills')
      if (skills !== undefined && typeof skills.get === 'function') {
        const wanted = new Set(skill.scopes ?? [])
        const scopes = (await presetScopes(ctx)).filter((scope) => wanted.has(scope.id))
        const candidates = [...scopes.map((scope) => scope.key), undefined]
        for (const scope of candidates) {
          const definition = await skills.get(name, scope === undefined ? {} : { scope }).catch(() => undefined)
          if (typeof definition?.content === 'string' && definition.content !== '')
            return ok(res, { name, path: skill.path, content: definition.content, source: 'provider' })
        }
      }
      return fail(res, 404, 'skill-unreadable', `${name} 没有可读的正文`)
    },
  }

  const disposer = ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: PREFIX,
        // DSH 0.2：handler 只有 (req, res)，鉴权靠 connection.requestRejection(req)。
        // DSH 0.3：WebServer 在派发前按 route.auth（默认 required）完成准入，handler 第三参是 peer；
        // connection.requestRejection 已移除。两代都支持；都没有时 fail-closed。
        handler: async (req, res, peer) => {
          if (typeof ctx.connection?.requestRejection === 'function') {
            let rejection
            try {
              rejection = ctx.connection.requestRejection(req)
            } catch (error) {
              log('warn', `request rejection check failed: ${error?.message ?? error}`)
              res.statusCode = 503
              res.end()
              return
            }
            if (rejection !== undefined) {
              res.statusCode = rejection
              res.end()
              return
            }
          } else if (peer === undefined) {
            log(
              'warn',
              'request admission context unavailable (no connection.requestRejection and no peer); rejecting request',
            )
            res.statusCode = 401
            res.end()
            return
          }
          try {
            const url = new URL(req.url ?? '/', 'http://dsh.invalid')
            const route = url.pathname.slice(PREFIX.length) || '/'
            const key = `${req.method ?? 'GET'} ${route}`
            const handler = handlers[key]
            if (handler === undefined) return fail(res, 404, 'not-found', `no route for ${key}`)
            const body = req.method === 'POST' ? await readJson(req) : {}
            await handler(req, res, url, body)
          } catch (error) {
            const status = Number.isInteger(error?.status) ? error.status : 500
            log('warn', `${req.method} ${req.url} failed: ${error?.message ?? error}`)
            fail(
              res,
              status,
              status === 500 ? 'internal' : 'bad-request',
              error?.message ?? String(error),
            )
          }
        },
      }),
    'context-domains: api routes',
  )

  return { disposer, catalog }
}
