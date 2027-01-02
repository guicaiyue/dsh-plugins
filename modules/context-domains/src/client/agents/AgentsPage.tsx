import { StatusAlert } from '@dsh-harness/ui-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { newAgentDefinitionWithSessionDefaults } from '../../shared/agents/session-defaults.ts'
import { newAgentDefinition } from '../../shared/agents/types.ts'
import { withoutDelegation } from '../../shared/agents/delegation-tools.ts'
import type { AgentCatalog, AgentDefinition, AgentDetail, AgentDiagnostic, AgentListItem, AgentPresetSummary, AgentUsage, AgentVersion } from '../../shared/agents/types.ts'
import { Diagnostics, LoadingAgents, ReadError } from './AgentEvidence.tsx'
import { AgentEditor } from './AgentEditor.tsx'
import { AgentList, DEFAULT_FILTERS } from './AgentList.tsx'
import type { RowAction } from './AgentList.tsx'
import { AgentInspect } from './AgentInspect.tsx'
import { AgentImport } from './AgentImport.tsx'
import { DeletePresetDialog } from './DeletePresetDialog.tsx'
import { PresetProfileDialog } from './PresetProfileDialog.tsx'
import { PresetWorkspaceDialog } from './PresetWorkspaceDialog.tsx'
import { LaunchDialog, TrialDialog } from './SessionDialogs.tsx'
import { agentPageMemory, agentRequest, detailEndpoint, errorMessage } from './api.ts'
import { AGENT_CSS } from './styles.ts'
import type { EditorSeed } from './useAgentEditor.ts'

type Overlay =
  | { kind: 'profile'; detail: AgentDetail }
  | { kind: 'workspace'; detail: AgentDetail }
  | { kind: 'launch' | 'trial'; version: AgentVersion }
  | { kind: 'delete'; detail: AgentDetail }
  | { kind: 'inspect'; id?: string | undefined; sessionId?: string | undefined }
  | { kind: 'import' }

type DetailAction = Exclude<RowAction, 'inspect'>

function exampleAgent(): AgentDefinition {
  return {
    ...newAgentDefinition(), id: 'code-review', name: '代码评审', usage: ['child'], plugins: [], childScope: { mode: 'local', parents: [] },
    description: '检查给定变更，按严重度报告问题与依据。',
    persona: { prefix: '独立审阅变更，引用文件与行号。先列出可采取行动的问题，再说明检查范围和未验证项。', suffix: '' },
    tools: ['glob', 'grep', 'read'],
  }
}

export function AgentsPage() {
  const [rows, setRows] = useState<AgentListItem[]>([])
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null)
  const [filters, setFilters] = useState(() => agentPageMemory()?.filters ?? DEFAULT_FILTERS)
  const [listError, setListError] = useState<string | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [catalogBusy, setCatalogBusy] = useState(true)
  const [listAttempt, setListAttempt] = useState(0)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [selection, setSelection] = useState<{ key: number; seed: EditorSeed } | null>(() => {
    const editor = agentPageMemory()?.editor as EditorSeed | null | undefined
    return editor ? { key: 0, seed: editor } : null
  })
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const [scope, setScope] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingLabel, setPendingLabel] = useState('')
  const [failure, setFailure] = useState<{ error: string; retry?: () => void } | null>(null)
  const opener = useRef<AbortController | null>(null)
  const sequence = useRef(0)
  const page = useRef<HTMLDivElement>(null)
  const inspecting = overlay?.kind === 'inspect'

  useEffect(() => {
    if (page.current) page.current.scrollTop = 0
  }, [selection, inspecting, filters.tab])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void agentRequest<AgentListItem[]>('list', undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setRows(value)
        setListError(null)
        setLoaded(new Date().toISOString())
      },
      (cause: unknown) => { if (!controller.signal.aborted) setListError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [listAttempt])

  useEffect(() => {
    const controller = new AbortController()
    setCatalogBusy(true)
    void agentRequest<AgentCatalog>('catalog', scope ? { cwd: scope } : undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) { setCatalog(value); setCatalogError(null) } },
      (cause: unknown) => { if (!controller.signal.aborted) setCatalogError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setCatalogBusy(false) })
    return () => controller.abort()
  }, [catalogAttempt, scope])

  useEffect(() => () => opener.current?.abort(), [])

  useEffect(() => {
    const memory = agentPageMemory()
    if (memory) memory.filters = filters
  }, [filters])

  const persistSnapshot = useCallback((seed: EditorSeed): void => {
    const memory = agentPageMemory()
    if (memory) memory.editor = seed
  }, [])

  const refreshList = (): void => setListAttempt((n) => n + 1)
  const refreshCatalog = (): void => setCatalogAttempt((n) => n + 1)
  const refresh = (): void => { refreshList(); refreshCatalog() }
  const openEditor = (seed: EditorSeed): void => {
    setScope('')
    setSelection({ key: ++sequence.current, seed })
    setOverlay(null)
    setFailure(null)
  }
  const onNew = (choice: AgentUsage[] | 'example'): void => {
    if (choice !== 'example' && !catalog && catalogBusy) return
    opener.current?.abort()
    setPendingLabel('')
    openEditor({ definition: choice === 'example' ? exampleAgent() : {
      ...newAgentDefinitionWithSessionDefaults(catalog), usage: choice, plugins: [],
      ...(choice.includes('child') ? { childScope: { mode: 'local', parents: [] } }
        : { delegation: { mode: 'native', maxDepth: 1 } }),
    }, detail: null })
  }
  const onCopy = (definition: AgentDefinition): void => {
    const suffix = '-copy'
    const target = definition.id.slice(0, 48 - suffix.length).replace(/-+$/, '')
    const id = target ? `${target}${suffix}` : ''
    openEditor({ definition: { ...definition, id, name: definition.name ? `${definition.name.slice(0, 58)}（副本）` : '', ...withoutDelegation(definition.tools), ...(definition.usage.includes('child') ? { childScope: { mode: 'local', parents: [] } } : {}) }, detail: null })
  }
  const closeOverlay = (): void => { opener.current?.abort(); setPendingLabel(''); setOverlay(null) }
  const openInspect = (id?: string, sessionId?: string): void => {
    closeOverlay()
    setOverlay({ kind: 'inspect', id, sessionId })
  }
  const goList = (): void => {
    closeOverlay()
    setSelection(null)
    setScope('')
    setFailure(null)
    const memory = agentPageMemory()
    if (memory) memory.editor = null
  }
  const detailAction = (action: DetailAction, id: string, version?: number): void => {
    opener.current?.abort()
    const controller = new AbortController()
    opener.current = controller
    setFailure(null)
    setPendingLabel('正在读取 Preset 详情…')
    const run = async () => {
      try {
        const detail = await agentRequest<AgentDetail>(detailEndpoint(id), undefined, controller.signal)
        if (controller.signal.aborted) return
        if (action === 'edit') openEditor({ definition: detail.definition, detail, diagnostics: detail.diagnostics })
        else if (action === 'copy') onCopy(detail.definition)
        else if (action === 'profile') setOverlay({ kind: 'profile', detail })
        else if (action === 'workspace') setOverlay({ kind: 'workspace', detail })
        else if (action === 'launch' || action === 'trial') {
          const snapshot = detail.current
          if (!snapshot || snapshot.status !== 'ready') throw new Error('此 Preset 暂不能启动。')
          if (version !== undefined && snapshot.version !== version) throw new Error('配置已改变，请重新打开 Preset。')
          if (action === 'launch' && catalog?.capabilities.launch === false) throw new Error('宿主启动服务暂不可用。')
          setOverlay({ kind: action, version: snapshot })
        } else {
          setOverlay({ kind: 'delete', detail })
        }
      } catch (cause) {
        if (!controller.signal.aborted) setFailure({ error: errorMessage(cause), retry: () => detailAction(action, id, version) })
      } finally {
        if (!controller.signal.aborted) setPendingLabel('')
      }
    }
    void run()
  }
  const rowAction = (action: RowAction, row: AgentListItem): void => {
    if (action === 'inspect') openInspect(row.id)
    else detailAction(action, row.id)
  }
  const copyPreset = async (preset: AgentPresetSummary, id: string): Promise<void> => {
    const value = await agentRequest<{ definition: AgentDefinition; diagnostics: AgentDiagnostic[] }>('import', { id, presetId: preset.id })
    openEditor({ ...value, detail: null })
  }
  const change = overlay?.kind === 'delete' ? overlay : null
  const inspector = overlay?.kind === 'inspect' ? overlay : null

  return (
    <div ref={page} tabIndex={0} role="region" aria-label="Preset" className="dsh-ds cdx-agents" data-harness-page="context-domains:context-domains-agents" data-testid="agents-page">
      <style>{AGENT_CSS}</style>
      <main className="cdx-agent-content">
        {notice && <StatusAlert tone="ok">{notice}</StatusAlert>}
        {pendingLabel && <LoadingAgents label={pendingLabel} />}
        {failure && <ReadError title="Preset 操作未完成" message={failure.error} retry={failure.retry} />}
        <div className="cdx-agent-flow" hidden={inspector !== null}>
          {selection ? <>
            {selection.seed.diagnostics && selection.seed.detail === null && <Diagnostics items={selection.seed.diagnostics} />}
            <AgentEditor key={selection.key} seed={selection.seed} catalog={catalog} rows={rows} catalogBusy={catalogBusy} catalogError={catalogError}
              scope={scope} setScope={setScope} refreshCatalog={refreshCatalog} onUpdate={refresh} onSnapshot={persistSnapshot} onBack={goList} onCopy={onCopy}
              onInspect={(id) => openInspect(id)}
              onLaunch={(id, version) => detailAction('launch', id, version)} onTrial={(id, version) => detailAction('trial', id, version)} />
          </> : <AgentList rows={rows} catalog={catalog} filters={filters} onFilters={setFilters} listError={listError} catalogError={catalogError}
            loading={loading || catalogBusy} newDefaultsLoading={!catalog && catalogBusy} loaded={loaded} refresh={refresh} onNew={onNew} onPaste={() => setOverlay({ kind: 'import' })} onAction={rowAction} onImport={copyPreset} onInspect={() => openInspect()}
            onEditCustom={(id) => { setFilters({ ...DEFAULT_FILTERS, tab: 'mine' }); detailAction('edit', id) }} />}
        </div>
        {inspector && <AgentInspect key={`${inspector.id ?? ''}-${inspector.sessionId ?? ''}`} id={inspector.id} first={inspector.sessionId} rows={rows} onBack={closeOverlay} />}
      </main>
      {change && <DeletePresetDialog key={change.detail.revision} detail={change.detail} onClose={closeOverlay}
        onReload={() => detailAction(change.kind, change.detail.id)}
        onDone={() => {
          closeOverlay()
          refresh()
          setNotice('Preset 已删除。')
        }} />}
      {overlay?.kind === 'profile' && <PresetProfileDialog detail={overlay.detail} onClose={closeOverlay} />}
      {overlay?.kind === 'workspace' && <PresetWorkspaceDialog detail={overlay.detail} onClose={closeOverlay}
        onSaved={(changed) => {
          closeOverlay()
          if (changed) {
            refresh()
            setNotice('Preset 的工作区绑定与默认设置已保存。')
          }
        }} />}
      {overlay?.kind === 'launch' && <LaunchDialog version={overlay.version} profile={catalog?.capabilities.profile} onProfile={() => detailAction('profile', overlay.version.definition.id, overlay.version.version)} onClose={closeOverlay} onInspect={(sessionId) => openInspect(overlay.version.definition.id, sessionId || undefined)} />}
      {overlay?.kind === 'trial' && <TrialDialog version={overlay.version} onClose={closeOverlay} copyAvailable={catalog?.capabilities.trial === 'copy'} onInspect={(sessionId) => openInspect(undefined, sessionId)} />}
      {overlay?.kind === 'import' && <AgentImport onClose={closeOverlay} onImport={openEditor} />}
    </div>
  )
}

export default AgentsPage
