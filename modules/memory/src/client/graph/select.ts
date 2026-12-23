/**
 * 图谱页的派生计算（逐字搬自旧包 `client.js` 的 `tagCounts` / `stats` / `queryTokens` /
 * `visibleIds` / 标签候选与避免重叠的标签布局）。
 *
 * 纯函数，页面用 `useMemo` 包（与旧包一致），可单独测试。
 */
import { GRAPH_VIEW_W } from './data.ts'
import type { GraphData, GraphLabel, GraphLayout, PlacedNode } from './data.ts'

/** `tagCounts`：Tag 成员数降序、同名按字典序（旧包同值）。 */
export function computeTagCounts(data: GraphData | undefined): Array<[string, number]> {
  const counts = new Map<string, number>()
  if (data !== undefined) {
    for (const node of data.nodes) {
      for (const tag of node.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
  )
}

/** 统计数字（本地计算后，后端 `stats` 里给了数字就覆盖，旧包同值）。 */
export interface GraphStatSummary {
  nodes: number
  links: number
  plain: number
  sensors: number
  logic: number
  guards: number
  tags: number
  lit: number
}

export function computeGraphStats(data: GraphData | undefined): GraphStatSummary {
  const computed = { nodes: 0, links: 0, plain: 0, sensors: 0, logic: 0, guards: 0, tags: 0, lit: 0 }
  if (data === undefined) return computed
  computed.nodes = data.nodes.length
  computed.links = data.links.length
  const tagSet = new Set<string>()
  for (const node of data.nodes) {
    if (node.role === 'sensor') computed.sensors += 1
    else if (node.role === 'logic') computed.logic += 1
    else if (node.role === 'guard') computed.guards += 1
    else computed.plain += 1
    if (node.is_active) computed.lit += 1
    for (const tag of node.tags) tagSet.add(tag)
  }
  computed.tags = tagSet.size
  const provided = (data.stats ?? {}) as Record<string, unknown>
  for (const key of Object.keys(computed)) {
    const value = provided[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      ;(computed as Record<string, number>)[key] = value
    }
  }
  return computed
}

/** 搜索词切成小写 token（旧包 `queryTokens`）。 */
export function computeQueryTokens(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
}

/** 过滤后的可见节点 id（角色 / Tag / 搜索词，旧包 `visibleIds`）。 */
export function computeVisibleIds(
  data: GraphData | undefined,
  roleFilter: string,
  tagFilter: string,
  queryTokens: readonly string[],
): Set<number> {
  const ids = new Set<number>()
  if (data === undefined) return ids
  for (const node of data.nodes) {
    if (roleFilter !== '' && node.role !== roleFilter) continue
    if (tagFilter !== '' && !node.tags.includes(tagFilter)) continue
    if (queryTokens.length > 0) {
      const haystack = `${node.name}\n${node.when_to_read ?? ''}\n${node.tags.join(' ')}`.toLowerCase()
      if (!queryTokens.every((token) => haystack.includes(token))) continue
    }
    ids.add(node.id)
  }
  return ids
}

/** 标签候选排序用的中间形状。 */
export interface LabelCandidate {
  readonly node: PlacedNode
  readonly isFocus: boolean
  readonly isHub: boolean
  readonly priority: number
}

/** 挑出要显示名字的节点（hubs / 选中 / 悬浮 / 搜索命中，旧包 `labelCandidates`）。 */
export function buildLabelCandidates(
  visibleNodes: readonly PlacedNode[],
  layer: GraphLayout,
  focusId: number | undefined,
  selectedId: number | undefined,
  hasQuery: boolean,
): LabelCandidate[] {
  const candidates: LabelCandidate[] = []
  for (const node of visibleNodes) {
    const isFocus = node.id === focusId || node.id === selectedId
    const isHub = layer.hubIds.has(node.id)
    const isSearch = hasQuery
    if (!isFocus && !isHub && !isSearch) continue
    candidates.push({
      node,
      isFocus,
      isHub,
      priority: isFocus ? 3 : isHub ? 2 : 1,
    })
  }
  candidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      b.node.hubSize - a.node.hubSize ||
      b.node.degree - a.node.degree ||
      a.node.id - b.node.id,
  )
  return candidates
}

/** 避免重叠后真正渲染的标签（旧包 GraphPage 里 labels 的循环，逐字同值）。 */
export function buildGraphLabels(
  candidates: readonly LabelCandidate[],
  hasQuery: boolean,
): GraphLabel[] {
  const placedBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = []
  const labels: GraphLabel[] = []
  const maxLabels = hasQuery ? 80 : 200
  for (const candidate of candidates) {
    if (labels.length >= maxLabels && !candidate.isFocus) continue
    const node = candidate.node
    const text = node.name.length > 18 ? `${node.name.slice(0, 17)}…` : node.name
    const fontSize = candidate.isHub && !candidate.isFocus ? 12 : 11
    let width = 0
    for (const character of text) {
      width += (character.codePointAt(0) ?? 0) > 0x2e80 ? fontSize : fontSize * 0.6
    }
    const x0 = Math.max(2, Math.min(GRAPH_VIEW_W - width - 2, node.x - width / 2))
    const y0 = node.y + node.r + 4
    const box = { x0, y0, x1: x0 + width, y1: y0 + fontSize + 2 }
    const overlaps = placedBoxes.some(
      (placed) =>
        box.x0 < placed.x1 + 2 &&
        box.x1 > placed.x0 - 2 &&
        box.y0 < placed.y1 + 2 &&
        box.y1 > placed.y0 - 2,
    )
    if (!candidate.isFocus && overlaps) continue
    placedBoxes.push(box)
    labels.push({
      node,
      text,
      fontSize,
      isHub: candidate.isHub,
      isFocus: candidate.isFocus,
      x: x0,
      y: y0 + fontSize,
    })
  }
  return labels
}
