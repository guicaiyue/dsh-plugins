/**
 * 凭证库页面的「对话框」控制器（旧包 `client/client.js` 里 `dialog`/`busy` 相关的状态与回调）。
 *
 * 管的东西：打开 create/edit/view/delete/record/settings 六种对话框、脏表单的放弃确认、
 * 提交 create/edit/delete、编辑/查看对话框里的明文显示与复制、关闭时清掉明文。
 * 明文只存在组件状态里（`revealed` / `dialog.revealed`），任何关闭/切换路径都会清掉。
 *
 * 与页面其它状态的关系：读列表（`loadCredentials`）、明文读取（`reveal`）、提示条（`setNotice`）、
 * 行级忙碌标记（`setBusy`/`busy`）由调用方（`useVault`）注进来，本 hook 不重复声明它们。
 */
import { useCallback, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { API, callApi, writeClipboard } from './api.ts'
import { validateDescription, validateKey, validateValue } from './view.ts'
import type {
  BusyState,
  CredentialItem,
  DialogPatch,
  DialogState,
  Notice,
  RecordDetail,
} from './types.ts'

/** 从异常里取错误码（旧页面的 `error && error.code ? String(error.code) : fallback`）。 */
export function codeOf(error: unknown, fallback = 'unknown'): string {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return code === undefined || code === null || code === '' ? fallback : String(code)
}

export interface VaultDialogDeps {
  readonly reveal: (key: string) => Promise<string>
  readonly loadCredentials: () => Promise<void>
  readonly setRevealed: Dispatch<SetStateAction<Record<string, string>>>
  readonly setNotice: Dispatch<SetStateAction<Notice | null>>
  readonly setBusy: Dispatch<SetStateAction<BusyState | null>>
  readonly busy: BusyState | null
}

export interface VaultDialogController {
  readonly dialog: DialogState | null
  /** 标签切换要直接关掉对话框（旧页面 `selectTab` 里的 `setDialog(null)`）。 */
  readonly setDialog: Dispatch<SetStateAction<DialogState | null>>
  readonly closeDialog: () => void
  readonly requestClose: () => void
  readonly dismissDiscard: () => void
  readonly patchDialog: (patch: DialogPatch) => void
  readonly openCreate: () => void
  readonly openSettings: () => void
  readonly openEdit: (item: CredentialItem) => void
  readonly openView: (item: CredentialItem) => void
  readonly openDelete: (item: CredentialItem) => void
  readonly openRecord: (key: string) => Promise<void>
  readonly submitCreate: () => Promise<void>
  readonly submitEdit: () => Promise<void>
  readonly submitDelete: () => Promise<void>
  readonly toggleDialogReveal: () => Promise<void>
  readonly copyDialogValue: () => Promise<void>
}

export function useVaultDialog(deps: VaultDialogDeps): VaultDialogController {
  const { reveal, loadCredentials, setRevealed, setNotice, setBusy, busy } = deps
  const [dialog, setDialog] = useState<DialogState | null>(null)

  const closeDialog = useCallback(() => {
    setDialog(null)
    setRevealed({})
  }, [setRevealed])

  const requestClose = useCallback(() => {
    setDialog((prev) => {
      if (prev === null) return null
      const editable = prev.type === 'create' || prev.type === 'edit'
      if (editable && prev.dirty === true && prev.busy !== true) return { ...prev, confirmDiscard: true }
      return null
    })
    setRevealed({})
  }, [setRevealed])

  const dismissDiscard = useCallback(() => {
    setDialog((prev) => (prev === null ? null : { ...prev, confirmDiscard: false }))
  }, [])

  const patchDialog = useCallback((patch: DialogPatch) => {
    setDialog((prev) => {
      if (prev === null) return null
      const editable = prev.type === 'create' || prev.type === 'edit'
      const next = { ...prev, ...patch } as DialogState
      const touchesForm = 'key' in patch || 'value' in patch || 'description' in patch
      if (editable && touchesForm) return { ...next, dirty: true }
      return next
    })
  }, [])

  const openCreate = useCallback(() => {
    setRevealed({})
    setNotice(null)
    setDialog({ type: 'create', key: '', value: '', description: '', error: null, busy: false, dirty: false, confirmDiscard: false })
  }, [setRevealed, setNotice])

  const openSettings = useCallback(() => {
    setRevealed({})
    setNotice(null)
    setDialog({ type: 'settings' })
  }, [setRevealed, setNotice])

  const openEdit = useCallback(
    (item: CredentialItem) => {
      setRevealed({})
      setNotice(null)
      setDialog({
        type: 'edit',
        key: item.key,
        description: typeof item.description === 'string' ? item.description : '',
        value: '',
        revealed: undefined,
        error: null,
        busy: false,
        dirty: false,
        confirmDiscard: false,
      })
    },
    [setRevealed, setNotice],
  )

  const openView = useCallback(
    (item: CredentialItem) => {
      setRevealed({})
      setNotice(null)
      setDialog({
        type: 'view',
        key: item.key,
        description: typeof item.description === 'string' ? item.description : '',
        revealed: undefined,
        error: null,
        busy: false,
        dirty: false,
        confirmDiscard: false,
      })
    },
    [setRevealed, setNotice],
  )

  const openDelete = useCallback(
    (item: CredentialItem) => {
      setRevealed({})
      setNotice(null)
      setDialog({ type: 'delete', key: item.key, error: null, busy: false })
    },
    [setRevealed, setNotice],
  )

  const openRecord = useCallback(
    async (key: string) => {
      setRevealed({})
      setNotice(null)
      setDialog({ type: 'record', key, detail: null, loading: true, error: null })
      try {
        const detail = (await callApi('POST', API.record, { key })) as RecordDetail
        setDialog((prev) =>
          prev !== null && prev.type === 'record' && prev.key === key
            ? { ...prev, detail, loading: false, error: null }
            : prev,
        )
      } catch (error) {
        setDialog((prev) =>
          prev !== null && prev.type === 'record' && prev.key === key
            ? { ...prev, loading: false, error: { kind: 'api', code: codeOf(error) } }
            : prev,
        )
      }
    },
    [setRevealed, setNotice],
  )

  const submitCreate = useCallback(async () => {
    if (dialog === null || dialog.type !== 'create') return
    const key = dialog.key.trim()
    const keyProblem = validateKey(key)
    if (keyProblem !== null) {
      patchDialog({ error: { kind: 'client', textKey: keyProblem } })
      return
    }
    const valueProblem = validateValue(dialog.value)
    if (valueProblem !== null) {
      patchDialog({ error: { kind: 'client', textKey: valueProblem } })
      return
    }
    const descProblem = validateDescription(dialog.description)
    if (descProblem !== null) {
      patchDialog({ error: { kind: 'client', textKey: descProblem } })
      return
    }
    patchDialog({ busy: true, error: null })
    try {
      await callApi('POST', API.create, { key, value: dialog.value, description: dialog.description })
      setDialog(null)
      setRevealed({})
      await loadCredentials()
      setNotice({ kind: 'ok', textKey: 'created' })
    } catch (error) {
      patchDialog({ busy: false, error: { kind: 'api', code: codeOf(error) } })
    }
  }, [dialog, patchDialog, loadCredentials, setRevealed, setNotice])

  const submitEdit = useCallback(async () => {
    if (dialog === null || dialog.type !== 'edit') return
    const descProblem = validateDescription(dialog.description)
    if (descProblem !== null) {
      patchDialog({ error: { kind: 'client', textKey: descProblem } })
      return
    }
    const body: { key: string; description: string; value?: string } = { key: dialog.key, description: dialog.description }
    if (dialog.value !== '') {
      const valueProblem = validateValue(dialog.value)
      if (valueProblem !== null) {
        patchDialog({ error: { kind: 'client', textKey: valueProblem } })
        return
      }
      body.value = dialog.value
    }
    patchDialog({ busy: true, error: null })
    try {
      await callApi('POST', API.update, body)
      setDialog(null)
      setRevealed({})
      await loadCredentials()
      setNotice({ kind: 'ok', textKey: 'saved' })
    } catch (error) {
      patchDialog({ busy: false, error: { kind: 'api', code: codeOf(error) } })
    }
  }, [dialog, patchDialog, loadCredentials, setRevealed, setNotice])

  const submitDelete = useCallback(async () => {
    if (dialog === null || dialog.type !== 'delete') return
    patchDialog({ busy: true, error: null })
    try {
      await callApi('POST', API.delete, { key: dialog.key })
      setDialog(null)
      setRevealed({})
      await loadCredentials()
      setNotice({ kind: 'ok', textKey: 'deleted' })
    } catch (error) {
      patchDialog({ busy: false, error: { kind: 'api', code: codeOf(error) } })
    }
  }, [dialog, patchDialog, loadCredentials, setRevealed, setNotice])

  const toggleDialogReveal = useCallback(async () => {
    if (dialog === null || (dialog.type !== 'edit' && dialog.type !== 'view')) return
    if (dialog.revealed !== undefined) {
      patchDialog({ revealed: undefined })
      return
    }
    try {
      const value = await reveal(dialog.key)
      patchDialog({ revealed: value })
    } catch (error) {
      patchDialog({ error: { kind: 'api', code: codeOf(error) } })
    }
  }, [dialog, patchDialog, reveal])

  const copyDialogValue = useCallback(async () => {
    if (dialog === null || dialog.type !== 'view') return
    setBusy({ type: 'copy-dialog', key: dialog.key })
    setNotice(null)
    try {
      const value = dialog.revealed !== undefined ? dialog.revealed : await reveal(dialog.key)
      await writeClipboard(value)
      setNotice({ kind: 'ok', textKey: 'copiedValue' })
    } catch (error) {
      setNotice({ kind: 'error', code: codeOf(error, 'copy-failed') })
    } finally {
      setBusy(null)
    }
  }, [dialog, reveal, setBusy, setNotice])

  return {
    dialog,
    setDialog,
    closeDialog,
    requestClose,
    dismissDiscard,
    patchDialog,
    openCreate,
    openSettings,
    openEdit,
    openView,
    openDelete,
    openRecord,
    submitCreate,
    submitEdit,
    submitDelete,
    toggleDialogReveal,
    copyDialogValue,
  }
}

/** 仅用于让类型在「busy 只读」场景里可见（`ViewDialog` 的复制按钮按 `busy !== null` 禁用）。 */
export type { BusyState }
