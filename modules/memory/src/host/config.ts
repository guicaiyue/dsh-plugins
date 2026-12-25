/**
 * 配置读法（旧包 index.js 的 settings / 配置编辑 / 凭证段）。
 *
 * 可编辑字段是冻结面：dataDir / proxy / root / python / hooks / skills / project / projectDir 与
 * `HORON_*` 非密钥环境变量。**密钥不进这里**：`HORON_*_API_KEY` 由 DSH 原生 credentials 解析。
 */
import os from 'node:os'
import path from 'node:path'
import { MODEL_ENV_KEYS, MODEL_SECRET_KEYS } from './model-env.ts'
import {
  applyOutboundPolicy,
  outboundSettings,
  outboundStatus,
  outboundStatusOf,
  resolveServiceMode,
} from './outbound.ts'
import { DEFAULT_PROJECT_DIR, validateProjectDir } from './project.ts'
import { defaultDataDir, proxyOf } from './paths.ts'
import { localSettings, localStatus, type LocalSettings } from './local.ts'
import { httpError } from './http.ts'
import type {
  ConfigEditorLike,
  CredentialsLike,
  EmbeddingSettings,
  EmbeddingStatus,
  HostCtx,
  MemoryConfig,
  OutboundSettings,
} from './types.ts'

const EDITABLE = new Set<string>([
  'dataDir',
  'proxy',
  'root',
  'python',
  'hooks',
  'skills',
  'project',
  'projectDir',
  'embeddingMode',
  'namerMode',
  'jevMode',
  ...MODEL_ENV_KEYS,
])

export function log(message: string): void {
  console.log(`[dsh-horon] ${message}`)
}

export interface Settings {
  readonly mode: 'local'
  readonly root: string
  readonly python: string
  readonly dataDir: string
  readonly tagPluginsDir: string
  readonly localDir: string
  readonly local: LocalSettings
  readonly skills: boolean
  readonly project: boolean
  readonly projectDir: string
  readonly projectMissLog: string
  readonly models: Record<string, string>
  readonly outbound: OutboundSettings
  /** 兼容 F1a 的字段：与 `outbound.embedding` 同一份。 */
  readonly embedding: EmbeddingSettings
}

export function modelSettings(c?: MemoryConfig | undefined): Record<string, string> {
  const text = (value: unknown): string => (typeof value === 'string' && value.trim() ? value.trim() : '')
  const models: Record<string, string> = {}
  for (const key of MODEL_ENV_KEYS) {
    const value = text(c?.[key])
    if (value) models[key] = value
  }
  return models
}

export function settings(config?: MemoryConfig | undefined): Settings {
  const c = config ?? {}
  const local = localSettings(c)
  const models = modelSettings(c)
  // 三服务策略在 settings 这一层就落定：`s.models` 是所有 spawn 路径的 env 来源，off 模式在这里
  // 钉住地址、清空 key（credential 刷新后再由 `applyOutboundGuard` 钉第二次）。
  const outbound = outboundSettings(c, models)
  applyOutboundPolicy(models, outbound)

  let project = c.project !== false
  let projectDir = DEFAULT_PROJECT_DIR
  const hasProjectDir =
    c.projectDir !== undefined &&
    c.projectDir !== null &&
    !(typeof c.projectDir === 'string' && c.projectDir.trim() === '')
  if (hasProjectDir) {
    try {
      projectDir = validateProjectDir(c.projectDir)
    } catch (error: any) {
      log(`project is off: invalid projectDir ${JSON.stringify(c.projectDir)} (${error?.message ?? error})`)
      project = false
      projectDir = DEFAULT_PROJECT_DIR
    }
  }

  return {
    mode: 'local',
    root: local.root,
    python: local.python,
    dataDir: local.dataDir,
    tagPluginsDir: local.tagPluginsDir,
    localDir: local.localDir,
    local,
    skills: (c.skills as boolean | undefined) ?? true,
    project,
    projectDir,
    projectMissLog: path.join(local.localDir, 'project-miss.jsonl'),
    models,
    outbound,
    embedding: outbound.embedding,
  }
}

export async function resolveModelCredentials(credentials?: CredentialsLike | undefined): Promise<Record<string, string>> {
  const env: Record<string, string> = {}
  if (credentials === undefined) return env
  for (const key of MODEL_SECRET_KEYS) {
    try {
      const hit = await credentials.resolve(key)
      if (hit?.value) env[key] = hit.value
    } catch {
      // A missing provider or unreadable entry leaves the variable unset; Horon's own defaults apply.
    }
  }
  return env
}

export function cleanInput(input: unknown): Record<string, string | null> {
  if (input === undefined || input === null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'config must be an object')
  const out: Record<string, string | null> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!EDITABLE.has(key)) continue
    if (value === null || value === undefined) {
      out[key] = null
      continue
    }
    if (typeof value !== 'string') throw httpError(400, `${key} must be a string or null`)
    if (value.trim() === '') {
      out[key] = null
      continue
    }
    if (key === 'HORON_EMBEDDING_DIMENSIONS') {
      const dimensions = Number(value)
      if (!Number.isInteger(dimensions) || dimensions <= 0)
        throw httpError(400, 'HORON_EMBEDDING_DIMENSIONS must be a positive integer')
      out[key] = String(dimensions)
      continue
    }
    if (key === 'embeddingMode' || key === 'namerMode' || key === 'jevMode') {
      const mode = value.trim()
      if (mode !== 'off' && mode !== 'remote')
        throw httpError(400, `${key} must be 'off' or 'remote'`)
      out[key] = mode
      continue
    }
    out[key] = value.trim()
  }
  return out
}

function mergeConfig(current: Record<string, unknown> | undefined, patch: Record<string, string | null>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(current ?? {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next
}

let saves: Promise<unknown> = Promise.resolve()

export function requireEditor(ctx: HostCtx): { editor: ConfigEditorLike; entry: { options: { id?: string | undefined } } } {
  const editor = ctx.get?.('configEditor') as ConfigEditorLike | undefined
  if (editor === undefined) {
    throw httpError(
      503,
      'The configuration editor is not available in this dsh; edit the profile patch by hand.',
    )
  }
  const id = ctx.fiber?.entry?.options?.id
  const entries = editor.entries()
  const entry =
    (id === undefined ? undefined : entries.find((row) => row.options.id === id)) ??
    entries.find((row) => row.options.id === 'harness-memory')
  if (entry === undefined) {
    throw httpError(
      503,
      'This plugin is not a configuration entry of the active profile; edit the profile patch by hand.',
    )
  }
  return { editor, entry }
}

export async function saveConfig(ctx: HostCtx, input: unknown): Promise<Record<string, string | null>> {
  const patch = cleanInput(input)
  const task = saves.then(async () => {
    if (Object.keys(patch).length > 0) {
      const { editor, entry } = requireEditor(ctx)
      await editor.edit(entry, (raw) => mergeConfig(raw, patch))
    }
  })
  saves = task.catch(() => {})
  await task
  return patch
}

export function readableConfig(config?: MemoryConfig | undefined): Record<string, unknown> {
  const c = config ?? {}
  const { mode: embeddingMode } = resolveServiceMode(c, 'embedding')
  const { mode: namerMode } = resolveServiceMode(c, 'namer')
  const { mode: jevMode } = resolveServiceMode(c, 'jev')
  return {
    dataDir: c.dataDir,
    proxy: c.proxy,
    project: c.project !== false,
    projectDir: c.projectDir,
    embeddingMode,
    namerMode,
    jevMode,
    HORON_EMBEDDING_BASE_URL: c.HORON_EMBEDDING_BASE_URL,
    HORON_EMBEDDING_MODEL: c.HORON_EMBEDDING_MODEL,
    HORON_EMBEDDING_DIMENSIONS: c.HORON_EMBEDDING_DIMENSIONS,
    HORON_NAMER_BASE_URL: c.HORON_NAMER_BASE_URL,
    HORON_NAMER_MODEL: c.HORON_NAMER_MODEL,
    HORON_JEV_BASE_URL: c.HORON_JEV_BASE_URL,
    HORON_JEV_MODEL: c.HORON_JEV_MODEL,
  }
}

export function describeLocal(l: LocalSettings): Record<string, unknown> {
  return {
    dataDir: l.dataDir,
    dbFile: l.dbFile,
    envFile: l.envFile,
    tagPluginsDir: l.tagPluginsDir,
    localDir: l.localDir,
    root: l.root,
    sourceDir: l.sourceDir,
    runtimeDir: l.runtimeDir,
    venvDir: l.venvDir,
    python: l.python,
    commit: l.commit,
  }
}

export async function describeConfig(ctx: HostCtx, config?: MemoryConfig | undefined): Promise<Record<string, unknown>> {
  const s = settings(config)
  let editable = false
  try {
    requireEditor(ctx)
    editable = true
  } catch {
    editable = false
  }
  return {
    config: readableConfig(config),
    mode: 'local',
    base: null,
    editable,
    platform: process.platform,
    home: os.homedir(),
    defaultDataDir: defaultDataDir(),
    defaultProxy: proxyOf({}),
    resolved: describeLocal(s.local),
    local: localStatus(s.local),
    localDir: s.localDir,
    models: modelSettings(config),
    outbound: outboundStatusOf(s.outbound),
    embedding: outboundStatusOf(s.outbound).embedding,
  }
}

/** `/status` 与 `/config` 共用的 `embedding` 段：进程级实测状态 + 当前生效设置。 */
export function embeddingStatusOf(e: EmbeddingSettings | undefined): EmbeddingStatus {
  const live = outboundStatus().embedding
  if (e === undefined) return live
  return { ...live, mode: e.mode, configured: e.configured }
}
