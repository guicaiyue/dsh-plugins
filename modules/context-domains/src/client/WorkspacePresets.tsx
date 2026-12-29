import { Button, EmptyState, Select, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { agentRequest, errorMessage } from './agents/api.ts'

/**
 * 「工作区默认 Preset」分组。
 *
 * 接口约定（宿主侧并行实现，这里按约定写本地形状，不依赖 `src/shared/**` 的在途类型）：
 *   GET  `/agents/workspaces`        → { available, reason?, workspaces, defaults, presets }
 *   POST `/agents/workspace-preset`  → { workspaceId, presetId: string | null }
 * `agentRequest` 已解包 `{ ok: true, value }`，失败抛错（`errorMessage` 取文案）。
 */

/** 一个宿主工作区。 */
export interface WorkspaceSummary {
  readonly workspaceId: string
  readonly title: string
  readonly directory?: string
}

/** 一个可选的 Preset（`custom` = 我的 Preset，`system` = DSH 内置与插件 Preset）。 */
export interface WorkspacePresetSummary {
  readonly presetId: string
  readonly name: string
  readonly group: 'custom' | 'system'
  readonly ready: boolean
}

/** `GET /agents/workspaces` 的 `value`。 */
export interface WorkspaceCatalog {
  readonly available: boolean
  readonly reason?: string
  readonly workspaces: readonly WorkspaceSummary[]
  readonly defaults: Readonly<Record<string, string>>
  readonly presets: readonly WorkspacePresetSummary[]
}

/** `POST /agents/workspace-preset` 的 `value`。 */
interface WorkspacePresetReply {
  readonly workspaceId: string
  readonly presetId: string | null
}

const UNAVAILABLE_TEXT = '宿主工作区服务或 Preset 服务当前不可读，暂时无法查看和设置工作区默认 Preset。'

const GROUP_LABELS: Readonly<Record<'custom' | 'system', string>> = {
  custom: '我的 Preset',
  system: 'DSH 内置与插件 Preset',
}

/** DSH 内置 Preset 在宿主清单里没有本地化名称，页面按 DSH 自己的中文名显示。 */
const BUILTIN_LABELS: Readonly<Record<string, string>> = {
  standard: '标准模式',
  chat: '聊天模式',
  ptc: 'PTC 模式',
  minimal: '极简模式',
  cordis: '创造模式',
}

function presetLabel(preset: WorkspacePresetSummary): string {
  if (preset.name !== '' && preset.name !== preset.presetId) return preset.name
  return BUILTIN_LABELS[preset.presetId] ?? preset.presetId
}

function presetOption(preset: WorkspacePresetSummary): ReactElement {
  // `ready === false` 的 Preset 保存后宿主会拒绝，所以做成不可选项；当前保存值仍是它时
  // 浏览器仍会把它显示为选中项。
  const label = presetLabel(preset)
  return (
    <option key={preset.presetId} value={preset.presetId} disabled={!preset.ready}>
      {preset.ready ? label : `${label}（不可用）`}
    </option>
  )
}

function workspaceOptions(catalog: WorkspaceCatalog, current: string): ReactElement[] {
  const nodes: ReactElement[] = [
    <option key="none" value="">不设置（用 DSH 默认）</option>,
  ]
  // 已保存的 Preset 可能已经从列表里消失（被删/插件卸载）：补一个不可选项，保证下拉仍显示当前值。
  if (current !== '' && !catalog.presets.some((preset) => preset.presetId === current)) {
    nodes.push(<option key="current" value={current} disabled>{`${current}（当前值不可用）`}</option>)
  }
  for (const group of ['system', 'custom'] as const) {
    // 保留宿主给的顺序（system 组是宿主列出的顺序，custom 组宿主已按名称排序）。
    const presets = catalog.presets
      .filter((preset) => (group === 'custom' ? preset.group === 'custom' : preset.group !== 'custom'))
    if (presets.length === 0) continue
    nodes.push(
      <optgroup key={group} label={GROUP_LABELS[group]}>
        {presets.map(presetOption)}
      </optgroup>,
    )
  }
  return nodes
}

/** 工作区默认 Preset 分组：每个宿主工作区一行，选择即保存。 */
export function WorkspacePresets(): ReactElement {
  const [catalog, setCatalog] = useState<WorkspaceCatalog | null>(null)
  const [defaults, setDefaults] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<Record<string, boolean | undefined>>({})

  useEffect(() => {
    let active = true
    setError('')
    void agentRequest<WorkspaceCatalog>('workspaces').then(
      (value) => {
        if (!active) return
        setCatalog(value)
        setDefaults({ ...(value.defaults ?? {}) })
      },
      (cause) => {
        if (active) setError(errorMessage(cause))
      },
    )
    return () => { active = false }
  }, [attempt])

  const choose = async (workspaceId: string, presetId: string): Promise<void> => {
    if (busy[workspaceId] === true) return
    const previous = defaults[workspaceId] ?? ''
    setFailure('')
    setBusy((prev) => ({ ...prev, [workspaceId]: true }))
    // 先按新值渲染（下拉立即反映选择），保存失败再回滚到旧值。
    setDefaults((prev) => ({ ...prev, [workspaceId]: presetId }))
    try {
      const value = await agentRequest<WorkspacePresetReply | null>('workspace-preset', {
        workspaceId,
        presetId: presetId === '' ? null : presetId,
      })
      const saved = value?.presetId ?? null
      setDefaults((prev) => ({ ...prev, [workspaceId]: saved ?? '' }))
    } catch (cause) {
      setDefaults((prev) => ({ ...prev, [workspaceId]: previous }))
      setFailure(errorMessage(cause))
    } finally {
      setBusy((prev) => ({ ...prev, [workspaceId]: false }))
    }
  }

  const reload = (): void => setAttempt((value) => value + 1)
  const available = catalog?.available === true

  return (
    <SettingsGroup
      title="工作区默认 Preset"
      description="DSH 在某个工作区新建或复用空白会话时，会自动把会话切换到该工作区的默认 Preset；首轮消息后不再切换。已设置默认的工作区里，空白会话被选回全局默认（如标准模式）时也会切回这里的默认；要用其他模式请选其他 Preset，或在这里清除默认。没有设置的工作区沿用 DSH 全局默认 Preset（如标准模式）。切换在页面加载时进行，若未生效可刷新页面。"
    >
      {error !== '' && (
        <StatusAlert
          tone="danger"
          action={<Button size="sm" onClick={reload}>重新读取</Button>}
        >
          {error}
        </StatusAlert>
      )}
      {catalog === null && error === '' && <p role="status">正在读取工作区与 Preset…</p>}
      {catalog !== null && !available && (
        <StatusAlert
          tone="warn"
          title="工作区默认 Preset 暂不可读"
          action={<Button size="sm" onClick={reload}>重新读取</Button>}
        >
          {catalog.reason !== undefined && catalog.reason !== '' ? catalog.reason : UNAVAILABLE_TEXT}
        </StatusAlert>
      )}
      {catalog !== null && available && (catalog.workspaces.length === 0 ? (
        <EmptyState
          title="宿主尚未提供工作区"
          description="当前宿主没有可设置默认 Preset 的工作区。创建或打开一个工作区后再重新读取。"
          action={<Button size="sm" onClick={reload}>重新读取</Button>}
        />
      ) : (
        <>
          <ul className="cdx-agent-entries">
            {catalog.workspaces.map((workspace) => {
              const current = defaults[workspace.workspaceId] ?? ''
              const title = workspace.title !== '' ? workspace.title : workspace.workspaceId
              return (
                <li key={workspace.workspaceId}>
                  <div className="cdx-agent-line">
                    <div className="cdx-agent-lead">
                      <strong>{title}</strong>
                      {workspace.directory !== undefined && workspace.directory !== '' && (
                        <code className="cdx-agent-code">{workspace.directory}</code>
                      )}
                    </div>
                    <Select
                      size="sm"
                      className="cdx-fit-select"
                      aria-label={`工作区 ${title} 的默认 Preset`}
                      value={current}
                      disabled={busy[workspace.workspaceId] === true}
                      onChange={(event) => void choose(workspace.workspaceId, event.currentTarget.value)}
                    >
                      {workspaceOptions(catalog, current)}
                    </Select>
                  </div>
                </li>
              )
            })}
          </ul>
          {failure !== '' && (
            <StatusAlert tone="danger" title="默认 Preset 未保存">{failure}</StatusAlert>
          )}
        </>
      ))}
    </SettingsGroup>
  )
}
