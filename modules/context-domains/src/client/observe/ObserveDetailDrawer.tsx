import { Badge, Button, Drawer, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ObserveMcpSection, ObserveSkillDetail, ObserveSkillItem, ObserveToolItem } from '../../shared/observe/types.ts'
import { contextRequest, errorMessage } from './api.ts'
import { PreBlock, TruncatedNote } from './ObservePromptPanes.tsx'

export const MCP_STATE_LABELS: Record<string, string> = {
  connected: '已连接',
  connecting: '连接中',
  reconnecting: '重连中',
  closed: '已关闭',
  failed: '失败',
  disabled: '已停用',
  'waiting-credentials': '待凭证',
  'waiting-authorization': '待授权',
}

type McpServerItem = ObserveMcpSection['items'][number]

/** MCP 服务器详情抽屉：名称依据、声明工具名列表、mcp:{server} 段落 PreBlock、资源服务器归属与宿主当前状态。 */
export function McpServerDetailDrawer({ server, hostAvailable, onClose }: {
  readonly server: McpServerItem | null
  readonly hostAvailable: boolean
  readonly onClose: () => void
}) {
  return (
    <Drawer open={server !== null} onClose={onClose} title={server?.server ?? ''} side="right" width="lg">
      {server !== null && (
        <div className="cdx-so-stack">
          <div className="cdx-so-badges">
            <Badge tone="accent">声明 {server.toolCount} 个工具</Badge>
            {server.nameBasis === 'tool-prefix' && <Badge tone="warn">按名称推定</Badge>}
            {server.nameBasis === 'host' && <Badge tone="ok">mcpManager 反查</Badge>}
            {server.nameBasis === 'prompt' && <Badge tone="neutral">来自段落/资源服务器</Badge>}
          </div>
          {server.nameBasis === 'tool-prefix' && <p className="cdx-so-muted">服务器名按工具名 `mcp__` 前缀后的第一个 `__` 推定（未经宿主反查或段落名确认）。</p>}
          {server.nameBasis === 'host' && <p className="cdx-so-muted">服务器名由宿主 mcpManager 当前配置按工具名反查确认。</p>}
          {server.nameBasis === 'prompt' && <p className="cdx-so-muted">服务器名来自系统提示词 mcp: 段落名或 mcp-resource-servers 列表，不是按工具名推定。</p>}
          <div className="cdx-so-stack">
            <p className="cdx-so-muted">此会话声明的工具名（{server.toolCount}）：</p>
            {server.tools.length === 0
              ? <p className="cdx-so-muted">此会话请求头未声明该服务器的 MCP 工具。</p>
              : <ul className="cdx-so-list-plain">{server.tools.map((name) => <li key={name}><code className="cdx-so-code">{name}</code></li>)}</ul>}
          </div>
          {server.promptSection !== undefined && (
            <div className="cdx-so-stack">
              <p className="cdx-so-muted">系统提示词段落 mcp:{server.server}（{server.promptSection.bytes.toLocaleString()} 字节）</p>
              <PreBlock text={server.promptSection.text} label="复制段落正文" />
              <TruncatedNote truncated={server.promptSection.truncated} />
            </div>
          )}
          <p className="cdx-so-muted">
            资源服务器归属：{server.inResourceServers ? '属于 mcp-resource-servers 列出的资源服务器。' : '不在 mcp-resource-servers 资源服务器列表中。'}
          </p>
          <p className="cdx-so-muted">
            {server.host !== undefined
              ? `宿主当前状态（非会话记录）：${MCP_STATE_LABELS[server.host.status] ?? server.host.status} · 当前工具数 ${server.host.toolCount ?? '未报告'}`
              : hostAvailable
                ? '宿主 mcpManager 当前列表中没有此服务器（可能是会话记录里的历史服务器）。'
                : '宿主当前连接状态与工具数未读取。'}
          </p>
        </div>
      )}
    </Drawer>
  )
}

/** 工具详情侧滑抽屉（右侧 lg 560px）：标题=工具名，顶部描述、下面参数 JSON Schema（均带复制），含截断与 MCP 信息。 */
export function ToolDetailDrawer({ tool, onClose }: { tool: ObserveToolItem | null; onClose: () => void }) {
  return (
    <Drawer open={tool !== null} onClose={onClose} title={tool?.name ?? ''} side="right" width="lg">
      {tool !== null && (
        <div className="cdx-so-stack">
          {tool.mcpServer !== undefined && (
            <p className="cdx-so-muted">
              MCP 服务器：{tool.mcpServer}
              {tool.mcpServerInferred === true ? '（按工具名前缀推定，未经宿主 mcpManager 反查确认）' : ''}
            </p>
          )}
          <div className="cdx-so-stack">
            <span className="cdx-so-muted">描述</span>
            <PreBlock text={tool.description} label="复制描述" />
          </div>
          <div className="cdx-so-stack">
            <span className="cdx-so-muted">参数 JSON Schema</span>
            <PreBlock text={tool.parametersJson} label="复制 Schema" />
          </div>
          <TruncatedNote truncated={tool.truncated} />
        </div>
      )}
    </Drawer>
  )
}

/** Skill 详情侧滑抽屉：顶部触发内容（目录 description + 非空且不同的 whenToUse + 已调用次数），下面完整 skill 内容。 */
export function SkillDetailDrawer({ skill, cwd, onClose }: {
  readonly skill: ObserveSkillItem | null
  readonly cwd?: string | undefined
  readonly onClose: () => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ loading: boolean; result: ObserveSkillDetail | null; error: string }>({
    loading: false, result: null, error: '',
  })

  useEffect(() => {
    if (skill === null) return undefined
    const controller = new AbortController()
    setState({ loading: true, result: null, error: '' })
    const query = `name=${encodeURIComponent(skill.name)}${cwd !== undefined && cwd !== '' ? `&cwd=${encodeURIComponent(cwd)}` : ''}`
    contextRequest<ObserveSkillDetail>(`/observe/skill?${query}`, undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setState({ loading: false, result: value, error: '' }) },
      (cause: unknown) => { if (!controller.signal.aborted) setState({ loading: false, result: null, error: errorMessage(cause) }) },
    )
    return () => controller.abort()
  }, [skill?.name, cwd, attempt])

  const whenToUse = state.result?.whenToUse
  const showWhenToUse = state.result?.available === true
    && typeof whenToUse === 'string' && whenToUse !== '' && whenToUse !== skill?.description
  const failureReason = state.error !== ''
    ? state.error
    : state.result !== null && state.result.available !== true
      ? state.result.reason ?? '技能服务不可用。'
      : ''
  const metaLine = state.result?.available === true
    ? [
        state.result.provider !== undefined && state.result.provider !== '' ? `provider ${state.result.provider}` : '',
        state.result.source !== undefined && state.result.source !== ''
          ? `来源 ${state.result.source === 'file' ? '磁盘文件 (file)' : state.result.source === 'provider' ? '技能提供方 (provider)' : state.result.source === 'disabled' ? '已停用目录 (disabled)' : state.result.source}`
          : '',
        state.result.path !== undefined && state.result.path !== '' ? `路径 ${state.result.path}` : '',
      ].filter(Boolean).join(' · ')
    : ''

  return (
    <Drawer open={skill !== null} onClose={onClose} title={skill?.name ?? ''} side="right" width="lg">
      {skill !== null && (
        <div className="cdx-so-stack-lg">
          <div className="cdx-so-stack">
            <div className="cdx-so-line">
              <span className="cdx-so-muted">触发内容</span>
              {skill.invokedCount > 0 && <Badge tone="ok">已调用 {skill.invokedCount} 次</Badge>}
            </div>
            <PreBlock text={skill.description} label="复制触发说明" />
            {showWhenToUse && whenToUse !== undefined && (
              <>
                <span className="cdx-so-muted">whenToUse（宿主触发条件）</span>
                <PreBlock text={whenToUse} label="复制 whenToUse" />
              </>
            )}
          </div>
          <div className="cdx-so-stack">
            <span className="cdx-so-muted">完整 skill 内容</span>
            {state.loading && (
              <div className="cdx-so-stack" role="status">
                <p className="cdx-so-muted">正在读取完整 skill 内容…</p>
                <Skeleton variant="block" />
              </div>
            )}
            {!state.loading && failureReason !== '' && (
              <>
                <StatusAlert tone="warn" title="未能读取完整 skill 内容">{failureReason}</StatusAlert>
                <div className="cdx-so-line">
                  <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>重试</Button>
                </div>
              </>
            )}
            {!state.loading && failureReason === '' && state.result?.available === true && (
              <>
                <PreBlock text={state.result.content ?? ''} label="复制完整 skill 内容" tall />
                <TruncatedNote truncated={state.result.truncated} />
                {metaLine !== '' && <p className="cdx-so-muted">{metaLine}</p>}
              </>
            )}
          </div>
        </div>
      )}
    </Drawer>
  )
}
