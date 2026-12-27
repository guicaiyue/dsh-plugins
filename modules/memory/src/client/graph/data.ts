/** 图谱的只读数据与标签分组。物理模拟只修改自己的坐标副本。 */
import type { Translate } from '../kit/types.ts'

/** 四种角色（旧包同序）。 */
export const GRAPH_ROLES = ['plain', 'sensor', 'logic', 'guard'] as const

/** 角色。 */
export type GraphRole = (typeof GRAPH_ROLES)[number]

/** 角色颜色（只走设计系统角色变量，浅色/深色与三套设计由根入口 token 切换）。 */
export const GRAPH_ROLE_COLORS: Record<GraphRole, string> = {
  plain: 'var(--text-2)',
  sensor: 'var(--accent)',
  logic: 'var(--warn)',
  guard: 'var(--danger)',
}

/** 点亮状态的颜色（旧包 `GRAPH_ACTIVE_COLOR`）。 */
export const GRAPH_ACTIVE_COLOR = 'var(--accent)'

/** 后端返回的边类型（旧包同序）。 */
export const GRAPH_LINK_KINDS = ['directed', 'undirected', 'or', 'inhibition', 'association'] as const

/** Tag 色相槽数。 */
export const GRAPH_HUE_COUNT = 10

/** 图谱节点（`normalizeGraph` 的输出，对应旧包的节点对象）。 */
export interface RawGraphNode {
  readonly id: number
  readonly name: string
  readonly role: GraphRole
  readonly is_active: number
  readonly lifespan: string | null
  readonly activation_type: string | null
  readonly when_to_read: string | null
  readonly degree: number
  readonly tags: string[]
  readonly byte_size: number
}

/** 边（后端边 + 布局补的 Tag 辐条 `kind: 'tag'`）。 */
export interface GraphLink {
  readonly source: number
  readonly target: number
  readonly relation_id: string | null
  readonly status: string | null
  readonly kind: string
  readonly hue?: number | undefined
}

/** 图谱数据（`GET /_dsh/graph` 归一后的形状）。 */
export interface GraphData {
  readonly nodes: RawGraphNode[]
  readonly links: GraphLink[]
  readonly stats: Record<string, unknown>
}

/** 带有显示半径和分组色的节点。 */
export interface GraphNode extends RawGraphNode {
  readonly r: number
  readonly hubSize: number
  readonly cluster: string | undefined
  readonly hue: number | undefined
}

/** 布局结果。 */
export interface GraphLayout {
  readonly nodes: GraphNode[]
  readonly links: GraphLink[]
}

/** 角色归一：未知值落回 `plain`（旧包 `graphRoleOf`）。 */
export function graphRoleOf(value: unknown): GraphRole {
  return (GRAPH_ROLES as readonly unknown[]).includes(value) ? (value as GraphRole) : 'plain'
}

/** 角色显示名（旧包 `graphRoleLabel`）。 */
export function graphRoleLabel(role: GraphRole, t: Translate): string {
  if (role === 'sensor') return t('graphRoleSensor')
  if (role === 'logic') return t('graphRoleLogic')
  if (role === 'guard') return t('graphRoleGuard')
  return t('graphRolePlain')
}

/** Tag 色相 → 角色变量（旧包 `graphHueColor`；槽位在 `.dshhw-graph` 上映射到角色变量）。 */
export function graphHueColor(hue: number | undefined | null): string {
  if (hue === undefined || hue === null) return 'var(--text-3)'
  const index = ((hue % GRAPH_HUE_COUNT) + GRAPH_HUE_COUNT) % GRAPH_HUE_COUNT
  return `var(--dshhw-graph-hue-${index})`
}

/** 字节数格式化（旧包 `graphFormatBytes`）。 */
export function graphFormatBytes(bytes: unknown): string {
  const value = Number(bytes) || 0
  if (value <= 0) return '0 B'
  if (value < 1024) return `${value} B`
  return `${(value / 1024).toFixed(1)} KB`
}

/** 把 `GET /_dsh/graph` 的载荷归一成 `GraphData`（旧包 `normalizeGraph`）。 */
export function normalizeGraph(payload: unknown): GraphData {
  const source = (payload ?? {}) as Record<string, any>
  const rawNodes = Array.isArray(source.nodes) ? (source.nodes as Record<string, any>[]) : []
  const rawLinks = Array.isArray(source.links) ? (source.links as Record<string, any>[]) : []
  const nodes: RawGraphNode[] = rawNodes.map((raw, index) => ({
    id: Number.isFinite(Number(raw?.id)) ? Number(raw.id) : index + 1,
    name: String(raw?.name ?? raw?.id ?? ''),
    role: graphRoleOf(raw?.role),
    is_active: raw?.is_active ? 1 : 0,
    lifespan: raw?.lifespan ?? null,
    activation_type: raw?.activation_type ?? null,
    when_to_read: raw?.when_to_read ?? null,
    degree: Number(raw?.degree) || 0,
    tags: Array.isArray(raw?.tags) ? raw.tags.map((tag: unknown) => String(tag)) : [],
    byte_size: Number(raw?.byte_size) || 0,
  }))
  const idSet = new Set(nodes.map((node) => node.id))
  const links: GraphLink[] = []
  for (const raw of rawLinks) {
    const sourceId = Number(typeof raw?.source === 'object' ? raw.source?.id : raw?.source)
    const targetId = Number(typeof raw?.target === 'object' ? raw.target?.id : raw?.target)
    if (!idSet.has(sourceId) || !idSet.has(targetId)) continue
    links.push({
      source: sourceId,
      target: targetId,
      relation_id: raw?.relation_id ?? null,
      status: raw?.status ?? null,
      kind: (GRAPH_LINK_KINDS as readonly unknown[]).includes(raw?.kind)
        ? String(raw.kind)
        : 'directed',
    })
  }
  const stats =
    source.stats && typeof source.stats === 'object' ? (source.stats as Record<string, unknown>) : {}
  return { nodes, links, stats }
}

/** 为每个节点找到主标签，生成对应的辐条和配色。。 */
export function buildGraphLayout(graph: GraphData): GraphLayout {
  const nodes = graph.nodes

  // Tag membership counts and hub nodes (a concept whose name equals the Tag).
  const count = new Map<string, number>()
  for (const node of nodes)
    for (const tag of node.tags) count.set(tag, (count.get(tag) ?? 0) + 1)

  const idByName = new Map<string, number>()
  for (const node of nodes) if (!idByName.has(node.name)) idByName.set(node.name, node.id)

  const hubOf = new Map<string, number>()
  const hubSize = new Map<number, number>()
  for (const [tag, members] of count) {
    if (members < 2) continue
    const id = idByName.get(tag)
    if (id !== undefined) {
      hubOf.set(tag, id)
      hubSize.set(id, members)
    }
  }

  const hueOf = new Map<string, number>()
  const rankedTags = [...count.entries()]
    .filter(([, members]) => members >= 2)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  rankedTags.forEach(([tag], index) => hueOf.set(tag, index % GRAPH_HUE_COUNT))

  // Each node joins its dominant Tag cluster; a hub node joins its own Tag.
  const clusterOf = new Map<number, string>()
  for (const node of nodes) {
    if (node.tags.includes(node.name) && (count.get(node.name) ?? 0) >= 2) {
      clusterOf.set(node.id, node.name)
      continue
    }
    let best: string | undefined
    for (const tag of node.tags) {
      const members = count.get(tag) ?? 0
      if (members < 2) continue
      if (best === undefined || members > (count.get(best) ?? 0)) best = tag
    }
    if (best !== undefined) clusterOf.set(node.id, best)
  }

  const grouped = nodes.map((node) => {
    const cluster = clusterOf.get(node.id)
    const members = hubSize.get(node.id) ?? 0
    const radius = members
      ? 3.2 + Math.sqrt(members) * 0.9
      : 2 + Math.min(2.4, node.byte_size / 1024 * 0.45) + Math.min(1.5, node.degree * 0.5)
    return {
      ...node,
      r: node.is_active ? radius * 1.4 + 1 : radius,
      hubSize: members,
      cluster,
      hue: cluster === undefined ? undefined : hueOf.get(cluster),
    }
  })

  // Circuit links from the backend plus one faint spoke per member → Tag hub.
  const links: GraphLink[] = [...graph.links]
  for (const node of nodes) {
    const tag = clusterOf.get(node.id)
    if (tag === undefined) continue
    const hub = hubOf.get(tag)
    if (hub === undefined || hub === node.id) continue
    links.push({
      source: node.id,
      target: hub,
      relation_id: null,
      status: null,
      kind: 'tag',
      hue: hueOf.get(tag),
    })
  }

  return { nodes: grouped, links }
}
