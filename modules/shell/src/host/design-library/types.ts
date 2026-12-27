/**
 * 设计资料库的数据形状。
 *
 * 三层分离（数据协议见 `docs/plan/design-system/UPSTREAM-MAP.md`）：
 *   1. 索引/元数据：`DesignMeta`（不含 prompt/demoHtml，列表分页只返回这一层 + 审阅标记）
 *   2. 详情：`DesignDetail`（元数据 + prompt + related 解析；仍不含 demoHtml）
 *   3. 预览：`DesignPreview`（demoHtml 单独返回；未审内容 `executable:false`，只给源码）
 */

/** 索引里的元数据（与上游 `data/index.json` 的条目一致）。 */
export interface DesignMeta {
  readonly id: string
  readonly name: string
  readonly tags: readonly string[]
  readonly aliases: readonly string[]
  readonly summary: string
  readonly usage: string
  readonly caution: string
  readonly hint: string
  readonly inspiration: string
  readonly related: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

/** 单条完整设计（`data/designs/<id>.json` 与用户记录里的 `design`）。 */
export interface Design extends DesignMeta {
  readonly prompt: string
  readonly demoHtml: string
}

/** `data/index.json` 的磁盘形状。 */
export interface DesignIndexFile {
  readonly version: number
  readonly updatedAt: number
  readonly designs: readonly unknown[]
}

/** 内容来源：内置（包内只读库）还是用户（`$DSH_HOME/design-library/records`）。 */
export type DesignSource = 'builtin' | 'user'

/** 审阅状态：只有未被用户改动过的内置条目是 `reviewed`；任何用户写入都是 `unreviewed`。 */
export type ReviewStatus = 'reviewed' | 'unreviewed'

/**
 * 元数据 + 来源/审阅标记（列表与详情都带）。
 * `origin` = 这个 id 是否属于内置库；`source` = 当前内容来自哪一侧；
 * `edited` = 内置条目被用户改写（origin=builtin 且 source=user）。
 */
export interface DesignViewMeta extends DesignMeta {
  readonly origin: DesignSource
  readonly source: DesignSource
  readonly reviewStatus: ReviewStatus
  readonly edited: boolean
  /** 乐观并发版本：内置未改写为 0；每次用户写入 +1。 */
  readonly revision: number
}

/** 详情里的 related 解析结果（related 里可能写 id，也可能写名字；上游两种都有）。 */
export interface RelatedRef {
  readonly ref: string
  readonly resolved: boolean
  readonly id?: string
  readonly name?: string
}

/** 详情响应：元数据 + prompt + related 解析（没有 demoHtml）。 */
export interface DesignDetail {
  readonly design: DesignViewMeta
  readonly prompt: string
  readonly related: readonly RelatedRef[]
}

/** demo 内容里值得 UI 知道的隔离信号（不阻止返回，只供 UI 决定如何隔离/提示）。 */
export interface DemoSignals {
  readonly hasScript: boolean
  readonly hasForm: boolean
  readonly hasIframe: boolean
  readonly hasInlineHandler: boolean
  readonly hasJavascriptUrl: boolean
  readonly externalUrls: readonly string[]
}

/**
 * 预览响应（demoHtml 单独走这里，不随列表/详情下发）。
 * - `executable: true`（仅 `reviewStatus: 'reviewed'`）→ UI 才可把 `html` 放进沙箱 iframe；
 * - `executable: false`（所有用户新增/修改内容）→ `html` 为 null，只给 `source` 文本供静态展示/复制，
 *   UI 不得执行。
 */
export interface DesignPreview {
  readonly id: string
  readonly name: string
  readonly revision: number
  readonly origin: DesignSource
  readonly source: DesignSource
  readonly reviewStatus: ReviewStatus
  readonly executable: boolean
  readonly mode: 'sandboxed-iframe' | 'source'
  /** 可执行 HTML（只有 reviewed 才非 null）。 */
  readonly html: string | null
  /** 未审内容的源码文本（只有 unreviewed 才非 null）；只能当文本展示。 */
  readonly sourceText: string | null
  readonly sandbox: string | null
  readonly csp: string | null
  readonly bytes: number
  readonly signals: DemoSignals
}

/**
 * 用户目录里的一条原子记录（`$DSH_HOME/design-library/records/<id>.json`）。
 * 删除标记与修改都落在**同一个 id 的一份记录**里；升级内置库不改用户记录。
 */
export interface UserRecord {
  readonly version: number
  readonly id: string
  readonly deleted: boolean
  /** 未删除时是完整设计；删除标记（tombstone）没有这个字段。 */
  readonly design?: Design
  /** 写入时这个 id 是否在内置库里（审计用；合并时以实时内置库为准）。 */
  readonly base: DesignSource
  readonly revision: number
  readonly createdAt: number
  readonly updatedAt: number
}

/** 列表查询参数与结果。 */
export interface ListOptions {
  readonly q?: string | undefined
  readonly tag?: string | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
}

export interface TagCount {
  readonly tag: string
  readonly count: number
}

export interface ListResult {
  readonly designs: readonly DesignViewMeta[]
  readonly total: number
  /** 全库可见总数（不随筛选变化）。 */
  readonly libraryTotal: number
  readonly offset: number
  readonly limit: number
  readonly mode: 'keyword' | 'fuzzy' | 'all'
  readonly tags: readonly TagCount[]
}

/** 新建/修改的输入：字段都按「未知」接，由准入校验收敛。 */
export interface DesignInput {
  readonly id?: unknown
  readonly name?: unknown
  readonly tags?: unknown
  readonly aliases?: unknown
  readonly related?: unknown
  readonly summary?: unknown
  readonly usage?: unknown
  readonly caution?: unknown
  readonly hint?: unknown
  readonly inspiration?: unknown
  readonly prompt?: unknown
  readonly demoHtml?: unknown
}

/** 更新只允许改这些字段（id 与时间戳不在此列）。 */
export const DESIGN_PATCH_FIELDS = [
  'name',
  'tags',
  'aliases',
  'related',
  'summary',
  'usage',
  'caution',
  'hint',
  'inspiration',
  'prompt',
  'demoHtml',
] as const

export type DesignPatchField = (typeof DESIGN_PATCH_FIELDS)[number]

export interface DeleteEntry {
  readonly id: string
  readonly expectedRevision?: number | undefined
}

export interface DeleteResult {
  readonly id: string
  readonly name: string
  readonly revision: number
}

export interface BatchDeleteResult {
  readonly deleted: readonly DeleteResult[]
  readonly missing: readonly string[]
  readonly conflicts: readonly { readonly id: string; readonly currentRevision: number }[]
}

export interface ImportResult {
  readonly source: 'ui-design-pro'
  readonly sourcePath: string
  readonly imported: number
  readonly overwritten: number
  readonly skippedIdentical: number
  readonly skippedExisting: number
  readonly deleted: number
  readonly skippedInvalid: number
  readonly totalLegacy: number
}

/** 运行状态（`/status` 与工具 status 共用）。 */
export interface LibraryStatus {
  readonly visibleTotal: number
  readonly builtinTotal: number
  readonly userRecords: number
  readonly deletions: number
  readonly userDir: string
  readonly assetsDir: string | null
  readonly recordsDir: string
  readonly assetsAvailable: boolean
  readonly synonyms: number
  readonly guideAvailable: boolean
  readonly importSourceAvailable: boolean
  readonly importSourcePath: string
  readonly upstreamCommit: string
  /** 内置库不可用时的原因（status 本身仍返回 200，方便 UI 说明为什么是空库）。 */
  readonly builtinError?: string | undefined
}

/** 检索模式（与上游 `search.js` 一致）。 */
export type SearchMode = 'keyword' | 'fuzzy' | 'all'
