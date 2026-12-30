import { Button } from '@dsh-harness/ui-react'
import { useState } from 'react'

/** 复制按钮（与 AgentEvidence 的 CopyText 同交互，避免跨页面块共享运行时模块）。 */
export function CopyText({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'waiting' | 'copied' | 'failed'>('waiting')
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <div className="cdx-so-line">
      <Button size="sm" onClick={() => void copy()}>{label}</Button>
      <span role="status" className="cdx-so-muted">
        {state === 'copied' ? '已复制' : state === 'failed' ? '剪贴板不可用，请手动复制。' : ''}
      </span>
    </div>
  )
}
