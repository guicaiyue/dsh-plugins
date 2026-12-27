/**
 * 检索：中文分词 + 同义词展开 + 字段权重 + bigram 兜底（移植自上游 `lib/search.js`）。
 *
 * 纯 Node、零第三方依赖、完全本地；不发起任何网络请求。可选语义重排只留独立适配接口
 * （`RerankAdapter`），默认关闭、不配置就完全不调用（见 `upstream-map` 与 `rerank.ts` 注释）。
 *
 * 与上游的行为差异只有两点（都是为了让分页稳定、可测试）：
 *   1. 同分时用 `id` 升序做确定性 tie-break（上游依赖稳定排序的输入顺序）；
 *   2. 列表 `limit` 缺省为 24、最大 200，且不提供「limit=0 一次全吐」。
 */
import type { DesignMeta, SearchMode } from './types.ts'

/** 上游 `lib/search.js` 的停用词表（原样）。 */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  '的', '了', '在', '是', '和', '与', '用', '个', '这', '那', '做', '一个', '一下',
  'the', 'a', 'an', 'of', 'to', 'for', 'and', 'or',
])

/** 字段权重（上游同值）：名字 > 别名 > 标签 > 说明 > 场景。 */
export const FIELD_WEIGHTS: Readonly<Record<string, number>> = Object.freeze({
  name: 4,
  aliases: 3.5,
  tags: 3,
  summary: 2,
  usage: 1.5,
  caution: 1.5,
  hint: 1,
})

/** 同义词映射：词 → 同组词集合。 */
export type SynonymMap = ReadonlyMap<string, ReadonlySet<string>>

/** 检索需要的字段子集（列表视图与索引元数据都满足）。 */
export type SearchDoc = Pick<
  DesignMeta,
  'id' | 'name' | 'tags' | 'aliases' | 'summary' | 'usage' | 'caution' | 'hint' | 'createdAt'
>

/** 解析同义词表（数组的数组；与上游 `data/synonyms.json` 一致）。坏条目忽略。 */
export function parseSynonymGroups(raw: unknown): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  if (!Array.isArray(raw)) return map
  for (const group of raw) {
    const words = (Array.isArray(group) ? group : [group])
      .map((word) => String(word).toLowerCase().trim())
      .filter(Boolean)
    if (words.length === 0) continue
    for (const word of words) {
      const set = map.get(word) ?? new Set<string>()
      for (const other of words) set.add(other)
      map.set(word, set)
    }
  }
  return map
}

/**
 * 拆词：按空白/标点拆，过滤停用词；中文长词再做 2 字滑窗。
 * 词本身在同义词表里有映射时不滑窗（「对话框」查表能展开成「弹窗」，拆开反而偏）。
 */
export function splitTerms(query: string, synonyms: SynonymMap = new Map()): string[] {
  const raw = String(query ?? '')
    .toLowerCase()
    .split(/[\s,，、;；:：/|]+/)
    .filter((term) => term !== '' && !STOP_WORDS.has(term))
  const out = new Set<string>()
  for (const term of raw) {
    out.add(term)
    if (synonyms.has(term)) continue
    if (term.length > 2 && /^[\u4e00-\u9fa5]+$/.test(term)) {
      for (let i = 0; i + 2 <= term.length; i += 1) out.add(term.slice(i, i + 2))
    }
  }
  return [...out]
}

/** 每个词展开成 `{ term, weight }`：原词 1.0，同义词 0.6（上游同值）。 */
export function expandTerms(
  terms: readonly string[],
  synonyms: SynonymMap = new Map(),
): { term: string; weight: number }[] {
  const map = new Map<string, number>()
  const bump = (term: string, weight: number): void => {
    const prev = map.get(term)
    if (prev === undefined || weight > prev) map.set(term, weight)
  }
  for (const term of terms) {
    bump(term, 1)
    const group = synonyms.get(term)
    if (group === undefined) continue
    for (const other of group) {
      if (other === term) continue
      bump(other, 0.6)
    }
  }
  return [...map].map(([term, weight]) => ({ term, weight }))
}

function fieldText(meta: SearchDoc, field: string): string {
  if (field === 'tags') return meta.tags.join(' ').toLowerCase()
  if (field === 'aliases') return meta.aliases.join(' ').toLowerCase()
  if (field === 'name') return meta.name.toLowerCase()
  if (field === 'summary') return meta.summary.toLowerCase()
  if (field === 'usage') return meta.usage.toLowerCase()
  if (field === 'caution') return meta.caution.toLowerCase()
  if (field === 'hint') return meta.hint.toLowerCase()
  return ''
}

function scoreDesign(
  meta: SearchDoc,
  expanded: readonly { term: string; weight: number }[],
  ownSet: ReadonlySet<string>,
): { score: number; ownHits: number; expandedHits: number; hasStrongHit: boolean } {
  let score = 0
  let ownHits = 0
  let expandedHits = 0
  let hasStrongHit = false
  for (const { term, weight } of expanded) {
    let best = 0
    let bestField = ''
    for (const [field, fw] of Object.entries(FIELD_WEIGHTS)) {
      const text = fieldText(meta, field)
      if (text !== '' && text.includes(term)) {
        const value = fw * weight
        if (value > best) {
          best = value
          bestField = field
        }
      }
    }
    if (best > 0) {
      score += best
      if (ownSet.has(term)) ownHits += 1
      else expandedHits += 1
      if (bestField === 'name' || bestField === 'aliases' || bestField === 'tags') hasStrongHit = true
    }
  }
  return { score, ownHits, expandedHits, hasStrongHit }
}

/** 字符 bigram 集合（去空白）。 */
export function bigrams(text: string): Set<string> {
  const s = String(text ?? '').toLowerCase().replace(/\s+/g, '')
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2))
  return out
}

/** query 的 bigram 在 text 里出现了多少比例（0..1）。 */
export function overlapRatio(query: string, text: string): number {
  const q = bigrams(query)
  if (q.size === 0) return 0
  const t = bigrams(text)
  if (t.size === 0) return 0
  let hit = 0
  for (const g of q) if (t.has(g)) hit += 1
  return hit / q.size
}

function compareAll(a: SearchDoc, b: SearchDoc): number {
  return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
}

export interface SearchOptions {
  readonly q?: string | undefined
  readonly tag?: string | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
  readonly synonyms?: SynonymMap | undefined
  readonly defaultLimit?: number | undefined
  readonly maxLimit?: number | undefined
}

export interface SearchResult<T extends SearchDoc> {
  readonly items: readonly T[]
  readonly total: number
  readonly offset: number
  readonly limit: number
  readonly mode: SearchMode
}

/**
 * 检索 + 分页。
 *
 * - `mode: 'keyword'`：同义词展开后按字段加权打分；强字段命中优先；
 * - `mode: 'fuzzy'`：词面完全没命中时用 bigram 重合度 > 0.2 兜底，避免 0 结果；
 * - `mode: 'all'`：没有 query 时按 `createdAt` 倒序（用户新建的排前面）。
 */
export function searchDesigns<T extends SearchDoc>(
  metas: readonly T[],
  options: SearchOptions = {},
): SearchResult<T> {
  const tagFilter = String(options.tag ?? '').trim()
  const defaultLimit = options.defaultLimit ?? 24
  const maxLimit = options.maxLimit ?? 200
  const rawOffset = Number(options.offset ?? 0)
  const start = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0
  const rawLimit = Number(options.limit ?? defaultLimit)
  const size =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(Math.floor(rawLimit), maxLimit)) : defaultLimit

  let items: T[] = metas.slice()
  if (tagFilter !== '') items = items.filter((m) => m.tags.includes(tagFilter))

  const terms = splitTerms(String(options.q ?? ''), options.synonyms)
  let mode: SearchMode = 'all'
  let ordered: T[]

  if (terms.length > 0) {
    const expanded = expandTerms(terms, options.synonyms)
    const ownSet = new Set(terms)
    const scored: (T & { score: number; ownHits: number; expandedHits: number; hasStrongHit: boolean })[] = []
    for (const meta of items) {
      const hit = scoreDesign(meta, expanded, ownSet)
      if (hit.ownHits + hit.expandedHits > 0) scored.push({ ...meta, ...hit })
    }
    if (scored.length > 0) {
      mode = 'keyword'
      scored.sort(
        (a, b) =>
          Number(b.hasStrongHit) - Number(a.hasStrongHit) ||
          b.score - a.score ||
          b.ownHits - a.ownHits ||
          b.createdAt - a.createdAt ||
          a.id.localeCompare(b.id),
      )
      ordered = scored
    } else {
      mode = 'fuzzy'
      const query = terms.join('')
      const fuzzy: { meta: T; ratio: number }[] = []
      for (const meta of items) {
        const text = [meta.name, meta.tags.join(' '), meta.summary, meta.usage].join(' ')
        const ratio = overlapRatio(query, text)
        if (ratio > 0.2) fuzzy.push({ meta, ratio })
      }
      fuzzy.sort((a, b) => b.ratio - a.ratio || b.meta.createdAt - a.meta.createdAt || a.meta.id.localeCompare(b.meta.id))
      ordered = fuzzy.map((entry) => entry.meta)
    }
  } else {
    ordered = items.slice().sort(compareAll)
  }

  return { items: ordered.slice(start, start + size), total: ordered.length, offset: start, limit: size, mode }
}

/** 标签计数（按数量倒序，同数量按 tag 排序），与上游 `listTags` 同规则。 */
export function countTags(metas: readonly Pick<DesignMeta, 'tags'>[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const meta of metas) {
    for (const tag of meta.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh'))
}
