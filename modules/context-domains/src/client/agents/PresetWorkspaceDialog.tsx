import { Button, Dialog, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { AgentDetail } from '../../shared/agents/types.ts'
import { agentRequest, errorMessage } from './api.ts'
import { WorkspaceBindingPanel, WorkspaceCatalogNotice, useWorkspaceCatalog } from './WorkspaceBinding.tsx'

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().every((item, index) => item === [...b].sort()[index])

export function PresetWorkspaceDialog({ detail, onClose, onSaved }: {
  detail: AgentDetail
  onClose: () => void
  onSaved: (changed: boolean) => void
}): ReactElement {
  const { catalog, error, reload } = useWorkspaceCatalog()
  const selfPresetId = `hc-${detail.id}`
  const [bound, setBound] = useState<string[]>(detail.definition.workspaceIds ?? [])
  const [draftDefaults, setDraftDefaults] = useState<Record<string, string> | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const completedDefaults = useRef<Set<string>>(new Set())
  const completedBound = useRef(false)

  useEffect(() => {
    if (catalog && draftDefaults === null) setDraftDefaults({ ...(catalog.defaults ?? {}) })
  }, [catalog, draftDefaults])

  const defaults = draftDefaults ?? catalog?.defaults ?? {}
  const sortedBound = [...new Set(bound)].sort()
  const boundChanged = !completedBound.current && !sameList(sortedBound, detail.definition.workspaceIds ?? [])
  const defaultChanges = (catalog?.workspaces ?? []).flatMap((ws) => {
    const before = (catalog?.defaults ?? {})[ws.workspaceId] || null
    const after = defaults[ws.workspaceId] || null
    if (before === after || completedDefaults.current.has(ws.workspaceId)) return []
    return [{ workspaceId: ws.workspaceId, presetId: after }]
  })
  const dirty = boundChanged || defaultChanges.length > 0
  const canSetDefault = detail.status === 'ready'

  const save = async (): Promise<void> => {
    if (saving || !catalog) return
    setSaving(true)
    setFailure('')
    try {
      // 默认写入串行执行，避免 state.json 文件锁并发冲突；已完成步骤记入 ref，重试只补未完成项。
      for (const change of defaultChanges) {
        await agentRequest('workspace-preset', change)
        completedDefaults.current.add(change.workspaceId)
      }
      if (boundChanged) {
        await agentRequest('save', {
          definition: { ...detail.definition, workspaceIds: sortedBound.length > 0 ? sortedBound : undefined },
          expectedRevision: detail.revision,
        })
        completedBound.current = true
      }
      onSaved(true)
    } catch (cause) {
      setFailure(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title="工作区绑定与默认"
      description={`${detail.name || detail.id} · 绑定关联当前 Preset；设为默认后，该工作区新建或复用空白会话时自动切到此 Preset。`}
      size="lg"
      busy={saving}
      onClose={onClose}
      bodyClassName="cdx-agent-dialog-copy"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="primary" loading={saving} disabled={!catalog?.available || !dirty} onClick={() => void save()}>保存</Button>
      </>}
    >
      <div className="cdx-agent-flow" data-testid="preset-workspace-dialog">
        <WorkspaceCatalogNotice catalog={catalog} error={error} onReload={reload} />
        {catalog?.available && (
          <WorkspaceBindingPanel
            workspaces={catalog.workspaces}
            presets={catalog.presets}
            boundIds={bound}
            defaults={defaults}
            selfPresetId={selfPresetId}
            canSetDefault={canSetDefault}
            immediateDefault={false}
            onBoundChange={setBound}
            onSetDefault={(workspaceId, presetId) => {
              setDraftDefaults((prev) => ({ ...(prev ?? catalog?.defaults ?? {}), [workspaceId]: presetId ?? '' }))
            }}
          />
        )}
        {failure !== '' && <StatusAlert tone="danger" title="保存未完成（已成功部分不会重复写入）" action={
          <Button size="sm" loading={saving} onClick={() => void save()}>重试</Button>
        }>{failure}</StatusAlert>}
      </div>
    </Dialog>
  )
}
