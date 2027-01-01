import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Field, Input, Radio, Select, SettingsGroup, SettingsRow, StatusAlert, Textarea } from '@dsh-harness/ui-react'
import { useId, useRef, useState } from 'react'
import type { AgentCatalog, AgentDefinition, AgentDiagnostic, AgentEvidence } from '../../shared/agents/types.ts'
import { PERSONA_MAX_BYTES } from '../../shared/agents/validation.ts'
import { BOTH_HINT, CHILD_HINT, PRIMARY_HINT } from './AgentUsageDialog.tsx'
import { EvidenceList, TechnicalDetails } from './AgentEvidence.tsx'
import { ContextLimitsEditor } from './ContextLimits.tsx'
import { fieldError, fieldId, modelLabel, PROMPT_PART_LABELS, suggestId } from './model.ts'

export interface EditingProps {
  definition: AgentDefinition
  change: (patch: Partial<AgentDefinition>) => void
  diagnostics: readonly AgentDiagnostic[]
  catalog: AgentCatalog | null
}

export function BasicSection({ definition, change, diagnostics, locked, onIdentityFocus }: EditingProps & { locked: boolean; onIdentityFocus: (focused: boolean) => void }) {
  const [confirmOff, setConfirmOff] = useState<'remove-primary' | 'add-child' | null>(null)
  const usageError = fieldError(diagnostics, 'usage')
  const primary = definition.usage.includes('primary')
  const child = definition.usage.includes('child')
  const setPrimary = (next: boolean): void => {
    if (!next && definition.delegation.mode !== 'off') {
      setConfirmOff('remove-primary')
      return
    }
    change({
      usage: next ? [...definition.usage, 'primary'] : definition.usage.filter((item) => item !== 'primary'),
      ...(next ? {} : { workspaceIds: undefined }),
    })
  }
  const setChild = (next: boolean): void => {
    if (next && definition.delegation.mode !== 'off') {
      setConfirmOff('add-child')
      return
    }
    change({
      usage: next ? [...definition.usage, 'child'] : definition.usage.filter((item) => item !== 'child'),
      childScope: next ? { mode: 'local', parents: [] } : undefined,
    })
  }

  return (
    <div className="cdx-agent-flow">
      <div className="cdx-agent-pairs">
        <Field id={fieldId('name')} label="显示名称" required error={fieldError(diagnostics, 'name')}>
          <Input onFocus={() => onIdentityFocus(true)} onBlur={() => onIdentityFocus(false)} maxLength={64} placeholder="例如，代码评审" value={definition.name} onChange={(event) => {
            const name = event.currentTarget.value
            const autoId = !locked && (definition.id === '' || definition.id === suggestId(definition.name))
            change(autoId ? { name, id: suggestId(name) } : { name })
          }} />
        </Field>
        <Field id={fieldId('id')} label="稳定 ID" required error={fieldError(diagnostics, 'id')} hint={locked ? '首次保存后固定。' : '小写字母、数字和单连字符，最多 48 字符。'}>
          <Input onFocus={() => onIdentityFocus(true)} onBlur={() => onIdentityFocus(false)} maxLength={48} autoCapitalize="none" spellCheck={false} placeholder="例如，code-review" readOnly={locked} value={definition.id} onChange={(event) => change({ id: event.currentTarget.value })} />
        </Field>
      </div>
      <Field id={fieldId('description')} label="职责说明" error={fieldError(diagnostics, 'description')} hint={`${definition.description.length} / 500 字符`}>
        <Textarea maxLength={500} rows={3} placeholder="说明这个 Preset 用于什么任务" value={definition.description} onChange={(event) => change({ description: event.currentTarget.value })} />
      </Field>
      <fieldset className="cdx-agent-group" aria-describedby={usageError ? 'cdx-agent-usage-error' : undefined} aria-invalid={usageError ? true : undefined}>
        <legend>用途</legend>
        <Checkbox id={fieldId('usage')} checked={primary} onChange={setPrimary} label="用于直接开启主会话" />
        <p className="cdx-agent-muted">{PRIMARY_HINT}</p>
        <Checkbox checked={child} onChange={setChild} label="用于委派创建子会话" />
        <p className="cdx-agent-muted">{CHILD_HINT}</p>
        {usageError && <StatusAlert tone="danger"><span id="cdx-agent-usage-error">{usageError}</span></StatusAlert>}
        {primary && child && <p className="cdx-agent-muted">{BOTH_HINT}</p>}
        {child && !primary && <p className="cdx-agent-muted">此 Preset的主会话启动入口由 Harness 按用途控制。DSH 原生列表仍可能显示该 Preset。</p>}
      </fieldset>
      <ConfirmDialog open={confirmOff !== null}
        title={confirmOff === 'add-child' ? '添加子会话用途并关闭委派？' : '关闭主会话用途和委派配置？'}
        description="当前配置中的可调用名单和默认子 Preset将一并移除。"
        confirmLabel={confirmOff === 'add-child' ? '添加子会话用途' : '关闭主会话用途'}
        onCancel={() => setConfirmOff(null)} onConfirm={() => {
          if (confirmOff === null) return
          const usage = confirmOff === 'add-child' ? [...definition.usage, 'child' as const] : definition.usage.filter((item) => item !== 'primary')
          change({
            usage, delegation: { mode: 'off' },
            workspaceIds: undefined,
            ...(confirmOff === 'add-child' ? { childScope: { mode: 'local', parents: [] } } : {}),
          })
          setConfirmOff(null)
        }} />
    </div>
  )
}

type PersonaPart = 'prefix' | 'suffix'
const PROMPT_PART_HINTS: Record<PersonaPart, string> = {
  prefix: '放在 DSH 内置的工具等说明之前。',
  suffix: '放在 DSH 内置的工具等说明之后。',
}

export function PersonaSection({ definition, change, diagnostics, catalog, sources }: EditingProps & { sources: readonly AgentEvidence[] }) {
  const [expanded, setExpanded] = useState<PersonaPart | null>(null)
  const [activePart, setActivePart] = useState<PersonaPart>('prefix')
  const prefixRef = useRef<HTMLTextAreaElement>(null)
  const suffixRef = useRef<HTMLTextAreaElement>(null)
  const expandedRef = useRef<HTMLTextAreaElement>(null)
  const model = definition.model.mode === 'fixed' ? definition.model : definition.usage.includes('child') ? null : catalog?.defaultModel
  const update = (part: PersonaPart, value: string): void => change({ persona: { ...definition.persona, [part]: value } })
  const insert = (variable: string): void => {
    const part = expanded ?? activePart
    const element = expanded ? expandedRef.current : part === 'suffix' ? suffixRef.current : prefixRef.current
    const value = definition.persona[part]
    const start = element?.selectionStart ?? value.length
    const end = element?.selectionEnd ?? start
    const token = `{{${variable}}}`
    update(part, value.slice(0, start) + token + value.slice(end))
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const variables = catalog?.capabilities.variables ?? []
  const byteCount = new TextEncoder().encode(definition.persona.prefix + definition.persona.suffix).length
  const byteError = fieldError(diagnostics.filter((item) => item.path === 'persona'), 'persona')
  const variableActions = (part: PersonaPart) => (
    <div className="cdx-agent-actions" aria-label={`${PROMPT_PART_LABELS[part]}变量`}>
      <span className="cdx-agent-muted">插入变量</span>
      {variables.length === 0 && <span className="cdx-agent-muted">未读取变量能力</span>}
      {variables.map((variable) => <Button key={variable} size="sm" onClick={() => insert(variable)}>{`{{${variable}}}`}</Button>)}
    </div>
  )
  const resolve = (value: string): string => value.replace(/\{\{\s*(model|provider)\s*\}\}/g, (token, key: string) => {
    if (!variables.includes(key)) return token
    return (key === 'model' ? model?.model : model?.provider) || token
  })

  return (
    <div className="cdx-agent-flow">
      <p className="cdx-agent-muted">使用此 Preset 的会话在每步调用模型前，由 DSH 将这两段与宿主的其他说明一起组装成系统提示词。工具和执行权限由宿主管理。</p>
      {(['prefix', 'suffix'] as const).map((part) => (
        <div className="cdx-agent-stack" key={part}>
          <Field id={fieldId(`persona.${part}`)} label={PROMPT_PART_LABELS[part]} hint={PROMPT_PART_HINTS[part]} error={fieldError(diagnostics, `persona.${part}`)} required={part === 'prefix'}>
            <Textarea ref={part === 'prefix' ? prefixRef : suffixRef} rows={part === 'prefix' ? 7 : 4} value={definition.persona[part]} onFocus={() => setActivePart(part)} onChange={(event) => update(part, event.currentTarget.value)} placeholder={part === 'prefix' ? '定义工作目标和交付格式' : '补充边界、习惯或例外'} />
          </Field>
          <div className="cdx-agent-line">
            {activePart === part && variableActions(part)}
            <Button variant="ghost" size="sm" onClick={() => setExpanded(part)}>展开{PROMPT_PART_LABELS[part]}</Button>
          </div>
        </div>
      ))}
      <p className="cdx-agent-muted" role="status">{byteCount.toLocaleString()} / {PERSONA_MAX_BYTES.toLocaleString()} 字节</p>
      {byteError && <StatusAlert tone="danger">{byteError}</StatusAlert>}
      <TechnicalDetails title="预览指令与来源">
        <div className="cdx-agent-stack">
          <p className="cdx-agent-muted">启动后才可确定的模型变量会保留原样。</p>
          <strong>{PROMPT_PART_LABELS.prefix}</strong>
          <pre className="cdx-agent-pre">{resolve(definition.persona.prefix) || '空'}</pre>
          <strong>{PROMPT_PART_LABELS.suffix}</strong>
          <pre className="cdx-agent-pre">{resolve(definition.persona.suffix) || '空'}</pre>
          <EvidenceList items={sources.filter((item) => item.path.startsWith('persona') || item.path.startsWith('context'))} />
        </div>
      </TechnicalDetails>
      <Dialog open={expanded !== null} onClose={() => setExpanded(null)} title={expanded ? PROMPT_PART_LABELS[expanded] : '系统提示词'} size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<Button onClick={() => setExpanded(null)}>完成</Button>}>
        {expanded && <div className="cdx-agent-stack">
          <Field label={PROMPT_PART_LABELS[expanded]} hint={PROMPT_PART_HINTS[expanded]} error={fieldError(diagnostics, `persona.${expanded}`)}>
            <Textarea modalAutofocus ref={expandedRef} rows={15} value={definition.persona[expanded]} onChange={(event) => update(expanded, event.currentTarget.value)} />
          </Field>
          {variableActions(expanded)}
        </div>}
      </Dialog>
    </div>
  )
}

export function ModelSection({ definition, catalog, change, diagnostics }: EditingProps) {
  const name = useId()
  const [lastModel, setLastModel] = useState<AgentDefinition['model'] | null>(null)
  const fixed = definition.model.mode === 'fixed' ? definition.model : null
  const isChild = definition.usage.includes('child')
  const models = (catalog?.models ?? []).filter((item) => isChild ? item.child && (!definition.usage.includes('primary') || item.primary) : item.primary)
  const providers = [...new Set(models.map((item) => item.provider))]
  const providerModels = models.filter((item) => item.provider === fixed?.provider)
  const model = providerModels.find((item) => item.model === fixed?.model)
  const fixedUnavailable = isChild && catalog?.capabilities.fixedChildModel !== true
  const reason = fixedUnavailable ? '宿主尚未确认委派模型授权。子会话可跟随父会话模型。' : catalog === null ? '尚未读取模型目录。' : models.length === 0 ? '当前没有满足用途授权的模型。' : null
  const providerValue = fixed?.provider ?? ''
  const modelValue = fixed?.model ?? ''
  const effortValue = fixed?.effort ?? ''
  const options = (values: readonly string[], current: string) => [
    ...values.map((value) => ({ value, label: value })),
    ...(current && !values.includes(current) ? [{ value: current, label: `${current}（当前不可选）`, disabled: true }] : []),
  ]

  return (
    <div className="cdx-agent-flow">
      <fieldset className="cdx-agent-group">
        <legend>模型策略</legend>
        <Radio name={name} id={fieldId('model')} value="inherit" label="跟随默认" checked={fixed === null} onChange={() => {
          if (fixed !== null) setLastModel(fixed)
          change({ model: { mode: 'inherit' } })
        }} />
        <Radio name={name} value="fixed" label="固定模型" checked={fixed !== null} disabled={reason !== null} onChange={() => change({ model: { mode: 'fixed', provider: '', model: '' } })} />
        {reason && <p className="cdx-agent-muted">{reason}</p>}
      </fieldset>
      {fixed === null ? (
        <SettingsGroup title="跟随规则">
          {definition.usage.includes('primary') && <SettingsRow label="直接开启会话" hint="使用启动时的宿主默认模型。"><Badge>{catalog?.defaultModel ? modelLabel({ mode: 'fixed', ...catalog.defaultModel }) : '默认模型未读取'}</Badge></SettingsRow>}
          {isChild && <SettingsRow label="通过主会话委派" hint="使用调用时父会话的模型路由。"><Badge>继承父会话</Badge></SettingsRow>}
        </SettingsGroup>
      ) : (
        <div className="cdx-agent-stack">
          <Field id={fieldId('model.provider')} label="模型提供者" error={fieldError(diagnostics, 'model.provider')} required>
            <Select value={providerValue} placeholder="选择提供者" disabled={reason !== null} options={options(providers, providerValue)} onChange={(event) => {
              setLastModel(fixed)
              change({ model: { mode: 'fixed', provider: event.currentTarget.value, model: '' } })
            }} />
          </Field>
          <Field id={fieldId('model.model')} label="模型" error={fieldError(diagnostics, 'model.model') ?? diagnostics.find((item) => item.path === 'model' && item.severity === 'error')?.message} required>
            <Select value={modelValue} placeholder="选择模型" disabled={!providerValue || reason !== null} options={options(providerModels.map((item) => item.model), modelValue)} onChange={(event) => {
              setLastModel(fixed)
              change({ model: { mode: 'fixed', provider: providerValue, model: event.currentTarget.value } })
            }} />
          </Field>
          <Field id={fieldId('model.effort')} label="推理强度" error={fieldError(diagnostics, 'model.effort')}>
            <Select value={effortValue} placeholder="宿主默认" disabled={model === undefined || model.efforts.length === 0 || reason !== null} options={options(model?.efforts ?? [], effortValue)} onChange={(event) => {
              const effort = event.currentTarget.value
              change({ model: { mode: 'fixed', provider: providerValue, model: modelValue, ...(effort ? { effort } : {}) } })
            }} />
          </Field>
          {model && <div className="cdx-agent-row"><Badge tone="ok">已安装</Badge><Badge>{model.primary ? '主会话可用' : '主会话不可用'}</Badge><Badge>{model.child ? '允许委派' : '委派授权未确认'}</Badge></div>}
          <p className="cdx-agent-muted">固定模型适用于 Harness 新建会话。运行检查会显示实例实际使用的模型。</p>
        </div>
      )}
      {lastModel?.mode === 'fixed' && (lastModel.provider || lastModel.model) && (
        <div className="cdx-agent-row">
          <span className="cdx-agent-muted">上一选择 {modelLabel(lastModel)}</span>
          <Button size="sm" disabled={reason !== null || !models.some((item) => item.provider === lastModel.provider && item.model === lastModel.model && (!lastModel.effort || item.efforts.includes(lastModel.effort)))} onClick={() => {
            change({ model: lastModel })
            setLastModel(fixed)
          }}>恢复上一选择</Button>
        </div>
      )}
    </div>
  )
}

export function ContextSection({ definition, change, catalog, diagnostics, sources }: EditingProps & { sources: readonly AgentEvidence[] }) {
  const choices = [
    { key: 'instructions', label: '加载用户与目录指令', hint: 'DSH 按会话工作目录查找规则。换目录可能改变来源。' },
    { key: 'time', label: '提供时间信息', hint: '此组合会提供时间来源。关闭可选运行时上下文时，时间可能被抑制。' },
    { key: 'optionalRuntime', label: '附加可选运行时上下文', hint: '必需上下文、历史和其他插件消息仍可能保留。' },
  ] as const
  const canSetCompaction = catalog?.capabilities.compaction === true
  const compaction = definition.context.compaction ?? canSetCompaction
  const available = {
    instructions: catalog?.capabilities.directoryInstructions === true,
    time: catalog?.capabilities.timeContext === true,
    optionalRuntime: true,
  }
  const contextSources = sources.filter((item) => /context|compaction|memory|policy|sandbox|approval/i.test(`${item.path} ${item.source}`))
  return (
    <div className="cdx-agent-flow">
      <SettingsGroup title="组合来源">
        {choices.map((choice) => (
          <SettingsRow key={choice.key} label={choice.label} hint={fieldError(diagnostics, `context.${choice.key}`) ??
            (available[choice.key] ? choice.hint : '当前宿主未确认此上下文来源。')}>
            <Checkbox id={fieldId(`context.${choice.key}`)} label={definition.context[choice.key] ? '已选择' : '未选择'} title={choice.label} checked={definition.context[choice.key]} disabled={!available[choice.key] && !definition.context[choice.key]} onChange={(next) => change({ context: { ...definition.context, [choice.key]: next } })} />
          </SettingsRow>
        ))}
      </SettingsGroup>
      <SettingsGroup title="宿主与运行证据">
        {contextSources.length > 0 && <EvidenceList items={contextSources} />}
        <SettingsRow label="当前目录规则" hint="工作目录和适用规则在启动后确认。"><Badge>待确定</Badge></SettingsRow>
        <SettingsRow label="必需上下文与记忆钩子" hint="是否注入取决于宿主和已启用插件。"><Badge>运行时确定</Badge></SettingsRow>
        <SettingsRow label="审批与沙箱" hint="由宿主配置与执行时裁决决定。"><Badge>由宿主管理</Badge></SettingsRow>
        <SettingsRow label="会话压缩" hint={fieldError(diagnostics, 'context.compaction') ??
          (canSetCompaction ? '控制此 Preset 的隔离压缩组。Profile 的全局压缩仍可能生效。' : '当前宿主未确认会话压缩组件。Profile 的全局压缩仍可能生效。')}>
          <Checkbox id={fieldId('context.compaction')} label="启用会话压缩" checked={compaction}
            disabled={!canSetCompaction && !compaction} onChange={(next) => change({ context: { ...definition.context, compaction: next } })} />
        </SettingsRow>
      </SettingsGroup>
      <ContextLimitsEditor definition={definition} change={change} catalog={catalog} diagnostics={diagnostics} />
    </div>
  )
}
