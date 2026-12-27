import type { GraphData } from './data.ts'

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
