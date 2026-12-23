/**
 * `dsh-design` skill 的宿主注册（搬自旧包 `packages/dsh-design-system/index.js`）。
 *
 * 旧包把 skill 文件放在包内 `skills/dsh-design/SKILL.md`，由宿主半边注册成一个 skill
 * provider。合包后 skill 文件随模块走：`modules/shell/skills/dsh-design/SKILL.md`。
 * 模块的宿主入口有三个可能的位置（源码树 / `packages/dsh-harness/lib/modules/shell/` /
 * npm 安装包内 `lib/modules/shell/assets/`），所以候选路径按顺序试，找不到就**静默不注册**
 * （旧包也是这样：缺文件不注册坏条目）。安装包内那份由构建拷进去（`tools/harness-manifest/assets.mjs`），
 * `packages/dsh-harness` 的 `files: ["lib", ...]` 会把它带进 tarball。
 */
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SKILL_NAME = 'dsh-design'

/** provider 名（内部寻址，见 contract-guard 的 skill-provider.design-system：允许随合包调整）。 */
export const SKILL_PROVIDER = 'harness-shell'

/** 与旧包一致的排序位（越小越靠前）。 */
export const SKILL_RANK = 600

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 源码树里的 SKILL.md：`modules/shell/src/host` → `modules/shell/skills/dsh-design/SKILL.md`。 */
const SOURCE_CANDIDATE = path.join(HERE, '..', '..', 'skills', SKILL_NAME, 'SKILL.md')

/** 构建产物里的 SKILL.md：`packages/dsh-harness/lib/modules/shell` → 仓库根 `modules/shell/skills/...`。 */
const BUILT_CANDIDATE = path.join(
  HERE,
  '..',
  '..',
  '..',
  '..',
  '..',
  'modules',
  'shell',
  'skills',
  SKILL_NAME,
  'SKILL.md',
)

/** npm 安装包内的 SKILL.md：`lib/modules/shell` → `lib/modules/shell/assets/skills/dsh-design/SKILL.md`。 */
const PACKAGE_CANDIDATE = path.join(HERE, 'assets', 'skills', SKILL_NAME, 'SKILL.md')

/** SKILL.md 的候选路径（按优先顺序：源码树 → 仓库内构建产物 → npm 安装包内 assets/）。 */
export function skillCandidates(): string[] {
  return [SOURCE_CANDIDATE, BUILT_CANDIDATE, PACKAGE_CANDIDATE]
}

/** 第一个存在的 SKILL.md；一个都没有时返回 null。 */
export function resolveSkillFile(candidates: readonly string[] = skillCandidates()): string | null {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export interface ParsedSkill {
  readonly name: string | undefined
  readonly description: string | undefined
  readonly content: string
}

/** 拆 YAML frontmatter 与正文（与旧包同形；没有 frontmatter 直接抛，坏文件不注册）。 */
export function parseSkill(raw: string, file: string): ParsedSkill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match?.[1] === undefined) throw new Error(`${file} has no YAML frontmatter`)
  const front = match[1]
  const field = (key: string): string | undefined => {
    const found = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(front)
    return found?.[1] === undefined ? undefined : found[1].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return {
    name: field('name'),
    description: field('description'),
    content: raw.slice(match[0].length).trim(),
  }
}

export interface SkillReadOptions {
  readonly signal?: AbortSignal
}

export interface SkillSummary {
  readonly name: string
  readonly description: string
  readonly invocation: { readonly modelInvocable: boolean; readonly userInvocable: boolean }
  readonly provider: string
  readonly source: string
  readonly rank: number
  readonly resourceBase: { readonly kind: string; readonly path: string }
  readonly locator: string
}

export interface SkillProvider {
  readonly name: string
  list(options?: SkillReadOptions): Promise<SkillSummary[]>
  get(candidate: SkillSummary, options?: SkillReadOptions): Promise<Omit<SkillSummary, 'rank' | 'locator'> & { readonly content: string }>
}

/** 造一个只供应 `dsh-design` 的 skill provider（内容每次从磁盘读，改了不用重启）。 */
export function createSkillProvider(file: string): SkillProvider {
  return {
    name: SKILL_PROVIDER,
    async list(options) {
      try {
        const raw = await fs.readFile(file, { encoding: 'utf8', ...(options?.signal ? { signal: options.signal } : {}) })
        const skill = parseSkill(raw, file)
        if (!skill.description) return []
        return [
          {
            name: skill.name ?? SKILL_NAME,
            description: skill.description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: SKILL_PROVIDER,
            source: 'bundled',
            rank: SKILL_RANK,
            resourceBase: { kind: 'directory', path: path.dirname(file).split(path.sep).join('/') },
            locator: file,
          },
        ]
      } catch {
        // 缺失或坏掉的 skill：注册空列表，而不是一条坏条目。
        return []
      }
    },
    async get(candidate, options) {
      const { rank: _rank, locator, ...summary } = candidate
      const raw = await fs.readFile(locator, { encoding: 'utf8', ...(options?.signal ? { signal: options.signal } : {}) })
      return { ...summary, content: parseSkill(raw, locator).content }
    },
  }
}

interface SkillsScope {
  readonly skills: { registerProvider(factory: () => SkillProvider): unknown }
}

export interface SkillCtx {
  inject?: (services: string[], callback: (scope: SkillsScope) => void) => unknown
}

/**
 * 把 `dsh-design` 注册进宿主 skills 服务。
 *
 * `file` 显式传入时用它（测试用）；默认按候选路径找。找不到文件、或者当前上下文没有
 * `inject` 能力（例如只测信息路由的假 ctx）时返回 false，不抛也不注册坏条目。
 */
export function registerSkill(ctx: SkillCtx, file: string | null = resolveSkillFile()): boolean {
  if (file === null) return false
  const inject = ctx.inject
  if (typeof inject !== 'function') return false
  const provider = createSkillProvider(file)
  inject.call(ctx, ['skills'], (scope) => {
    scope.skills.registerProvider(() => provider)
  })
  return true
}
