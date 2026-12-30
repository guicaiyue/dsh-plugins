import type {
  FoldSessionInput,
  ObserveMcpSection,
  ObserveMcpServerItem,
  ObserveSectionItem,
  ObserveSkillsSection,
  ObserveSkillItem,
  ObserveToolItem,
  ObserveToolsSection,
} from '../../shared/observe/types.ts'
import { asRecord, clipText, finiteNumber } from './text.ts'

export function sanitizeMcpServerName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_')
}

/**
 * 从 MCP 工具名 `mcp__<server>__<tool>` 解出服务器名。
 * 只有宿主 `mcpManager` 可读时传入的 `hostServerNames` 才用于精确反查；其余按第一个 `__` 切并标推定。
 */
export function resolveMcpToolServer(
  toolName: string,
  hostServerNames: readonly string[],
): { server: string; inferred: boolean } | undefined {
  if (!toolName.startsWith('mcp__')) return undefined
  const known = hostServerNames
    .filter((name) => name !== '')
    .map((name) => ({ name, prefix: `mcp__${sanitizeMcpServerName(name)}__` }))
    .sort((a, b) => b.prefix.length - a.prefix.length)
  for (const item of known) {
    if (toolName.startsWith(item.prefix)) return { server: item.name, inferred: false }
  }
  const rest = toolName.slice('mcp__'.length)
  const index = rest.indexOf('__')
  return { server: index > 0 ? rest.slice(0, index) : rest, inferred: true }
}

export function foldTools(
  events: readonly unknown[],
  mcpHost: FoldSessionInput['mcpHost'],
): ObserveToolsSection {
  let headerCount = 0
  let lastHeader: { data: Record<string, unknown>; time?: number } | undefined
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event?.type !== 'request/header') continue
    headerCount += 1
    const data = asRecord(event.data) ?? {}
    lastHeader = { data, ...(finiteNumber(event.time) !== undefined ? { time: finiteNumber(event.time)! } : {}) }
  }
  if (lastHeader === undefined) return { complete: true, reasons: [], items: [], headerCount: 0 }

  const hostNames = mcpHost.available ? (mcpHost.servers ?? []).map((server) => server.name) : []
  const header = asRecord(lastHeader.data.header)
  const reason = typeof lastHeader.data.reason === 'string' ? lastHeader.data.reason : undefined
  const base = {
    headerCount,
    lastHeaderIndex: headerCount,
    ...(reason !== undefined ? { reason } : {}),
    ...(lastHeader.time !== undefined ? { time: lastHeader.time } : {}),
  }
  if (header === undefined || !Array.isArray(header.tools)) {
    return { complete: false, reasons: ['最近一次 request/header 没有可读的 header.tools 数组。'], items: [], ...base }
  }
  const items: ObserveToolItem[] = []
  let skipped = 0
  for (const rawTool of header.tools) {
    const tool = asRecord(rawTool)
    if (tool === undefined || typeof tool.name !== 'string' || tool.name === '') {
      skipped += 1
      continue
    }
    const description = typeof tool.description === 'string' ? tool.description : ''
    let schema = '{}'
    try {
      schema = JSON.stringify(tool.parameters ?? {}, null, 2) ?? '{}'
    } catch { /* 参数结构循环引用时退回空对象 */ }
    const descClip = clipText(description)
    const schemaClip = clipText(schema)
    const mcp = resolveMcpToolServer(tool.name, hostNames)
    items.push({
      name: tool.name,
      description: descClip.text,
      parametersJson: schemaClip.text,
      ...((descClip.truncated || schemaClip.truncated) ? { truncated: true } : {}),
      ...(mcp !== undefined ? { mcpServer: mcp.server, mcpServerInferred: mcp.inferred } : {}),
    })
  }
  const reasons = skipped > 0 ? [`${skipped} 个工具声明缺少名称，已略过。`] : []
  return { complete: reasons.length === 0, reasons, items, ...base }
}

/** 从 `mcp-resource-servers` 段落正文里解析 `server argument: [...]` 的 JSON 数组。 */
export function parseResourceServers(text: string): string[] {
  for (const match of text.matchAll(/\[[\s\S]*?\]/g)) {
    try {
      const value: unknown = JSON.parse(match[0])
      if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
        return [...new Set(value as string[])]
      }
    } catch { /* 不是 JSON 数组，继续找下一个 */ }
  }
  return []
}

interface McpRow {
  server: string
  inTools: boolean
  toolFromHost: boolean
  tools: string[]
  promptSection?: { text: string; bytes: number; truncated?: boolean }
  host?: { status: string; toolCount?: number }
  inResourceServers: boolean
}

export function foldMcp(input: {
  sections: readonly ObserveSectionItem[]
  tools: readonly ObserveToolItem[]
  mcpHost: FoldSessionInput['mcpHost']
}): ObserveMcpSection {
  const { sections, tools, mcpHost } = input
  const rows = new Map<string, McpRow>()
  const ensure = (server: string): McpRow => {
    let row = rows.get(server)
    if (row === undefined) {
      row = { server, inTools: false, toolFromHost: false, tools: [], inResourceServers: false }
      rows.set(server, row)
    }
    return row
  }
  for (const tool of tools) {
    if (tool.mcpServer === undefined) continue
    const row = ensure(tool.mcpServer)
    row.inTools = true
    row.tools.push(tool.name)
    if (tool.mcpServerInferred !== true) row.toolFromHost = true
  }
  for (const section of sections) {
    if (section.state === 'retired' || !section.name.startsWith('mcp:')) continue
    const serverName = section.name.slice('mcp:'.length)
    if (serverName === '') continue
    const row = ensure(serverName)
    row.promptSection = {
      text: section.text,
      bytes: section.bytes,
      ...(section.truncated ? { truncated: true } : {}),
    }
  }
  const resourceSection = [...sections].reverse().find((section) =>
    section.name === 'mcp-resource-servers' && section.state !== 'retired')
  const resourceServers = resourceSection === undefined ? [] : parseResourceServers(resourceSection.text)
  for (const name of resourceServers) ensure(name).inResourceServers = true

  const hostByName = new Map((mcpHost.servers ?? []).map((server) => [server.name, server]))
  const hostBySanitized = new Map(
    (mcpHost.servers ?? []).map((server) => [sanitizeMcpServerName(server.name), server]),
  )
  const items: ObserveMcpServerItem[] = [...rows.values()]
    .sort((a, b) => a.server.localeCompare(b.server))
    .map((row) => {
      const host = mcpHost.available
        ? hostByName.get(row.server) ?? hostBySanitized.get(sanitizeMcpServerName(row.server))
        : undefined
      const nameBasis = row.toolFromHost
        ? 'host'
        : (row.promptSection !== undefined || row.inResourceServers) ? 'prompt' : 'tool-prefix'
      return {
        server: row.server,
        nameBasis,
        serverInferred: nameBasis === 'tool-prefix',
        toolCount: row.tools.length,
        tools: row.tools,
        ...(row.promptSection !== undefined ? { promptSection: row.promptSection } : {}),
        ...(host !== undefined ? {
          host: {
            status: host.status,
            ...(host.toolCount !== undefined ? { toolCount: host.toolCount } : {}),
          },
        } : {}),
        inResourceServers: row.inResourceServers,
      }
    })

  const reasons = mcpHost.available ? [] : [mcpHost.reason ?? '宿主 mcpManager 不可读，未附当前连接状态与工具数。']
  return {
    complete: reasons.length === 0,
    reasons,
    items,
    resourceServers,
    ...(resourceSection !== undefined ? {
      resourceServersText: resourceSection.text,
      ...(resourceSection.truncated ? { resourceServersTruncated: true } : {}),
    } : {}),
    hostAvailable: mcpHost.available,
    ...(mcpHost.reason !== undefined ? { hostReason: mcpHost.reason } : {}),
  }
}

/** Skill 列表：最近一条 `skill-catalog` 的 `entries`（后一条替换前一条）+ 显式调用次数。 */
export function foldSkills(events: readonly unknown[]): ObserveSkillsSection {
  const invocations = new Map<string, number>()
  let lastCatalog: { source: Record<string, unknown>; time?: number } | undefined
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event?.type !== 'user/message') continue
    const data = asRecord(event.data)
    if (data === undefined) continue
    const message = asRecord(data.message) ?? data
    const source = asRecord(message.source)
    if (source === undefined) continue
    const kind = source.kind
    if (kind === 'skill-invocation' && typeof source.name === 'string' && source.name !== '') {
      invocations.set(source.name, (invocations.get(source.name) ?? 0) + 1)
    } else if (kind === 'skill-catalog' && source !== undefined) {
      lastCatalog = { source, ...(finiteNumber(event.time) !== undefined ? { time: finiteNumber(event.time)! } : {}) }
    }
  }
  const allInvocations = [...invocations.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name))

  if (lastCatalog === undefined) {
    return {
      complete: true,
      reasons: [],
      items: [],
      incomplete: false,
      unlistedInvocations: allInvocations,
    }
  }
  const rawEntries = lastCatalog.source.entries
  if (!Array.isArray(rawEntries)) {
    return {
      complete: false,
      reasons: ['最近的 skill-catalog 消息没有 entries 数组。'],
      items: [],
      incomplete: true,
      ...(lastCatalog.time !== undefined ? { publishedAt: lastCatalog.time } : {}),
      unlistedInvocations: allInvocations,
    }
  }
  const items: ObserveSkillItem[] = []
  let skipped = 0
  for (const raw of rawEntries) {
    const entry = asRecord(raw)
    if (entry === undefined || typeof entry.name !== 'string' || entry.name === '') {
      skipped += 1
      continue
    }
    items.push({
      name: entry.name,
      description: typeof entry.description === 'string' ? entry.description : '',
      invokedCount: invocations.get(entry.name) ?? 0,
    })
  }
  const listed = new Set(items.map((item) => item.name))
  const reasons = skipped > 0 ? [`${skipped} 个技能条目缺少名称，已略过。`] : []
  return {
    complete: reasons.length === 0,
    reasons,
    items,
    incomplete: lastCatalog.source.incomplete === true,
    ...(lastCatalog.time !== undefined ? { publishedAt: lastCatalog.time } : {}),
    unlistedInvocations: allInvocations.filter((item) => !listed.has(item.name)),
  }
}
