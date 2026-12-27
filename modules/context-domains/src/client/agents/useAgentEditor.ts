import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentActivateResult, AgentDefinition, AgentDetail, AgentDiagnostic, AgentPreview, AgentSaveResult, AgentSource } from '../../shared/agents/types.ts'
import { validateAgentDefinition } from '../../shared/agents/validation.ts'
import { agentRequest, detailEndpoint, errorCode, errorMessage, errorStatus, requestId } from './api.ts'
import { equivalent } from './model.ts'
import type { AgentSection } from './model.ts'

export interface DraftSeed {
  definition: AgentDefinition
  detail: AgentDetail | null
  diagnostics?: readonly AgentDiagnostic[]
  source?: AgentSource
  baseline?: AgentDefinition
  revision?: number
  section?: AgentSection
}

export interface AgentReview {
  preview: AgentPreview
  definition: AgentDefinition
  revision: number
  version: number
  requestId: string
}

type Operation = 'save' | 'review' | 'activation'
interface Status {
  operation: Operation
  message: string
  unknown?: boolean
}

const EMPTY_DIAGNOSTICS: readonly AgentDiagnostic[] = []

function unique(items: readonly AgentDiagnostic[]): AgentDiagnostic[] {
  return [...new Map(items.map((item) => [`${item.severity}:${item.path}:${item.code}`, item])).values()]
}

function conflictCheck(cause: unknown): boolean {
  return ['revision', 'revision-conflict', 'conflict'].includes(errorCode(cause) ?? '') || errorStatus(cause) === 409
}

export function useAgentEditor(seed: DraftSeed, cwd: string, onUpdate: () => void) {
  const [definition, setDefinition] = useState(seed.definition)
  const [saved, setSaved] = useState(seed.baseline ?? seed.detail?.draft ?? seed.definition)
  const [detail, setDetail] = useState(seed.detail)
  const [revision, setRevision] = useState(seed.revision ?? seed.detail?.revision ?? 0)
  const [status, setStatus] = useState<Status | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<Operation | null>(null)
  const busyRef = useRef<Operation | null>(null)
  const [visited, setVisited] = useState(false)
  const [composing, setComposing] = useState(false)
  const [probe, setProbe] = useState<{ definition: AgentDefinition; cwd: string; value: AgentPreview } | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [review, setReview] = useState<AgentReview | null>(null)
  const [conflict, setConflict] = useState<AgentDetail | null>(null)
  const [activation, setActivation] = useState<AgentActivateResult | null>(null)
  const [saveDiagnostics, setSaveDiagnostics] = useState(seed.diagnostics ?? EMPTY_DIAGNOSTICS)
  const latestDefinition = useRef(definition)
  latestDefinition.current = definition
  const dirty = !equivalent(definition, saved)
  const validated = useMemo(() => validateAgentDefinition(definition), [definition])
  const preview = probe?.definition === definition && probe.cwd === cwd ? probe.value : null
  const diagnostics = unique([
    ...(dirty ? [] : saveDiagnostics),
    ...(preview?.diagnostics ?? []),
    ...(visited || dirty ? validated.diagnostics : []),
  ])
  const change = (patch: Partial<AgentDefinition>): void => {
    if (busyRef.current || review) return
    setDefinition((current) => ({ ...current, ...patch }))
    setStatus(null)
    setNotice('')
    setActivation(null)
  }

  useEffect(() => {
    if (composing || validated.definition === null) {
      setPreviewError('')
      return
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      setPreviewError('')
      agentRequest<AgentPreview>('preview', { definition: validated.definition, ...(cwd ? { cwd } : {}) }, controller.signal).then(
        (value) => { if (!controller.signal.aborted) setProbe({ definition, cwd, value }) },
        (cause: unknown) => { if (!controller.signal.aborted) setPreviewError(errorMessage(cause)) },
      )
    }, 300)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [validated, definition, cwd, composing, attempt])

  useEffect(() => {
    if (!dirty) return
    const onUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  const accept = (server: AgentDetail): void => {
    setDetail(server)
    setSaved(server.draft)
    setDefinition(server.draft)
    setRevision(server.revision)
    setSaveDiagnostics(server.diagnostics)
    setConflict(null)
    setStatus(null)
    setReview(null)
    setNotice(`已读取服务器草稿 · 修订 ${server.revision}`)
  }

  const readLatest = async (id: string): Promise<AgentDetail | null> => {
    try {
      return await agentRequest<AgentDetail>(detailEndpoint(id))
    } catch {
      return null
    }
  }

  const begin = (operation: Operation): boolean => {
    if (busyRef.current !== null) return false
    busyRef.current = operation
    setBusy(operation)
    setStatus(null)
    return true
  }
  const end = (): void => {
    busyRef.current = null
    setBusy(null)
  }

  const save = async (nextStep: 'stay' | 'review' | 'leave' = 'stay'): Promise<boolean> => {
    setVisited(true)
    const input = validated.definition
    const operation = nextStep === 'review' ? 'review' : 'save'
    if (composing) return false
    if (input === null) {
      setStatus({ operation, message: '请先修正标出的字段。' })
      return false
    }
    if (!begin(operation)) return false
    try {
      let committed = input
      let currentRevision = revision
      let nextVersion = detail?.nextVersion ?? 1
      if (revision === 0 || dirty) {
        const result = await agentRequest<AgentSaveResult>('save', { definition: input, expectedRevision: revision, ...(revision === 0 && seed.source === 'agent' ? { source: 'agent' } : {}) })
        committed = result.draft
        currentRevision = result.revision
        setSaved(committed)
        setRevision(currentRevision)
        setSaveDiagnostics(result.diagnostics)
        if (latestDefinition.current === definition) setDefinition(committed)
        setConflict(null)
        setNotice(`已保存草稿 · 修订 ${currentRevision} · ${new Date().toLocaleTimeString()}`)
        onUpdate()
      }
      if (nextStep === 'review') {
        if (!equivalent(latestDefinition.current, definition) && !equivalent(latestDefinition.current, committed)) return false
        const value = await agentRequest<AgentPreview>('preview', { definition: committed, ...(cwd ? { cwd } : {}) })
        const latest = await readLatest(committed.id)
        if (latest && latest.revision !== currentRevision) {
          setConflict(latest)
          setStatus({ operation, message: '服务器草稿已更新。请比较差异后重新预览。' })
          return false
        }
        if (latest) {
          setDetail(latest)
          nextVersion = latest.nextVersion
        }
        setReview({ preview: value, definition: committed, revision: currentRevision, version: nextVersion, requestId: requestId() })
      }
      return true
    } catch (cause) {
      if (conflictCheck(cause)) {
        const latest = await readLatest(input.id)
        if (latest) setConflict(latest)
      }
      setStatus({ operation, message: errorMessage(cause) })
      return false
    } finally {
      end()
    }
  }

  const activate = async (): Promise<void> => {
    if (!review || review.preview.diagnostics.some((item) => item.severity === 'error')) return
    if (status?.operation === 'activation' && status.unknown) return
    if (!begin('activation')) return
    try {
      const result = await agentRequest<AgentActivateResult>('activate', {
        id: review.definition.id,
        expectedRevision: review.revision,
        digest: review.preview.digest,
        requestId: review.requestId,
      })
      setActivation(result)
      setRevision(result.revision)
      const fresh = await readLatest(review.definition.id)
      if (fresh) {
        setDetail(fresh)
        setSaveDiagnostics(fresh.diagnostics)
      }
      setReview(null)
      setNotice(`v${result.version} 已启用。已有会话和旧引用继续使用原版本。`)
      onUpdate()
    } catch (cause) {
      const unknown = errorStatus(cause) === undefined || errorCode(cause) === 'result-unknown'
      if (conflictCheck(cause) || unknown) {
        const latest = await readLatest(review.definition.id)
        if (unknown && latest?.activeVersion === review.version && latest.versions.some((row) => row.version === review.version && row.digest === review.preview.digest)) {
          const restored = latest.versions.find((row) => row.version === review.version)
          if (restored) setActivation({ version: restored.version, presetId: restored.presetId, status: restored.status, revision: latest.revision })
          setDetail(latest)
          setRevision(latest.revision)
          setReview(null)
          setNotice(`已查询到 v${review.version} 启用成功。`)
          onUpdate()
          return
        }
        if (latest && latest.revision !== review.revision) setConflict(latest)
      }
      setStatus({ operation: 'activation', message: errorMessage(cause), unknown })
    } finally {
      end()
    }
  }

  return {
    definition, saved, detail, locked: revision > 0, revision, diagnostics, saveDiagnostics, dirty, change,
    setComposing, busy, status, notice, activation, save, activate, review,
    closeReview: () => { setReview(null); setStatus(null) },
    preview, previewError, retryPreview: () => setAttempt((n) => n + 1),
    conflict, accept, dismissConflict: () => setConflict(null),
  }
}
