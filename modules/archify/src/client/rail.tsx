import { useEffect, useRef, useState } from 'react'
import { Badge, Button, EmptyState, Select, Spinner } from '@dsh-harness/ui-react'
import { ROUTES, type WorkspaceAtlas } from '../shared/protocol.js'
import { api } from './api.js'
import type { Translate } from './i18n.js'
import { ArtifactFrame } from './page.js'
import { Reading } from './reading.js'

export interface RailProps {
  sessionId: string
  useTabInfo: () => { sidebar: { fullscreen: boolean }; tab: {visible: boolean} }
  openStudio: () => void
}

const css = `
.dap-rail { display:flex; flex-direction:column; height:100%; min-height:0; min-width:0; color:var(--text); background:var(--bg); font-size:var(--fs-sm); overflow-wrap:anywhere; }
.dap-rail-head,.dap-rail-foot { padding:var(--sp-3); display:grid; gap:var(--sp-2); }
.dap-rail-line { display:flex; align-items:center; gap:var(--sp-2); flex-wrap:wrap; }
.dap-rail-line strong { flex:1; min-width:0; }
.dap-rail-meta { color:var(--text-2); font-size:var(--fs-xs); }
.dap-rail-head { grid-template-columns:minmax(0,1fr); border-bottom:1px solid var(--border); }
.dap-rail-head select { width:100%; min-width:0; max-width:100%; }
.dap-rail-body { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; container-type:inline-size; }
.dap-rail-body .dap-iframe { height:clamp(18rem, 45vh, 32rem); }
@container (min-width: 44rem) {
  .dap-rail-wide .dap-iframe { height:100%; }
}
.dap-rail-foot { border-top:1px solid var(--border); padding-block:var(--sp-2); }
`

export function Rail({ sessionId, useTabInfo, openStudio, t }: RailProps & { t: Translate }) {
  const { sidebar, tab } = useTabInfo()
  return <section className="dap-rail dsh-ds">
    <style>{css}</style>
    <Workspace key={sessionId} sessionId={sessionId} t={t} wide={sidebar.fullscreen} visible={tab.visible} />
    <footer className="dap-rail-foot"><Button variant="ghost" size="sm" onClick={openStudio}>{t('rail.open')} ↗</Button></footer>
  </section>
}

function Workspace({sessionId, t, wide, visible}: {sessionId:string; t:Translate; wide:boolean; visible:boolean}) {
  const [projects, setProjects] = useState<WorkspaceAtlas[]>()
  const [failure, setFailure] = useState(false)
  const [revision, refresh] = useState(0)
  const [projectId, choose] = useState('')
  const [selected, pick] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const {signal} = controller
    setFailure(false)
    void api<{projects:WorkspaceAtlas[]}>(ROUTES.workspace(sessionId), {signal, cache:'no-store'}).then(value => {
      if (!signal.aborted) setProjects(value.projects)
    }).catch(() => { if (!signal.aborted) setFailure(true) })
    return () => controller.abort()
  }, [sessionId, revision, visible])
  const project = projects?.length === 1 ? projects[0] : projects?.find(p => p.id === projectId)
  const diagrams = project?.diagrams ?? []
  const diagram = diagrams.find(d => d.id === selected) ?? diagrams[0]
  const tree = diagram?.tree
  const time = Date.parse(diagram?.generatedAt ?? '')
  return <>
    <header className="dap-rail-head">
      <div className="dap-rail-line">
        <strong title={project?.repoPath}>{project?.name ?? t('panel.title')}</strong>
        <Button variant="ghost" size="sm" onClick={() => {setProjects(undefined); refresh(n => n + 1)}}>{t('rail.reload')}</Button>
      </div>
      {projects && projects.length > 1 && <Select aria-label={t('rail.choose')} placeholder={t('rail.choose')}
        value={project?.id ?? ''} onChange={e => {choose(e.target.value); pick('')}}
        options={projects.map(p => ({value:p.id,label:`${p.name} · ${p.repoPath}`}))} />}
      {diagram && <>
        <Select aria-label={t('rail.diagram')} value={diagram.id} onChange={e => pick(e.target.value)}
          options={diagrams.map(d => ({value:d.id, label:d.title}))} />
        <div className="dap-rail-line dap-rail-meta">
          {diagram.branch && <Badge tone="accent">{diagram.branch}</Badge>}
          {Number.isFinite(time) ? `${t('rail.generated')} ${new Date(time).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'})}` : t('rail.unknown')}
          {!tree ? <Badge>{t('rail.unverified')}</Badge> : tree.staged + tree.unstaged + tree.untracked > 0 && <Badge tone="warn">{t('rail.dirty')}</Badge>}
        </div>
      </>}
    </header>
    <div key={`${project?.id}:${diagram?.id}:${diagram?.generatedAt}`} className={`dap-rail-body${wide ? ' dap-rail-wide' : ''}`}>
      {failure ? <EmptyState title={t('rail.failure')} /> : !projects ? <Spinner size="sm" label="" /> :
        !project ? <EmptyState title={t(projects.length ? 'rail.choose' : 'rail.none')} /> :
        !diagram?.htmlPath ? <EmptyState title={t('rail.empty')} /> : <>
          <ArtifactFrame title={diagram.title} htmlPath={diagram.htmlPath} externalRef={frame} />
          <Reading project={project} diagram={diagram} frame={frame} />
        </>}
    </div>
  </>
}
