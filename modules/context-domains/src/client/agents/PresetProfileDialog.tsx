import { Button, Dialog, Field, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useRef, useState } from 'react'
import type { AgentDetail, AgentDiagnostic } from '../../shared/agents/types.ts'
import { useProfiles } from '../ProfileManagement.tsx'
import { Diagnostics } from './AgentEvidence.tsx'
import { agentRequest, errorCode, errorMessage } from './api.ts'

interface CopyResult {
  profile: string
  id: string
  revision: number
  diagnostics: AgentDiagnostic[]
}

export function PresetProfileDialog({ detail, onClose }: {
  detail: AgentDetail
  onClose: () => void
}) {
  const { catalog, error, refresh } = useProfiles()
  const [target, setTarget] = useState('')
  const [failure, setFailure] = useState('')
  const [result, setResult] = useState<CopyResult | null>(null)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const destinations = catalog?.destinations.filter((entry) => entry.sourceId === detail.id) ?? []
  const targets = catalog?.targets ?? []
  const targetAvailable = targets.some(({ name }) => name === target) && !destinations.some(({ profile }) => profile === target)
  const copy = async () => {
    if (!targetAvailable || saving.current || result) return
    saving.current = true
    setBusy(true)
    setFailure('')
    try {
      setResult(await agentRequest<CopyResult>('copy-to-profile', {
        id: detail.id, expectedRevision: detail.revision, targetProfile: target,
      }))
    } catch (cause) {
      setFailure(errorCode(cause) === 'profile-preset-exists' ? '目标 Profile 已有此 Preset 的副本。请前往目标 Profile 查看。' : errorMessage(cause))
      refresh()
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return <Dialog open title="复制到 DSH Profile" description={detail.definition.name} busy={busy} onClose={onClose}
    bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{result ? '关闭' : '取消'}</Button>
      {!result && <Button variant="primary" loading={busy} disabled={!targetAvailable || Boolean(error)} onClick={() => void copy()}>确认复制</Button>}
    </>}>
    <div className="cdx-agent-flow">
      {error && <StatusAlert tone="danger" action={<Button size="sm" onClick={refresh}>重新读取</Button>}>{error}</StatusAlert>}
      {!catalog && !error && <p role="status">正在读取 Profile 配置…</p>}
      {catalog && <p>当前 Profile <strong>{catalog.currentProfile}</strong></p>}
      {destinations.length > 0 && <ul className="cdx-agent-entries">{destinations.map((entry) => (
        <li key={entry.profile}><strong>{entry.profile}</strong> · <code className="cdx-agent-code">{entry.id}</code></li>
      ))}</ul>}
      {catalog && !result && <>
        {targets.length > 0 ? <Field label="目标 Web Profile">
          <Select value={target} disabled={busy} placeholder="选择目标 Profile" onChange={(event) => setTarget(event.currentTarget.value)}
            options={targets.map(({ name }) => ({ value: name, label: name, disabled: destinations.some(({ profile }) => profile === name) }))} />
        </Field> : <StatusAlert tone="info">前往环境管理的 DSH Profile 分组创建目标 Web Profile。</StatusAlert>}
        <p>复制会在目标 Profile 创建独立配置，并重置委派关系和子 Preset 可见范围。请在目标 Profile 检查模型、工具、技能和依赖。</p>
      </>}
      {failure && <StatusAlert tone="danger" title="配置未复制">{failure}</StatusAlert>}
      {result && <>
        <StatusAlert tone="ok" title="配置已复制">在 {result.profile} 的「我的 Preset」中找到 <code className="cdx-agent-code">{result.id}</code>，检查配置后，从目标 Profile 新建会话。</StatusAlert>
        <Diagnostics items={result.diagnostics} />
      </>}
    </div>
  </Dialog>
}
