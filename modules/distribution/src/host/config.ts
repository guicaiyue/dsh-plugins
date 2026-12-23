/**
 * 分发模块的配置归一化（搬自旧包 `packages/dsh-plugin-updater/lib/config.js`）。
 *
 * **本轮范围变化**：旧包默认管理八个兄弟插件（`DEFAULT_MANAGED` 八条）。合包后八包都进了
 * `dsh-harness`，所以受管清单只剩**本合包**一条：`dsh-harness`（仓库 `guicaiyue/dsh-plugins`，
 * 标签前缀 `dsh-harness-v`，资产 `dsh-harness-<version>.tgz` / `dsh-harness.tgz`）。
 * 「不更新自己」的规则随旧包八包一起删掉——现在更新自己就是它唯一的工作。
 *
 * **旧配置迁移规则**（profile 里还写着旧 `managed` 列表时）：**忽略非本包条目并 warn**
 * （`managed entry <name> ignored: distribution only updates dsh-harness`）；认得出的本包条目
 * 归一化成固定的 `{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }`；
 * 过滤完为空就退回内置缺省（同样 warn）。不给别的包留「显式加入就能管」的逃生口——
 * 「只做自更新」由 `config.managed` 的归一化钉住（`config-self-only` 测试反向验证）。
 */

import { DEFAULT_REPO } from '../shared/constants.ts'
import type { ManagedEntry } from '../shared/types.ts'

export const DEFAULT_API_BASE = 'https://api.github.com'
export const DEFAULT_CACHE_TTL_MS = 30_000
export const DEFAULT_TIMEOUT_MS = 15_000

/** 本合包的受管条目（唯一允许的受管对象）。 */
export const SELF_ENTRY: ManagedEntry = Object.freeze({
  dir: 'dsh-harness',
  name: 'dsh-harness',
  pack: 'dsh-harness',
})

/** 缺省受管清单：只有本合包。 */
export const DEFAULT_MANAGED: readonly ManagedEntry[] = Object.freeze([SELF_ENTRY])

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export interface UpdaterConfig {
  readonly repo: string
  readonly apiBase: string
  readonly cacheTtlMs: number
  readonly timeoutMs: number
  readonly allowPrerelease: boolean
  readonly githubToken: string
  readonly managed: readonly ManagedEntry[]
  readonly warnings: readonly string[]
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function tokenFromEnv(): string {
  const candidates = [process.env.GITHUB_TOKEN, process.env.GH_TOKEN]
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function isSelfEntry(entry: ManagedEntry): boolean {
  return (
    entry.name === SELF_ENTRY.name || entry.dir === SELF_ENTRY.dir || entry.pack === SELF_ENTRY.pack
  )
}

function normalizeManaged(raw: unknown, warnings: string[]): ManagedEntry[] {
  if (!Array.isArray(raw)) return DEFAULT_MANAGED.map((entry) => ({ ...entry }))
  const out: ManagedEntry[] = []
  let sawSelf = false
  for (const item of raw) {
    if (item === null || typeof item !== 'object') {
      warnings.push('managed entry must be an object with dir and name')
      continue
    }
    const record = item as Record<string, unknown>
    const dir = typeof record.dir === 'string' ? record.dir.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const packInput = typeof record.pack === 'string' ? record.pack.trim() : ''
    const pack = packInput || name.split('/').pop() || ''
    if (!ID_PATTERN.test(dir) || name === '' || /\s/.test(name) || !ID_PATTERN.test(pack)) {
      warnings.push(`invalid managed entry ${JSON.stringify(item)}`)
      continue
    }
    const entry: ManagedEntry = { dir, name, pack }
    if (!isSelfEntry(entry)) {
      // 迁移规则：旧 profile 里的兄弟插件条目一律忽略并 warn。
      warnings.push(`managed entry ${name} ignored: distribution only updates ${SELF_ENTRY.name}`)
      continue
    }
    if (sawSelf) {
      warnings.push(`duplicate managed entry ${name}`)
      continue
    }
    sawSelf = true
    if (dir !== SELF_ENTRY.dir || name !== SELF_ENTRY.name || pack !== SELF_ENTRY.pack) {
      warnings.push(
        `managed entry ${name} normalized to ${SELF_ENTRY.dir}/${SELF_ENTRY.name}/${SELF_ENTRY.pack}`,
      )
    }
    out.push({ ...SELF_ENTRY })
  }
  if (out.length === 0) {
    warnings.push(
      Array.isArray(raw) && raw.length > 0
        ? `managed list has no ${SELF_ENTRY.name} entry, using the built-in self entry`
        : 'managed list is empty or invalid, using the built-in self entry',
    )
    return DEFAULT_MANAGED.map((entry) => ({ ...entry }))
  }
  return out
}

/**
 * 把 profile 行里的 `config` 归一化成可用的配置对象；非法值回落到默认并记一条 warning。
 */
export function normalizeConfig(raw: unknown): UpdaterConfig {
  const input = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const warnings: string[] = []

  let repo = DEFAULT_REPO
  if (typeof input.repo === 'string' && input.repo.trim() !== '') {
    if (REPO_PATTERN.test(input.repo.trim())) {
      repo = input.repo.trim()
    } else {
      warnings.push(`invalid repo "${input.repo}", falling back to ${DEFAULT_REPO}`)
    }
  }

  let apiBase = DEFAULT_API_BASE
  if (typeof input.apiBase === 'string' && input.apiBase.trim() !== '') {
    try {
      const url = new URL(input.apiBase.trim())
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        apiBase = url.toString().replace(/\/+$/, '')
      } else {
        warnings.push(
          `invalid apiBase protocol "${url.protocol}", falling back to ${DEFAULT_API_BASE}`,
        )
      }
    } catch {
      warnings.push(`invalid apiBase "${input.apiBase}", falling back to ${DEFAULT_API_BASE}`)
    }
  }

  const cacheTtlMs = clampInteger(input.cacheTtlMs, DEFAULT_CACHE_TTL_MS, 0, 600_000)
  const timeoutMs = clampInteger(input.timeoutMs, DEFAULT_TIMEOUT_MS, 1_000, 120_000)
  const allowPrerelease = input.allowPrerelease === true
  const configuredToken =
    typeof input.githubToken === 'string' && input.githubToken.trim() !== ''
      ? input.githubToken.trim()
      : ''
  const githubToken = configuredToken || tokenFromEnv()

  const managed = normalizeManaged(input.managed, warnings)
  return {
    repo,
    apiBase,
    cacheTtlMs,
    timeoutMs,
    allowPrerelease,
    githubToken,
    managed,
    warnings,
  }
}
