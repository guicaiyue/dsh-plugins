import { Badge, Button, Checkbox, EmptyState, Radio, Select, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useId, useState } from 'react'
import type { AgentDetail, AgentListItem, AgentRef, AgentVersion } from '../../shared/agents/types.ts'
import { LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { agentRequest, detailEndpoint, errorMessage } from './api.ts'
import { ChildVisibilitySection } from './ChildVisibilitySection.tsx'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldError, fieldId, modelLabel, refValue, SKILL_LABELS } from './model.ts'

interface Candidate {
  ref: AgentRef
  version: AgentVersion
  reason?: string
}

function blockReason(row: AgentDetail, version: AgentVersion, owner: string): string | undefined {
  if (row.id === owner) return '不能选择自身。'
  if (!version.definition.usage.includes('child')) return '未启用子会话用途。'
  if (version.definition.childScope) return '此 Preset通过可见范围动态分发。'
  if (version.definition.delegation.mode !== 'off') return '该 Preset还能继续委派，超出一层深度。'
  if (version.status !== 'ready') return '该 Preset尚未通过宿主注册检查。'
  return undefined
}

export function DelegationSection({ definition, change, diagnostics, rows, catalog }: EditingProps & { rows: readonly AgentListItem[] }) {
  const [details, setDetails] = useState<AgentDetail[] | null>(null)
  const [issues, setIssues] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [selection, setSelection] = useState('')
  const radioGroup = useId()
  const canDelegate = definition.usage.includes('primary') && !definition.usage.includes('child')
  const enabled = definition.delegation.mode === 'spawn' ? definition.delegation : null
  const eligible = enabled !== null
  const activeIds = rows.filter((row) => row.activeVersion !== null).map((row) => row.id).join(',')
  useEffect(() => {
    if (!eligible) return
    const controller = new AbortController()
    const ids = activeIds ? activeIds.split(',') : []
    Promise.allSettled(ids.map((id) => agentRequest<AgentDetail>(detailEndpoint(id), undefined, controller.signal))).then((results) => {
      if (controller.signal.aborted) return
      const read: AgentDetail[] = []
      let failed = 0
      for (const result of results) {
        if (result.status === 'fulfilled') read.push(result.value)
        else failed++
      }
      setDetails(read)
      setIssues(failed > 0 ? `${failed} 份配置暂不可用。已选引用会保留。` : null)
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setIssues(errorMessage(cause)) })
    return () => controller.abort()
  }, [activeIds, attempt, eligible])

  const candidates: Candidate[] = (details ?? []).flatMap((row) => {
    const version = row.current
    if (!version) return []
    const reason = blockReason(row, version, definition.id)
    return { ref: { id: row.id, version: version.version }, version, ...(reason ? { reason } : {}) }
  })
  const find = (ref: AgentRef) => candidates.find((item) => refValue(item.ref) === refValue(ref))
  const children = enabled?.children ?? []
  const defaultKey = enabled?.default ? refValue(enabled.default) : ''
  const selected = new Set(children.map(refValue))
  const choices = candidates.filter((item) => !item.reason && !selected.has(refValue(item.ref)))
  const append = (): void => {
    const candidate = choices.find((item) => refValue(item.ref) === selection)
    if (!candidate || !enabled) return
    const next = [...children, candidate.ref]
    change({ delegation: { ...enabled, children: next, default: next.length === 1 ? candidate.ref : enabled.default } })
    setSelection('')
  }
  const remove = (ref: AgentRef): void => {
    if (!enabled) return
    change({ delegation: { ...enabled, children: children.filter((child) => refValue(child) !== refValue(ref)), default: defaultKey === refValue(ref) ? null : enabled.default } })
  }

  return (
    <div className="cdx-agent-flow">
      <ChildVisibilitySection definition={definition} change={change} diagnostics={diagnostics} catalog={catalog} rows={rows} />
      {canDelegate && !enabled && <Checkbox id={fieldId('delegation')} label="启用 DSH 默认子代理"
        checked={definition.delegation.mode === 'native'}
        onChange={(next) => change({ delegation: next ? { mode: 'native', maxDepth: 1 } : { mode: 'off' } })} />}
      {enabled && <Checkbox id={fieldId('delegation')} label="保留旧版固定委派"
        checked onChange={(next) => { if (!next) change({ delegation: { mode: 'native', maxDepth: 1 } }) }} />}
      {enabled && (
        <SettingsGroup title="可调用的子 Preset" description="使用固定委派名单。">
          {details === null && !issues && <LoadingAgents label="正在读取可用子 Preset…" />}
          {issues && <ReadError title="部分配置未读取" message={issues} retry={() => setAttempt((n) => n + 1)} />}
          <div className="cdx-agent-actions">
            <Select id={fieldId('delegation.children')} aria-label="选择可用子 Preset" placeholder="选择子 Preset" value={selection} onChange={(event) => setSelection(event.currentTarget.value)} options={choices.map((item) => ({ value: refValue(item.ref), label: `${item.version.definition.name} · ${item.ref.id}` }))} disabled={choices.length === 0} />
          <Button onClick={append} disabled={choices.every((item) => refValue(item.ref) !== selection)}>添加子会话 Preset</Button>
          </div>
          {children.length === 0 && <EmptyState title="请添加一个可用于子会话的 Preset" description="添加子 Preset 后，新开的主会话即可委派。" />}
          {children.length > 0 && <fieldset className="cdx-agent-group">
            <legend>默认子 Preset</legend>
            <p className="cdx-agent-muted">省略角色参数时，原生委派工具会使用默认子 Preset。</p>
            <ul className="cdx-agent-entries">
              {children.map((ref, index) => {
                const candidate = find(ref)
                const current = candidate?.version.definition
                const issue = fieldError(diagnostics, `delegation.children.${index}`)
                return (
                  <li key={refValue(ref)} className="cdx-agent-stack">
                    <div className="cdx-agent-line">
                      <Radio id={index === 0 ? fieldId('delegation.default') : undefined} name={radioGroup} value={refValue(ref)} label={`${current?.name ?? ref.id}`} checked={defaultKey === refValue(ref)} onChange={() => change({ delegation: { ...enabled, default: ref } })} />
                      <div className="cdx-agent-actions">
                        <Button size="sm" variant="ghost" onClick={() => remove(ref)}>移除 {ref.id}</Button>
                      </div>
                    </div>
                    <code className="cdx-agent-code">{ref.id}</code>
                    {current && <div className="cdx-agent-stack">
                      {current.description && <p className="cdx-agent-muted">{current.description}</p>}
                      <div className="cdx-agent-row"><Badge>{modelLabel(current.model)}</Badge><Badge>{current.tools.length} 个手动工具</Badge><Badge>{SKILL_LABELS[current.skills.mode]}</Badge></div>
                    </div>}
                    {(candidate?.reason || candidate === undefined || issue) && <StatusAlert tone="warn">{issue ?? candidate?.reason ?? '尚未读取此 Preset的状态。'}</StatusAlert>}
                  </li>
                )
              })}
            </ul>
            {!defaultKey && <StatusAlert tone="warn">请选择一个默认子 Preset。</StatusAlert>}
          </fieldset>}
          {candidates.some((item) => item.reason) && <TechnicalDetails title="查看暂不可选的 Preset">
            <ul className="cdx-agent-entries">
              {candidates.filter((item) => item.reason).map((item) => <li key={refValue(item.ref)}>{item.version.definition.name}　{item.reason}</li>)}
            </ul>
          </TechnicalDetails>}
        </SettingsGroup>
      )}
      <TechnicalDetails title="原生委派如何使用上下文">
        <p className="cdx-agent-muted">这里使用 spawn，子会话拥有独立配置和对话。DSH 的 fork 会继承已完成轮次，而且不能指定独立的 preset。默认子代理和自定义子 Preset 各有调用入口。</p>
      </TechnicalDetails>
    </div>
  )
}
