import { useEffect, useState } from 'react'
import { call, ContextDomainsRequestError, describeCause } from './kit/request.ts'

interface Binding {
  id: string
  name: string
  keep: string[]
  active: boolean
}

interface MaskStatus {
  degraded: string[]
}

export function LegacySkillBinding({ sessionId }: { sessionId: string }) {
  const [binding, setBinding] = useState<Binding | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    call<{ binding?: Binding | null }>(`/presets?sessionId=${encodeURIComponent(sessionId)}&binding=1`, undefined, controller.signal).then(
      ({ binding }) => {
        if (controller.signal.aborted) return
        if (binding === undefined) setError('当前宿主未提供历史技能名单状态。')
        else setBinding(binding)
      },
      (cause: unknown) => {
        if (controller.signal.aborted || cause instanceof ContextDomainsRequestError && cause.status === 403) return
        setError(describeCause(cause))
      },
    )
    return () => controller.abort()
  }, [sessionId, retry])

  const release = async (): Promise<void> => {
    if (!binding || busy) return
    setBusy(true)
    setError('')
    try {
      const { mask } = await call<{ mask?: MaskStatus | null }>('/session-preset', {
        sessionId, presetId: '', expectedPresetId: binding.id,
      })
      setBinding(null)
      setConfirm(false)
      setNotice(mask?.degraded.length
        ? '历史名单已解除。宿主未能完整核对技能状态。'
        : '历史名单已解除。')
    } catch (cause) {
      setError(describeCause(cause))
      if (cause instanceof ContextDomainsRequestError && cause.code === 'legacy-binding-changed') {
        setBinding(null)
        setConfirm(false)
      }
    } finally {
      setBusy(false)
    }
  }

  return <>
    {binding && <div className="cdx-note">
      <p>历史技能名单 · {binding.name || binding.id}{binding.active ? `（保留 ${binding.keep.length} 项）` : '（名单已缺失）'}</p>
      {binding.active && binding.keep.length > 0 && <p>{binding.keep.join('、')}</p>}
      {confirm ? <>
        <p>解除后，本会话的模型可能看到或调用更多技能。Preset 自带的技能名单仍然有效，旧绑定无法重新添加。</p>
        <button className="ds-btn ds-btn--sm" type="button" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
        <button className="ds-btn ds-btn--sm ds-btn--danger" type="button" disabled={busy} onClick={() => void release()}>确认解除历史名单</button>
      </> : <button className="ds-btn ds-btn--sm" type="button" onClick={() => setConfirm(true)}>解除历史名单</button>}
    </div>}
    {notice && <p className="cdx-note" role="status">{notice}</p>}
    {error && <div className="cdx-note" role="alert">
      <p>{error}</p>
      {!binding && <button className="ds-btn ds-btn--sm" type="button" onClick={() => {
        setError('')
        setRetry((current) => current + 1)
      }}>重新读取历史名单</button>}
    </div>}
  </>
}
