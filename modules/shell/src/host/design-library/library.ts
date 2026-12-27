/**
 * 设计资料服务（宿主侧核心）：包内只读库 + 独立用户目录，页面与工具共用同一套方法。
 *
 * 数据布局（用户数据**只在使用管理功能后写入**，读/检索/预览不落盘）：
 *   $DSH_HOME/design-library/
 *     records/<id>.json   一条「同一 id 的一份原子记录」（修改后的完整设计 / 删除 tombstone）
 *
 * - 内置库在包内资产（源码树 `modules/shell/design-library`，构建后 `lib/modules/shell/assets/design-library`；只读）；
 * - 启用/未改动时用内置库（`reviewStatus: 'reviewed'`）；任何用户写入都是 `unreviewed`；
 * - 检索索引是**内存重建**的（启动/首次访问由内置索引 + records 合并），没有需要维护的磁盘索引；
 * - 每条记录写前校验 `expectedRevision`（乐观并发）+ 全库写串行，原子写由 kernel `writeJsonFile`
 *   保证（临时文件 + rename + 0600；写一半失败旧文件原样保留，临时文件由 kernel 清理）；
 * - 升级（内置库换新版）：record 按 id 继续生效 —— 改过的仍覆盖、删掉的仍是 tombstone、新增的内置条目
 *   照常出现；
 * - 资料增删改**只写这个用户目录**，不碰主题、共享组件或仓库规则文件。
 */
import fs from 'node:fs'
import path from 'node:path'

import { JsonFileError, readJsonFile, resolveDshHome, writeJsonFile } from '@dsh-harness/kernel'

import { loadBuiltinLibrary, readBuiltinGuide, resolveLibraryAssetsDir, type BuiltinLibrary } from './assets.ts'
import {
  DEFAULT_LIST_LIMIT,
  FIELD_LIMITS,
  LEGACY_STORE_SEGMENTS,
  LIBRARY_DIR_NAME,
  MAX_DELETE_BATCH,
  MAX_IMPORT_ENTRIES,
  MAX_LIST_LIMIT,
  MAX_QUERY_LENGTH,
  MAX_TAG_FILTER_LENGTH,
  RECORD_VERSION,
  RECORDS_DIR_NAME,
  UPSTREAM_COMMIT,
} from './constants.ts'
import {
  DesignLibraryError,
  analyzeDemoHtml,
  isRecord,
  isValidId,
  messageId,
  messageOf,
  normalizeDesignInput,
  normalizeLookupKey,
  parseDesign,
  parseInteger,
  parseUserRecord,
  previewPolicy,
  reviewStatusOf,
} from './sanitize.ts'
import { countTags, searchDesigns } from './search.ts'
import type {
  BatchDeleteResult,
  DeleteEntry,
  DeleteResult,
  Design,
  DesignDetail,
  DesignInput,
  DesignMeta,
  DesignPreview,
  DesignSource,
  DesignViewMeta,
  ImportResult,
  LibraryStatus,
  ListOptions,
  ListResult,
  RelatedRef,
  TagCount,
  UserRecord,
} from './types.ts'

export interface LoggerLike {
  warn?(message: string): void
}

export interface DesignLibraryOptions {
  /** DSH home（默认 `resolveDshHome()`；测试可注入临时目录）。 */
  readonly homeDir?: string | undefined
  /**
   * 内置库资产根（源码树 `modules/shell/design-library` / 构建后 `lib/modules/shell/assets/design-library` 这类目录）。
   * - 省略：按源码树 → 构建产物 → 安装包候选自动定位；
   * - `null`：强制视为不可用（测试 503 路径）。
   */
  readonly assetsDir?: string | null | undefined
  readonly logger?: LoggerLike | undefined
  readonly now?: (() => number) | undefined
  /** 测试故障注入：转发给 kernel `writeJsonFile` 的 `beforeRename`（模拟「写一半退出」）。 */
  readonly beforeRename?: ((tempFile: string) => void | Promise<void>) | undefined
}

export interface DesignLibrary {
  readonly homeDir: string
  readonly userDir: string
  readonly recordsDir: string
  readonly assetsDir: string | null
  list(options?: ListOptions): Promise<ListResult>
  tags(): Promise<TagCount[]>
  get(key: string): Promise<DesignDetail | null>
  preview(key: string): Promise<DesignPreview | null>
  guide(): Promise<{ text: string; available: boolean }>
  status(): Promise<LibraryStatus>
  create(input: DesignInput): Promise<{ design: DesignViewMeta; revision: number }>
  update(
    key: string,
    patch: DesignInput,
    options?: { expectedRevision?: unknown },
  ): Promise<{ design: DesignViewMeta; revision: number }>
  remove(key: string, options?: { expectedRevision?: unknown }): Promise<DeleteResult>
  removeMany(entries: readonly DeleteEntry[]): Promise<BatchDeleteResult>
  importLegacy(options?: { overwrite?: boolean }): Promise<ImportResult>
}

function isEnoent(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'ENOENT'
}

function metaOf(design: Design | DesignMeta): DesignMeta {
  return {
    id: design.id,
    name: design.name,
    tags: [...design.tags],
    aliases: [...design.aliases],
    summary: design.summary,
    usage: design.usage,
    caution: design.caution,
    hint: design.hint,
    inspiration: design.inspiration,
    related: [...design.related],
    createdAt: design.createdAt,
    updatedAt: design.updatedAt,
  }
}

function viewOf(meta: DesignMeta, origin: DesignSource, source: DesignSource, revision: number): DesignViewMeta {
  return {
    ...metaOf(meta),
    origin,
    source,
    reviewStatus: reviewStatusOf(source),
    edited: origin === 'builtin' && source === 'user',
    revision,
  }
}

function sameDesignContent(a: Design, b: Design): boolean {
  const keys = [
    'name', 'tags', 'aliases', 'summary', 'usage', 'caution', 'hint', 'inspiration', 'related', 'prompt', 'demoHtml',
  ] as const
  return keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
}

function readIntegerOption(value: unknown, where: string): number | undefined {
  if (value === undefined || value === null) return undefined
  const parsed = parseInteger(value)
  if (parsed === undefined) throw new DesignLibraryError('invalid-field', `${where} 必须是非负整数`, 400)
  return parsed
}

function checkRevision(expected: number | undefined, current: number): void {
  if (expected === undefined) return
  if (expected < 0) throw new DesignLibraryError('invalid-field', 'expectedRevision 必须是非负整数', 400)
  if (expected !== current) {
    throw new DesignLibraryError(
      'revision-conflict',
      `版本冲突：期望 revision ${String(expected)}，当前是 ${String(current)}；请刷新后重试`,
      409,
      { currentRevision: current },
    )
  }
}

/**
 * 创建资料服务实例。同一 `homeDir` 的多个实例共享磁盘记录，但各自的内存索引独立
 * （重启 = 重新建实例；测试用它验证「重启重建」）。
 */
export function createDesignLibrary(options: DesignLibraryOptions = {}): DesignLibrary {
  const homeDir = options.homeDir ?? resolveDshHome()
  const userDir = path.join(homeDir, LIBRARY_DIR_NAME)
  const recordsDir = path.join(userDir, RECORDS_DIR_NAME)
  const legacyDir = path.join(homeDir, ...LEGACY_STORE_SEGMENTS)
  const assetsDirOption = options.assetsDir
  const assetsDir =
    assetsDirOption === undefined
      ? resolveLibraryAssetsDir()
      : assetsDirOption === null
        ? null
        : assetsDirOption
  const warn = (message: string): void => {
    try {
      options.logger?.warn?.(`[design-library] ${message}`)
    } catch {
      // 日志失败绝不影响资料服务。
    }
  }
  const now = options.now ?? (() => Date.now())

  let builtin: BuiltinLibrary | null = null
  let builtinPromise: Promise<BuiltinLibrary> | null = null
  let records: Map<string, UserRecord> | null = null
  let recordsPromise: Promise<Map<string, UserRecord>> | null = null
  let visibleCache: DesignViewMeta[] | null = null
  let visibleById: Map<string, DesignViewMeta> | null = null
  let guidePromise: Promise<string | null> | null = null
  /** 写链：所有用户目录写入串行；一次失败不毒死后续写。 */
  let chain: Promise<unknown> = Promise.resolve()

  function recordFile(id: string): string {
    return path.join(recordsDir, `${id}.json`)
  }

  async function ensureBuiltin(): Promise<BuiltinLibrary> {
    if (builtin !== null) return builtin
    if (assetsDir === null) {
      throw new DesignLibraryError('library-unavailable', '内置资料库不可用：找不到包内资产目录', 503)
    }
    if (builtinPromise === null) {
      builtinPromise = loadBuiltinLibrary(assetsDir)
        .then((loaded) => {
          builtin = loaded
          return loaded
        })
        .catch((error) => {
          builtinPromise = null
          if (error instanceof DesignLibraryError) throw error
          throw new DesignLibraryError('library-unavailable', `内置资料库不可用：${messageOf(error)}`, 503)
        })
    }
    return builtinPromise
  }

  async function readRecordsDir(): Promise<Map<string, UserRecord>> {
    const loaded = new Map<string, UserRecord>()
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(recordsDir, { withFileTypes: true })
    } catch (error) {
      if (isEnoent(error)) return loaded // 还没有用户数据：不创建目录、不写盘
      throw new DesignLibraryError('user-store-unavailable', `用户资料目录读不了：${messageOf(error)}`, 503)
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile()) continue
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.')) continue
      const id = entry.name.slice(0, -'.json'.length)
      if (!isValidId(id)) {
        warn(`忽略不是合法 id 的记录文件：${entry.name}`)
        continue
      }
      const file = recordFile(id)
      try {
        const raw = await readJsonFile<unknown>(file, { maxBytes: 1024 * 1024 })
        const record = parseUserRecord(raw, id, `${RECORDS_DIR_NAME}/${entry.name}`)
        loaded.set(id, record)
      } catch (error) {
        // 坏记录（半截 JSON / 版本不认识 / 字段超限）跳过并 warn：不能因为它让整库不可用。
        warn(`忽略不可用的用户记录 ${entry.name}：${messageOf(error)}`)
      }
    }
    return loaded
  }

  async function ensureRecords(): Promise<Map<string, UserRecord>> {
    if (records !== null) return records
    if (recordsPromise === null) {
      recordsPromise = readRecordsDir()
        .then((loaded) => {
          records = loaded
          return loaded
        })
        .catch((error) => {
          recordsPromise = null
          throw error
        })
    }
    return recordsPromise
  }

  function invalidateVisible(): void {
    visibleCache = null
    visibleById = null
  }

  /** 合并内置索引与用户记录 → 可见元数据（含来源/审阅/revision）。 */
  async function ensureVisible(): Promise<{ lib: BuiltinLibrary; map: Map<string, UserRecord>; visible: DesignViewMeta[] }> {
    const lib = await ensureBuiltin()
    const map = await ensureRecords()
    if (visibleCache !== null && visibleById !== null) return { lib, map, visible: visibleCache }
    const visible: DesignViewMeta[] = []
    for (const meta of lib.metas) {
      const record = map.get(meta.id)
      if (record !== undefined) {
        if (record.deleted) continue
        if (record.design === undefined) continue
        visible.push(viewOf(metaOf(record.design), 'builtin', 'user', record.revision))
      } else {
        visible.push(viewOf(meta, 'builtin', 'builtin', 0))
      }
    }
    for (const record of [...map.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (lib.metasById.has(record.id)) continue
      if (record.deleted || record.design === undefined) continue
      visible.push(viewOf(metaOf(record.design), 'user', 'user', record.revision))
    }
    const byId = new Map<string, DesignViewMeta>()
    for (const meta of visible) byId.set(meta.id, meta)
    visibleCache = visible
    visibleById = byId
    return { lib, map, visible }
  }

  function findVisible(visible: readonly DesignViewMeta[], byId: ReadonlyMap<string, DesignViewMeta>, key: string): DesignViewMeta | null {
    const target = normalizeLookupKey(key)
    if (target === '') return null
    const byIdHit = byId.get(target)
    if (byIdHit !== undefined) return byIdHit
    const lower = target.toLowerCase()
    return visible.find((meta) => meta.name === target) ?? visible.find((meta) => meta.name.toLowerCase() === lower) ?? null
  }

  async function fullDesignOf(
    view: DesignViewMeta,
    lib: BuiltinLibrary,
    map: ReadonlyMap<string, UserRecord>,
  ): Promise<Design> {
    if (view.source === 'builtin') {
      const detail = await lib.readDetail(view.id)
      if (detail === null) {
        throw new DesignLibraryError('library-incomplete', `内置资料库缺详情文件：${view.id}`, 503)
      }
      return detail
    }
    const record = map.get(view.id)
    if (record === undefined || record.design === undefined) {
      throw new DesignLibraryError('library-incomplete', `用户记录缺内容：${view.id}`, 503)
    }
    return record.design
  }

  function resolveRelated(refs: readonly string[], visible: readonly DesignViewMeta[], byId: ReadonlyMap<string, DesignViewMeta>): RelatedRef[] {
    return refs.map((ref) => {
      const target = normalizeLookupKey(ref, FIELD_LIMITS.relatedLength)
      const hit = target === '' ? undefined : findVisible(visible, byId, target)
      if (hit === undefined || hit === null) return { ref, resolved: false }
      return { ref, resolved: true, id: hit.id, name: hit.name }
    })
  }

  function assertNameFree(visible: readonly DesignViewMeta[], name: string, ownId: string): void {
    const lower = name.toLowerCase()
    const clash = visible.find((meta) => meta.id !== ownId && meta.name.toLowerCase() === lower)
    if (clash !== undefined) {
      throw new DesignLibraryError('duplicate-name', `已经有一个叫「${name}」的设计了（id: ${clash.id}）`, 409, {
        conflictId: clash.id,
      })
    }
  }

  function freshId(visible: readonly DesignViewMeta[], map: ReadonlyMap<string, UserRecord>): string {
    const taken = new Set<string>(visible.map((meta) => meta.id))
    for (const id of map.keys()) taken.add(id)
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = `d${now().toString(36)}${Math.floor(Math.random() * 0xffff)
        .toString(16)
        .padStart(4, '0')}`
      if (isValidId(candidate) && !taken.has(candidate)) return candidate
    }
    throw new DesignLibraryError('id-generation-failed', '生成不了唯一的设计 id，请重试', 500)
  }

  async function writeRecord(record: UserRecord): Promise<void> {
    const file = recordFile(record.id)
    const writeOptions = options.beforeRename === undefined ? {} : { beforeRename: options.beforeRename }
    await writeJsonFile(file, record, writeOptions)
  }

  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task)
    chain = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async function guideText(): Promise<string | null> {
    if (assetsDir === null) return null
    if (guidePromise === null) guidePromise = readBuiltinGuide(assetsDir)
    return guidePromise
  }

  async function readLegacyStore(): Promise<{
    designs: { design: Design; where: string }[]
    invalid: number
    deleted: { id: string; name: string }[]
  }> {
    if (!fs.existsSync(legacyDir)) {
      throw new DesignLibraryError(
        'import-source-missing',
        `没有找到上游旧数据目录：${legacyDir}（请先在旧插件里使用，或确认路径）`,
        404,
        { sourcePath: legacyDir },
      )
    }
    const parsed: { design: Design; where: string }[] = []
    let invalid = 0
    const designsDir = path.join(legacyDir, 'designs')
    const singleFile = path.join(legacyDir, 'designs.json')
    const candidates: { file: string; name: string }[] = []
    if (fs.existsSync(designsDir) && fs.statSync(designsDir).isDirectory()) {
      for (const name of fs.readdirSync(designsDir).sort()) {
        if (!name.endsWith('.json') || name.startsWith('.')) continue
        candidates.push({ file: path.join(designsDir, name), name: `designs/${name}` })
      }
    } else if (fs.existsSync(singleFile)) {
      candidates.push({ file: singleFile, name: 'designs.json' })
    }
    for (const candidate of candidates) {
      try {
        const raw = await readJsonFile<unknown>(candidate.file, { maxBytes: 1024 * 1024 })
        const list = isRecord(raw) && Array.isArray(raw.designs) ? raw.designs : isRecord(raw) ? [raw] : Array.isArray(raw) ? raw : null
        if (list === null) {
          invalid += 1
          continue
        }
        for (const [position, entry] of list.entries()) {
          if (!isRecord(entry) || !isValidId(entry.id)) {
            invalid += 1
            continue
          }
          try {
            parsed.push({ design: parseDesign(entry, `${candidate.name}[${String(position)}]`), where: candidate.name })
          } catch {
            invalid += 1
          }
        }
      } catch {
        invalid += 1
      }
    }

    const deleted: { id: string; name: string }[] = []
    try {
      const raw = await readJsonFile<unknown>(path.join(legacyDir, 'deleted.json'), { maxBytes: 1024 * 1024 })
      const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.deleted) ? raw.deleted : []
      for (const entry of list) {
        if (!isRecord(entry)) continue
        const id = typeof entry.id === 'string' ? entry.id.trim() : ''
        const name = typeof entry.name === 'string' ? entry.name.trim() : ''
        if (id === '' && name === '') continue
        deleted.push({ id: isValidId(id) ? id : '', name })
      }
    } catch {
      // deleted.json 不存在/损坏：没有删除记录可导入。
    }
    if (parsed.length === 0 && deleted.length === 0) {
      throw new DesignLibraryError(
        'import-source-empty',
        `上游旧数据目录里没有可导入的设计：${legacyDir}`,
        404,
        { sourcePath: legacyDir },
      )
    }
    if (parsed.length > MAX_IMPORT_ENTRIES) {
      throw new DesignLibraryError(
        'import-too-large',
        `旧数据太多（${String(parsed.length)} 条，上限 ${String(MAX_IMPORT_ENTRIES)}）`,
        400,
      )
    }
    return { designs: parsed, invalid, deleted }
  }

  const library: DesignLibrary = {
    homeDir,
    userDir,
    recordsDir,
    assetsDir,

    async list(listOptions: ListOptions = {}): Promise<ListResult> {
      const q = String(listOptions.q ?? '')
      if (q.length > MAX_QUERY_LENGTH) {
        throw new DesignLibraryError('query-too-long', `查询词太长（上限 ${String(MAX_QUERY_LENGTH)} 字符）`, 400)
      }
      const tag = String(listOptions.tag ?? '').trim()
      if (tag.length > MAX_TAG_FILTER_LENGTH) {
        throw new DesignLibraryError('tag-too-long', `标签筛选太长（上限 ${String(MAX_TAG_FILTER_LENGTH)} 字符）`, 400)
      }
      const offsetRaw = parseInteger(listOptions.offset)
      const limitRaw = parseInteger(listOptions.limit)
      if (listOptions.offset !== undefined && offsetRaw === undefined) {
        throw new DesignLibraryError('invalid-field', 'offset 必须是非负整数', 400)
      }
      if (listOptions.limit !== undefined && limitRaw === undefined) {
        throw new DesignLibraryError('invalid-field', 'limit 必须是正整数', 400)
      }
      const { lib, visible } = await ensureVisible()
      const offset = offsetRaw === undefined || offsetRaw < 0 ? 0 : offsetRaw
      const limit =
        limitRaw === undefined || limitRaw <= 0 ? DEFAULT_LIST_LIMIT : Math.min(limitRaw, MAX_LIST_LIMIT)
      const result = searchDesigns(visible, {
        q,
        tag,
        offset,
        limit,
        synonyms: lib.synonyms,
        defaultLimit: DEFAULT_LIST_LIMIT,
        maxLimit: MAX_LIST_LIMIT,
      })
      return {
        designs: result.items,
        total: result.total,
        libraryTotal: visible.length,
        offset: result.offset,
        limit: result.limit,
        mode: result.mode,
        tags: countTags(visible),
      }
    },

    async tags(): Promise<TagCount[]> {
      const { visible } = await ensureVisible()
      return countTags(visible)
    },

    async get(key: string): Promise<DesignDetail | null> {
      const { lib, map, visible } = await ensureVisible()
      const view = findVisible(visible, visibleById ?? new Map(), key)
      if (view === null) return null
      const design = await fullDesignOf(view, lib, map)
      const visibleMap = visibleById ?? new Map(visible.map((meta) => [meta.id, meta]))
      return {
        design: view,
        prompt: design.prompt,
        related: resolveRelated(design.related, visible, visibleMap),
      }
    },

    async preview(key: string): Promise<DesignPreview | null> {
      const { lib, map, visible } = await ensureVisible()
      const view = findVisible(visible, visibleById ?? new Map(), key)
      if (view === null) return null
      const design = await fullDesignOf(view, lib, map)
      const policy = previewPolicy(view.reviewStatus, design.demoHtml)
      return {
        id: view.id,
        name: view.name,
        revision: view.revision,
        origin: view.origin,
        source: view.source,
        reviewStatus: view.reviewStatus,
        executable: policy.executable,
        mode: policy.mode,
        html: policy.html,
        sourceText: policy.sourceText,
        sandbox: policy.sandbox,
        csp: policy.csp,
        bytes: Buffer.byteLength(design.demoHtml, 'utf8'),
        signals: analyzeDemoHtml(design.demoHtml),
      }
    },

    async guide(): Promise<{ text: string; available: boolean }> {
      const text = await guideText()
      return { text: text ?? '', available: text !== null }
    },

    async status(): Promise<LibraryStatus> {
      let lib: BuiltinLibrary | null = null
      let builtinError: unknown
      try {
        lib = await ensureBuiltin()
      } catch (error) {
        builtinError = error
      }
      let map: Map<string, UserRecord> = new Map()
      try {
        map = await ensureRecords()
      } catch (error) {
        warn(`status: 用户记录读取失败：${messageOf(error)}`)
      }
      let visible: DesignViewMeta[] = []
      if (lib !== null) {
        try {
          visible = (await ensureVisible()).visible
        } catch {
          visible = []
        }
      }
      let guideAvailable = false
      try {
        guideAvailable = (await guideText()) !== null
      } catch {
        guideAvailable = false
      }
      let userRecords = 0
      let deletions = 0
      for (const record of map.values()) {
        if (record.deleted) deletions += 1
        else userRecords += 1
      }
      const status: LibraryStatus = {
        visibleTotal: visible.length,
        builtinTotal: lib === null ? 0 : lib.metas.length,
        userRecords,
        deletions,
        userDir,
        assetsDir,
        recordsDir,
        assetsAvailable: lib !== null,
        synonyms: lib === null ? 0 : lib.synonymGroupCount,
        guideAvailable,
        importSourceAvailable: fs.existsSync(legacyDir),
        importSourcePath: legacyDir,
        upstreamCommit: UPSTREAM_COMMIT,
        builtinError: builtinError === undefined ? undefined : messageOf(builtinError),
      }
      return status
    },

    create(input: DesignInput): Promise<{ design: DesignViewMeta; revision: number }> {
      return serialized(async () => {
        const { lib, map, visible } = await ensureVisible()
        const byId = visibleById ?? new Map(visible.map((meta) => [meta.id, meta]))

        let id: string
        const requestedId = input.id === undefined || input.id === null ? '' : String(input.id).trim()
        if (requestedId !== '') {
          if (!isValidId(requestedId)) throw new DesignLibraryError('invalid-id', messageId(requestedId), 400)
          if (byId.has(requestedId)) {
            throw new DesignLibraryError('id-exists', `id 已存在：${requestedId}（要改它请用 update）`, 409)
          }
          id = requestedId
        } else {
          id = freshId(visible, map)
        }

        const fields = normalizeDesignInput(input, null, 'design')
        assertNameFree(visible, fields.name, id)

        const existing = map.get(id)
        const origin: DesignSource = lib.metasById.has(id) ? 'builtin' : 'user'
        const timestamp = now()
        const design: Design = { id, ...fields, createdAt: timestamp, updatedAt: timestamp }
        const record: UserRecord = {
          version: RECORD_VERSION,
          id,
          deleted: false,
          design,
          base: origin,
          revision: (existing?.revision ?? 0) + 1,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        }
        await writeRecord(record)
        map.set(id, record)
        invalidateVisible()
        return { design: viewOf(metaOf(design), origin, 'user', record.revision), revision: record.revision }
      })
    },

    update(
      key: string,
      patch: DesignInput,
      updateOptions: { expectedRevision?: unknown } = {},
    ): Promise<{ design: DesignViewMeta; revision: number }> {
      return serialized(async () => {
        const { lib, map, visible } = await ensureVisible()
        const byId = visibleById ?? new Map(visible.map((meta) => [meta.id, meta]))
        const view = findVisible(visible, byId, key)
        if (view === null) {
          throw new DesignLibraryError('not-found', `没找到设计「${normalizeLookupKey(key)}」`, 404)
        }
        const existing = map.get(view.id)
        const currentRevision = existing?.revision ?? 0
        checkRevision(readIntegerOption(updateOptions.expectedRevision, 'expectedRevision'), currentRevision)

        const baseDesign = await fullDesignOf(view, lib, map)
        const fields = normalizeDesignInput(patch, baseDesign, 'design')
        assertNameFree(visible, fields.name, view.id)

        const origin: DesignSource = lib.metasById.has(view.id) ? 'builtin' : 'user'
        const timestamp = now()
        const design: Design = {
          id: view.id,
          ...fields,
          createdAt: baseDesign.createdAt,
          updatedAt: timestamp,
        }
        const record: UserRecord = {
          version: RECORD_VERSION,
          id: view.id,
          deleted: false,
          design,
          base: origin,
          revision: currentRevision + 1,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        }
        await writeRecord(record)
        map.set(view.id, record)
        invalidateVisible()
        return { design: viewOf(metaOf(design), origin, 'user', record.revision), revision: record.revision }
      })
    },

    remove(key: string, removeOptions: { expectedRevision?: unknown } = {}): Promise<DeleteResult> {
      return serialized(async () => {
        const { lib, map, visible } = await ensureVisible()
        const byId = visibleById ?? new Map(visible.map((meta) => [meta.id, meta]))
        const view = findVisible(visible, byId, key)
        if (view === null) {
          throw new DesignLibraryError('not-found', `没找到设计「${normalizeLookupKey(key)}」`, 404)
        }
        const existing = map.get(view.id)
        const currentRevision = existing?.revision ?? 0
        checkRevision(readIntegerOption(removeOptions.expectedRevision, 'expectedRevision'), currentRevision)

        const timestamp = now()
        const record: UserRecord = {
          version: RECORD_VERSION,
          id: view.id,
          deleted: true,
          base: lib.metasById.has(view.id) ? 'builtin' : 'user',
          revision: currentRevision + 1,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        }
        await writeRecord(record)
        map.set(view.id, record)
        invalidateVisible()
        return { id: view.id, name: view.name, revision: record.revision }
      })
    },

    removeMany(entries: readonly DeleteEntry[]): Promise<BatchDeleteResult> {
      return serialized(async () => {
        if (!Array.isArray(entries) || entries.length === 0) {
          throw new DesignLibraryError('invalid-request', '没有要删除的条目', 400)
        }
        if (entries.length > MAX_DELETE_BATCH) {
          throw new DesignLibraryError(
            'batch-too-large',
            `一次最多删除 ${String(MAX_DELETE_BATCH)} 项（实际 ${String(entries.length)}）`,
            400,
          )
        }
        const { lib, map, visible } = await ensureVisible()
        // 快照：本批后面的删除会 invalidateVisible()，后续条目仍按批开始时的可见集解析
        // （已被本批删掉的 id 记在 removedIds 里当缺失处理，不重复写墓碑）。
        const byId = visibleById ?? new Map(visible.map((meta) => [meta.id, meta]))
        const deleted: DeleteResult[] = []
        const missing: string[] = []
        const conflicts: { id: string; currentRevision: number }[] = []
        const removedIds = new Set<string>()
        for (const entry of entries) {
          const key = typeof entry?.id === 'string' ? entry.id : ''
          const view = findVisible(visible, byId, key)
          if (view === null || removedIds.has(view.id)) {
            missing.push(normalizeLookupKey(key) || '(empty)')
            continue
          }
          const existing = map.get(view.id)
          const currentRevision = existing?.revision ?? 0
          const expected = readIntegerOption(entry.expectedRevision, 'expectedRevision')
          if (expected !== undefined && expected !== currentRevision) {
            conflicts.push({ id: view.id, currentRevision })
            continue
          }
          const timestamp = now()
          const record: UserRecord = {
            version: RECORD_VERSION,
            id: view.id,
            deleted: true,
            base: lib.metasById.has(view.id) ? 'builtin' : 'user',
            revision: currentRevision + 1,
            createdAt: existing?.createdAt ?? timestamp,
            updatedAt: timestamp,
          }
          await writeRecord(record)
          map.set(view.id, record)
          invalidateVisible()
          removedIds.add(view.id)
          deleted.push({ id: view.id, name: view.name, revision: record.revision })
        }
        return { deleted, missing, conflicts }
      })
    },

    importLegacy(importOptions: { overwrite?: boolean } = {}): Promise<ImportResult> {
      return serialized(async () => {
        const { lib, map } = await ensureVisible()
        const overwrite = importOptions.overwrite === true
        const legacy = await readLegacyStore()
        let imported = 0
        let overwritten = 0
        let skippedIdentical = 0
        let skippedExisting = 0
        let deleted = 0
        let skippedInvalid = legacy.invalid
        const builtinDetailCache = new Map<string, Design | null>()
        const legacyIds = new Set<string>()
        const timestamp = now()

        for (const { design } of legacy.designs) {
          legacyIds.add(design.id)
          if (!isValidId(design.id)) {
            skippedInvalid += 1
            continue
          }
          const builtinMeta = lib.metasById.get(design.id)
          if (builtinMeta !== undefined) {
            let builtinDetail: Design | null
            if (builtinDetailCache.has(design.id)) {
              builtinDetail = builtinDetailCache.get(design.id) ?? null
            } else {
              builtinDetail = await lib.readDetail(design.id)
              builtinDetailCache.set(design.id, builtinDetail)
            }
            if (builtinDetail !== null && sameDesignContent(design, builtinDetail)) {
              skippedIdentical += 1
              continue
            }
          }
          const existing = map.get(design.id)
          if (existing !== undefined && !overwrite) {
            skippedExisting += 1
            continue
          }
          const revision = (existing?.revision ?? 0) + 1
          const record: UserRecord = {
            version: RECORD_VERSION,
            id: design.id,
            deleted: false,
            design,
            base: builtinMeta !== undefined ? 'builtin' : 'user',
            revision,
            createdAt: existing?.createdAt ?? (design.createdAt > 0 ? design.createdAt : timestamp),
            updatedAt: timestamp,
          }
          await writeRecord(record)
          map.set(design.id, record)
          invalidateVisible()
          if (existing === undefined) imported += 1
          else overwritten += 1
        }

        // 旧库的删除 tombstone：只针对旧库里仍存在过的内置/用户条目；已被导入的设计不算删除。
        for (const entry of legacy.deleted) {
          if (entry.id === '' || legacyIds.has(entry.id)) continue
          const builtinExists = lib.metasById.has(entry.id)
          const existing = map.get(entry.id)
          if (existing === undefined && !builtinExists) continue
          if (existing !== undefined && (!overwrite || existing.deleted)) continue
          const revision = (existing?.revision ?? 0) + 1
          const record: UserRecord = {
            version: RECORD_VERSION,
            id: entry.id,
            deleted: true,
            base: builtinExists ? 'builtin' : 'user',
            revision,
            createdAt: existing?.createdAt ?? timestamp,
            updatedAt: timestamp,
          }
          await writeRecord(record)
          map.set(entry.id, record)
          invalidateVisible()
          deleted += 1
        }

        return {
          source: 'ui-design-pro',
          sourcePath: legacyDir,
          imported,
          overwritten,
          skippedIdentical,
          skippedExisting,
          deleted,
          skippedInvalid,
          totalLegacy: legacy.designs.length,
        }
      })
    },
  }

  return library
}

export type { DesignLibraryOptions as Options }
