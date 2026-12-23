/**
 * 维护页的状态与行为（逐字搬自旧包 `client.js` 的 `MaintenancePage` 前半段：state、两个轮询
 * effect、`list_tags` 自动加载、`recordHistory` / `runRecorded` / `run` / `confirmWrite` 与所有
 * `ask*` 写操作入口）。
 *
 * 为什么拆成 hook：页面 JSX 拆在 `sections-*.tsx` 里，各自只从 hook 返回的模型上取自己用的
 * 字段（`const { ... } = m`），页面本体只负责拼顺序 —— 每个文件都控制在 400 行以内，行为不变。
 * 「最近维护操作」只存在当前页面状态（最多 10 条、切换标签页/刷新清空），与原实现一致。
 */
import { createElement as h, useEffect, useMemo, useState } from 'react'
import type { ComponentType, Dispatch, ReactElement, ReactNode, SetStateAction } from 'react'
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
import {
  EMPTY_MAINTENANCE_INPUTS,
  MAINTENANCE_COMMANDS,
  MAINTENANCE_DELETE_VALUE_KINDS,
  MAINTENANCE_MANUALS,
  MAINTENANCE_SET_PROPS,
} from './constants.ts'
import type { HistoryEntry, MaintenanceInputs, PendingWrite, WriteSection } from './constants.ts'
import {
  adapterOptionsFor,
  commandFieldsFor,
  deleteKindOptionsFor,
  setValueFieldFor,
} from './fields.tsx'
import {
  decideCreateTag,
  decideCut,
  decideDelete,
  decideDeleteTag,
  decidePlace,
  decideSet,
  decideUpdate,
  maintenanceArgs,
} from './writes.ts'
import type { WriteDecision } from './writes.ts'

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

  const [status, setStatus] = useState<StatusPayload | undefined>(undefined)
  const [manualName, setManualName] = useState<string>(MAINTENANCE_MANUALS[0] ?? 'horon-cli')
  const [manual, setManual] = useState<MaintenanceManual | undefined>(undefined)
  const [manualLoading, setManualLoading] = useState(false)
  const [manualError, setManualError] = useState<string | undefined>(undefined)
  const [command, setCommand] = useState<string>(MAINTENANCE_COMMANDS[0] ?? 'audit')
  const [inputs, setInputs] = useState<MaintenanceInputs>(EMPTY_MAINTENANCE_INPUTS)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<MaintenanceOutcome | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  // Node browser state.
  const [nodeTag, setNodeTag] = useState('')
  const [nodeNames, setNodeNames] = useState('')
  const [nodeListBusy, setNodeListBusy] = useState(false)
  const [nodeListResult, setNodeListResult] = useState<MaintenanceOutcome | undefined>(undefined)
  const [nodeListError, setNodeListError] = useState<string | undefined>(undefined)
  const [nodeDetailBusy, setNodeDetailBusy] = useState(false)
  const [nodeDetailResult, setNodeDetailResult] = useState<MaintenanceOutcome | undefined>(undefined)
  const [nodeDetailError, setNodeDetailError] = useState<string | undefined>(undefined)

  // Tag management state.
  const [tagsBusy, setTagsBusy] = useState(false)
  const [tagsResult, setTagsResult] = useState<MaintenanceOutcome | undefined>(undefined)
  const [tagsError, setTagsError] = useState<string | undefined>(undefined)
  const [newTag, setNewTag] = useState('')
  const [deleteTagName, setDeleteTagName] = useState('')

  // Suggestion edge state.
  const [placeSuggested, setPlaceSuggested] = useState('')
  const [placeOwner, setPlaceOwner] = useState('')
  const [placeRank, setPlaceRank] = useState('1')
  const [cutSuggested, setCutSuggested] = useState('')
  const [cutOwner, setCutOwner] = useState('')
  const [cutBoth, setCutBoth] = useState(false)

  // Circuit property state.
  const [setTarget, setSetTarget] = useState('')
  const [setProp, setSetProp] = useState<string>(MAINTENANCE_SET_PROPS[0] ?? 'role')
  const [setValue, setSetValue] = useState('plain')
  const [setLifespan, setSetLifespan] = useState('')
  const [setActivationRule, setSetActivationRule] = useState('')
  const [setMatchPattern, setSetMatchPattern] = useState('')
  const [setTool, setSetTool] = useState('')
  const [setAdapter, setSetAdapter] = useState('')
  const [setArgsPattern, setSetArgsPattern] = useState('')
  const [setJev, setSetJev] = useState('')
  const [setJevThreshold, setSetJevThreshold] = useState('')

  // Node content edit state.
  const [updateTarget, setUpdateTarget] = useState('')
  const [updateMode, setUpdateMode] = useState('append')
  const [updateAppend, setUpdateAppend] = useState('')
  const [updateOld, setUpdateOld] = useState('')
  const [updateNew, setUpdateNew] = useState('')

  // Delete state.
  const [deleteTarget, setDeleteTarget] = useState('')
  const [deleteKind, setDeleteKind] = useState('')
  const [deleteValue, setDeleteValue] = useState('')

  // Local (non-persistent) recent maintenance operation log.
  const [history, setHistory] = useState<HistoryEntry[]>([])

  // Shared write confirmation/result state.
  const [pendingWrite, setPendingWrite] = useState<PendingWrite | undefined>(undefined)
  const [writeBusy, setWriteBusy] = useState(false)
  const [writeResult, setWriteResult] = useState<MaintenanceOutcome | undefined>(undefined)
  const [writeError, setWriteError] = useState<string | undefined>(undefined)
  const [writeSection, setWriteSection] = useState<WriteSection | undefined>(undefined)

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

  const applyDecision = (decision: WriteDecision): void => {
    if (decision.kind === 'fail') {
      failWrite(decision.section, decision.message)
      return
    }
    askWrite(decision.section, decision.command, decision.args, decision.danger)
  }

  const askCreateTag = (): void =>
    applyDecision(decideCreateTag(newTag.trim(), t('maintMissingArgs')))
  const askDeleteTag = (): void =>
    applyDecision(decideDeleteTag(deleteTagName.trim(), t('maintMissingArgs')))
  const askPlace = (): void =>
    applyDecision(
      decidePlace(
        placeSuggested,
        placeOwner,
        placeRank,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askCut = (): void =>
    applyDecision(
      decideCut(cutSuggested, cutOwner, cutBoth, tokensOf, t('maintMissingArgs')),
    )
  const askSet = (): void =>
    applyDecision(
      decideSet(
        {
          target: setTarget,
          prop: setProp,
          value: setValue,
          lifespan: setLifespan,
          activationRule: setActivationRule,
          matchPattern: setMatchPattern,
          tool: setTool,
          adapter: setAdapter,
          argsPattern: setArgsPattern,
          jev: setJev,
          jevThreshold: setJevThreshold,
        },
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askUpdate = (): void =>
    applyDecision(
      decideUpdate(
        updateTarget,
        updateMode,
        updateAppend,
        updateOld,
        updateNew,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askDelete = (): void =>
    applyDecision(
      decideDelete(
        deleteTarget,
        deleteKind,
        deleteValue,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )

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

  const confirmPanel = (section: WriteSection): ReactNode => {
    if (pendingWrite === undefined || pendingWrite.section !== section) return null
    return h(
      'div',
      null,
      h('h4', null, t('maintConfirmTitle')),
      h('div', { className: 'dshhw-note' }, t('maintConfirmNote')),
      h('div', { className: 'dshhw-preview' }, commandPreview(pendingWrite.command, pendingWrite.args)),
      pendingWrite.danger ? h('div', { className: 'dshhw-warn' }, t('maintConfirmDanger')) : null,
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn ds-btn--primary',
            disabled: writeBusy || !ready,
            onClick: () => {
              void confirmWrite()
            },
          },
          writeBusy ? t('maintRunning') : t('maintConfirmButton'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn',
            disabled: writeBusy,
            onClick: () => setPendingWrite(undefined),
          },
          t('maintCancel'),
        ),
      ),
    )
  }

  const writeFeedback = (section: WriteSection): ReactNode => {
    if (writeSection !== section) return null
    return h(
      'div',
      null,
      writeError === undefined
        ? null
        : h('div', { className: 'dshhw-error' }, t('error', { message: writeError })),
      h(atoms.MaintenanceResult, { result: writeResult, t }),
    )
  }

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

  return {
    ...atoms,
    t,
    tokensOf,
    // state
    status,
    manualName,
    setManualName,
    manual,
    manualLoading,
    manualError,
    command,
    setCommand,
    inputs,
    setInput,
    busy,
    setResult,
    setError,
    result,
    error,
    nodeTag,
    setNodeTag,
    nodeNames,
    setNodeNames,
    nodeListBusy,
    nodeListResult,
    nodeListError,
    nodeDetailBusy,
    nodeDetailResult,
    nodeDetailError,
    tagsBusy,
    tagsResult,
    tagsError,
    newTag,
    setNewTag,
    deleteTagName,
    setDeleteTagName,
    placeSuggested,
    setPlaceSuggested,
    placeOwner,
    setPlaceOwner,
    placeRank,
    setPlaceRank,
    cutSuggested,
    setCutSuggested,
    cutOwner,
    setCutOwner,
    cutBoth,
    setCutBoth,
    setTarget,
    setSetTarget,
    setProp,
    setSetProp,
    setValue,
    setSetValue,
    setLifespan,
    setSetLifespan,
    setActivationRule,
    setSetActivationRule,
    setMatchPattern,
    setSetMatchPattern,
    setTool,
    setSetTool,
    setAdapter,
    setSetAdapter,
    setArgsPattern,
    setSetArgsPattern,
    setJev,
    setSetJev,
    setJevThreshold,
    setSetJevThreshold,
    updateTarget,
    setUpdateTarget,
    updateMode,
    setUpdateMode,
    updateAppend,
    setUpdateAppend,
    updateOld,
    setUpdateOld,
    updateNew,
    setUpdateNew,
    deleteTarget,
    setDeleteTarget,
    deleteKind,
    setDeleteKind,
    deleteValue,
    setDeleteValue,
    history,
    setHistory,
    pendingWrite,
    setPendingWrite,
    writeBusy,
    writeResult,
    writeError,
    writeSection,
    // derived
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
    // handlers
    loadTags,
    listNodes,
    readNode,
    askCreateTag,
    askDeleteTag,
    askPlace,
    askCut,
    askSet,
    askUpdate,
    askDelete,
    confirmWrite,
    run,
    confirmPanel,
    writeFeedback,
  }
}

/** 维护页里 `set` 属性下拉的选项（`MAINTENANCE_SET_PROPS` 共享给 CircuitSection）。 */
export const SET_PROP_OPTIONS = MAINTENANCE_SET_PROPS

/** 类型出口（页面与 sections 共用）。 */
export type {
  Dispatch,
  MaintenanceInputs,
  PendingWrite,
  ReactElement,
  SetStateAction,
  WriteSection,
}
