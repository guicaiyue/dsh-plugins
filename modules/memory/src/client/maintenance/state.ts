/**
 * 维护页的全部页面状态（逐字搬自旧包 `client.js` 的 `MaintenancePage` 的 `useState` 段）。
 *
 * 单独一个 hook：`model.ts` 只留 effect / 请求 / 写操作行为，状态声明与 setter 表放这里，
 * 保证每个文件 ≤ 400 行。状态名与旧包逐字一致（`pendingWrite` / `writeSection` / `history` …）。
 * 「最近维护操作」只保存在当前页面状态（最多 10 条、刷新或切换标签页清空），与原实现一致。
 */
import { useState } from 'react'
import type { MaintenanceManual, MaintenanceOutcome, StatusPayload } from '../kit/types.ts'
import {
  EMPTY_MAINTENANCE_INPUTS,
  MAINTENANCE_COMMANDS,
  MAINTENANCE_MANUALS,
  MAINTENANCE_SET_PROPS,
} from './constants.ts'
import type { HistoryEntry, MaintenanceInputs, PendingWrite, WriteSection } from './constants.ts'

/** 维护页状态 hook（返回全部 state 值与对应 setter）。 */
export function useMaintenanceState() {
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

  return {
    status,
    setStatus,
    manualName,
    setManualName,
    manual,
    setManual,
    manualLoading,
    setManualLoading,
    manualError,
    setManualError,
    command,
    setCommand,
    inputs,
    setInputs,
    busy,
    setBusy,
    result,
    setResult,
    error,
    setError,
    nodeTag,
    setNodeTag,
    nodeNames,
    setNodeNames,
    nodeListBusy,
    setNodeListBusy,
    nodeListResult,
    setNodeListResult,
    nodeListError,
    setNodeListError,
    nodeDetailBusy,
    setNodeDetailBusy,
    nodeDetailResult,
    setNodeDetailResult,
    nodeDetailError,
    setNodeDetailError,
    tagsBusy,
    setTagsBusy,
    tagsResult,
    setTagsResult,
    tagsError,
    setTagsError,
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
    setWriteBusy,
    writeResult,
    setWriteResult,
    writeError,
    setWriteError,
    writeSection,
    setWriteSection,
  }
}

/** 维护页状态（`ReturnType<typeof useMaintenanceState>`）。 */
export type MaintenanceState = ReturnType<typeof useMaintenanceState>
