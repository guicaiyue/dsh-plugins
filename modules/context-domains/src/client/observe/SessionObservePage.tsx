import { Button, EmptyState } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ObserveSessionDetail, ObserveSessionList, ObserveSessionSummary } from '../../shared/observe/types.ts'
import { contextRequest, errorMessage } from './api.ts'
import { ObservePresetCheckDialog } from './ObservePresetCheck.tsx'
import { ObserveSessionPicker } from './ObserveSessionPicker.tsx'
import { ObserveView } from './ObserveView.tsx'

export function SessionObservePage() {
  const [listData, setListData] = useState<ObserveSessionList | null>(null)
  const [listError, setListError] = useState('')
  const [listBusy, setListBusy] = useState(true)
  const [listAttempt, setListAttempt] = useState(0)

  // 驾驶舱只挂载当前标签的内容。每次进入本页先选会话，不预读某条详情。
  const [pickerOpen, setPickerOpen] = useState(true)
  const [presetCheckOpen, setPresetCheckOpen] = useState(false)
  const [selected, setSelected] = useState<ObserveSessionSummary | null>(null)
  const selectedId = selected?.sessionId ?? ''
  const [section, setSection] = useState('system')

  const [detail, setDetail] = useState<ObserveSessionDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailAttempt, setDetailAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setListBusy(true)
    contextRequest<ObserveSessionList>('/observe/sessions', undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setListData(value)
        setListError('')
      },
      (cause: unknown) => { if (!controller.signal.aborted) setListError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setListBusy(false) })
    return () => controller.abort()
  }, [listAttempt])

  useEffect(() => {
    if (selectedId === '') return undefined
    const controller = new AbortController()
    setDetailBusy(true)
    setDetailError('')
    contextRequest<ObserveSessionDetail>(`/observe/session?sessionId=${encodeURIComponent(selectedId)}`, undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setDetail(value) },
      (cause: unknown) => { if (!controller.signal.aborted) setDetailError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setDetailBusy(false) })
    return () => controller.abort()
  }, [selectedId, detailAttempt])

  const readyDetail = detail !== null && detail.session.sessionId === selectedId ? detail : null
  const confirmSession = (session: ObserveSessionSummary): void => {
    setSelected(session)
    setDetailError('')
    setDetailBusy(true)
    if (session.sessionId === selectedId) setDetailAttempt((n) => n + 1)
    else setDetail(null)
    setPickerOpen(false)
    setPresetCheckOpen(false)
  }

  return (
    <ObserveView
      session={selected}
      detail={readyDetail}
      busy={detailBusy}
      error={detailError}
      onRetry={() => setDetailAttempt((n) => n + 1)}
      section={section}
      onSection={setSection}
      empty={selected === null && !pickerOpen ? <EmptyState title="尚未选择会话" description="选择一场会话后，即可查看已提交的事件。" /> : undefined}
      rootProps={{ className: 'cdx-so-root dsh-ds', role: 'region', 'aria-label': '会话观测', 'data-harness-page': 'context-domains:session-observe', 'data-testid': 'session-observe-page' }}
      actions={<>
        <Button className="cdx-so-switch-session" size="sm" onClick={() => setPickerOpen(true)}>{selected === null ? '选择会话' : '切换会话'}</Button>
        <Button className="cdx-so-preset-check" size="sm" disabled={selected === null} aria-label="Preset 预设检查" onClick={() => setPresetCheckOpen(true)}>预设检查</Button>
      </>}
    >
      {pickerOpen && <ObserveSessionPicker
        data={listData}
        error={listError}
        busy={listBusy}
        selectedId={selectedId}
        onRefresh={() => setListAttempt((n) => n + 1)}
        onConfirm={confirmSession}
        onClose={() => setPickerOpen(false)}
      />}
      {presetCheckOpen && selected !== null && <ObservePresetCheckDialog sessionId={selected.sessionId} onClose={() => setPresetCheckOpen(false)} />}
    </ObserveView>
  )
}

export default SessionObservePage
