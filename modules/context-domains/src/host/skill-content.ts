import fs from 'node:fs/promises'
import path from 'node:path'
import { presetScopes, readSkillCatalog, readSkills, type CatalogSkill } from './catalog.ts'
import { disabledDir } from './skills.ts'
import { serviceOf, type HostCtx } from './types.ts'

export interface SkillContentHit {
  readonly ok: true
  readonly content: string
  readonly path?: string
  readonly source: 'file' | 'provider' | 'disabled'
  readonly description?: string
  readonly whenToUse?: string
  readonly provider?: string
}

export interface SkillContentMiss {
  readonly ok: false
  readonly kind: 'not-found' | 'unreadable'
}

export interface ResolveSkillContentOptions {
  readonly cwd?: string
  /** 已停用 skill 目录记录（/skill/read 从 store 传入；观测路由不传）。 */
  readonly disabledRows?: readonly { readonly root: string; readonly name: string }[]
  /**
   * true（默认，POST /skill/read 旧行为）：目录/snapshot 抛错不吞、provider 抛错静默忽略、不在目录不裸调 skills.get；
   * false（观测抽屉）：目录部分失败继续尝试后续来源，provider 抛错在全部候选失败后如实抛出。
   */
  readonly legacyStrict?: boolean
}

interface SkillsGetService {
  get(name: string, options?: { scope?: string }): Promise<Record<string, unknown> | undefined>
}

/**
 * 共享 skill 正文解析（POST /skill/read 与 GET /observe/skill 共用同一实现，不复制两份）：
 * 合并目录（全局 + 各 preset scope）找 skill → cwd 下项目级再找 → disabled 目录 → 读磁盘 SKILL.md →
 * 按 skill.scopes 命中 presetScopes 的 scope.key 依次调 `skills.get(name, { scope })`（最后兜底无 scope）→ 全局/无 scope get。
 */
export async function resolveSkillContent(
  ctx: HostCtx,
  name: string,
  options: ResolveSkillContentOptions = {},
): Promise<SkillContentHit | SkillContentMiss> {
  const cwd = options.cwd ?? ''
  const legacyStrict = options.legacyStrict !== false

  let mergedSkills: CatalogSkill[] = []
  try {
    mergedSkills = (await readSkillCatalog(ctx)).skills
  } catch (error) {
    if (legacyStrict) throw error
  }
  let skill: CatalogSkill | undefined = mergedSkills.find((item) => item.name === name)
  // 项目级 skill 不在全局目录里：带 cwd 按 preset 作用域再找一遍（与原 /skill/read 完全一致）。
  if (skill === undefined && cwd !== '') {
    const presets = await presetScopes(ctx)
    for (const scope of [undefined, ...presets.map((item) => item.key)]) {
      try {
        const snapshot = await readSkills(ctx, scope === undefined ? { cwd } : { cwd, scope })
        const hit = snapshot.items.find((item) => item.name === name && item.level === 'project')
        if (hit !== undefined) {
          skill = hit
          break
        }
      } catch (error) {
        if (legacyStrict) throw error
      }
    }
  }

  if (skill === undefined) {
    if (options.disabledRows !== undefined) {
      const row = options.disabledRows.find((item) => item.name === name)
      if (row !== undefined) {
        const file = path.join(disabledDir(row.root), name, 'SKILL.md')
        const content = await fs.readFile(file, 'utf8').catch(() => null)
        if (content !== null) return { ok: true, content, path: file, source: 'disabled' }
      }
    }
    if (legacyStrict) return { ok: false, kind: 'not-found' }
  }

  if (typeof skill?.path === 'string' && skill.path !== '') {
    const content = await fs.readFile(skill.path, 'utf8').catch(() => null)
    if (content !== null) {
      return {
        ok: true,
        content,
        path: skill.path,
        source: 'file',
        description: typeof skill.description === 'string' ? skill.description : '',
        whenToUse: typeof skill.whenToUse === 'string' ? skill.whenToUse : '',
      }
    }
  }

  // 磁盘读不到或虚拟 skill：按 scopes 命中 presetScopes 的 scope.key 依次 skills.get（与 /skill/read 同序）。
  const skills = serviceOf<SkillsGetService>(ctx, 'skills')
  if (skills !== undefined && typeof skills.get === 'function') {
    const presets = await presetScopes(ctx)
    const scopes = skill !== undefined
      ? presets.filter((scope) => new Set(skill.scopes ?? []).has(scope.id))
      : presets
    const optionList: Array<Record<string, unknown>> = [
      ...scopes.map((scope) => ({ scope: scope.key })),
      ...(skill === undefined && cwd !== '' && !legacyStrict ? [{ cwd }] : []),
      {},
    ]
    let lastError: unknown
    for (const opts of optionList) {
      try {
        const definition = await skills.get(name, opts)
        if (typeof definition?.content === 'string' && definition.content !== '') {
          return {
            ok: true,
            content: definition.content,
            ...(skill?.path !== undefined && skill.path !== '' ? { path: skill.path } : {}),
            source: 'provider',
            description: typeof definition.description === 'string' ? definition.description : (skill?.description ?? ''),
            whenToUse: typeof definition.whenToUse === 'string' ? definition.whenToUse : (skill?.whenToUse ?? ''),
            ...(typeof definition.provider === 'string' ? { provider: definition.provider } : {}),
          }
        }
      } catch (error) {
        lastError = error
      }
    }
    if (!legacyStrict && lastError !== undefined) throw lastError
  }
  return { ok: false, kind: skill === undefined ? 'not-found' : 'unreadable' }
}
