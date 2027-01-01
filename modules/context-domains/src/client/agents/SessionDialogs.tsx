import { Badge, Button, Dialog, EmptyState, Field, Input, Radio, Select, StatusAlert, Textarea } from '@dsh-harness/ui-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { AgentChildTrialParent, AgentDetail, AgentLaunchResult, AgentRef, AgentSessionSummary, AgentTrialResult, AgentVersion } from '../../shared/agents/types.ts'
import { CopyText, Diagnostics, LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { agentRequest, detailEndpoint, errorCode, errorMessage, errorStatus, openSession, requestId, workspaceOptions } from './api.ts'
import { modelLabel, refValue } from './model.ts'

interface SessionDialogProps {
  version: AgentVersion
  onClose: () => void
  onInspect: (id: string) => void
}

function SessionId({ value }: { value: string }) {
  return <div className="cdx-agent-stack"><code className="cdx-agent-code">{value}</code><CopyText label="复制会话 ID" value={value} /></div>
}

export function LaunchDialog({ version, onClose, onInspect, profile, onProfile }: SessionDialogProps & { profile: string | undefined; onProfile: () => void }) {
  const definition = version.definition
  const boundWorkspaces = definition.workspaceIds ?? []
  const [mode, setMode] = useState<'cwd' | 'workspaceId'>(boundWorkspaces.length > 0 ? 'workspaceId' : 'cwd')
  const [directory, setDirectory] = useState('')
  const [workspace, setWorkspace] = useState(boundWorkspaces[0] ?? '')
  const [options, setOptions] = useState(workspaceOptions)
  const [launch, setLaunch] = useState<AgentLaunchResult | null>(null)
  const [failure, setFailure] = useState<{ message: string; unknown: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [cannotOpen, setCannotOpen] = useState(false)
  const lock = useRef(false)
  const group = useId()
  const allWorkspaceOptions = [
    ...options,
    ...boundWorkspaces.filter((id) => !options.some((item) => item.workspaceId === id))
      .map((workspaceId) => ({ workspaceId, title: workspaceId })),
  ]
  const tools = [...definition.tools]
  if (definition.skills.mode !== 'off') tools.push('skill')
  if (definition.delegation.mode !== 'off') tools.push('subagent')
  const target = mode === 'cwd' ? directory.trim() : workspace
  const run = async (): Promise<void> => {
    if (lock.current || !target || launch || failure?.unknown) return
    lock.current = true
    setFailure(null)
    setBusy(true)
    try {
      const outcome = await agentRequest<AgentLaunchResult>('launch', { id: definition.id, version: version.version, requestId: requestId(), [mode]: target })
      setLaunch(outcome)
      if (outcome.status === 'ready') setCannotOpen(!openSession(outcome.sessionId))
    } catch (cause) {
      const code = errorCode(cause)
      setFailure({ message: errorMessage(cause), unknown: errorStatus(cause) === undefined || ['launch-unknown', 'result-unknown', 'operation-in-progress'].includes(code ?? '') })
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog open title="新建会话" description={`${definition.name}`} busy={busy} size="lg" onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button variant="ghost" onClick={onClose} disabled={busy}>{launch || failure?.unknown ? '关闭' : '取消'}</Button>
      {!launch && !failure?.unknown && <Button variant="primary" loading={busy} disabled={!target} onClick={() => void run()}>创建空会话</Button>}
      {launch && <Button onClick={() => onInspect(launch.sessionId)}>运行检查</Button>}
      {launch?.status === 'ready' && <Button variant="primary" onClick={() => setCannotOpen(!openSession(launch.sessionId))}>打开会话</Button>}
    </>}>
      <div className="cdx-agent-flow" data-testid="agents-launch">
        <div className="cdx-agent-line">
          <span>当前 DSH Profile <strong>{profile ?? '暂不可读'}</strong></span>
          {!launch && !failure?.unknown && <Button size="sm" variant="ghost" disabled={busy} onClick={onProfile}>复制到其他 Profile</Button>}
        </div>
        {!launch && <dl className="cdx-agent-detail-pair">
          <div><dt>模型策略</dt><dd>{modelLabel(definition.model)}</dd></div>
          <div><dt>预计工具</dt><dd>{tools.join('、') || '无'}</dd></div>
        </dl>}
        {launch === null && !failure?.unknown && <>
          <fieldset className="cdx-agent-group">
            <legend>工作环境</legend>
            <Radio name={group} value="cwd" label="指定工作目录" checked={mode === 'cwd'} onChange={() => setMode('cwd')} />
            <Radio name={group} value="workspaceId" label="选择现有工作区" checked={mode === 'workspaceId'} onChange={() => { setOptions(workspaceOptions()); setMode('workspaceId') }} />
          </fieldset>
          {mode === 'cwd' ? <Field label="工作目录" required hint="请输入由宿主验证的绝对路径。">
            <Input modalAutofocus value={directory} onChange={(event) => setDirectory(event.currentTarget.value)} placeholder="/path/to/project" spellCheck={false} />
          </Field> : allWorkspaceOptions.length > 0 ? <Field label="工作区" required hint={boundWorkspaces.length > 0 ? '已预选第一个绑定的现有工作区，也可切换其它工作区。' : undefined}>
            <Select value={workspace} placeholder="选择工作区" options={allWorkspaceOptions.map((item) => ({ value: item.workspaceId, label: `${item.title || item.workspaceId}${boundWorkspaces.includes(item.workspaceId) ? '（已绑定）' : ''}` }))} onChange={(event) => setWorkspace(event.currentTarget.value)} />
          </Field> : <StatusAlert tone="info">宿主尚未提供可选工作区。你可以改为指定工作目录。</StatusAlert>}
          <StatusAlert tone="info">你将在选定目录中开启主会话，并在打开后发送首条消息。目录规则、审批和沙箱由宿主在运行时确定。</StatusAlert>
        </>}
        {failure && <StatusAlert tone="danger" title={failure.unknown ? '创建结果未知' : '会话未创建'} action={failure.unknown ? <Button size="sm" onClick={() => onInspect('')}>检查已有会话</Button> : undefined}>{failure.message}</StatusAlert>}
        {launch && <>
          <StatusAlert tone={launch.status === 'ready' ? 'ok' : 'warn'} title={launch.status === 'ready' ? '空会话已创建' : '会话已创建，绑定尚未验证'}>
            {launch.status === 'ready' ? '你可以在会话中发送首条消息。' : '请先运行检查，再决定是否发送首条消息。'}
          </StatusAlert>
          <SessionId value={launch.sessionId} />
          {cannotOpen && <StatusAlert tone="info">当前客户端无法直接打开会话。可复制 ID 后通过宿主会话列表定位。</StatusAlert>}
          <Diagnostics items={launch.diagnostics} />
        </>}
      </div>
    </Dialog>
  )
}

function checkingParent(session: AgentSessionSummary, child: AgentRef, detail?: AgentDetail): string | undefined {
  if (session.status !== 'live') return '父会话已离线。'
  if (!session.idle) return '父会话正在运行。'
  const version = detail?.current?.version === session.version ? detail.current : undefined
  if (version === undefined) return '父配置状态未读取。'
  if (version.status !== 'ready') return '父配置未通过注册检查。'
  if (!version.dependencies.some((ref) => refValue(ref) === refValue(child))) return '父配置未允许此子 Preset。'
  return undefined
}

export function TrialDialog({ version, onClose, onInspect, copyAvailable }: SessionDialogProps & { copyAvailable: boolean }) {
  const child = { id: version.definition.id, version: version.version }
  const dynamic = version.definition.childScope !== undefined
  const [dynamicParents, setDynamicParents] = useState<AgentChildTrialParent[]>([])
  const [sessions, setSessions] = useState<AgentSessionSummary[] | null>(null)
  const [parents, setParents] = useState<AgentDetail[]>([])
  const [reading, setReading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState('')
  const [prompt, setPrompt] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [trial, setTrial] = useState<AgentTrialResult | null>(null)
  const [cannotOpen, setCannotOpen] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setReading(true)
    setReadError('')
    const read = async () => {
      if (dynamic) {
        const query = new URLSearchParams({ child: child.id, version: String(child.version) })
        const list = await agentRequest<AgentChildTrialParent[]>(`sessions?${query}`, undefined, controller.signal)
        if (!controller.signal.aborted) setDynamicParents(list)
        return
      }
      const list = await agentRequest<AgentSessionSummary[]>('sessions', undefined, controller.signal)
      const mains = list.filter((item) => item.parentSessionId === null)
      const ids = [...new Set(mains.map((item) => item.id))]
      const values = await Promise.allSettled(ids.map((id) => agentRequest<AgentDetail>(detailEndpoint(id), undefined, controller.signal)))
      if (controller.signal.aborted) return
      setParents(values.flatMap((entry) => entry.status === 'fulfilled' ? [entry.value] : []))
      setSessions(mains)
      if (values.some((entry) => entry.status === 'rejected')) setReadError('部分父配置暂未读取。')
    }
    void read().catch((cause: unknown) => {
      if (!controller.signal.aborted) setReadError(errorMessage(cause))
    }).finally(() => {
      if (!controller.signal.aborted) setReading(false)
    })
    return () => controller.abort()
  }, [attempt, dynamic, child.id, child.version])

  const candidates = (sessions ?? []).map((session) => {
    const parent = parents.find((item) => item.id === session.id)
    return { session, parent, reason: checkingParent(session, child, parent) }
  })
  const available = dynamic ? dynamicParents : candidates.filter((item) => !item.reason).map(({ session, parent }) => ({
    sessionId: session.sessionId, presetId: session.presetId,
    label: `${parent?.name || session.id}`, parent: { id: session.id, version: session.version },
  }))
  const parent = available.find((item) => item.sessionId === selected)
  const confirmTrial = async (): Promise<void> => {
    if (lock.current || !parent || !prompt.trim()) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const value = await agentRequest<AgentTrialResult>('try-child', {
        parentSessionId: parent.sessionId,
        ...(!dynamic ? { parent: parent.parent } : {}),
        child, prompt, requestId: requestId(),
      })
      setTrial(value)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return (
    <Dialog open title="选父会话试跑" description={`${version.definition.name}`} busy={busy} size="lg" onClose={onClose} bodyClassName="cdx-agent-dialog-copy" footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{trial ? '关闭' : '取消'}</Button>
      {!confirm && !trial && copyAvailable && <Button variant="primary" disabled={!parent || !prompt.trim() || reading} onClick={() => setConfirm(true)}>核对试跑任务</Button>}
      {confirm && !trial && <Button disabled={busy} onClick={() => setConfirm(false)}>返回修改</Button>}
      {confirm && !trial && <Button variant="primary" loading={busy} disabled={!parent || reading} onClick={() => void confirmTrial()}>准备委派请求</Button>}
      {trial && parent?.parent && <Button onClick={() => onInspect(trial.parentSessionId)}>检查父会话</Button>}
      {trial && <Button variant="primary" onClick={() => setCannotOpen(!openSession(trial.parentSessionId))}>打开父会话</Button>}
    </>}>
      <div className="cdx-agent-flow" data-testid="agents-trial">
        {!copyAvailable && <StatusAlert tone="warn">宿主会话授权服务暂不可用。可在已允许此子 Preset的主会话中自行发出委派。</StatusAlert>}
        {error && <ReadError title="委派请求准备失败" message={error} retry={confirm && parent ? () => void confirmTrial() : undefined} />}
        {readError && <ReadError title="父会话读取失败" message={readError} retry={() => setAttempt((n) => n + 1)} />}
        {trial ? <>
          <StatusAlert tone="info" title="等待父会话委派">在下方复制委派请求，粘贴到选中的父会话并发送。子会话创建后会出现在运行检查。</StatusAlert>
          <pre className="cdx-agent-pre">{trial.message}</pre>
          <CopyText value={trial.message} label="复制委派请求" />
          {cannotOpen && <StatusAlert tone="info" title="无法直接打开宿主会话"><SessionId value={trial.parentSessionId} /></StatusAlert>}
        </> : confirm ? <>
          <StatusAlert tone="warn" title="请核对发送内容">在父会话发送后，委派可能消耗模型额度，使用工作目录并向父会话返回通知。若子工具可写，可能修改文件。</StatusAlert>
          <div><strong>任务原文</strong><pre className="cdx-agent-pre">{prompt}</pre></div>
          {parent && <p className="cdx-agent-muted">父会话 {parent.label} · {parent.sessionId.slice(-12)}</p>}
        </> : <>
          {reading && <LoadingAgents label="正在检查可用父会话…" />}
          {!reading && !readError && available.length === 0 && <EmptyState title="暂无合适的父会话" description={dynamic ? '打开一个符合可见范围、且宿主开放子 Preset 工具的主会话，待其空闲后刷新。此处匹配当前的子 Preset。' : '请在主会话 Preset 的委派名单中添加此子 Preset，再开启主会话。待主会话空闲后刷新。'} action={<Button onClick={() => setAttempt((n) => n + 1)}>刷新父会话</Button>} />}
          {candidates.length > 0 && <TechnicalDetails title="查看可用条件">
            <ul className="cdx-agent-entries">
              {candidates.map((item) => <li key={item.session.sessionId}>
                {item.parent?.name || item.session.id} · {item.session.sessionId.slice(-12)}　<Badge tone={item.reason ? 'warn' : 'ok'}>{item.reason ?? '可用'}</Badge>
              </li>)}
            </ul>
          </TechnicalDetails>}
          {available.length > 0 && <Field label="在线父会话" required hint="从允许这个子 Preset的空闲会话中选择。">
            <Select modalAutofocus value={selected} placeholder="请选择父会话" options={available.map((item) => ({ value: item.sessionId, label: `${item.label} · ${item.sessionId.slice(-12)}` }))} onChange={(event) => setSelected(event.currentTarget.value)} />
          </Field>}
          {available.length > 0 && <Field label="试跑任务" required>
            <Textarea rows={5} value={prompt} maxLength={4000} onChange={(event) => setPrompt(event.currentTarget.value)} placeholder="说明要委派的具体任务" />
          </Field>}
        </>}
      </div>
    </Dialog>
  )
}
