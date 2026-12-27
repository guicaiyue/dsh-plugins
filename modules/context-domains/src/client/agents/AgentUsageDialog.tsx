import { Button, Dialog, Radio } from '@dsh-harness/ui-react'
import { useId, useState } from 'react'
import type { AgentUsage } from '../../shared/agents/types.ts'

export const PRIMARY_HINT = '直接打开会话并发送消息。需要分派任务时，可在委派名单添加已启用的子版本。'
export const CHILD_HINT = '由父会话委派任务。可先独立启用子版本，再添加到一个或多个主会话 Preset 的委派名单。子会话共用父会话的工作目录，拥有独立对话。'
export const BOTH_HINT = '同一版本可直接开启或接收委派。此版本不能再配置下一级委派。'

const OPTIONS: { value: string; usage: AgentUsage[]; label: string; hint: string }[] = [
  { value: 'primary', usage: ['primary'], label: '主会话', hint: PRIMARY_HINT },
  { value: 'child', usage: ['child'], label: '子会话', hint: CHILD_HINT },
  { value: 'both', usage: ['primary', 'child'], label: '主会话与子会话', hint: BOTH_HINT },
]

export function AgentUsageDialog({ onClose, onChoose }: { onClose: () => void; onChoose: (usage: AgentUsage[]) => void }) {
  const group = useId()
  const [choice, setChoice] = useState(OPTIONS[0]!)
  return <Dialog open title="新建 Preset" onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
    <Button modalAutofocus onClick={onClose}>取消</Button>
    <Button variant="primary" onClick={() => onChoose([...choice.usage])}>继续编辑</Button>
  </>}>
    <fieldset className="cdx-agent-group">
      <legend>会话用途</legend>
      {OPTIONS.map((option) => <div className="cdx-agent-usage-option" key={option.value}>
        <Radio name={group} value={option.value} checked={choice.value === option.value} label={option.label} onChange={() => setChoice(option)} />
        <p className="cdx-agent-muted">{option.hint}</p>
      </div>)}
    </fieldset>
  </Dialog>
}
