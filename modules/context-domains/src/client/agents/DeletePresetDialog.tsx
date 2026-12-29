import { Button, Dialog, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentDetail } from '../../shared/agents/types.ts'
import { ReadError } from './AgentEvidence.tsx'
import { agentRequest, errorMessage, errorStatus } from './api.ts'

export function DeletePresetDialog({ detail, onClose, onDone, onReload }: {
  detail: AgentDetail
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const confirmChange = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await agentRequest('delete', { id: detail.id, expectedRevision: detail.revision })
      onDone()
    } catch (cause) {
      setError(errorMessage(cause))
      setStale(errorStatus(cause) === 409)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open title="删除 Preset？" description={detail.name || detail.id} size="lg" busy={busy} onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button modalAutofocus disabled={busy} onClick={onClose}>取消</Button>
      <Button variant="danger" loading={busy} disabled={stale} onClick={() => void confirmChange()}>删除 Preset</Button>
    </>}>
      <div className="cdx-agent-flow">
        {error && <ReadError title="操作未完成" message={error} retry={stale ? onReload : undefined} />}
        <StatusAlert tone="warn">将永久删除此 Preset 及其配置。此操作无法撤销。</StatusAlert>
      </div>
    </Dialog>
  )
}
