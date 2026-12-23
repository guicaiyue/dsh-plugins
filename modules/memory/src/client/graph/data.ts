/**
 * Horon 图谱页的数据层与确定性布局（逐字搬自旧包 `packages/dsh-horon/client.js` 的
 * `GRAPH_*` 常量、`graphRoleOf` / `graphRoleLabel` / `graphHueColor` / `graphFormatBytes` /
 * `normalizeGraph` / `buildGraphLayout`）。
 *
 * 布局是纯函数、无随机源：节点围绕主 Tag 的 hub 节点按黄金角排布，颜色只走 DSH 主题 token
 * （`var(--dsw-alias-*)` 与 `.dshhw-graph` 里的 `--dshhw-graph-hue-*`），不写死浅色。
 * 所有坐标 / 半径 / 标签候选都在这里算好，视图组件只画。
 */
import type { Translate } from '../kit/types.ts'

/** 四种角色（旧包同序）。 */
export const GRAPH_ROLES = ['plain', 'sensor', 'logic', 'guard'] as const

/** 角色。 */
export type GraphRole = (typeof GRAPH_ROLES)[number]

/** 角色颜色（只走 DSH 主题 token，旧包同值）。 */
export const GRAPH_ROLE_COLORS: Record<GraphRole, string> = {
  plain: 'var(--dsw-alias-label-secondary)',
  sensor: 'var(--dsw-alias-state-business-primary)',
  logic: 'var(--dsw-alias-state-warn-primary)',
  guard: 'var(--dsw-alias-state-error-primary)',
}

/** 点亮状态的颜色（旧包 `GRAPH_ACTIVE_COLOR`）。 */
export const GRAPH_ACTIVE_COLOR = 'var(--dsw-alias-brand-primary)'

/** 后端返回的边类型（旧包同序）。 */
export const GRAPH_LINK_KINDS = ['directed', 'undirected', 'or', 'inhibition', 'association'] as const

/** Tag 色相槽数。 */
export const GRAPH_HUE_COUNT = 7

/** SVG 画布逻辑尺寸（旧包同值，viewBox 用）。 */
export const GRAPH_VIEW_W = 1000
export const GRAPH_VIEW_H = 680

/** 黄金角（旧包同值）。 */
export const GRAPH_GOLDEN = 2.399963229728653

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

/** 布局后的节点（多了坐标、半径、cluster/hue）。 */
export interface PlacedNode extends RawGraphNode {
  readonly x: number
  readonly y: number
  readonly r: number
  readonly hubSize: number
  readonly cluster: string | undefined
  readonly hue: number | undefined
}

/** 布局结果。 */
export interface GraphLayout {
  readonly nodes: PlacedNode[]
  readonly links: GraphLink[]
  readonly byId: Map<number, PlacedNode>
  readonly hubIds: Set<number>
  readonly nodeById: Map<number, RawGraphNode>
}

/** 标签候选 / 渲染标签（旧包 GraphPage 里算好的形状）。 */
export interface GraphLabel {
  readonly node: PlacedNode
  readonly text: string
  readonly fontSize: number
  readonly isHub: boolean
  readonly isFocus: boolean
  readonly x: number
  readonly y: number
}

/** 统计数字（页面 legend 用；后端给了数字就覆盖本地的）。 */
export interface GraphStats {
  nodes: number
  links: number
  plain: number
  sensors: number
  logic: number
  guards: number
  tags: number
  lit: number
  readonly [key: string]: number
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

/** Tag 色相 → 主题变量（旧包 `graphHueColor`）。 */
export function graphHueColor(hue: number | undefined | null): string {
  if (hue === undefined || hue === null) return 'var(--dsw-alias-label-tertiary)'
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

/** 确定性力导向布局（旧包 `buildGraphLayout`，逐条同值）。 */
export function buildGraphLayout(graph: GraphData): GraphLayout {
  const nodes = graph.nodes
  const nodeById = new Map(nodes.map((node) => [node.id, node]))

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

  const groups = new Map<string, number[]>()
  const loose: number[] = []
  for (const node of nodes) {
    const tag = clusterOf.get(node.id)
    if (tag === undefined) {
      loose.push(node.id)
      continue
    }
    const ids = groups.get(tag) ?? []
    ids.push(node.id)
    groups.set(tag, ids)
  }

  interface Cluster {
    tag: string | undefined
    ids: number[]
    hub: number | undefined
    weight: number
  }
  const clusters: Cluster[] = [...groups.entries()]
    .map(([tag, ids]) => ({
      tag,
      ids,
      hub: hubOf.get(tag),
      weight: count.get(tag) ?? ids.length,
    }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        b.ids.length - a.ids.length ||
        (String(a.tag) < String(b.tag) ? -1 : String(a.tag) > String(b.tag) ? 1 : 0),
    )
  if (loose.length > 0)
    clusters.push({ tag: undefined, ids: loose, hub: undefined, weight: loose.length })

  const radiusOf = (node: RawGraphNode): number => {
    const size = hubSize.get(node.id) ?? 0
    if (size > 0) return 3.6 + Math.sqrt(size) * 0.9
    return (
      3.2 +
      Math.min(1.8, (node.byte_size / 1024) * 0.35) +
      Math.min(1.2, node.degree * 0.35)
    )
  }

  const pos = new Map<number, { x: number; y: number }>()
  const centers: Array<{ x: number; y: number; radius: number }> = []
  let cursor = 0
  clusters.forEach((cluster, clusterIndex) => {
    const members =
      cluster.hub === undefined ? cluster.ids : cluster.ids.filter((id) => id !== cluster.hub)
    const blobRadius = members.length === 0 ? 12 : 18 + 12 * Math.sqrt(members.length)
    const clusterRadius = blobRadius + 18
    let center: { x: number; y: number } | undefined
    for (let attempt = 0; attempt < 4000; attempt++) {
      const candidate = cursor + attempt
      const radius = 18 * Math.sqrt(candidate)
      const angle = candidate * GRAPH_GOLDEN + 0.4
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius * 0.74
      if (centers.every((c) => Math.hypot(c.x - x, c.y - y) >= c.radius + clusterRadius + 8)) {
        center = { x, y }
        cursor = candidate + 1
        break
      }
    }
    if (center === undefined) {
      const fallback = centers.length
      center = { x: 80 + (fallback % 8) * 180, y: 80 + Math.floor(fallback / 8) * 180 }
    }
    centers.push({ x: center.x, y: center.y, radius: clusterRadius })
    const phase = clusterIndex * 1.37
    if (cluster.hub !== undefined) pos.set(cluster.hub, { x: center.x, y: center.y })
    members.forEach((id, index) => {
      const angle = index * GRAPH_GOLDEN + phase
      const size = 14 + 12 * Math.sqrt(index)
      pos.set(id, {
        x: center.x + Math.cos(angle) * size,
        y: center.y + Math.sin(angle) * size * 0.86,
      })
    })
  })

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const point = pos.get(node.id) ?? { x: 0, y: 0 }
    const radius = radiusOf(node)
    minX = Math.min(minX, point.x - radius)
    maxX = Math.max(maxX, point.x + radius)
    minY = Math.min(minY, point.y - radius)
    maxY = Math.max(maxY, point.y + radius)
  }
  if (nodes.length === 0) {
    minX = minY = maxX = maxY = 0
  }
  const pad = 40
  const scale = Math.min(
    (GRAPH_VIEW_W - pad * 2) / Math.max(1, maxX - minX),
    (GRAPH_VIEW_H - pad * 2) / Math.max(1, maxY - minY),
  )
  const offsetX = (GRAPH_VIEW_W - (maxX - minX) * scale) / 2 - minX * scale
  const offsetY = (GRAPH_VIEW_H - (maxY - minY) * scale) / 2 - minY * scale
  const radiusScale = Math.max(0.55, Math.min(2.2, scale))

  const placedNodes: PlacedNode[] = nodes.map((node) => {
    const point = pos.get(node.id) ?? { x: 0, y: 0 }
    const cluster = clusterOf.get(node.id)
    return {
      ...node,
      x: point.x * scale + offsetX,
      y: point.y * scale + offsetY,
      r: Math.max(2.2, radiusOf(node) * radiusScale),
      hubSize: hubSize.get(node.id) ?? 0,
      cluster,
      hue: cluster === undefined ? undefined : hueOf.get(cluster),
    }
  })

  // Circuit links from the backend plus one faint spoke per member → Tag hub.
  const links: GraphLink[] = graph.links.map((link) => ({ ...link }))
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

  return {
    nodes: placedNodes,
    links,
    byId: new Map(placedNodes.map((node) => [node.id, node])),
    hubIds: new Set(hubOf.values()),
    nodeById,
  }
}
