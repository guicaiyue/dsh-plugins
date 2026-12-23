/**
 * 维护页的行为 hook（逐字搬自旧包 `client.js` 的 `MaintenancePage` 中段：两个轮询 effect、
 * `list_tags` 自动加载、`recordHistory` / `runRecorded` / `loadTags` / `listNodes` / `readNode` /
 * `failWrite` / `askWrite` / `confirmWrite` / `run`，以及 `commandFields` 等派生片段）。
 *
 * 拆件：状态声明在 `state.ts`，写操作入口在 `actions.ts`，确认面板/写反馈在 `panels.tsx`，
 * 表单片段在 `fields.tsx`，九段 JSX 在 `sections-*.tsx` —— 每个文件 ≤ 400 行，行为逐条不变。
 */
import { useEffect, useMemo } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type {
  HoronKit,
  MaintenanceManual,
  MaintenanceOutcome,
  MaintenanceResultProps,
  SelectFieldProps,
  StatusPayload,
  TextAreaProps,
  TextFieldProps,
  Translate,
} from '../kit/types.ts'
import { createAskActions } from './actions.ts'
import {
  MAINTENANCE_DELETE_VALUE_KINDS,
  MAINTENANCE_SET_PROPS,
} from './constants.ts'
import type { HistoryEntry, MaintenanceInputs, PendingWrite, WriteSection } from './constants.ts'
import { adapterOptionsFor, commandFieldsFor, deleteKindOptionsFor, setValueFieldFor } from './fields.tsx'
import { buildConfirmPanel, buildWriteFeedback } from './panels.tsx'
import { useMaintenanceState } from './state.ts'
import { maintenanceArgs } from './writes.ts'

/** 维护页模型里挂着的共享原子（入口套件里那一份）。 */
export interface MaintenanceAtoms {
  readonly Field: ComponentType<{ label?: ReactNode; hint?: ReactNode; children?: ReactNode }>
  readonly TextField: ComponentType<TextFieldProps>
  readonly TextArea: ComponentType<TextAreaProps>
  readonly SelectField: ComponentType<SelectFieldProps>
  readonly LocalStatus: ComponentType<{ local?: StatusPayload['local']; t: Translate }>
  readonly MaintenanceResult: ComponentType<MaintenanceResultProps>
}

/** 维护页模型（`ReturnType<typeof useMaintenanceModel>`）。 */
export type MaintenanceModel = ReturnType<typeof useMaintenanceModel>

/** 维护页的状态与行为 hook。 */
export function useMaintenanceModel(kit: HoronKit) {
  const { t, api, maintenanceRun, tokensOf, commandPreview, commandSummary } = kit
  const atoms: MaintenanceAtoms = {
    Field: kit.Field,
    TextField: kit.TextField,
    TextArea: kit.TextArea,
    SelectField: kit.SelectField,
    LocalStatus: kit.LocalStatus,
    MaintenanceResult: kit.MaintenanceResult,
  }
  const state = useMaintenanceState()
  const {
    status,
    setStatus,
    manualName,
    manual,
    setManual,
    setManualLoading,
    setManualError,
    command,
    inputs,
    setInputs,
    busy,
    setBusy,
    setResult,
    error,
    setError,
    nodeTag,
    nodeNames,
    nodeListBusy,
    setNodeListBusy,
    setNodeListResult,
    setNodeListError,
    nodeDetailBusy,
    setNodeDetailBusy,
    setNodeDetailResult,
    setNodeDetailError,
    setTagsBusy,
    setTagsResult,
    setTagsError,
    setProp,
    setValue,
    setSetValue,
    setHistory,
    pendingWrite,
    setPendingWrite,
    writeBusy,
    setWriteBusy,
    writeResult,
    setWriteResult,
    writeError,
    setWriteError,
    writeSection,
    setWriteSection,
  } = state
  useEffect(() => {
    let cancelled = false
    const tick = (): void => {
      api<StatusPayload>('/status')
        .then((payload) => {
          if (!cancelled) setStatus(payload)
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 3000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setManual(undefined)
    setManualError(undefined)
    setManualLoading(true)
    api<MaintenanceManual>(`/maintenance/manual?name=${encodeURIComponent(manualName)}`)
      .then((payload) => {
        if (cancelled) return
        setManual(payload)
        setManualLoading(false)
      })
      .catch((caught: Error) => {
        if (cancelled) return
        setManualError(caught.message)
        setManualLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [manualName])

  const setInput = (key: keyof MaintenanceInputs, value: string): void =>
    setInputs((current) => ({ ...current, [key]: value }))
  const local = status?.local
  const ready = local?.ready === true
  const args = maintenanceArgs(command, inputs, tokensOf)
  const preview = args === null ? `horon ${command} …` : commandPreview(command, args)

  const recordHistory = (
    runCommand: string,
    runArgs: readonly string[],
    outcome: MaintenanceOutcome | undefined,
  ): void => {
    const entry: HistoryEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toLocaleString(),
      summary: commandSummary(runCommand, runArgs),
      ok: outcome?.ok === true,
      timedOut: outcome?.timedOut === true,
      code: outcome?.code === undefined || outcome?.code === null ? '—' : String(outcome.code),
      error: outcome?.error,
    }
    setHistory((current) => [entry, ...current].slice(0, 10))
  }

  const runRecorded = async (
    runCommand: string,
    runArgs: readonly string[],
  ): Promise<MaintenanceOutcome> => {
    try {
      const payload = await maintenanceRun(runCommand, runArgs)
      recordHistory(runCommand, runArgs, payload)
      return payload
    } catch (caught) {
      recordHistory(runCommand, runArgs, {
        ok: false,
        code: null,
        error: String((caught as { message?: string })?.message ?? caught),
      })
      throw caught
    }
  }

  const loadTags = async ({ record = true }: { record?: boolean } = {}): Promise<void> => {
    setTagsBusy(true)
    setTagsError(undefined)
    try {
      setTagsResult(record ? await runRecorded('list_tags', []) : await maintenanceRun('list_tags', []))
    } catch (caught) {
      setTagsError((caught as Error).message)
    } finally {
      setTagsBusy(false)
    }
  }

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    setTagsBusy(true)
    setTagsError(undefined)
    maintenanceRun('list_tags', [])
      .then((payload) => {
        if (!cancelled) setTagsResult(payload)
      })
      .catch((caught: Error) => {
        if (!cancelled) setTagsError(caught.message)
      })
      .finally(() => {
        if (!cancelled) setTagsBusy(false)
      })
    return () => {
      cancelled = true
    }
  }, [ready])

  const listNodes = async (): Promise<void> => {
    if (nodeListBusy) return
    setNodeListBusy(true)
    setNodeListError(undefined)
    setNodeListResult(undefined)
    try {
      const tag = nodeTag.trim()
      setNodeListResult(await runRecorded('list_concepts', tag === '' ? [] : ['--tag', tag]))
    } catch (caught) {
      setNodeListError((caught as Error).message)
    } finally {
      setNodeListBusy(false)
    }
  }

  const readNode = async (): Promise<void> => {
    if (nodeDetailBusy) return
    const concepts = tokensOf(nodeNames)
    if (concepts.length === 0) {
      setNodeDetailError(t('maintMissingArgs'))
      return
    }
    setNodeDetailBusy(true)
    setNodeDetailError(undefined)
    setNodeDetailResult(undefined)
    try {
      setNodeDetailResult(await runRecorded('read_concept', concepts))
    } catch (caught) {
      setNodeDetailError((caught as Error).message)
    } finally {
      setNodeDetailBusy(false)
    }
  }

  const failWrite = (section: WriteSection, message: string): void => {
    setWriteSection(section)
    setWriteResult(undefined)
    setWriteError(message)
  }

  const askWrite = (
    section: WriteSection,
    writeCommand: string,
    writeArgs: string[],
    danger: boolean,
  ): void => {
    if (writeBusy) return
    setWriteSection(section)
    setWriteResult(undefined)
    setWriteError(undefined)
    setPendingWrite({ section, command: writeCommand, args: writeArgs, danger })
  }

  const confirmWrite = async (): Promise<void> => {
    if (pendingWrite === undefined || writeBusy) return
    const current = pendingWrite
    setWriteBusy(true)
    setWriteResult(undefined)
    setWriteError(undefined)
    try {
      const payload = await runRecorded(current.command, current.args)
      setWriteResult(payload)
      setPendingWrite(undefined)
      if (payload.ok && (current.command === 'create_tag' || current.command === 'delete_tag'))
        void loadTags({ record: false })
    } catch (caught) {
      setWriteError((caught as Error).message)
      setPendingWrite(undefined)
    } finally {
      setWriteBusy(false)
    }
  }

  const run = async (): Promise<void> => {
    if (busy) return
    const currentArgs = maintenanceArgs(command, inputs, tokensOf)
    if (currentArgs === null) {
      setError(t('maintMissingArgs'))
      return
    }
    setBusy(true)
    setError(undefined)
    setResult(undefined)
    try {
      setResult(await runRecorded(command, currentArgs))
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirmPanel = (section: WriteSection): ReactNode =>
    buildConfirmPanel(section, {
      t,
      ready,
      pendingWrite,
      writeBusy,
      setPendingWrite,
      confirmWrite,
      commandPreview,
    })
  const writeFeedback = (section: WriteSection): ReactNode =>
    buildWriteFeedback(section, {
      t,
      writeSection,
      writeError,
      writeResult,
      MaintenanceResult: atoms.MaintenanceResult,
    })

  const commandFields = useMemo(
    () => commandFieldsFor({ t, command, inputs, setInput, TextField: atoms.TextField }),
    [command, inputs],
  )
  const adapterOptions = useMemo(() => adapterOptionsFor(t), [])
  const deleteKindOptions = useMemo(() => deleteKindOptionsFor(t), [])
  const setValueField = setValueFieldFor({
    t,
    setProp,
    setValue,
    setSetValue,
    TextField: atoms.TextField,
    SelectField: atoms.SelectField,
  })


  const { askCreateTag, askDeleteTag, askPlace, askCut, askSet, askUpdate, askDelete } =
    createAskActions({ t, tokensOf, state, failWrite, askWrite })

  return {
    ...atoms,
    t,
    tokensOf,
    ...state,
    askCreateTag,
    askDeleteTag,
    askPlace,
    askCut,
    askSet,
    askUpdate,
    askDelete,
    local,
    ready,
    args,
    preview,
    commandFields,
    adapterOptions,
    deleteKindOptions,
    setValueField,
    deleteValueKinds: MAINTENANCE_DELETE_VALUE_KINDS,
    setProps: MAINTENANCE_SET_PROPS,
    loadTags,
    listNodes,
    readNode,
    confirmWrite,
    run,
    confirmPanel,
    writeFeedback,
  }
}

/** 维护页里 `set` 属性下拉的选项（`MAINTENANCE_SET_PROPS` 共享给 CircuitSection）。 */
export const SET_PROP_OPTIONS = MAINTENANCE_SET_PROPS
