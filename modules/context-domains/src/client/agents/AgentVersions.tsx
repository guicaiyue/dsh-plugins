import { Badge, Button, Card, Dialog, Drawer, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentDetail, AgentSessionSummary, AgentVersion } from '../../shared/agents/types.ts'
import { CopyText, Diagnostics, DifferenceList, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { agentRequest, errorMessage, errorStatus, formatDate } from './api.ts'
import { activeOf, difference, modelLabel, refValue, usageLabel } from './model.ts'

const VERSION_STATUS = { ready: '可用', pending: '检查中', broken: '异常', unavailable: '宿主不可用' }

export function AgentVersions({ detail, onClose, onRestore, onReload, onLaunch, onTrial, editorDirty }: {
  detail: AgentDetail
  onClose: () => void
  onRestore: (detail: AgentDetail) => void
  onReload: () => void
  onLaunch: (version: number) => void
  onTrial: (version: number) => void
  editorDirty: boolean
}) {
  const [selected, setSelected] = useState<AgentVersion | null>(null)
  const [rollback, setRollback] = useState<AgentVersion | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [stale, setStale] = useState(false)
  const restore = async (): Promise<void> => {
    if (!rollback || saving) return
    setSaving(true)
    setFailure('')
    try {
      const updated = await agentRequest<AgentDetail>('restore', { id: detail.id, expectedRevision: detail.revision, version: rollback.version })
      onRestore(updated)
    } catch (cause) {
      setFailure(errorMessage(cause))
      setStale(errorStatus(cause) === 409)
    } finally {
      setSaving(false)
    }
  }

  return <>
    <Drawer open onClose={onClose} title="版本记录" description={`${detail.name || detail.id} · ${detail.id}`} width="lg" bodyClassName="cdx-agent-dialog-copy">
      <div className="cdx-agent-flow">
        {detail.archived && <StatusAlert tone="warn">已归档。新建和新引用入口已关闭，历史会话及DSH Preset 仍可保留。</StatusAlert>}
        <Diagnostics items={detail.diagnostics.filter((item) => item.path === 'host')} />
        {detail.versions.length === 0 ? <EmptyState title="还没有启用版本" description={`当前为草稿 · 修订 ${detail.revision}`} /> : (
          [...detail.versions].sort((a, b) => b.version - a.version).map((item) => (
            <Card key={item.version} className="cdx-agent-stack">
              <div className="cdx-agent-line">
                <div className="cdx-agent-row"><strong>v{item.version}</strong>{item.version === detail.activeVersion && <Badge tone="accent">当前启用版</Badge>}<Badge tone={item.status === 'ready' ? 'ok' : 'warn'}>{VERSION_STATUS[item.status]}</Badge></div>
                <span className="cdx-agent-time">{formatDate(item.createdAt)}</span>
              </div>
              <div className="cdx-agent-row"><Badge>{usageLabel(item.definition.usage)}</Badge><span>{modelLabel(item.definition.model)}</span></div>
              <div className="cdx-agent-actions">
                <Button size="sm" onClick={() => setSelected(item)}>查看版本差异</Button>
                {!detail.archived && <Button size="sm" onClick={() => { setRollback(item); setFailure(''); setStale(false) }}>复制为当前草稿</Button>}
                {!detail.archived && item.status === 'ready' && item.version === detail.activeVersion && item.definition.usage.includes('primary') && <Button size="sm" onClick={() => onLaunch(item.version)}>新建会话</Button>}
                {!detail.archived && item.status === 'ready' && item.version === detail.activeVersion && item.definition.usage.includes('child') && <Button size="sm" onClick={() => onTrial(item.version)}>选父会话试跑</Button>}
              </div>
              <TechnicalDetails>
                <div className="cdx-agent-stack"><code className="cdx-agent-code">{item.presetId}</code><CopyText label="复制组合 ID" value={item.presetId} /><span className="cdx-agent-muted">引用 {item.dependencies.map(refValue).join('、') || '无'}</span></div>
              </TechnicalDetails>
            </Card>
          ))
        )}
        {detail.references.length > 0 && <TechnicalDetails title="查看引用方">
          <ul className="cdx-agent-entries">{detail.references.map((ref) => <li key={refValue(ref)}>{ref.id} · v{ref.version}</li>)}</ul>
        </TechnicalDetails>}
      </div>
    </Drawer>
    <Dialog open={selected !== null} onClose={() => setSelected(null)} title={selected ? `v${selected.version} 的配置差异` : '配置差异'} size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<Button modalAutofocus onClick={() => setSelected(null)}>关闭</Button>}>
      {selected && <div className="cdx-agent-flow">
        <p className="cdx-agent-muted">与上一已发布版本比较。</p>
        <DifferenceList items={difference([...detail.versions].reverse().find((item) => item.version < selected.version)?.definition, selected.definition)} previous="上一版本" value={`v${selected.version}`} />
      </div>}
    </Dialog>
    <Dialog open={rollback !== null} onClose={() => setRollback(null)} title="将历史配置复制为草稿" description={`使用 v${rollback?.version ?? ''} 覆盖已保存的草稿。再次启用时将分配新版本。`} busy={saving} size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button modalAutofocus disabled={saving} onClick={() => setRollback(null)}>取消</Button>
      <Button variant="primary" loading={saving} disabled={stale || editorDirty} onClick={() => void restore()}>复制为草稿</Button>
    </>}>
      <div className="cdx-agent-flow">
        {editorDirty && <StatusAlert tone="warn">编辑器中还有未保存的修改。返回保存或放弃修改后再复制历史版本。</StatusAlert>}
        {failure && <ReadError title="草稿复制失败" message={failure} retry={stale ? onReload : () => void restore()} />}
        {rollback && <DifferenceList items={difference(detail.draft, rollback.definition)} previous="当前草稿" value={`v${rollback.version}`} />}
      </div>
    </Dialog>
  </>
}

export type ChangeAction = 'archive' | 'restore' | 'delete'
const ACTION_LABEL = { archive: '归档 Preset', restore: '取消归档', delete: '删除草稿' }
export function AgentChangeDialog({ action, detail, sessions, sessionError, onClose, onDone, onReload }: {
  action: ChangeAction
  detail: AgentDetail
  sessions: readonly AgentSessionSummary[]
  sessionError?: string | undefined
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const active = activeOf(detail)
  const confirmChange = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await agentRequest(action, { id: detail.id, expectedRevision: detail.revision })
      onDone()
    } catch (cause) {
      setError(errorMessage(cause))
      setStale(errorStatus(cause) === 409)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open title={ACTION_LABEL[action]} description={detail.name || detail.id} size="lg" busy={busy} onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button modalAutofocus disabled={busy} onClick={onClose}>取消</Button>
      <Button variant={action === 'restore' ? 'primary' : 'danger'} loading={busy} disabled={stale} onClick={() => void confirmChange()}>{ACTION_LABEL[action]}</Button>
    </>}>
      <div className="cdx-agent-flow">
        {error && <ReadError title="操作未完成" message={error} retry={stale ? onReload : undefined} />}
        {action === 'archive' ? <>
          <StatusAlert tone="warn">归档后无法从 Harness 发起新会话或新引用。正在运行的会话、历史引用和 DSH 原生选择器仍可使用已有版本。</StatusAlert>
          <dl className="cdx-agent-detail-pair">
            <div><dt>当前版本</dt><dd>{active ? `v${detail.activeVersion}` : '未启用'}</dd></div>
            <div><dt>引用方</dt><dd>{detail.references.map((ref) => `${ref.id} · v${ref.version}`).join('、') || '无已记录引用'}</dd></div>
            <div><dt>活动实例</dt><dd>{sessionError || (sessions.length > 0 ? sessions.map((item) => `v${item.version} · ${item.sessionId.slice(-12)}`).join('、') : '未发现活动实例')}</dd></div>
          </dl>
        </> : action === 'delete' ? <StatusAlert tone="warn">此操作将移除此未发布草稿及其保存内容。</StatusAlert> : <p className="cdx-agent-muted">恢复可用的 Harness 启动及引用入口。</p>}
      </div>
    </Dialog>
  )
}
