import { Badge, Breadcrumb, Button, Card, Dialog, Drawer, Field, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import type { AgentCatalog, AgentDefinition, AgentDiagnostic, AgentListItem } from '../../shared/agents/types.ts'
import { CopyText, Diagnostics, DifferenceList, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { BasicSection, ContextSection, ModelSection, PersonaSection } from './IdentitySections.tsx'
import { PluginSection } from './PluginSection.tsx'
import { withAbilitySelections } from './plugin-selection.ts'
import { ToolSection } from './ToolSection.tsx'
import { SkillSection } from './SkillSection.tsx'
import { DelegationSection } from './DelegationSection.tsx'
import { WorkspaceSection } from './WorkspaceBinding.tsx'
import { difference, focusField, groupOf, modelLabel, SECTIONS, SKILL_LABELS, usageLabel } from './model.ts'
import type { AgentSection } from './model.ts'
import { useAgentEditor } from './useAgentEditor.ts'
import type { EditorSeed } from './useAgentEditor.ts'

interface EditorProps {
  seed: EditorSeed
  catalog: AgentCatalog | null
  rows: readonly AgentListItem[]
  catalogBusy: boolean
  catalogError: string | null
  scope: string
  setScope: (value: string) => void
  refreshCatalog: () => void
  onUpdate: () => void
  onSnapshot: (seed: EditorSeed) => void
  onBack: () => void
  onCopy: (definition: AgentDefinition) => void
  onInspect: (id: string) => void
  onLaunch: (id: string, version: number) => void
  onTrial: (id: string, version: number) => void
}

function ChildSummary({ definition, catalog, rows }: {
  definition: AgentDefinition
  catalog: AgentCatalog | null
  rows: readonly AgentListItem[]
}) {
  const scope = definition.childScope
  const allowed = catalog?.dynamicChildren?.filter((item) => item.id !== definition.id &&
    (item.scope.mode === 'global' || item.scope.parents.includes(`custom:${definition.id}`)))
  const parentLabel = (key: string) => key.startsWith('dsh:')
    ? catalog?.presets.find((preset) => preset.id === key.slice(4))?.name ?? key
    : rows.find((row) => row.id === key.slice(7))?.name ?? key
  return <>
    {definition.usage.includes('child') && <div><dt>子 Preset 可见范围</dt><dd>{
      !scope ? '沿用旧版固定引用' : scope.mode === 'global' ? '全局' :
        `局部 · ${scope.parents.map(parentLabel).join('、') || '未绑定主 Preset'}`
    }</dd></div>}
    {definition.usage.includes('primary') && <>
      <div><dt>动态子 Preset</dt><dd>{allowed ? `${allowed.length} 个可用` : '宿主目录暂不可用'}</dd></div>
      {definition.delegation.mode === 'native' && <div><dt>DSH 默认子代理</dt><dd>启用</dd></div>}
      {definition.delegation.mode === 'spawn' && <div><dt>固定子 Preset引用</dt><dd>{definition.delegation.children.map((ref) => ref.id).join('、') || '待配置'}</dd></div>}
    </>}
  </>
}

function Summary({ definition, catalog, rows, tools, diagnostics, onLocate, error, retry }: {
  definition: AgentDefinition
  catalog: AgentCatalog | null
  rows: readonly AgentListItem[]
  tools: readonly string[]
  diagnostics: readonly AgentDiagnostic[]
  onLocate: (path: string) => void
  error: string
  retry: () => void
}) {
  const actionable = diagnostics.filter((item) => item.severity !== 'info')
  const first = actionable[0]
  return (
    <div className="cdx-agent-stack">
      <dl className="cdx-agent-detail-pair">
        <div><dt>用途</dt><dd>{usageLabel(definition.usage)}</dd></div>
        <div><dt>模型</dt><dd>{modelLabel(definition.model)}</dd></div>
        {definition.usage.includes('primary') && <div><dt>绑定工作区</dt><dd>{definition.workspaceIds?.length ? definition.workspaceIds.join('、') : '未绑定'}</dd></div>}
        {definition.plugins && <div><dt>额外插件</dt><dd>{definition.plugins.filter((source) => source.enabled).map((source) => source.entryId).join('、') || '无'}</dd></div>}
        <div><dt>工具</dt><dd>{tools.length} 项{tools.length ? ` · ${tools.join('、')}` : ''}</dd></div>
        <div><dt>技能</dt><dd>{SKILL_LABELS[definition.skills.mode]}{definition.skills.mode === 'pick' ? ` · ${definition.skills.keep.length} 项` : ''}</dd></div>
        <ChildSummary definition={definition} catalog={catalog} rows={rows} />
      </dl>
      {first && <StatusAlert tone={first.severity === 'error' ? 'danger' : 'warn'} title={`${actionable.length} 项待核对`} action={groupOf(first.path) ? <Button size="sm" variant="ghost" onClick={() => onLocate(first.path)}>定位</Button> : undefined}>{first.message}</StatusAlert>}
      {error && <ReadError title="暂未取得宿主预览" message={error} retry={retry} />}
    </div>
  )
}

export function AgentEditor(props: EditorProps) {
  const { seed, catalog, rows, scope, catalogBusy, catalogError, setScope, refreshCatalog, onUpdate, onSnapshot, onBack, onCopy, onInspect, onLaunch, onTrial } = props
  const editor = useAgentEditor(seed, scope, onUpdate)
  const [section, setSection] = useState<AgentSection>(seed.section ?? (seed.detail ? 'basic' : 'plugins'))
  useEffect(() => { if (section !== 'basic') editor.setIdentityFocus(false) }, [section, editor.setIdentityFocus])
  const [summary, setSummary] = useState(false)
  const [leave, setLeave] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [copyPending, setCopyPending] = useState(false)
  const { definition, diagnostics, detail, preview, status, busy, readyVersion } = editor
  const active = editor.revision ? editor.saved : undefined
  const sources = preview?.sources ?? []
  const locked = editor.locked
  const agentName = definition.name.trim() || '新建 Preset'
  const visibleSections = SECTIONS.filter((item) => item.key !== 'workspace' || definition.usage.includes('primary'))
  const activeSection: AgentSection = visibleSections.some((item) => item.key === section) ? section : 'basic'
  const currentSection = visibleSections.find((item) => item.key === activeSection)!
  const derived = [
    ...(definition.skills.mode === 'off' ? [] : ['skill']),
    ...(definition.delegation.mode !== 'off' ? ['subagent'] : []),
    ...(definition.usage.includes('primary') && catalog?.dynamicChildren !== undefined ? [PRESET_SUBAGENT_TOOL] : []),
  ]
  const projectedTools = preview?.derivedTools ?? [...new Set([...definition.tools, ...derived])]
  const blocking = diagnostics.filter((item) => item.severity === 'error')
  const onLocate = (path: string): void => {
    const target = groupOf(path)
    if (!target) return
    setSection(target)
    setSummary(false)
    focusField(path)
  }
  useEffect(() => {
    if (editor.conflict) setConflictOpen(true)
  }, [editor.conflict])
  useEffect(() => {
    onSnapshot({ definition, detail, revision: editor.revision, baseline: editor.saved, diagnostics: editor.saveDiagnostics, section, readyVersion })
  }, [definition, detail, editor.revision, editor.saved, editor.saveDiagnostics, section, readyVersion, onSnapshot])

  const change = (patch: Partial<AgentDefinition>) => {
    editor.change('plugins' in patch ? patch : withAbilitySelections(definition, catalog, patch))
  }
  const input = { definition, change, diagnostics, catalog }
  const sectionView = () => {
    switch (activeSection) {
      case 'plugins': return <PluginSection {...input} openSkills={() => {
        if (catalog?.capabilities.skillPick && definition.skills.mode === 'off') {
          input.change({ skills: { mode: 'pick', keep: [] } })
        }
        setSection('skills')
      }} openTools={() => setSection('tools')} openContext={() => setSection('context')} />
      case 'basic': return <BasicSection {...input} locked={locked} onIdentityFocus={editor.setIdentityFocus} />
      case 'workspace': return <WorkspaceSection {...input} ready={readyVersion !== undefined} />
      case 'persona': return <PersonaSection {...input} sources={sources} />
      case 'model': return <ModelSection {...input} />
      case 'tools': return <ToolSection {...input} activeTools={active?.tools ?? []} onOpenSkills={() => setSection('skills')} onOpenDelegation={() => setSection('delegation')} derivedTools={derived} />
      case 'skills': return <SkillSection {...input} scope={scope} onScope={setScope} onRescan={refreshCatalog} rescanning={catalogBusy} />
      case 'context': return <ContextSection {...input} sources={sources} />
      case 'delegation': return <DelegationSection {...input} rows={rows} />
    }
  }
  const summaryView = <Summary definition={definition} catalog={catalog} rows={rows} tools={projectedTools} diagnostics={diagnostics} onLocate={onLocate} error={editor.previewError} retry={editor.retryPreview} />
  const confirmClose = () => {
    if (!busy) editor.dirty ? setLeave(true) : onBack()
  }
  useEffect(() => { if (leave && !editor.dirty) onBack() }, [leave, editor.dirty, onBack])
  const issueCount = diagnostics.filter((item) => item.severity !== 'info').length
  const menuLabel = (key: AgentSection, label: string): string => {
    const count = blocking.filter((item) => groupOf(item.path) === key).length
    return count === 0 ? label : `${label}（${count} 项错误）`
  }

  return (
    <div className="cdx-agent-flow" data-testid="agents-editor">
      <Breadcrumb items={[{ label: 'Preset', onClick: confirmClose }, { label: agentName, current: true }]} />
      <header className="cdx-agent-head">
        <div className="cdx-agent-lead">
          <h1>{agentName}</h1>
          <div className="cdx-agent-row">
            {definition.id && <code className="cdx-agent-code">{definition.id}</code>}
            <span role="status"><Badge tone={editor.dirty ? 'warn' : 'ok'}>{busy ? '正在保存…' : editor.dirty ? '未保存' : '已保存'}</Badge></span>
          </div>
        </div>
        <div className="cdx-agent-actions">
          {!editor.dirty && readyVersion !== undefined && <>
            {definition.usage.includes('primary') && <Button size="sm" onClick={() => onLaunch(definition.id, readyVersion)}>新建会话</Button>}
            {definition.usage.includes('child') && <Button size="sm" onClick={() => onTrial(definition.id, readyVersion)}>选父会话试跑</Button>}
          </>}
          {editor.revision > 0 && <Button size="sm" onClick={() => onInspect(definition.id)}>运行检查</Button>}
          <Button size="sm" disabled={busy} onClick={confirmClose}>返回列表</Button>
        </div>
      </header>
      {catalogError && <ReadError title="预览能力目录未读取" message={catalogError} retry={refreshCatalog} />}
      {editor.conflict ? <StatusAlert tone="warn" action={<Button onClick={() => setConflictOpen(true)}>比较差异</Button>}>服务器配置有更新，已暂停保存。</StatusAlert>
        : status && <ReadError title="配置保存失败" message={status} retry={editor.retry} />}
      <div className="cdx-agent-flow">
        <div className="cdx-agent-grid">
          <nav className="cdx-agent-nav" aria-label="配置分组">
            {visibleSections.map((entry) => {
              const count = blocking.filter((item) => groupOf(item.path) === entry.key).length
              return <Button key={entry.key} className="cdx-agent-nav-item" size="sm" variant={activeSection === entry.key ? 'neutral' : 'ghost'} aria-current={activeSection === entry.key ? 'page' : undefined} aria-label={menuLabel(entry.key, entry.label)} onClick={() => setSection(entry.key)}>
                {entry.label}{count > 0 && <Badge className="cdx-agent-nav-mark" tone="danger">{count}</Badge>}
              </Button>
            })}
          </nav>
          <section className="cdx-agent-section" id={`cdx-agent-section-${activeSection}`} tabIndex={-1} onCompositionStart={() => editor.setComposing(true)} onCompositionEnd={() => editor.setComposing(false)}>
            <div className="cdx-agent-nav-select">
              <Field label="配置分组">
                <Select value={activeSection} options={visibleSections.map((entry) => ({ value: entry.key, label: menuLabel(entry.key, entry.label) }))} onChange={(event) => setSection(event.currentTarget.value as AgentSection)} />
              </Field>
            </div>
            <div className="cdx-agent-section-title"><h2>{currentSection.label}</h2><p className="cdx-agent-muted">{currentSection.description}</p></div>
            {sectionView()}
            {diagnostics.some((item) => groupOf(item.path) === activeSection && item.severity !== 'info') &&
              <TechnicalDetails title="本组字段诊断"><Diagnostics items={diagnostics.filter((item) => groupOf(item.path) === activeSection && item.severity !== 'info')} locate={onLocate} /></TechnicalDetails>}
          </section>
          <aside className="cdx-agent-summary-aside" aria-label="配置摘要">
            <Card title="配置摘要">{summaryView}</Card>
          </aside>
        </div>
        <footer className="cdx-agent-operate">
          <Button className="cdx-agent-summary-trigger" size="sm" onClick={() => setSummary(true)}>配置摘要{issueCount > 0 && ` · ${issueCount} 项`}</Button>
          <span className="cdx-agent-muted">有效修改自动保存并生效。已开始的会话保持原配置。</span>
        </footer>
      </div>
      <Drawer open={summary} onClose={() => setSummary(false)} title="配置摘要">{summaryView}</Drawer>
      <Dialog open={leave} onClose={() => setLeave(false)} title="离开编辑器？" description="尚未保存的修改将丢失。" busy={busy} bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button modalAutofocus disabled={busy} onClick={() => setLeave(false)}>继续编辑</Button>
        <Button variant="danger" disabled={busy} onClick={onBack}>放弃未保存修改</Button>
      </>} />
      <Dialog open={conflictOpen && editor.conflict !== null} onClose={() => setConflictOpen(false)} title="服务器配置有更新" description="保留了本地修改。请比较差异，或把当前内容复制为新配置。" size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button modalAutofocus onClick={() => setConflictOpen(false)}>继续查看本地</Button>
        <Button onClick={() => setCopyPending(true)}>新建副本</Button>
        <Button variant="primary" onClick={() => {
          if (editor.conflict) editor.accept(editor.conflict)
          setConflictOpen(false)
        }}>载入服务器配置</Button>
      </>}>
        {editor.conflict && <div className="cdx-agent-flow">
          <DifferenceList items={difference(editor.conflict.definition, definition)} previous={`服务器修订 ${editor.conflict.revision}`} value="本地配置" />
          <CopyText label="复制本地配置" value={JSON.stringify(definition, null, 2)} />
        </div>}
      </Dialog>
      <Dialog open={copyPending} onClose={() => setCopyPending(false)} title="将本地修改转入新配置" description="新配置会使用新 ID。已有服务器配置继续保留。" footer={<>
        <Button modalAutofocus onClick={() => setCopyPending(false)}>返回比较</Button>
        <Button variant="primary" onClick={() => onCopy(definition)}>打开新配置</Button>
      </>} />
    </div>
  )
}
