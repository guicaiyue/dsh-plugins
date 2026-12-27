import { Button, Dialog, Field, Textarea } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { isRecord, validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { DraftSeed } from './useAgentEditor.ts'

export function AgentImport({ onClose, onImport }: { onClose: () => void; onImport: (seed: DraftSeed) => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const read = (): void => {
    try {
      const parsed: unknown = JSON.parse(value)
      const envelope = isRecord(parsed) && parsed.ok === true ? parsed.value : parsed
      const wrapper = isRecord(envelope) && 'definition' in envelope ? envelope : undefined
      const result = validateAgentDefinition(wrapper?.definition ?? envelope)
      if (!result.definition) {
        setError(result.diagnostics.map((item) => item.message).join(' '))
        return
      }
      onImport({ definition: result.definition, diagnostics: result.diagnostics, detail: null, source: wrapper?.source === 'agent' ? 'agent' : 'human' })
    } catch {
      setError('无法读取草稿。请粘贴 agent_config 提供的完整草稿 JSON。')
    }
  }
  return (
    <Dialog open title="导入代拟草稿" description="粘贴 agent_config 提供的草稿。导入后可核对字段，再决定是否保存。" size="lg" onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button onClick={onClose}>取消</Button>
      <Button variant="primary" disabled={!value.trim()} onClick={read}>打开导入草稿</Button>
    </>}>
      <Field label="草稿 JSON" error={error} required>
        <Textarea modalAutofocus rows={10} maxLength={64000} value={value} onChange={(event) => { setValue(event.currentTarget.value); setError('') }} spellCheck={false} />
      </Field>
    </Dialog>
  )
}
