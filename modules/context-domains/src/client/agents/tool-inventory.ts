import type { AgentToolOption } from '../../shared/agents/types.ts'

const TOOL_LABELS: Record<string, string> = {
  read: '读取文件', read_image: '读取图片', write: '覆盖文件', edit: '修改文件',
  apply_patch: '应用补丁', glob: '按名称搜索文件', grep: '搜索文本内容', bash: '运行 Bash', pwsh: '运行 PowerShell',
  shell: '运行终端命令', skill: '调用技能', subagent: '委派子任务', run_code: '运行 PTC 代码',
}

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name
}

export function isDerivedTool(tool: AgentToolOption): boolean {
  return tool.control === 'derived' || tool.category === 'derived'
}

export function canChooseTool(tool: AgentToolOption): boolean {
  return tool.available && !isDerivedTool(tool) && tool.control !== 'observe'
}

export function isObservedTool(tool: AgentToolOption): boolean {
  return (tool.observedIn?.length ?? 0) > 0
}

export function matchesInventoryQuery(query: string | null | undefined, fields: (string | undefined)[]): boolean {
  const searchable = fields.join(' ').toLocaleLowerCase()
  return (query ?? '').toLocaleLowerCase().trim().split(/\s+/).every((term) => searchable.includes(term))
}

export function matchesTool(tool: AgentToolOption, query: string | null | undefined): boolean {
  return matchesInventoryQuery(query, [
    tool.name, toolLabel(tool.name), tool.source, tool.reason, tool.description, tool.entryId, tool.mcpServer, ...(tool.observedIn ?? []),
  ])
}

export function toolAvailability(tool: AgentToolOption): string {
  if (isDerivedTool(tool)) return '由配置派生'
  if (canChooseTool(tool)) return tool.control === 'allow' ? '可加入允许名单' : '可勾选'
  return '不可勾选'
}
