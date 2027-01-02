import { Badge, Button, Card, Dialog } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { ModulePresetCard } from '../../shared/agents/types.ts'

const STATUS_LABEL: Record<string, string> = {
  ready: '可用', broken: '异常', pending: '检查中', unavailable: '异常',
}

function ModuleCardBadges({ card }: { card: ModulePresetCard }) {
  return <>
    <Badge>{card.sourceModule}</Badge>
    <Badge tone={card.kind === 'internal' ? 'neutral' : 'accent'}>
      {card.kind === 'internal' ? '内部组合（不进下拉）' : '模块贡献子代理（可委派）'}
    </Badge>
    <Badge tone={card.status === 'ready' ? 'ok' : card.status === 'pending' ? 'warn' : 'danger'}>
      {STATUS_LABEL[card.status] ?? card.status}
    </Badge>
  </>
}

/**
 * 「Preset → 定制」页顶部的模块内置组合与子代理区。
 * 内部组合（如 Archify）只读展示真实运行配置；模块贡献的子 Preset（如设计系统原型）额外提供直达编辑器按钮。
 */
export function ModulePresetCards({ cards, onEditCustom }: {
  readonly cards: readonly ModulePresetCard[]
  readonly onEditCustom?: ((id: string) => void) | undefined
}) {
  const [open, setOpen] = useState<ModulePresetCard | null>(null)
  if (cards.length === 0) return null
  return <section aria-label="模块内置组合与子代理" className="cdx-agent-stack">
    <div className="cdx-agent-lead">
      <strong>Harness 模块内置组合与子代理</strong>
      <span className="cdx-agent-muted">
        这里集中列出本插件各模块提供的专用 Agent 配置。内部组合由模块在后台按需挂载，故意不放进新建会话下拉；
        子代理卡片展示的是它当前的实际配置，改动请点「编辑配置」。
      </span>
    </div>
    <div className="cdx-agent-preset-cards">
      {cards.map((item) => (
        <Card key={`${item.kind}:${item.id}`} role="article" className="cdx-agent-preset-summary" aria-label={item.name}>
          <div className="cdx-agent-line">
            <div className="cdx-agent-list-title">
              <strong>{item.name}</strong>
              <code className="cdx-agent-code">{item.presetId ?? item.id}</code>
            </div>
            <div className="cdx-agent-actions"><ModuleCardBadges card={item} /></div>
          </div>
          <p className="cdx-agent-muted">{item.description}</p>
          <div className="cdx-agent-lead">
            {item.invocation && <p className="cdx-agent-muted"><strong>在哪里生效：</strong>{item.invocation}</p>}
            {item.visibility && <p className="cdx-agent-muted"><strong>为什么不在下拉：</strong>{item.visibility}</p>}
          </div>
          <footer className="cdx-agent-line">
            <span className="cdx-agent-muted">{item.sections.length} 组配置可查看</span>
            <div className="cdx-agent-actions">
              <Button size="sm" onClick={() => setOpen(item)}>查看配置</Button>
              {item.customId && onEditCustom && (
                <Button size="sm" variant="ghost" onClick={() => onEditCustom(item.customId ?? '')}>编辑配置</Button>
              )}
            </div>
          </footer>
        </Card>
      ))}
    </div>
    <Dialog
      open={open !== null}
      onClose={() => setOpen(null)}
      title={open ? `${open.name} · 配置详情` : '配置详情'}
      description={open ? `来源：${open.sourceModule}（标识：${open.presetId ?? open.id}）` : undefined}
      size="2xl"
      footer={<>
        <Button variant="ghost" modalAutofocus onClick={() => setOpen(null)}>关闭</Button>
        {open?.customId && onEditCustom && (
          <Button variant="primary" onClick={() => { const id = open.customId ?? ''; setOpen(null); onEditCustom(id) }}>去编辑配置</Button>
        )}
      </>}
    >
      {open && <div className="cdx-agent-stack">
        {open.invocation && <p className="cdx-agent-muted"><strong>触发方式：</strong>{open.invocation}</p>}
        {open.sections.map((section) => (
          <section key={section.title} aria-label={section.title} className="cdx-agent-lead">
            <strong>{section.title}</strong>
            {section.lines.map((line, index) => (
              <p key={index} className="cdx-agent-muted">{line}</p>
            ))}
          </section>
        ))}
      </div>}
    </Dialog>
  </section>
}
