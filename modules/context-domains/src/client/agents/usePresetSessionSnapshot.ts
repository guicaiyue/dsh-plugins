import { useEffect, useRef, useState } from 'react'
import type { AgentPresetSessionSnapshot } from '../../shared/agents/session-snapshot.ts'
import { agentRequest, errorMessage } from './api.ts'

export interface PresetSessionSnapshotState {
  data: AgentPresetSessionSnapshot | null
  busy: boolean
  error: string
  refresh: () => void
  selectSession: (sessionId: string) => void
}

/** 四个快照分类共享一份按需读取：只切 Tab 不重复读会话日志；未启用时不发请求。 */
export function usePresetSessionSnapshot(presetId: string, enabled: boolean): PresetSessionSnapshotState {
  const [sessionId, setSessionId] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [data, setData] = useState<AgentPresetSessionSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cache = useRef<{ key: string; value: AgentPresetSessionSnapshot } | null>(null)
  const requestKey = `${presetId}\n${sessionId}\n${attempt}`

  useEffect(() => {
    if (!enabled) return undefined
    const hit = cache.current
    if (hit !== null && hit.key === requestKey) {
      setData(hit.value)
      setError('')
      setBusy(false)
      return undefined
    }
    let active = true
    const controller = new AbortController()
    setBusy(true)
    const query = new URLSearchParams({ presetId })
    if (sessionId !== '') query.set('sessionId', sessionId)
    agentRequest<AgentPresetSessionSnapshot>(`session-snapshot?${query}`, undefined, controller.signal).then(
      (value) => {
        if (!active) return
        cache.current = { key: requestKey, value }
        setData(value)
        setError('')
        setBusy(false)
      },
      (cause: unknown) => {
        if (!active) return
        setError(errorMessage(cause))
        setBusy(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [enabled, requestKey, sessionId])

  return {
    data, busy, error,
    refresh: () => setAttempt((n) => n + 1),
    selectSession: (id: string) => setSessionId(id),
  }
}
