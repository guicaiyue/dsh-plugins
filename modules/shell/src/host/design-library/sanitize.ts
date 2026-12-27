/**
 * 准入与归一化：ID 合法、字段/体积上限、批量上限都在这层把关。
 *
 * 写路径（HTTP/工具）用**严格**校验（超限直接拒绝，不静默截断）；读内置库/用户记录时用
 * `parseMeta` / `parseDesign` / `parseUserRecord`（结构 + 同一套上限；坏记录跳过并 warn）。
 */
import {
  FIELD_LIMITS,
  ID_PATTERN,
  PREVIEW_CSP,
  RECORD_VERSION,
} from './constants.ts'
import type {
  DemoSignals,
  Design,
  DesignInput,
  DesignMeta,
  DesignSource,
  ReviewStatus,
  UserRecord,
} from './types.ts'

/** 资料库的可预期错误：`code` 稳定（给 UI/测试断言），`status` 是 HTTP 状态。 */
export class DesignLibraryError extends Error {
  readonly code: string
  readonly status: number
  readonly details: Record<string, unknown> | undefined

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message)
    this.name = 'DesignLibraryError'
    this.code = code
    this.status = status
    this.details = details
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** id 形状：`[A-Za-z0-9][A-Za-z0-9._-]*`，≤ 80，且不是 `.` / `..`。 */
export function isValidId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value === '' || value === '.' || value === '..') return false
  if (value.length > FIELD_LIMITS.idLength) return false
  return ID_PATTERN.test(value)
}

export function messageId(id: string): string {
  return `id 不合法（只允许 [A-Za-z0-9._-]，以字母数字开头，最长 ${String(FIELD_LIMITS.idLength)}）：${id.slice(0, 40)}`
}

function scalarText(value: unknown, where: string): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  throw new DesignLibraryError('invalid-field', `${where} 必须是字符串`, 400)
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function checkText(text: string, max: number, where: string): string {
  const trimmed = text.trim()
  if (trimmed.length > max) {
    throw new DesignLibraryError(
      'field-too-large',
      `${where} 太长（上限 ${String(max)} 字符，实际 ${String(trimmed.length)}）`,
      400,
      { field: where, max, actual: trimmed.length },
    )
  }
  return trimmed
}

function listItems(value: unknown, where: string): unknown[] {
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    return value
      .split(/[,，、\n]+/)
      .map((part) => part.trim())
      .filter(Boolean)
  }
  throw new DesignLibraryError('invalid-field', `${where} 必须是字符串数组或逗号分隔字符串`, 400)
}

function normalizeList(
  value: unknown,
  where: string,
  maxItems: number,
  maxItemLength: number,
): string[] {
  const raw = listItems(value, where)
  if (raw.length > maxItems) {
    throw new DesignLibraryError(
      'too-many-items',
      `${where} 最多 ${String(maxItems)} 项（实际 ${String(raw.length)}）`,
      400,
      { field: where, maxItems, actual: raw.length },
    )
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      throw new DesignLibraryError('invalid-field', `${where} 的每一项必须是字符串`, 400)
    }
    const text = String(item).trim()
    if (text === '') continue
    if (text.length > maxItemLength) {
      throw new DesignLibraryError(
        'field-too-large',
        `${where} 的单项太长（上限 ${String(maxItemLength)} 字符）：${text.slice(0, 20)}…`,
        400,
        { field: where, max: maxItemLength },
      )
    }
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * 把输入合并进既有设计（或从零建）并按上限校验。
 *
 * - `base === null`（新建）：缺失字段按空值起步；name / prompt / demoHtml 必填且非空。
 * - `base !== null`（更新）：输入里 `undefined` 的字段保持 `base` 的值。
 */
export function normalizeDesignInput(
  input: DesignInput,
  base: Design | null,
  where = 'design',
): Omit<Design, 'id' | 'createdAt' | 'updatedAt'> {
  const pick = (key: keyof DesignInput): unknown => {
    const value = input[key]
    if (value !== undefined) return value
    return base === null ? undefined : base[key as keyof Design]
  }

  const name = checkText(scalarText(pick('name'), `${where}.name`), FIELD_LIMITS.name, `${where}.name`)
  if (name === '') throw new DesignLibraryError('invalid-field', `${where}.name 不能为空`, 400)

  const summary = checkText(scalarText(pick('summary'), `${where}.summary`), FIELD_LIMITS.summary, `${where}.summary`)
  const usage = checkText(scalarText(pick('usage'), `${where}.usage`), FIELD_LIMITS.usage, `${where}.usage`)
  const caution = checkText(scalarText(pick('caution'), `${where}.caution`), FIELD_LIMITS.caution, `${where}.caution`)
  const hint = checkText(scalarText(pick('hint'), `${where}.hint`), FIELD_LIMITS.hint, `${where}.hint`)
  const inspiration = checkText(
    scalarText(pick('inspiration'), `${where}.inspiration`),
    FIELD_LIMITS.inspiration,
    `${where}.inspiration`,
  )

  const tags = normalizeList(pick('tags'), `${where}.tags`, FIELD_LIMITS.tags, FIELD_LIMITS.tagLength)
  const aliases = normalizeList(pick('aliases'), `${where}.aliases`, FIELD_LIMITS.aliases, FIELD_LIMITS.aliasLength)
  const related = normalizeList(
    pick('related'),
    `${where}.related`,
    FIELD_LIMITS.related,
    FIELD_LIMITS.relatedLength,
  )

  const prompt = scalarText(pick('prompt'), `${where}.prompt`).trim()
  if (prompt === '') {
    throw new DesignLibraryError('invalid-field', `${where}.prompt 不能为空`, 400)
  }
  if (byteLength(prompt) > FIELD_LIMITS.promptBytes) {
    throw new DesignLibraryError(
      'field-too-large',
      `${where}.prompt 太长（上限 ${String(FIELD_LIMITS.promptBytes / 1024)} KB）`,
      400,
      { field: `${where}.prompt`, max: FIELD_LIMITS.promptBytes, actual: byteLength(prompt) },
    )
  }

  const demoHtmlRaw = scalarText(pick('demoHtml'), `${where}.demoHtml`)
  const demoHtml = demoHtmlRaw.trim() === '' ? '' : demoHtmlRaw
  if (demoHtml === '') {
    throw new DesignLibraryError('invalid-field', `${where}.demoHtml 不能为空`, 400)
  }
  if (byteLength(demoHtml) > FIELD_LIMITS.demoHtmlBytes) {
    throw new DesignLibraryError(
      'demo-too-large',
      `${where}.demoHtml 太大（上限 ${String(FIELD_LIMITS.demoHtmlBytes / 1024)} KB）`,
      400,
      { field: `${where}.demoHtml`, max: FIELD_LIMITS.demoHtmlBytes, actual: byteLength(demoHtml) },
    )
  }

  return { name, tags, aliases, summary, usage, caution, hint, inspiration, related, prompt, demoHtml }
}

/** 校验一个「完整设计」形状（内置详情 / 用户记录里的 design）。 */
export function parseDesign(raw: unknown, where: string): Design {
  if (!isRecord(raw)) throw new DesignLibraryError('invalid-library', `${where} 不是对象`, 500)
  const id = raw.id
  if (!isValidId(id)) throw new DesignLibraryError('invalid-library', `${where}: ${messageId(String(id))}`, 500)
  let fields: Omit<Design, 'id' | 'createdAt' | 'updatedAt'>
  try {
    fields = normalizeDesignInput(raw as DesignInput, null, where)
  } catch (error) {
    const message = messageOf(error)
    throw new DesignLibraryError('invalid-library', `${where}: ${message}`, 500)
  }
  return {
    id,
    ...fields,
    createdAt: finiteNumber(raw.createdAt, 0),
    updatedAt: finiteNumber(raw.updatedAt, 0),
  }
}

/** 校验一个「元数据」形状（内置 index 条目；缺省的可选字段按空值归一化）。 */
export function parseMeta(raw: unknown, where: string): DesignMeta {
  if (!isRecord(raw)) throw new DesignLibraryError('invalid-library', `${where} 不是对象`, 500)
  const id = raw.id
  if (!isValidId(id)) throw new DesignLibraryError('invalid-library', `${where}: ${messageId(String(id))}`, 500)
  // 用 normalizeDesignInput 的字段规则，但不需要 prompt/demoHtml。
  const check = (key: keyof DesignInput, fallback: unknown, max: number): string => {
    try {
      return checkText(scalarText(raw[key] ?? fallback, `${where}.${key}`), max, `${where}.${key}`)
    } catch (error) {
      throw new DesignLibraryError('invalid-library', `${where}.${String(key)}: ${messageOf(error)}`, 500)
    }
  }
  const list = (key: 'tags' | 'aliases' | 'related', maxItems: number, maxLen: number): string[] => {
    try {
      return normalizeList(raw[key], `${where}.${key}`, maxItems, maxLen)
    } catch (error) {
      throw new DesignLibraryError('invalid-library', `${where}.${String(key)}: ${messageOf(error)}`, 500)
    }
  }
  return {
    id,
    name: check('name', '', FIELD_LIMITS.name),
    tags: list('tags', FIELD_LIMITS.tags, FIELD_LIMITS.tagLength),
    aliases: list('aliases', FIELD_LIMITS.aliases, FIELD_LIMITS.aliasLength),
    summary: check('summary', '', FIELD_LIMITS.summary),
    usage: check('usage', '', FIELD_LIMITS.usage),
    caution: check('caution', '', FIELD_LIMITS.caution),
    hint: check('hint', '', FIELD_LIMITS.hint),
    inspiration: check('inspiration', '', FIELD_LIMITS.inspiration),
    related: list('related', FIELD_LIMITS.related, FIELD_LIMITS.relatedLength),
    createdAt: finiteNumber(raw.createdAt, 0),
    updatedAt: finiteNumber(raw.updatedAt, 0),
  }
}

/** 读取用户记录（`records/<id>.json`）；结构不对就抛 `invalid-record`，由加载器 warn + 跳过。 */
export function parseUserRecord(raw: unknown, expectedId: string, where: string): UserRecord {
  if (!isRecord(raw)) throw new DesignLibraryError('invalid-record', `${where} 不是对象`, 500)
  if (raw.version !== RECORD_VERSION) {
    throw new DesignLibraryError('invalid-record', `${where}: 记录版本不是 ${String(RECORD_VERSION)}`, 500)
  }
  if (raw.id !== expectedId || !isValidId(raw.id)) {
    throw new DesignLibraryError('invalid-record', `${where}: 记录 id 与文件名不一致`, 500)
  }
  if (typeof raw.deleted !== 'boolean') {
    throw new DesignLibraryError('invalid-record', `${where}: deleted 必须是布尔值`, 500)
  }
  const revision = raw.revision
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
    throw new DesignLibraryError('invalid-record', `${where}: revision 必须是 ≥1 的整数`, 500)
  }
  const base = raw.base === 'builtin' ? 'builtin' : raw.base === 'user' ? 'user' : null
  if (base === null) throw new DesignLibraryError('invalid-record', `${where}: base 必须是 builtin/user`, 500)
  const createdAt = finiteNumber(raw.createdAt, 0)
  const updatedAt = finiteNumber(raw.updatedAt, 0)
  if (raw.deleted) {
    return { version: RECORD_VERSION, id: expectedId, deleted: true, base, revision, createdAt, updatedAt }
  }
  const design = parseDesign(raw.design, `${where}.design`)
  if (design.id !== expectedId) {
    throw new DesignLibraryError('invalid-record', `${where}: design.id 与记录 id 不一致`, 500)
  }
  return { version: RECORD_VERSION, id: expectedId, deleted: false, design, base, revision, createdAt, updatedAt }
}

/** 来源/审阅标记（所有对外元数据都经这里加标记，保证「用户内容一律 unreviewed」）。 */
export function reviewStatusOf(source: DesignSource): ReviewStatus {
  return source === 'builtin' ? 'reviewed' : 'unreviewed'
}

/** 解析列表/详情里 `id`/`name` 的查询键：只做长度与空白检查。 */
export function normalizeLookupKey(value: unknown, maxLength = 120): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || text.length > maxLength) return ''
  return text
}

/** 数字参数解析：非法/负数回落到 fallback；用于 offset/limit/expectedRevision。 */
export function parseInteger(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) ? parsed : undefined
  }
  return undefined
}

/** 从 demoHtml 里抽隔离信号（不执行、不改写，只做静态判断）。 */
export function analyzeDemoHtml(html: string): DemoSignals {
  const raw = String(html ?? '')
  const external = new Set<string>()
  const urls = raw.match(/https?:\/\/[^\s"'<>)]+/gi) ?? []
  for (const url of urls) {
    if (/^https?:\/\/www\.w3\.org\//i.test(url)) continue // SVG/XML 命名空间，不是外联
    external.add(url)
    if (external.size >= 10) break
  }
  return {
    hasScript: /<script\b/i.test(raw),
    hasForm: /<form\b/i.test(raw),
    hasIframe: /<iframe\b/i.test(raw),
    hasInlineHandler: /\son[a-z]{2,}\s*=/i.test(raw),
    hasJavascriptUrl: /javascript:/i.test(raw),
    externalUrls: [...external],
  }
}

/** 数据侧预览标注：已审 = 沙箱可执行；未审 = 只给源码文本、`executable:false`。 */
export function previewPolicy(reviewStatus: ReviewStatus, demoHtml: string): {
  executable: boolean
  mode: 'sandboxed-iframe' | 'source'
  html: string | null
  sourceText: string | null
  sandbox: string | null
  csp: string | null
} {
  if (reviewStatus === 'reviewed') {
    return {
      executable: true,
      mode: 'sandboxed-iframe',
      html: demoHtml,
      sourceText: null,
      sandbox: 'allow-scripts',
      csp: PREVIEW_CSP,
    }
  }
  return {
    executable: false,
    mode: 'source',
    html: null,
    sourceText: demoHtml,
    sandbox: null,
    csp: null,
  }
}
