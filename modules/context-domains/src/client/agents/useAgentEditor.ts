import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentDefinition, AgentDetail, AgentDiagnostic, AgentPreview, AgentSaveResult } from '../../shared/agents/types.ts'
import { validateAgentDefinition } from '../../shared/agents/validation.ts'
import { agentRequest, detailEndpoint, errorCode, errorMessage, errorStatus } from './api.ts'
import { equivalent } from './model.ts'
import type { AgentSection } from './model.ts'

export interface EditorSeed {
  definition: AgentDefinition
  detail: AgentDetail | null
  diagnostics?: readonly AgentDiagnostic[]
  readyVersion?: number | undefined
  baseline?: AgentDefinition
  revision?: number
  section?: AgentSection
}

const EMPTY_DIAGNOSTICS: readonly AgentDiagnostic[] = []

function unique(items: readonly AgentDiagnostic[]): AgentDiagnostic[] {
  return [...new Map(items.map((item) => [`${item.severity}:${item.path}:${item.code}`, item])).values()]
}

function conflictCheck(cause: unknown): boolean {
  return ['revision', 'revision-conflict', 'conflict'].includes(errorCode(cause) ?? '') || errorStatus(cause) === 409
}

export function useAgentEditor(seed: EditorSeed, cwd: string, onUpdate: () => void) {
  const [definition, setDefinition] = useState(seed.definition)
  const [saved, setSaved] = useState(seed.baseline ?? seed.detail?.definition ?? seed.definition)
  const [detail, setDetail] = useState(seed.detail)
  const [revision, setRevision] = useState(seed.revision ?? seed.detail?.revision ?? 0)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [readyVersion, setReadyVersion] = useState(seed.revision !== undefined ? seed.readyVersion : seed.detail?.current?.status === 'ready' ? seed.detail.current.version : undefined)
  const [identityFocus, setIdentityFocus] = useState(false)
  const [composing, setComposing] = useState(false)
  const [probe, setProbe] = useState<{ definition: AgentDefinition; cwd: string; value: AgentPreview } | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [conflict, setConflict] = useState<AgentDetail | null>(null)
  const [saveDiagnostics, setSaveDiagnostics] = useState(seed.diagnostics ?? EMPTY_DIAGNOSTICS)
  const latestDefinition = useRef(definition)
  latestDefinition.current = definition
  const dirty = revision === 0 || !equivalent(definition, saved)
  const validated = useMemo(() => validateAgentDefinition(definition), [definition])
  const preview = probe?.definition === definition && probe.cwd === cwd ? probe.value : null
  const diagnostics = unique([
    ...(dirty ? [] : saveDiagnostics),
    ...(preview?.diagnostics ?? []),
    ...validated.diagnostics,
  ])
  const change = (patch: Partial<AgentDefinition>): void => {
    setDefinition((current) => ({ ...current, ...patch }))
    setStatus('')
    if (patch.id !== undefined && patch.id !== definition.id) setConflict(null)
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
    if (!dirty && !busy) return
    const onUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty, busy])

  const accept = (server: AgentDetail): void => {
    setDetail(server)
    setSaved(server.definition)
    setDefinition(server.definition)
    setRevision(server.revision)
    setSaveDiagnostics(server.diagnostics)
    setConflict(null)
    setStatus('')
    setReadyVersion(server.current?.status === 'ready' ? server.current.version : undefined)
  }

  // 写入期间继续接收输入。响应只推进基线和修订号，不回填控件；空闲时再保存最新有效输入。
  const update = useRef(onUpdate)
  update.current = onUpdate
  useEffect(() => {
    const input = validated.definition
    if (revision === 0 && identityFocus) return
    if (!dirty || composing || busy || status || conflict || !input || validated.diagnostics.some((item) => item.severity === 'error')) return
    const save = async (): Promise<void> => {
      setBusy(true)
      try {
        const result = await agentRequest<AgentSaveResult>('save', {
          definition: input, expectedRevision: revision,
        })
        setSaved(definition)
        setRevision(result.revision)
        setSaveDiagnostics(result.diagnostics)
        setReadyVersion(result.status === 'ready' ? result.version : undefined)
        update.current()
      } catch (cause) {
        if (conflictCheck(cause)) {
          try {
            const latest = await agentRequest<AgentDetail>(detailEndpoint(input.id))
            if (latest.revision !== revision) setConflict(latest)
          } catch { /* Preserve the original save error. */ }
        }
        if (latestDefinition.current === definition) setStatus(errorMessage(cause))
      } finally {
        setBusy(false)
      }
    }
    const timeout = setTimeout(() => { void save() }, 300)
    return () => clearTimeout(timeout)
  }, [definition, validated, dirty, composing, busy, status, conflict, revision, identityFocus])

  return {
    definition, saved, detail, locked: revision > 0 || busy, revision, diagnostics, saveDiagnostics, dirty: dirty || busy, change,
    setIdentityFocus, setComposing, busy, status, readyVersion, retry: () => setStatus(''),
    preview, previewError, retryPreview: () => setAttempt((n) => n + 1),
    conflict, accept,
  }
}
