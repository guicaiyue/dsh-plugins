/**
 * 单文档 JSON 状态：`$DSH_HOME/context-domains/state.json`（格式冻结，v8）。
 *
 * 为什么不用 ctx.storageDomain：数据是单文档、低频写，引入 zod + storage-domain 的 spec
 * 会给一个零依赖的手写 bundle 增加解析风险；插件自有 JSON 是架构允许的做法。
 *
 * v2 起文档不再有 domains / sessions：那是「领域」草稿留下的结构，读取旧文件时直接丢弃，
 * 不迁移、不回写（旧文件的价值只剩 compaction，别的一律作废）。
 * v3 增加 disabledSkills / disabledPlugins：记录本插件搬走或关掉的用户 skill 与插件，
 * 页面据此把开关画成「关」，也保证能搬回来。
 * v4 增加 hiddenPresetSkills：预设级 skill 的全局软隐藏名单（不搬文件，只在 agent scope 遮罩）。
 * v5 增加 skillPresets / sessionPresets：用户维护的「技能预设」（仅限制 skill）与每个会话的选择。
 * v6 曾短暂支持 mode：hide（列出的隐藏）/ only（只保留列出的）；现统一为「只保留所选」，
 * 所以 v7 把 skillPresets 的名单字段统一为 keep；旧的 hidden（不论什么 mode）读作 keep，mode 丢弃。
 * v8 增加 workspacePresets：工作区 → 宿主注册的 Preset id（工作区默认 Preset）。
 *
 * 落盘走共享内核的原子写（`writeJsonFile`：同目录唯一临时文件 + fsync + rename、0600、
 * 失败不留临时文件、旧文件原样保留）；读走 `readJsonFile`（不存在 / 不可读 / 坏 JSON 分得清）。
 */
import fs from 'node:fs/promises'
import { dirname } from 'node:path'
import { JsonFileError, readJsonFile, writeJsonFile } from '@dsh-harness/kernel'
import { loggerOf, type LoggerLike } from './types.ts'

const VERSION = 8

export interface CompactionState {
  budgetTokens?: number
  at?: number
}

export interface DisabledSkillRow {
  root: string
  name: string
  at: number
  orphan?: boolean
}

export interface DisabledPluginRow {
  provider: string
  entryId?: string
  moduleName?: string
  at: number
  pending?: boolean
}

export interface SkillPresetRow {
  id: string
  name: string
  description?: string
  keep: string[]
  /** v5/v6 的旧字段名：只在读旧文件时出现，归一后一律清掉（读作 keep）。 */
  hidden?: string[]
  at: number
}

export interface StoreDocument {
  version: number
  compaction: CompactionState
  disabledSkills: DisabledSkillRow[]
  disabledPlugins: DisabledPluginRow[]
  providerPlugins: Record<string, string>
  hiddenPresetSkills: string[]
  skillPresets: SkillPresetRow[]
  sessionPresets: Record<string, string>
  /** 工作区 → 宿主注册的 Preset id（工作区默认 Preset）；没有配置的工作区缺省。 */
  workspacePresets: Record<string, string>
  updatedAt: number
  /** 文档版本高于当前插件：只读不写（见 `mutate`）。 */
  readOnly?: boolean
}

export function emptyDocument(): StoreDocument {
  return {
    version: VERSION,
    compaction: {},
    disabledSkills: [],
    disabledPlugins: [],
    providerPlugins: {},
    hiddenPresetSkills: [],
    skillPresets: [],
    sessionPresets: {},
    workspacePresets: {},
    updatedAt: 0,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function asRecords(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Array<Record<string, string | number | boolean>> {
  const rows: Array<Record<string, string | number | boolean>> = []
  for (const item of Array.isArray(value) ? value : []) {
    if (!isRecord(item)) continue
    const row: Record<string, string | number | boolean> = {}
    let ok = true
    for (const key of required) {
      const field = item[key]
      if (typeof field !== 'string' || field === '') {
        ok = false
        break
      }
      row[key] = field
    }
    if (!ok) continue
    for (const key of optional) {
      const field = item[key]
      if (typeof field === 'string' && field !== '') row[key] = field
    }
    if (item.pending === true) row.pending = true
    row.at = Number.isFinite(item.at) ? (item.at as number) : 0
    rows.push(row)
  }
  return rows
}

export function normalizeDocument(raw: unknown): StoreDocument {
  const doc = emptyDocument()
  if (!isRecord(raw)) return doc
  // 高于当前版本的文档：只读不写（未知字段会被丢掉，所以标记 readOnly，由调用方拒绝写入）
  if (Number.isFinite(raw.version) && (raw.version as number) > VERSION) doc.readOnly = true
  const compaction = isRecord(raw.compaction) ? raw.compaction : {}
  if (Number.isFinite(compaction.budgetTokens)) {
    doc.compaction = {
      budgetTokens: compaction.budgetTokens as number,
      at: Number.isFinite(compaction.at) ? (compaction.at as number) : 0,
    }
  }
  doc.disabledSkills = asRecords(raw.disabledSkills, ['root', 'name']) as unknown as DisabledSkillRow[]
  doc.disabledPlugins = asRecords(raw.disabledPlugins, ['provider'], [
    'entryId',
    'moduleName',
  ]) as unknown as DisabledPluginRow[]
  // 预设级软隐藏名单：只要非空字符串；去重保序。
  const hidden = new Set<string>()
  for (const name of Array.isArray(raw.hiddenPresetSkills) ? raw.hiddenPresetSkills : []) {
    if (typeof name === 'string' && name !== '') hidden.add(name)
  }
  doc.hiddenPresetSkills = [...hidden]
  // 技能预设：{ id, name, description?, keep[], at }；keep 是「保留名单」，其余全遮。
  // 兼容旧字段 hidden（v5 的隐藏名单 / v6 两种模式的名单）——按保留名单读。
  const presets: SkillPresetRow[] = []
  const presetIds = new Set<string>()
  for (const item of Array.isArray(raw.skillPresets) ? raw.skillPresets : []) {
    if (!isRecord(item)) continue
    const id = item.id
    const name = item.name
    if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name.trim() === '') continue
    if (presetIds.has(id)) continue
    presetIds.add(id)
    const keep = new Set<string>()
    const source = Array.isArray(item.keep) ? item.keep : Array.isArray(item.hidden) ? item.hidden : []
    for (const entry of source) {
      if (typeof entry === 'string' && entry !== '') keep.add(entry)
    }
    presets.push({
      id,
      name: name.trim(),
      ...(typeof item.description === 'string' && item.description !== ''
        ? { description: item.description }
        : {}),
      keep: [...keep],
      at: Number.isFinite(item.at) ? (item.at as number) : 0,
    })
  }
  doc.skillPresets = presets
  // 会话 → 技能预设 id：只保留非空字符串对。
  const links = isRecord(raw.sessionPresets) ? raw.sessionPresets : {}
  for (const [sessionId, presetId] of Object.entries(links)) {
    if (typeof sessionId === 'string' && sessionId !== '' && typeof presetId === 'string' && presetId !== '') {
      doc.sessionPresets[sessionId] = presetId
    }
  }
  // 工作区 → 宿主注册的 Preset id：只保留非空字符串对。
  const workspaceLinks = isRecord(raw.workspacePresets) ? raw.workspacePresets : {}
  for (const [workspaceId, presetId] of Object.entries(workspaceLinks)) {
    if (typeof workspaceId === 'string' && workspaceId !== '' && typeof presetId === 'string' && presetId !== '') {
      doc.workspacePresets[workspaceId] = presetId
    }
  }
  // provider → entryId 的手工绑定：provider 名和包名对不上时，由用户在页面上指定一次。
  const linked = isRecord(raw.providerPlugins) ? raw.providerPlugins : {}
  for (const [provider, entryId] of Object.entries(linked)) {
    if (typeof provider === 'string' && provider !== '' && typeof entryId === 'string' && entryId !== '') {
      doc.providerPlugins[provider] = entryId
    }
  }
  return doc
}

export type StoreListener = (doc: StoreDocument, reason: string) => void

export interface StoreOptions {
  readonly file: string
  readonly logger?: LoggerLike | undefined
  readonly now?: (() => number) | undefined
}

export interface ContextDomainsStore {
  readonly file: string
  /** 只读快照（不要改返回值）。 */
  document(): StoreDocument
  read(): Promise<StoreDocument>
  ready(): Promise<StoreDocument>
  onChange(listener: StoreListener): () => void
  /** 串行读-改-写；fn 收到可变副本，返回值透传给调用方。失败时内存与磁盘都不变。 */
  mutate<T>(fn: (doc: StoreDocument) => T | Promise<T>, reason?: string): Promise<T>
  load(): Promise<StoreDocument>
}

function errorCodeOf(error: unknown): string {
  if (isRecord(error) && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.message : String(error)
}

export function createStore({ file, logger, now = () => Date.now() }: StoreOptions): ContextDomainsStore {
  const listeners = new Set<StoreListener>()
  let doc = emptyDocument()
  let chain: Promise<void> = Promise.resolve()
  const log = loggerOf(logger)
  const lockFile = `${file}.lock`

  async function read(): Promise<StoreDocument> {
    try {
      return normalizeDocument(await readJsonFile(file))
    } catch (error) {
      if (error instanceof JsonFileError && error.code === 'not-found') return emptyDocument()
      throw error
    }
  }

  async function withLock<T>(work: () => Promise<T>): Promise<T> {
    await fs.mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const lock = await fs.open(lockFile, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
      throw Object.assign(new Error('另一进程正在写入环境设置，或上次写入的锁需要恢复。'), {
        code: 'state-store-busy',
        status: 409,
      })
    })
    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid }))
      return await work()
    } finally {
      await lock.close().catch(() => undefined)
      await fs.unlink(lockFile).catch(() => undefined)
    }
  }

  const emit = (reason: string): void => {
    for (const listener of listeners) {
      try {
        listener(doc, reason)
      } catch (error) {
        log('warn', `listener failed: ${(error as Error)?.message ?? String(error)}`)
      }
    }
  }

  async function persist(next: StoreDocument): Promise<void> {
    // 内核原子写：mkdir + 临时文件(0600) + fsync + rename，失败清理临时文件、旧文件不动。
    await writeJsonFile(file, next)
  }

  const store: ContextDomainsStore = {
    get file() {
      return file
    },
    document() {
      return doc
    },
    read,
    async ready() {
      return doc
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate<T>(fn: (doc: StoreDocument) => T | Promise<T>, reason = 'update'): Promise<T> {
      const run = async (): Promise<T> => {
        const result = await withLock(async () => {
          const next = await read()
          if (next.readOnly === true)
            throw Object.assign(new Error('配置由更高版本的插件写入，只读'), { code: 'read-only' })
          const result = await fn(next)
          next.updatedAt = now()
          await persist(next)
          doc = next
          return result
        })
        emit(reason)
        return result
      }
      const next = chain.then(run, run)
      chain = next.then(
        () => undefined,
        () => undefined,
      )
      return next
    },
    async load() {
      try {
        doc = await read()
      } catch (error) {
        // 重新读后再移走坏文件，避免移走另一进程刚写好的文件。
        doc = await withLock(async () => {
          try {
            return await read()
          } catch {
            await fs.rename(file, `${file}.bad-${now()}`)
            return emptyDocument()
          }
        }).catch(() => emptyDocument())
        log('warn', `state file unusable (${errorCodeOf(error)})`)
      }
      return doc
    },
  }
  return store
}
