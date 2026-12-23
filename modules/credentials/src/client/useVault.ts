/**
 * 凭证库页面的数据与动作控制器（旧包 `client/client.js` 里 `VaultPage` 的状态、加载、
 * 行内动作与标签切换）。
 *
 * 分工：
 *   - 这里管 `/state`、`/credentials`、`/private-records` 的读取与刷新、只读开关、标签切换、
 *     行内明文显示/复制、成功/错误提示条；
 *   - 对话框相关的状态与提交在 `useVaultDialog.ts`，由这里调用一次并合并返回。
 *
 * 明文生命周期（与旧客户端一致）：`revealed` 只存在组件状态里；切标签、刷新列表、打开/关闭
 * 对话框、搜索都会清掉它；`reveal()` 只在用户点「显示/复制」时发 `POST .../reveal`。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { API, callApi, writeClipboard } from './api.ts'
import { filterCredentials } from './view.ts'
import { codeOf, useVaultDialog } from './useVaultDialog.ts'
import type { VaultDialogController } from './useVaultDialog.ts'
import type { BusyState, CredentialItem, Notice, RecordItem, TabId, TabKeyEvent, VaultState } from './types.ts'
import type { Translate } from './translate.ts'

type Phase = 'loading' | 'ready' | 'idle' | 'error'

export interface VaultController extends VaultDialogController {
  // ── 状态 ──
  readonly stateValue: VaultState | null
  readonly stateName: string
  readonly stateError: string | null
  readonly readOnly: boolean
  readonly writable: boolean
  readonly writeReason: string | null
  readonly creds: readonly CredentialItem[] | null
  readonly credsPhase: Phase
  readonly credsError: string | null
  readonly credItems: readonly CredentialItem[]
  readonly filteredCreds: readonly CredentialItem[]
  readonly records: readonly RecordItem[] | null
  readonly recordsPhase: Phase
  readonly recordsError: string | null
  readonly search: string
  readonly revealed: Readonly<Record<string, string>>
  readonly busy: BusyState | null
  readonly settingsBusy: string | null
  readonly notice: Notice | null
  readonly refreshing: boolean
  readonly tab: TabId
  // ── 动作 ──
  readonly loadState: () => Promise<void>
  readonly loadCredentials: () => Promise<void>
  readonly loadRecords: () => Promise<void>
  readonly refreshAll: () => Promise<void>
  readonly refreshCredentials: () => Promise<void>
  readonly refreshRecords: () => Promise<void>
  readonly toggleReadOnly: () => Promise<void>
  readonly selectTab: (next: TabId) => void
  readonly onTabKeyDown: (event: TabKeyEvent, index: number) => void
  readonly setTabRef: (value: TabId, node: unknown) => void
  readonly toggleReveal: (key: string) => Promise<void>
  readonly copyKey: (key: string) => Promise<void>
  readonly copyValue: (key: string) => Promise<void>
  readonly onSearchChange: (value: string) => void
  readonly clearSearch: () => void
  readonly setNotice: Dispatch<SetStateAction<Notice | null>>
}

export function useVault(t: Translate): VaultController {
  const [state, setState] = useState<VaultState | null>(null)
  const [statePhase, setStatePhase] = useState<Phase>('loading')
  const [stateError, setStateError] = useState<string | null>(null)
  const [tab, setTab] = useState<TabId>('credentials')
  const [creds, setCreds] = useState<readonly CredentialItem[] | null>(null)
  const [credsPhase, setCredsPhase] = useState<Phase>('loading')
  const [credsError, setCredsError] = useState<string | null>(null)
  const [records, setRecords] = useState<readonly RecordItem[] | null>(null)
  const [recordsPhase, setRecordsPhase] = useState<Phase>('loading')
  const [recordsError, setRecordsError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [revealed, setRevealed] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<BusyState | null>(null)
  const [settingsBusy, setSettingsBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const tabRefs = useRef<Record<string, unknown>>({})

  const loadState = useCallback(async () => {
    try {
      const value = (await callApi('GET', API.state)) as VaultState | null
      setState(value && typeof value === 'object' ? value : null)
      setStatePhase('ready')
      setStateError(null)
    } catch (error) {
      setStateError(codeOf(error))
      setStatePhase((current) => (current === 'ready' ? current : 'error'))
    }
  }, [])

  const loadCredentials = useCallback(async () => {
    try {
      const list = await callApi('GET', API.credentials)
      setCreds(Array.isArray(list) ? (list as CredentialItem[]) : [])
      setCredsPhase('ready')
      setCredsError(null)
    } catch (error) {
      setCredsError(codeOf(error))
      setCredsPhase((current) => (current === 'ready' ? current : 'error'))
    }
  }, [])

  const loadRecords = useCallback(async () => {
    try {
      const list = await callApi('GET', API.records)
      setRecords(Array.isArray(list) ? (list as RecordItem[]) : [])
      setRecordsPhase('ready')
      setRecordsError(null)
    } catch (error) {
      setRecordsError(codeOf(error))
      setRecordsPhase((current) => (current === 'ready' ? current : 'error'))
    }
  }, [])

  useEffect(() => {
    void loadState()
    void loadCredentials()
    void loadRecords()
  }, [loadState, loadCredentials, loadRecords])

  const reveal = useCallback(async (key: string) => {
    const value = (await callApi('POST', API.reveal, { key })) as { value?: unknown } | null
    return value && typeof value.value === 'string' ? value.value : ''
  }, [])

  const dialog = useVaultDialog({ reveal, loadCredentials, setRevealed, setNotice, setBusy, busy })

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    setNotice(null)
    setRevealed({})
    try {
      const value = await callApi('POST', API.state, { action: 'refresh' })
      if (value && typeof value === 'object') {
        setState(value as VaultState)
        setStatePhase('ready')
        setStateError(null)
      }
    } catch (error) {
      setNotice({ kind: 'error', code: codeOf(error) })
    }
    await Promise.all([loadCredentials(), loadRecords()])
    setRefreshing(false)
  }, [loadCredentials, loadRecords])

  const refreshCredentials = useCallback(async () => {
    setRevealed({})
    setNotice(null)
    await loadCredentials()
  }, [loadCredentials])

  const refreshRecords = useCallback(async () => {
    setNotice(null)
    await loadRecords()
  }, [loadRecords])

  const stateValue = state && typeof state === 'object' ? state : null
  const stateName =
    stateValue && typeof stateValue.state === 'string'
      ? stateValue.state
      : statePhase === 'loading'
        ? 'connecting'
        : 'unknown'
  const readOnly = stateValue !== null && stateValue.readOnly === true
  const writable = stateValue !== null && stateValue.writable === true && !readOnly
  const writeReason = readOnly ? t('writeDisabledReadOnly') : writable ? null : t('writeDisabledUnavailable')

  const toggleReadOnly = useCallback(async () => {
    setSettingsBusy('readOnly')
    setNotice(null)
    try {
      const value = await callApi('POST', API.state, { action: 'setReadOnly', readOnly: !readOnly })
      if (value && typeof value === 'object') {
        setState(value as VaultState)
        setStatePhase('ready')
        setStateError(null)
      }
    } catch (error) {
      setNotice({ kind: 'error', code: codeOf(error) })
    } finally {
      setSettingsBusy(null)
    }
  }, [readOnly])

  const selectTab = useCallback(
    (next: TabId) => {
      setTab(next)
      setRevealed({})
      dialog.setDialog(null)
      setNotice(null)
    },
    [dialog.setDialog],
  )

  const onTabKeyDown = useCallback(
    (event: TabKeyEvent, index: number) => {
      let next: number
      switch (event.key) {
        case 'ArrowLeft':
        case 'ArrowRight':
          next = (index + 1) % 2
          break
        case 'Home':
          next = 0
          break
        case 'End':
          next = 1
          break
        default:
          return
      }
      if (typeof event.preventDefault === 'function') event.preventDefault()
      if (typeof event.stopPropagation === 'function') event.stopPropagation()
      const value: TabId = next === 0 ? 'credentials' : 'private'
      selectTab(value)
      const node = tabRefs.current[value] as { focus?: () => void } | undefined
      if (node && typeof node.focus === 'function') node.focus()
    },
    [selectTab],
  )

  const setTabRef = useCallback((value: TabId, node: unknown) => {
    tabRefs.current[value] = node
  }, [])

  const toggleReveal = useCallback(
    async (key: string) => {
      if (Object.prototype.hasOwnProperty.call(revealed, key)) {
        setRevealed((prev) => {
          const next = { ...prev }
          delete next[key]
          return next
        })
        return
      }
      setBusy({ type: 'reveal', key })
      setNotice(null)
      try {
        const value = await reveal(key)
        setRevealed((prev) => ({ ...prev, [key]: value }))
      } catch (error) {
        setNotice({ kind: 'error', code: codeOf(error) })
      } finally {
        setBusy(null)
      }
    },
    [revealed, reveal],
  )

  const copyKey = useCallback(
    async (key: string) => {
      setNotice(null)
      try {
        await writeClipboard(key)
        setNotice({ kind: 'ok', textKey: 'copiedKey' })
      } catch (error) {
        setNotice({ kind: 'error', code: codeOf(error, 'copy-failed') })
      }
    },
    [],
  )

  const copyValue = useCallback(
    async (key: string) => {
      setBusy({ type: 'copy', key })
      setNotice(null)
      try {
        const value = await reveal(key)
        await writeClipboard(value)
        setNotice({ kind: 'ok', textKey: 'copiedValue' })
      } catch (error) {
        setNotice({ kind: 'error', code: codeOf(error, 'copy-failed') })
      } finally {
        setBusy(null)
      }
    },
    [reveal],
  )

  const onSearchChange = useCallback((value: string) => {
    setSearch(value)
    setRevealed({})
  }, [])

  const clearSearch = useCallback(() => setSearch(''), [])

  const credItems = Array.isArray(creds) ? creds : []
  const filteredCreds = filterCredentials(credItems, search)

  return {
    ...dialog,
    stateValue,
    stateName,
    stateError,
    readOnly,
    writable,
    writeReason,
    creds,
    credsPhase,
    credsError,
    credItems,
    filteredCreds,
    records,
    recordsPhase,
    recordsError,
    search,
    revealed,
    busy,
    settingsBusy,
    notice,
    refreshing,
    tab,
    loadState,
    loadCredentials,
    loadRecords,
    refreshAll,
    refreshCredentials,
    refreshRecords,
    toggleReadOnly,
    selectTab,
    onTabKeyDown,
    setTabRef,
    toggleReveal,
    copyKey,
    copyValue,
    onSearchChange,
    clearSearch,
    setNotice,
  }
}
