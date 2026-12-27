import { Badge, Breadcrumb, Button, Card, Dialog, Drawer, Field, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useRef, useState } from 'react'
import type { AgentCatalog, AgentDefinition, AgentDiagnostic, AgentListItem } from '../../shared/agents/types.ts'
import { CopyText, Diagnostics, DifferenceList, EvidenceList, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { BasicSection, ContextSection, ModelSection, PersonaSection } from './IdentitySections.tsx'
import { ToolSection } from './ToolSection.tsx'
import { SkillSection } from './SkillSection.tsx'
import { DelegationSection } from './DelegationSection.tsx'
import { activeOf, difference, focusField, groupOf, modelLabel, refValue, SECTIONS, SKILL_LABELS, usageLabel } from './model.ts'
import type { AgentSection } from './model.ts'
import { useAgentEditor } from './useAgentEditor.ts'
import type { DraftSeed } from './useAgentEditor.ts'

interface EditorProps {
  seed: DraftSeed
  catalog: AgentCatalog | null
  rows: readonly AgentListItem[]
  catalogBusy: boolean
  catalogError: string | null
  scope: string
  setScope: (value: string) => void
  refreshCatalog: () => void
  onUpdate: () => void
  onSnapshot: (seed: DraftSeed, dirty: boolean) => void
  onBack: () => void
  onCopy: (definition: AgentDefinition) => void
  onVersions: (id: string) => void
  onInspect: (id: string) => void
  onLaunch: (id: string, version: number) => void
  onTrial: (id: string, version: number) => void
}

function Summary({ definition, tools, diagnostics, onLocate, error, retry }: {
  definition: AgentDefinition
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
        <div><dt>工具</dt><dd>{tools.length} 项{tools.length ? ` · ${tools.join('、')}` : ''}</dd></div>
        <div><dt>技能</dt><dd>{SKILL_LABELS[definition.skills.mode]}{definition.skills.mode === 'pick' ? ` · ${definition.skills.keep.length} 项` : ''}</dd></div>
        <div><dt>委派</dt><dd>{definition.delegation.mode === 'spawn' ? `${definition.delegation.children.length} 个子引用` : '关闭'}</dd></div>
      </dl>
      {first && <StatusAlert tone={first.severity === 'error' ? 'danger' : 'warn'} title={`${actionable.length} 项待核对`} action={groupOf(first.path) ? <Button size="sm" variant="ghost" onClick={() => onLocate(first.path)}>定位</Button> : undefined}>{first.message}</StatusAlert>}
      {error && <ReadError title="暂未取得宿主预览" message={error} retry={retry} />}
    </div>
  )
}

export function AgentEditor(props: EditorProps) {
  const { seed, catalog, rows, scope, catalogBusy, catalogError, setScope, refreshCatalog, onUpdate, onSnapshot, onBack, onCopy, onVersions, onInspect, onLaunch, onTrial } = props
  const editor = useAgentEditor(seed, scope, onUpdate)
  const [section, setSection] = useState<AgentSection>(seed.section ?? 'basic')
  const [summary, setSummary] = useState(false)
  const [diffOpen, setDiffOpen] = useState(seed.detail?.source === 'agent')
  const [leave, setLeave] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [copyPending, setCopyPending] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const previousReview = useRef(false)
  const { definition, diagnostics, detail, preview, status, busy, review } = editor
  const active = detail ? activeOf(detail) : undefined
  const sources = preview?.sources ?? []
  const locked = editor.locked
  const agentName = definition.name.trim() || '新建 Agent'
  const oldDefinition = active
  const currentSection = SECTIONS.find((item) => item.key === section)!
  const derived = ['skill', 'subagent'].filter((tool) => tool === 'skill' ? definition.skills.mode !== 'off' : definition.delegation.mode === 'spawn')
  const projectedTools = preview?.derivedTools ?? [...new Set([...definition.tools, ...derived])]
  const activeVersion = editor.activation?.version ?? detail?.activeVersion
  const blocking = diagnostics.filter((item) => item.severity === 'error')
  const onLocate = (path: string): void => {
    const target = groupOf(path)
    if (!target) return
    setSection(target)
    setDiffOpen(false)
    setSummary(false)
    if (review) editor.closeReview()
    focusField(path)
  }
  useEffect(() => {
    if (review && !previousReview.current) titleRef.current?.focus()
    previousReview.current = review !== null
  }, [review])
  useEffect(() => {
    if (editor.conflict) setConflictOpen(true)
  }, [editor.conflict])
  useEffect(() => {
    onSnapshot({ definition, detail, revision: editor.revision, baseline: editor.saved, diagnostics: editor.saveDiagnostics, section, ...(seed.source ? { source: seed.source } : {}) }, editor.dirty)
  }, [definition, detail, editor.revision, editor.saved, editor.saveDiagnostics, editor.dirty, section, seed.source, onSnapshot])

  const input = { definition, change: editor.change, diagnostics, catalog }
  const sectionView = () => {
    switch (section) {
      case 'basic': return <BasicSection {...input} locked={locked} />
      case 'persona': return <PersonaSection {...input} sources={sources} />
      case 'model': return <ModelSection {...input} />
      case 'tools': return <ToolSection {...input} activeTools={active?.tools ?? []} onOpenSkills={() => setSection('skills')} onOpenDelegation={() => setSection('delegation')} derivedTools={derived} />
      case 'skills': return <SkillSection {...input} scope={scope} onScope={setScope} onRescan={refreshCatalog} rescanning={catalogBusy} />
      case 'context': return <ContextSection {...input} sources={sources} />
      case 'delegation': return <DelegationSection {...input} rows={rows} />
    }
  }
  const summaryView = <Summary definition={definition} tools={projectedTools} diagnostics={diagnostics} onLocate={onLocate} error={editor.previewError} retry={editor.retryPreview} />
  const confirmClose = () => editor.dirty ? setLeave(true) : onBack()
  const currentStatus = status && !review && <ReadError title={status.operation === 'review' ? '无法完成启用预览' : '草稿保存失败'} message={status.message} retry={status.operation === 'review' ? () => void editor.save('review') : () => void editor.save()} />
  const activateBlocked = catalog?.capabilities.registration !== true || review?.preview.diagnostics.some((item) => item.severity === 'error') === true
  const reviewDiff = review?.preview.diff ?? []
  const changed = activeVersion !== null && activeVersion !== undefined && !detail?.archived
  const issueCount = diagnostics.filter((item) => item.severity !== 'info').length
  const menuLabel = (key: AgentSection, label: string): string => {
    const count = blocking.filter((item) => groupOf(item.path) === key).length
    return count === 0 ? label : `${label}（${count} 项错误）`
  }

  return (
    <div className="cdx-agent-flow" data-testid="agents-editor">
      <Breadcrumb items={[{ label: 'Agent', onClick: confirmClose }, { label: agentName, current: true }]} />
      <header className="cdx-agent-head">
        <div className="cdx-agent-lead">
          <h1>{agentName}</h1>
          <div className="cdx-agent-row">
            {definition.id && <code className="cdx-agent-code">{definition.id}</code>}
            <Badge tone={changed ? 'ok' : 'neutral'}>{changed ? `已启用 v${activeVersion}` : '草稿'}</Badge>
            {editor.dirty ? <Badge tone="warn">有未保存修改</Badge> : locked && <Badge>已保存 · 修订 {editor.revision}</Badge>}
          </div>
        </div>
        <div className="cdx-agent-actions">
          {locked && <Button size="sm" onClick={() => onVersions(definition.id)}>查看版本</Button>}
          {locked && <Button size="sm" onClick={() => onInspect(definition.id)}>运行检查</Button>}
          <Button size="sm" onClick={confirmClose}>返回列表</Button>
        </div>
      </header>
      {catalogError && <ReadError title="预览能力目录未读取" message={catalogError} retry={refreshCatalog} />}
      {currentStatus}
      {editor.notice && <StatusAlert tone="ok" title={editor.notice} action={editor.activation ? <div className="cdx-agent-actions">
        {definition.usage.includes('primary') && <Button size="sm" onClick={() => onLaunch(definition.id, editor.activation!.version)}>新建会话</Button>}
        {definition.usage.includes('child') && <Button size="sm" onClick={() => onTrial(definition.id, editor.activation!.version)}>选父会话试跑</Button>}
      </div> : undefined} />}
      <div className="cdx-agent-flow" hidden={review !== null}>
        <div className="cdx-agent-grid">
          <nav className="cdx-agent-nav" aria-label="配置分组">
            {SECTIONS.map((entry) => {
              const count = blocking.filter((item) => groupOf(item.path) === entry.key).length
              return <Button key={entry.key} className="cdx-agent-nav-item" size="sm" variant={section === entry.key ? 'neutral' : 'ghost'} aria-current={section === entry.key ? 'page' : undefined} aria-label={menuLabel(entry.key, entry.label)} onClick={() => setSection(entry.key)}>
                {entry.label}{count > 0 && <Badge className="cdx-agent-nav-mark" tone="danger">{count}</Badge>}
              </Button>
            })}
          </nav>
          <section className="cdx-agent-section" id={`cdx-agent-section-${section}`} tabIndex={-1} onCompositionStart={() => editor.setComposing(true)} onCompositionEnd={() => editor.setComposing(false)}>
            <div className="cdx-agent-nav-select">
              <Field label="配置分组">
                <Select value={section} options={SECTIONS.map((entry) => ({ value: entry.key, label: menuLabel(entry.key, entry.label) }))} onChange={(event) => setSection(event.currentTarget.value as AgentSection)} />
              </Field>
            </div>
            <div className="cdx-agent-section-title"><h2>{currentSection.label}</h2><p className="cdx-agent-muted">{currentSection.description}</p></div>
            {sectionView()}
            {diagnostics.some((item) => groupOf(item.path) === section && item.severity !== 'info') &&
              <TechnicalDetails title="本组字段诊断"><Diagnostics items={diagnostics.filter((item) => groupOf(item.path) === section && item.severity !== 'info')} locate={onLocate} /></TechnicalDetails>}
          </section>
          <aside className="cdx-agent-summary-aside" aria-label="草稿预计">
            <Card title="草稿预计">{summaryView}</Card>
          </aside>
        </div>
        <footer className="cdx-agent-operate">
          <Button variant="ghost" size="sm" onClick={() => {
            const paths = section === 'basic' ? (['name', 'description', 'usage'] as const) : [section] as const
            const patch: Partial<AgentDefinition> = {}
            for (const path of paths) Object.assign(patch, { [path]: editor.saved[path] })
            editor.change(patch)
          }} disabled={busy !== null}>恢复本组</Button>
          <Button variant="ghost" size="sm" onClick={() => setDiffOpen(true)}>查看全部差异</Button>
          <Button className="cdx-agent-summary-trigger" size="sm" onClick={() => setSummary(true)}>草稿预计{issueCount > 0 && ` · ${issueCount} 项`}</Button>
          <div className="cdx-agent-actions cdx-agent-push">
            <Button loading={busy === 'save'} disabled={busy !== null} onClick={() => void editor.save()}>保存草稿</Button>
            <Button variant="primary" loading={busy === 'review'} disabled={busy !== null} onClick={() => void editor.save('review')}>预览并启用</Button>
          </div>
        </footer>
      </div>
      {review && <section className="cdx-agent-flow" data-testid="agents-review" aria-label="启用审查">
        <header className="cdx-agent-head">
          <div className="cdx-agent-lead"><h2 ref={titleRef} tabIndex={-1}>启用 v{review.version} 前的审查</h2><p className="cdx-agent-muted">确认新版本的入口与能力。旧会话继续使用创建时的版本。</p></div>
          <Button onClick={editor.closeReview} disabled={busy !== null}>返回编辑</Button>
        </header>
        <Card className="cdx-agent-stack">
          <div className="cdx-agent-row"><Badge tone="accent">{usageLabel(review.definition.usage)}</Badge><Badge>{modelLabel(review.definition.model)}</Badge><Badge>{SKILL_LABELS[review.definition.skills.mode]}</Badge></div>
          <dl className="cdx-agent-detail-pair">
            <div><dt>预计工具</dt><dd>{review.preview.derivedTools.join('、') || '无'}</dd></div>
            <div><dt>子版本引用</dt><dd>{review.preview.dependencies.map(refValue).join('、') || '无'}</dd></div>
          </dl>
        </Card>
        <Diagnostics items={review.preview.diagnostics} locate={onLocate} />
        {catalog?.capabilities.registration !== true && <StatusAlert tone="warn">宿主注册服务尚不可用。草稿已保存。</StatusAlert>}
        {status?.operation === 'activation' && <StatusAlert title={status.unknown ? '启用结果未知' : '启用失败'} tone="danger" action={status.unknown ? <Button size="sm" onClick={() => onVersions(review.definition.id)}>查看版本记录</Button> : <Button size="sm" onClick={() => void editor.save('review')}>重新预览</Button>}>{status.message}</StatusAlert>}
        <h3>配置差异</h3>
        <DifferenceList items={reviewDiff} onLocate={onLocate} />
        <TechnicalDetails title="展开来源与证据"><EvidenceList items={review.preview.sources} /></TechnicalDetails>
        <footer className="cdx-agent-operate">
          <Button onClick={editor.closeReview} disabled={busy !== null}>返回编辑</Button>
          {!activateBlocked && <Button className="cdx-agent-push" variant="primary" loading={busy === 'activation'} disabled={busy !== null || status?.unknown === true || status?.operation === 'activation'} onClick={() => void editor.activate()}>启用 v{review.version}</Button>}
        </footer>
      </section>}
      <Drawer open={summary} onClose={() => setSummary(false)} title="草稿预计">{summaryView}</Drawer>
      <Dialog open={diffOpen} onClose={() => setDiffOpen(false)} title={seed.detail?.source === 'agent' ? 'Agent 创建的草稿差异' : '全部配置差异'} size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<Button modalAutofocus onClick={() => setDiffOpen(false)}>返回编辑</Button>}>
        <DifferenceList items={difference(oldDefinition, definition)} onLocate={onLocate} />
      </Dialog>
      <Dialog open={leave} onClose={() => setLeave(false)} title="保存草稿后离开？" description="当前修改还有未保存的内容。" busy={busy === 'save'} bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button modalAutofocus disabled={busy !== null} onClick={() => setLeave(false)}>继续编辑</Button>
        <Button variant="danger" disabled={busy !== null} onClick={onBack}>放弃修改</Button>
        <Button variant="primary" loading={busy === 'save'} onClick={() => void editor.save('leave').then((saved) => { if (saved) onBack() })}>保存后离开</Button>
      </>}>
        {status && <StatusAlert tone="danger">{status.message}</StatusAlert>}
      </Dialog>
      <Dialog open={conflictOpen && editor.conflict !== null} onClose={() => setConflictOpen(false)} title="服务器草稿有更新" description="保留了本地修改。请比较差异，或把当前内容复制为新草稿。" size="xl" bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button modalAutofocus onClick={() => setConflictOpen(false)}>继续查看本地</Button>
        <Button onClick={() => setCopyPending(true)}>新建副本</Button>
        <Button variant="primary" onClick={() => {
          if (editor.conflict) editor.accept(editor.conflict)
          setConflictOpen(false)
        }}>载入服务器草稿</Button>
      </>}>
        {editor.conflict && <div className="cdx-agent-flow">
          <DifferenceList items={difference(editor.conflict.draft, definition)} previous={`服务器修订 ${editor.conflict.revision}`} value="本地草稿" />
          <CopyText label="复制本地草稿" value={JSON.stringify(definition, null, 2)} />
        </div>}
      </Dialog>
      <Dialog open={copyPending} onClose={() => setCopyPending(false)} title="将本地修改转入新草稿" description="新草稿会使用新 ID。已有服务器草稿继续保留。" footer={<>
        <Button modalAutofocus onClick={() => setCopyPending(false)}>返回比较</Button>
        <Button variant="primary" onClick={() => onCopy(definition)}>打开新草稿</Button>
      </>} />
    </div>
  )
}
