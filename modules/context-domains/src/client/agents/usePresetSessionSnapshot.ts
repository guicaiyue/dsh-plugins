import { useEffect, useState } from 'react'
import type { AgentPresetSessionSnapshot } from '../../shared/agents/session-snapshot.ts'
import { agentRequest, errorMessage } from './api.ts'

export interface PresetSessionSnapshotState {
  data: AgentPresetSessionSnapshot | null
  busy: boolean
  error: string
  refresh: () => void
  selectSession: (sessionId: string) => void
}

/** 打开组成弹窗读一次此 Preset 的会话快照；切分区不重读。 */
export function usePresetSessionSnapshot(presetId: string): PresetSessionSnapshotState {
  const [sessionId, setSessionId] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [data, setData] = useState<AgentPresetSessionSnapshot | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setBusy(true)
    setError('')
    const query = new URLSearchParams({ presetId })
    if (sessionId !== '') query.set('sessionId', sessionId)
    agentRequest<AgentPresetSessionSnapshot>(`session-snapshot?${query}`, undefined, controller.signal).then(
      (value) => {
        if (!active) return
        setData(value)
        setBusy(false)
      },
      (cause: unknown) => {
        if (!active) return
        setError(errorMessage(cause))
        setBusy(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [presetId, sessionId, attempt])

  return {
    data, busy, error,
    refresh: () => setAttempt((n) => n + 1),
    selectSession: (id: string) => setSessionId(id),
  }
}
