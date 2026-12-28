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
  status: 'draft'
  diagnostics: AgentDiagnostic[]
}

export function PresetProfileDialog({ detail, version, onClose }: {
  detail: AgentDetail
  version: number | undefined
  onClose: () => void
}) {
  const { catalog, error, refresh } = useProfiles()
  const [source, setSource] = useState(version === undefined ? 'draft' : String(version))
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
        ...(source === 'draft' ? {} : { version: Number(source) }),
      }))
    } catch (cause) {
      setFailure(errorCode(cause) === 'profile-preset-exists' ? '目标 Profile 已有此 Preset 的副本。请前往目标 Profile 查看。' : errorMessage(cause))
      refresh()
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return <Dialog open title="复制到 DSH Profile" description={detail.draft.name} busy={busy} onClose={onClose}
    bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{result ? '关闭' : '取消'}</Button>
      {!result && <Button variant="primary" loading={busy} disabled={!targetAvailable || Boolean(error)} onClick={() => void copy()}>确认复制为草稿</Button>}
    </>}>
    <div className="cdx-agent-flow">
      {error && <StatusAlert tone="danger" action={<Button size="sm" onClick={refresh}>重新读取</Button>}>{error}</StatusAlert>}
      {!catalog && !error && <p role="status">正在读取 Profile 配置…</p>}
      {catalog && <p>当前 Profile <strong>{catalog.currentProfile}</strong></p>}
      {destinations.length > 0 && <ul className="cdx-agent-entries">{destinations.map((entry) => (
        <li key={entry.profile}><strong>{entry.profile}</strong> · <code className="cdx-agent-code">{entry.id}</code> · {entry.archived ? '已归档' : entry.activeVersion === null ? '草稿' : `已启用 v${entry.activeVersion}`}</li>
      ))}</ul>}
      {catalog && !result && <>
        <Field label="复制来源">
          <Select value={source} disabled={busy} onChange={(event) => setSource(event.currentTarget.value)} options={[
            { value: 'draft', label: '已保存草稿' },
            ...detail.versions.filter(({ version: snapshot }) => snapshot === detail.activeVersion || snapshot === version).map(({ version: snapshot }) => ({
              value: String(snapshot), label: snapshot === detail.activeVersion ? `已启用版本 v${snapshot}` : `选中版本 v${snapshot}`,
            })),
          ]} />
        </Field>
        {targets.length > 0 ? <Field label="目标 Web Profile">
          <Select value={target} disabled={busy} placeholder="选择目标 Profile" onChange={(event) => setTarget(event.currentTarget.value)}
            options={targets.map(({ name }) => ({ value: name, label: name, disabled: destinations.some(({ profile }) => profile === name) }))} />
        </Field> : <StatusAlert tone="info">前往环境管理的 DSH Profile 分组创建目标 Web Profile。</StatusAlert>}
        <p>复制会在目标 Profile 创建独立草稿，并重置委派关系和子 Preset 可见范围。请在目标 Profile 检查模型、工具、技能和依赖，启用后即可在那里新建会话。</p>
      </>}
      {failure && <StatusAlert tone="danger" title="草稿未复制">{failure}</StatusAlert>}
      {result && <>
        <StatusAlert tone="ok" title="草稿已复制">在 {result.profile} 的「我的 Preset」中找到 <code className="cdx-agent-code">{result.id}</code>，检查配置后启用，再从目标 Profile 新建会话。</StatusAlert>
        <Diagnostics items={result.diagnostics} />
      </>}
    </div>
  </Dialog>
}
