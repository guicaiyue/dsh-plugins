import { Button, Dialog, Field, Textarea } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { isRecord, validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { EditorSeed } from './useAgentEditor.ts'

export function AgentImport({ onClose, onImport }: { onClose: () => void; onImport: (seed: EditorSeed) => void }) {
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
      onImport({ definition: result.definition, diagnostics: result.diagnostics, detail: null })
    } catch {
      setError('无法读取配置。请粘贴完整的 Preset 配置 JSON。')
    }
  }
  return (
    <Dialog open title="导入配置" description="请先核对配置内容。确认导入后，有效配置将自动保存并生效。" size="lg" onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button onClick={onClose}>取消</Button>
      <Button variant="primary" disabled={!value.trim()} onClick={read}>确认导入</Button>
    </>}>
      <Field label="配置 JSON" error={error} required>
        <Textarea modalAutofocus rows={10} maxLength={64000} value={value} onChange={(event) => { setValue(event.currentTarget.value); setError('') }} spellCheck={false} />
      </Field>
    </Dialog>
  )
}
