import { Badge, Button, Checkbox, SettingsGroup, StatusAlert, Switch } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { EditingProps } from './IdentitySections.tsx'
import { agentRequest, errorMessage } from './api.ts'
import { presetLabel } from '../../shared/agents/preset-label.ts'
import type { WorkspaceCatalog, WorkspaceSummary } from '../WorkspacePresets.tsx'

export function useWorkspaceCatalog(): { catalog: WorkspaceCatalog | null; error: string; reload: () => void } {
  const [catalog, setCatalog] = useState<WorkspaceCatalog | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    void agentRequest<WorkspaceCatalog>('workspaces').then(
      (value) => { if (active) setCatalog(value) },
      (cause: unknown) => { if (active) setError(errorMessage(cause)) },
    )
    return () => { active = false }
  }, [attempt])
  return { catalog, error, reload: () => setAttempt((n) => n + 1) }
}

export function WorkspaceCatalogNotice({ catalog, error, onReload }: {
  catalog: WorkspaceCatalog | null
  error: string
  onReload: () => void
}): ReactElement {
  const retry = <Button size="sm" onClick={onReload}>重新读取</Button>
  return <>
    {error !== '' && <StatusAlert tone="danger" action={retry}>{error}</StatusAlert>}
    {catalog === null && error === '' && <p role="status">正在读取工作区…</p>}
    {catalog !== null && !catalog.available && (
      <StatusAlert tone="warn" title="工作区暂不可读" action={retry}>
        {catalog.reason || '宿主工作区服务当前不可读，暂时无法绑定工作区或设置默认 Preset。'}
      </StatusAlert>
    )}
  </>
}

export interface WorkspaceBindingPanelProps {
  workspaces: readonly WorkspaceSummary[]
  presets: WorkspaceCatalog['presets']
  boundIds: readonly string[]
  defaults: Readonly<Record<string, string>>
  selfPresetId: string
  canSetDefault: boolean
  /** true = Switch 即时切换；false = Checkbox 草稿，由外层统一提交。 */
  immediateDefault: boolean
  busyIds?: Readonly<Record<string, boolean | undefined>>
  onBoundChange: (next: string[]) => void
  onSetDefault: (workspaceId: string, presetId: string | null) => void
}

function currentDefaultText(
  workspace: WorkspaceSummary,
  defaults: Readonly<Record<string, string>>,
  presets: WorkspaceCatalog['presets'],
): string {
  const current = defaults[workspace.workspaceId] ?? ''
  if (!current) return '未单独设置（沿用 DSH 全局默认）'
  const found = presets.find((preset) => preset.presetId === current)
  return found ? presetLabel(found.presetId, found.name) : current
}

/** 绑定勾选 + 默认开关的共用面板（编辑器内即时保存默认，列表弹窗内草稿统一提交）。 */
export function WorkspaceBindingPanel(props: WorkspaceBindingPanelProps): ReactElement {
  const { workspaces, presets, boundIds, defaults, selfPresetId, canSetDefault, immediateDefault, busyIds } = props
  const missing = boundIds.filter((id) => !workspaces.some((ws) => ws.workspaceId === id))
  const defaultCount = workspaces.filter((ws) => defaults[ws.workspaceId] === selfPresetId).length
  const setBound = (workspaceId: string, checked: boolean): void => {
    const next = checked
      ? [...new Set([...boundIds, workspaceId])]
      : boundIds.filter((id) => id !== workspaceId)
    props.onBoundChange(next)
  }
  const defaultControl = (workspace: WorkspaceSummary, isDefault: boolean, busy: boolean): ReactElement => {
    const disabled = busy || (!canSetDefault && !isDefault)
    if (immediateDefault) {
      return (
        <Switch
          size="sm"
          label={`将 ${workspace.title} 的默认 Preset 设为当前 Preset`}
          checked={isDefault}
          disabled={disabled}
          busy={busy}
          onChange={(next) => props.onSetDefault(workspace.workspaceId, next ? selfPresetId : null)}
        >设为默认</Switch>
      )
    }
    return (
      <Checkbox
        label="设为默认"
        checked={isDefault}
        disabled={disabled}
        onChange={(next) => props.onSetDefault(workspace.workspaceId, next ? selfPresetId : null)}
      />
    )
  }
  return (
    <div className="cdx-agent-stack">
      <p className="cdx-agent-muted" role="status">
        {`已绑定 ${boundIds.length} 个工作区 · ${defaultCount} 个以当前 Preset 为默认`}
      </p>
      {workspaces.length === 0 ? (
        <p className="cdx-agent-muted">宿主尚未提供工作区，创建或打开工作区后可在此绑定。</p>
      ) : (
        <ul className="cdx-agent-entries">
          {workspaces.map((workspace) => {
            const isDefault = defaults[workspace.workspaceId] === selfPresetId
            const busy = busyIds?.[workspace.workspaceId] === true
            return (
              <li key={workspace.workspaceId} className="cdx-agent-stack" data-workspace-id={workspace.workspaceId}>
                <div className="cdx-agent-line">
                  <div className="cdx-agent-lead">
                    <strong>{workspace.title}</strong>
                    {isDefault && <Badge tone="accent">当前默认</Badge>}
                    {workspace.directory && <code className="cdx-agent-code">{workspace.directory}</code>}
                  </div>
                  <div className="cdx-agent-actions">
                    <Checkbox label="绑定" checked={boundIds.includes(workspace.workspaceId)} disabled={busy}
                      onChange={(checked) => setBound(workspace.workspaceId, checked)} />
                    {defaultControl(workspace, isDefault, busy)}
                  </div>
                </div>
                <p className="cdx-agent-muted">
                  {`当前默认：${currentDefaultText(workspace, defaults, presets)}`}
                  {!canSetDefault && !isDefault ? ' · Preset 保存并注册可用后可设为默认' : ''}
                  {isDefault ? ' · 关闭默认开关可恢复为 DSH 全局默认' : ''}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      {missing.length > 0 && (
        <StatusAlert tone="warn" action={
          <Button size="sm" onClick={() => props.onBoundChange(boundIds.filter((id) => !missing.includes(id)))}>移除失效绑定</Button>
        }>{`以下绑定的工作区已不在宿主列表中：${missing.join('、')}`}</StatusAlert>
      )}
    </div>
  )
}

export function WorkspaceSection({ definition, change, ready }: EditingProps & { ready: boolean }): ReactElement {
  const { catalog, error, reload } = useWorkspaceCatalog()
  const [defaults, setDefaults] = useState<Record<string, string>>({})
  const [busyIds, setBusyIds] = useState<Record<string, boolean | undefined>>({})
  const [failure, setFailure] = useState('')
  useEffect(() => { if (catalog) setDefaults({ ...(catalog.defaults ?? {}) }) }, [catalog])

  const onSetDefault = (workspaceId: string, presetId: string | null): void => {
    if (busyIds[workspaceId] === true) return
    const previous = defaults[workspaceId] ?? ''
    setFailure('')
    setBusyIds((prev) => ({ ...prev, [workspaceId]: true }))
    setDefaults((prev) => ({ ...prev, [workspaceId]: presetId ?? '' }))
    agentRequest<{ workspaceId: string; presetId: string | null } | null>('workspace-preset', { workspaceId, presetId }).then(
      (value) => setDefaults((prev) => ({ ...prev, [workspaceId]: value?.presetId ?? '' })),
      (cause: unknown) => {
        setDefaults((prev) => ({ ...prev, [workspaceId]: previous }))
        setFailure(errorMessage(cause))
      },
    ).finally(() => setBusyIds((prev) => ({ ...prev, [workspaceId]: false })))
  }

  return (
    <div className="cdx-agent-flow">
      <SettingsGroup
        title="绑定与默认"
        description="勾选「绑定」把该工作区关联到当前 Preset（随配置自动保存）；打开「设为默认」后，该工作区新建或复用空白会话时自动切到当前 Preset，首轮消息后不再切换。"
      >
        <WorkspaceCatalogNotice catalog={catalog} error={error} onReload={reload} />
        {catalog?.available && (
          <WorkspaceBindingPanel
            workspaces={catalog.workspaces}
            presets={catalog.presets}
            boundIds={definition.workspaceIds ?? []}
            defaults={defaults}
            selfPresetId={`hc-${definition.id}`}
            canSetDefault={ready}
            immediateDefault
            busyIds={busyIds}
            onBoundChange={(next) => change({ workspaceIds: next.length > 0 ? next : undefined })}
            onSetDefault={onSetDefault}
          />
        )}
        {failure !== '' && <StatusAlert tone="danger" title="默认 Preset 未保存">{failure}</StatusAlert>}
      </SettingsGroup>
      <p className="cdx-agent-muted">
        已设默认的工作区里，空白会话被选回全局默认（如标准模式）时也会切回这里的默认；要临时换模式请选其他 Preset，或关闭这里的默认开关。也可在「环境管理 → 工作区 Preset」统一查看和修改。
      </p>
    </div>
  )
}
