/**
 * 设计库视图（DSG5）：画廊 + 详情弹窗 + 个人条目增改删 + 沙箱演示 + 撤销。
 *
 * 交互形态（参考 ui.philomel.cc/browse.html）：
 *   - 首屏就是卡片画廊：每张卡片以真实演示缩略图为主（懒加载，见 `LibraryGallery.tsx`），
 *     下面是名称、摘要、少量 tag 与状态；顶部只留紧凑工具栏（搜索 / 标签筛选 / 新建 / 刷新 /
 *     指南 / 匹配条数），分页保留；
 *   - 点卡片打开详情弹窗（左右分栏，左侧大尺寸交互演示，右侧独立滚动）：名称 + 来源/审核徽章、
 *     id / rev / 时间、tags、编辑 / 删除、摘要与用法、相关设计（点了在弹窗内切换）、可能对应的
 *     生产组件、prompt（带复制）。窄屏上下堆叠。打开即请求 `/preview` 并加载演示；
 *   - 未审（`executable !== true`）内容只展示源码、不执行：不生成 srcdoc、不渲染 iframe；
 *   - 缩略图与详情共用 `preview-store` 的 `id@revision` 缓存与并发闸；编辑 / 删除后失效；
 *   - 删除前先取回 demoHtml（撤销要用完整字段 create 同 id 恢复）；删后显示「已删除 + 撤销」；
 *   - 新建 / 编辑走 `/create`、`/update`（带 `expectedRevision`）；409 保留草稿并提供
 *     「刷新版本并重试」/「放弃这次修改」；401 显示未授权提示；503 显示可重试；
 *   - 页面从不读 `localStorage` 或 `html[data-ds-design]`，设计与明暗只从主题桥快照取
 *     （预览 iframe 的配色变量用当前设计的角色 token 注入）。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import {
  Badge,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Filter,
  Grid,
  IconButton,
  Input,
  Loading,
  Pagination,
  StatusAlert,
  Text,
  Textarea,
} from '@dsh-harness/ui-react'
import type { ThemeBridge } from '../bridge.ts'
import { storeOf } from '../bridge.ts'
import {
  buildDesignInput,
  createLibraryClient,
  type DesignDetail,
  type DesignInput,
  type DesignPreview,
  type DesignViewMeta,
  type GuideResult,
  type LibraryClient,
  type LibraryError,
  type ListResult,
} from '../api.ts'
import { LIBRARY_PAGE_SIZE, PREVIEW_DESIGN_HEIGHT, PREVIEW_DESIGN_WIDTH } from '../constants.ts'
import { createPreviewStore, type PreviewStore } from '../preview-store.ts'
import { buildPreviewFrame } from '../sandbox.ts'
import {
  clampOffset,
  formatTimestamp,
  inferContracts,
  pageCount,
  pageOffset,
  pageOfOffset,
} from '../state.ts'
import { designRoleVars } from '../tokens.ts'
import { LibraryCard } from './LibraryGallery.tsx'
import { useFitScale } from './use-fit-scale.ts'

type FormFieldKey =
  | 'id'
  | 'name'
  | 'tags'
  | 'aliases'
  | 'related'
  | 'summary'
  | 'usage'
  | 'caution'
  | 'hint'
  | 'inspiration'
  | 'prompt'
  | 'demoHtml'

type FormFields = Record<FormFieldKey, string>

const EMPTY_FORM: FormFields = {
  id: '',
  name: '',
  tags: '',
  aliases: '',
  related: '',
  summary: '',
  usage: '',
  caution: '',
  hint: '',
  inspiration: '',
  prompt: '',
  demoHtml: '',
}

/** 缩略图与详情弹窗共用的固定设计视口（与 styles.ts 的 `.dsg-gal-frame` / `.dsg-detail-viewport`
 *  同源）：页面以自定义属性下发，JS 只按容器尺寸算 scale。 */
const PREVIEW_VIEWPORT_STYLE = {
  '--dsg-preview-w': `${String(PREVIEW_DESIGN_WIDTH)}px`,
  '--dsg-preview-h': `${String(PREVIEW_DESIGN_HEIGHT)}px`,
} as CSSProperties

interface UndoRecord {
  readonly name: string
  readonly revision: number
  readonly input: DesignInput
}

export interface LibraryViewProps {
  readonly bridge: ThemeBridge | null
  /** 视图是否当前可见：首次可见才拉列表；切走再切回保留筛选、不重复请求。 */
  readonly active: boolean
  /** 可选注入客户端（单测用）；不传时用默认 fetch 客户端。 */
  readonly client?: LibraryClient
}

function sourceLabel(meta: DesignViewMeta): string {
  return meta.source === 'builtin' ? '内置' : '个人'
}

function formErrorMessage(error: LibraryError): string {
  if (error.code === 'id-exists') return `${error.message} 草稿已保留：换一个 id 再提交，或留空让系统生成。`
  if (error.code === 'duplicate-name') return `${error.message} 草稿已保留：换一个名称再提交。`
  if (error.code === 'service-unavailable') return `${error.message} 草稿已保留，可以稍后重试。`
  if (error.code === 'unauthorized' || error.code === 'forbidden') return error.message
  return `${error.message} 草稿已保留。`
}

function fieldsOf(detail: DesignDetail, demoHtml: string): FormFields {
  const design = detail.design
  return {
    id: design.id,
    name: design.name,
    tags: design.tags.join(', '),
    aliases: design.aliases.join(', '),
    related: design.related.join(', '),
    summary: design.summary,
    usage: design.usage,
    caution: design.caution,
    hint: design.hint,
    inspiration: design.inspiration,
    prompt: detail.prompt,
    demoHtml,
  }
}

function demoHtmlOf(preview: DesignPreview): string {
  return preview.html ?? preview.sourceText ?? ''
}

function undoInputOf(detail: DesignDetail, demoHtml: string): DesignInput {
  const design = detail.design
  return {
    id: design.id,
    name: design.name,
    tags: [...design.tags],
    aliases: [...design.aliases],
    related: [...design.related],
    summary: design.summary,
    usage: design.usage,
    caution: design.caution,
    hint: design.hint,
    inspiration: design.inspiration,
    prompt: detail.prompt,
    demoHtml,
  }
}

interface DetailPreviewProps {
  readonly detail: DesignDetail
  readonly previewStore: PreviewStore
  readonly roleVars: Readonly<Record<string, string>>
  /** 主题 / 明暗变化时重建 iframe（srcdoc 里的配色变量跟着换）。 */
  readonly frameKey: string
  readonly copiedNote: string
  readonly onRetry: () => void
  readonly onCopySource: (text: string) => void
}

/** 详情弹窗左侧：大尺寸交互演示（已审 → 沙箱 iframe；未审 → 只读源码）。 */
function DetailPreview({
  detail,
  previewStore,
  roleVars,
  frameKey,
  copiedNote,
  onRetry,
  onCopySource,
}: DetailPreviewProps) {
  const fitRef = useRef<HTMLDivElement>(null)
  useSyncExternalStore(previewStore.subscribe, previewStore.getSnapshot, previewStore.getSnapshot)
  const stored = previewStore.getEntry(detail.design.id, detail.design.revision)
  const frameReady = stored?.status === 'ok' && stored.preview !== null
  useFitScale(fitRef, PREVIEW_DESIGN_WIDTH, PREVIEW_DESIGN_HEIGHT, '--dsg-fit-scale', frameReady)

  if (stored === undefined || stored.status === 'loading') {
    return (
      <div className="dsg-detail-stage" data-lib-preview="">
        <div className="dsg-detail-center">
          <Loading>正在加载演示…</Loading>
        </div>
      </div>
    )
  }
  if (stored.status === 'error' || stored.preview === null) {
    return (
      <div className="dsg-detail-stage" data-lib-preview="">
        <StatusAlert
          tone="danger"
          title="演示读取失败"
          action={
            <Button size="sm" data-action="retry-preview" onClick={onRetry}>
              重试
            </Button>
          }
        >
          {stored.error?.message ?? '预览读取失败'}
        </StatusAlert>
      </div>
    )
  }
  const preview = stored.preview
  const frame = buildPreviewFrame(preview, { roleVars })
  if (!frame.executable || frame.srcdoc === null) {
    const sourceText = frame.sourceText ?? ''
    return (
      <div className="dsg-detail-stage" data-lib-preview="">
        <StatusAlert tone="warn" title="未审内容只读">
          未审示例不执行脚本：不生成 srcdoc、不渲染 iframe，只展示源码。
        </StatusAlert>
        <div className="dsg-row">
          <Button size="sm" variant="ghost" data-action="copy-source" onClick={() => onCopySource(sourceText)}>
            复制源码
          </Button>
          {copiedNote === '' ? null : (
            <span className="dsg-note" data-copied-note="">
              {copiedNote}
            </span>
          )}
        </div>
        <pre className="dsg-detail-code" data-preview-source="">
          {sourceText}
        </pre>
      </div>
    )
  }
  return (
    <div className="dsg-detail-stage" data-lib-preview="">
      <div className="dsg-detail-fitbox" ref={fitRef} data-detail-fitbox="">
        <div className="dsg-detail-viewport">
          <iframe
            key={`${preview.id}:${preview.revision}:${frameKey}`}
            className="dsg-detail-frame"
            data-preview-frame="sandbox"
            data-preview-id={preview.id}
            data-preview-sandbox={frame.sandbox ?? ''}
            title={frame.title}
            sandbox={frame.sandbox ?? undefined}
            srcDoc={frame.srcdoc ?? undefined}
            referrerPolicy="no-referrer"
          />
        </div>
      </div>
    </div>
  )
}

export function LibraryView({ bridge, active, client: injected }: LibraryViewProps) {
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [fallbackClient] = useState(() => createLibraryClient())
  const client = injected ?? fallbackClient
  const [previewStore] = useState(() => createPreviewStore(client))

  // ---------- 列表 ----------
  const [queryInput, setQueryInput] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [tag, setTag] = useState('')
  const [offset, setOffset] = useState(0)
  const [list, setList] = useState<ListResult | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState<LibraryError | null>(null)

  // ---------- 详情弹窗 / 指南 ----------
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<DesignDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<LibraryError | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [guide, setGuide] = useState<GuideResult | null>(null)
  const [guideLoading, setGuideLoading] = useState(false)
  const [guideError, setGuideError] = useState<LibraryError | null>(null)

  // ---------- 结果提示 / 删除 / 撤销 ----------
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [undo, setUndo] = useState<UndoRecord | null>(null)
  const [undoBusy, setUndoBusy] = useState(false)
  const [undoError, setUndoError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DesignDetail | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deletePrepBusy, setDeletePrepBusy] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteDemoHtml, setDeleteDemoHtml] = useState('')
  const [copiedNote, setCopiedNote] = useState('')

  // ---------- 新建 / 编辑表单 ----------
  const [formOpen, setFormOpen] = useState(false)
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create')
  const [formFields, setFormFields] = useState<FormFields>(EMPTY_FORM)
  const [formBaseline, setFormBaseline] = useState<FormFields>(EMPTY_FORM)
  const [formTargetId, setFormTargetId] = useState('')
  const [formRevision, setFormRevision] = useState(0)
  const [formBusy, setFormBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [formConflict, setFormConflict] = useState<string | null>(null)
  const [formEditLoading, setFormEditLoading] = useState(false)

  const aliveRef = useRef(true)
  const loadedOnceRef = useRef(false)
  const listSeq = useRef(0)
  const detailSeq = useRef(0)
  const guideSeq = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const loadList = useCallback(
    async (opts: { offset: number; q: string; tag: string }): Promise<void> => {
      const seq = ++listSeq.current
      setListLoading(true)
      setListError(null)
      const res = await client.list({
        q: opts.q,
        tag: opts.tag,
        offset: opts.offset,
        limit: LIBRARY_PAGE_SIZE,
      })
      if (!aliveRef.current || seq !== listSeq.current) return
      setListLoading(false)
      if (res.ok) {
        setList(res.value)
        setOffset(res.value.offset)
      } else {
        setListError(res.error)
      }
    },
    [client],
  )

  const selectDesign = useCallback(
    async (id: string): Promise<void> => {
      const seq = ++detailSeq.current
      setDetailId(id)
      setDetail(null)
      setDetailError(null)
      setDetailLoading(true)
      setCopiedNote('')
      setNotice('')
      setActionError('')
      const res = await client.get(id)
      if (!aliveRef.current || seq !== detailSeq.current) return
      setDetailLoading(false)
      if (res.ok) setDetail(res.value)
      else setDetailError(res.error)
    },
    [client],
  )

  const closeDetail = useCallback((): void => {
    detailSeq.current += 1
    setDetailId(null)
    setDetail(null)
    setDetailError(null)
    setDetailLoading(false)
    setNotice('')
    setActionError('')
    setCopiedNote('')
  }, [])

  // 首次可见才拉列表；之后切走再切回保留筛选、不重复请求。
  useEffect(() => {
    if (!active || loadedOnceRef.current) return
    loadedOnceRef.current = true
    void loadList({ offset: 0, q: '', tag: '' })
  }, [active, loadList])

  // 弹窗是模态的：切走视图（例如驾驶舱换页 / 测试切标签）时关掉，避免隐藏视图里留着浮层。
  useEffect(() => {
    if (active) return
    closeDetail()
    setFormOpen(false)
    setFormConflict(null)
    setFormError(null)
    setDeleteConfirmOpen(false)
    setDeleteTarget(null)
    setDeleteDemoHtml('')
    setGuideOpen(false)
  }, [active, closeDetail])

  // 详情一到就请求演示（打开弹窗即加载；缓存命中时 request 是空操作）。
  useEffect(() => {
    if (detail === null) return
    previewStore.request(detail.design.id, detail.design.revision, { priority: true })
  }, [detail, previewStore])

  const loadGuide = async (): Promise<void> => {
    const seq = ++guideSeq.current
    setGuideLoading(true)
    setGuideError(null)
    const res = await client.guide()
    if (!aliveRef.current || seq !== guideSeq.current) return
    setGuideLoading(false)
    if (res.ok) setGuide(res.value)
    else setGuideError(res.error)
  }

  const openGuide = (): void => {
    setGuideOpen(true)
    if (guide === null && !guideLoading) void loadGuide()
  }

  async function copyText(text: string, label: string): Promise<void> {
    try {
      const clipboard = (globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } })
        .navigator?.clipboard
      if (clipboard?.writeText === undefined) throw new Error('clipboard unavailable')
      await clipboard.writeText(text)
      setCopiedNote(`已复制${label}`)
    } catch {
      setCopiedNote(`当前环境不支持剪贴板，请手动选择${label}复制`)
    }
  }

  function submitSearch(): void {
    const q = queryInput.trim()
    setSubmittedQuery(q)
    setOffset(0)
    void loadList({ offset: 0, q, tag })
  }

  function chooseTag(next: string): void {
    const value = next === tag ? '' : next
    setTag(value)
    setOffset(0)
    setSubmittedQuery(queryInput.trim())
    void loadList({ offset: 0, q: queryInput.trim(), tag: value })
  }

  /** 详情里的 tag 点击：跳到对应筛选并关掉弹窗（回到列表看结果）。 */
  function jumpToTag(next: string): void {
    chooseTag(next)
    closeDetail()
  }

  function changePage(nextPage: number): void {
    const nextOffset = pageOffset(nextPage, LIBRARY_PAGE_SIZE)
    setOffset(nextOffset)
    void loadList({ offset: nextOffset, q: submittedQuery, tag })
  }

  // ---------- 新建 / 编辑 ----------
  function openCreate(): void {
    setFormMode('create')
    setFormFields(EMPTY_FORM)
    setFormBaseline(EMPTY_FORM)
    setFormTargetId('')
    setFormRevision(0)
    setFormError(null)
    setFormConflict(null)
    setFormOpen(true)
  }

  async function openEdit(): Promise<void> {
    if (detail === null || formEditLoading) return
    const target = detail
    setActionError('')
    setFormEditLoading(true)
    const entry = await previewStore.ensure(target.design.id, target.design.revision, { priority: true })
    if (!aliveRef.current) return
    setFormEditLoading(false)
    if (entry.status !== 'ok' || entry.preview === null) {
      setActionError(
        `无法打开编辑：读取示例内容失败（${entry.error?.message ?? '未知错误'}）。没有改动任何数据。`,
      )
      return
    }
    const fields = fieldsOf(target, demoHtmlOf(entry.preview))
    setFormMode('edit')
    setFormTargetId(target.design.id)
    setFormRevision(target.design.revision)
    setFormFields(fields)
    setFormBaseline(fields)
    setFormError(null)
    setFormConflict(null)
    setFormOpen(true)
  }

  function closeForm(): void {
    if (formBusy) return
    setFormOpen(false)
    setFormError(null)
    setFormConflict(null)
  }

  function setField(key: FormFieldKey, value: string): void {
    setFormFields((previous) => ({ ...previous, [key]: value }))
  }

  async function submitForm(): Promise<void> {
    if (formBusy) return
    if (formFields.name.trim() === '' || formFields.prompt.trim() === '' || formFields.demoHtml.trim() === '') {
      setFormError('名称、prompt 与 demoHtml 必填；草稿已保留。')
      return
    }
    setFormBusy(true)
    setFormError(null)

    if (formMode === 'create') {
      const input = buildDesignInput({ ...formFields, includeId: true })
      const res = await client.create(input)
      if (!aliveRef.current) return
      setFormBusy(false)
      if (!res.ok) {
        setFormError(formErrorMessage(res.error))
        return
      }
      const created = res.value.design
      setFormOpen(false)
      setFormConflict(null)
      setQueryInput('')
      setSubmittedQuery('')
      setTag('')
      previewStore.invalidate(created.id)
      await loadList({ offset: 0, q: '', tag: '' })
      await selectDesign(created.id)
      // 成功提示放在选中之后：selectDesign 会清掉上一轮提示，先设会被它抹掉。
      if (aliveRef.current) setNotice(`已新建「${created.name}」（id ${created.id}，rev ${created.revision}）。`)
      return
    }

    const input = buildDesignInput({ ...formFields, includeId: false })
    const res = await client.update(formTargetId, formRevision, input)
    if (!aliveRef.current) return
    setFormBusy(false)
    if (!res.ok) {
      if (res.error.code === 'revision-conflict') {
        setFormConflict(res.error.message)
        return
      }
      setFormError(formErrorMessage(res.error))
      return
    }
    const saved = res.value.design
    setFormOpen(false)
    setFormConflict(null)
    setFormError(null)
    previewStore.invalidate(saved.id)
    await loadList({ offset, q: submittedQuery, tag })
    await selectDesign(saved.id)
    if (aliveRef.current) setNotice(`已保存「${saved.name}」（rev ${saved.revision}）。`)
  }

  /** 409 后：保留草稿，重新拉最新版本，用同草稿 + 最新 revision 再提交一次。 */
  async function retryConflict(): Promise<void> {
    if (formBusy || formConflict === null || formMode !== 'edit') return
    setFormBusy(true)
    setFormError(null)
    const latest = await client.get(formTargetId)
    if (!aliveRef.current) return
    if (!latest.ok) {
      setFormBusy(false)
      setFormError(`刷新版本失败（${latest.error.message}）；草稿已保留，可以稍后再试。`)
      return
    }
    const revision = latest.value.design.revision
    setFormRevision(revision)
    const input = buildDesignInput({ ...formFields, includeId: false })
    const res = await client.update(formTargetId, revision, input)
    if (!aliveRef.current) return
    setFormBusy(false)
    if (!res.ok) {
      if (res.error.code === 'revision-conflict') {
        setFormConflict(res.error.message)
        return
      }
      setFormError(formErrorMessage(res.error))
      return
    }
    const saved = res.value.design
    setFormOpen(false)
    setFormConflict(null)
    setFormError(null)
    previewStore.invalidate(saved.id)
    await loadList({ offset, q: submittedQuery, tag })
    await selectDesign(saved.id)
    if (aliveRef.current) setNotice(`已用最新版本保存「${saved.name}」（rev ${saved.revision}）。`)
  }

  /** 放弃这次修改：关表单，详情重新读最新版本。 */
  async function discardConflict(): Promise<void> {
    if (formBusy) return
    const targetId = formTargetId
    setFormOpen(false)
    setFormConflict(null)
    setFormError(null)
    setFormFields(formBaseline)
    setActionError('')
    if (targetId !== '') await selectDesign(targetId)
  }

  // ---------- 删除 / 撤销 ----------
  async function requestDelete(): Promise<void> {
    if (detail === null || deletePrepBusy) return
    const target = detail
    setActionError('')
    setNotice('')
    setDeletePrepBusy(true)
    // 撤销恢复需要完整字段：detail 没有 demoHtml，先经 /preview 取回（已审是 html，未审是 sourceText）。
    const entry = await previewStore.ensure(target.design.id, target.design.revision, { priority: true })
    if (!aliveRef.current) return
    setDeletePrepBusy(false)
    if (entry.status !== 'ok' || entry.preview === null) {
      setActionError(
        `无法准备删除：读取示例内容失败（${entry.error?.message ?? '未知错误'}）。没有删除任何数据。`,
      )
      return
    }
    const demoHtml = demoHtmlOf(entry.preview)
    if (demoHtml.trim() === '') {
      setActionError('这条设计没有可恢复的示例内容，无法保证撤销；已取消删除。')
      return
    }
    setDeleteDemoHtml(demoHtml)
    setDeleteTarget(target)
    setDeleteConfirmOpen(true)
  }

  async function confirmDelete(): Promise<void> {
    if (deleteTarget === null || deleteBusy) return
    const target = deleteTarget
    setDeleteBusy(true)
    setActionError('')
    const res = await client.remove(target.design.id, target.design.revision)
    if (!aliveRef.current) return
    setDeleteBusy(false)
    setDeleteConfirmOpen(false)
    if (!res.ok) {
      setDeleteTarget(null)
      if (res.error.code === 'revision-conflict' || res.error.code === 'not-found') {
        // 先刷新再报错：selectDesign / loadList 会清掉上一轮 actionError，先设会被抹掉。
        if (res.error.code === 'revision-conflict') await selectDesign(target.design.id)
        else await loadList({ offset, q: submittedQuery, tag })
        if (aliveRef.current) setActionError(`未删除：${res.error.message} 已重新读取最新版本，可再试一次。`)
        return
      }
      setActionError(`未删除：${res.error.message}`)
      return
    }
    const saved: UndoRecord = {
      name: target.design.name,
      revision: target.design.revision,
      input: undoInputOf(target, deleteDemoHtml),
    }
    previewStore.invalidate(target.design.id)
    setUndo(saved)
    setUndoError(null)
    setDeleteTarget(null)
    setDeleteDemoHtml('')
    closeDetail()
    setNotice('')
    const remainingTotal = Math.max(0, (list?.total ?? 1) - 1)
    const nextOffset = clampOffset(offset, remainingTotal, LIBRARY_PAGE_SIZE)
    setOffset(nextOffset)
    await loadList({ offset: nextOffset, q: submittedQuery, tag })
  }

  async function undoDelete(): Promise<void> {
    if (undo === null || undoBusy) return
    const record = undo
    setUndoBusy(true)
    setUndoError(null)
    const res = await client.create(record.input)
    if (!aliveRef.current) return
    setUndoBusy(false)
    if (!res.ok) {
      setUndoError(`撤销失败（${res.error.message}）：${record.name} 仍未恢复。可以重试，或手动新建同 id 条目。`)
      return
    }
    const restored = res.value.design
    previewStore.invalidate(restored.id)
    setUndo(null)
    setQueryInput('')
    setSubmittedQuery('')
    setTag('')
    await loadList({ offset: 0, q: '', tag: '' })
    await selectDesign(restored.id)
    if (aliveRef.current) setNotice(`已撤销删除：用相同 id 恢复「${restored.name}」（rev ${restored.revision}）。`)
  }

  // ---------- 派生 ----------
  const roleVars = designRoleVars(snapshot.design, snapshot.colorScheme)
  const frameKey = `${snapshot.design}:${snapshot.colorScheme}`
  const page = pageOfOffset(offset, LIBRARY_PAGE_SIZE)
  const pages = pageCount(list?.total ?? 0, LIBRARY_PAGE_SIZE)
  const inferred = detail === null ? null : inferContracts(detail.design.tags)
  const detailOpen = detailId !== null
  const dialogNotice = detailOpen ? notice : ''
  const dialogError = detailOpen ? actionError : ''
  const pageNotice = detailOpen ? '' : notice
  const pageActionError = detailOpen ? '' : actionError

  return (
    <div className="dsg-view-body dsg-gallery-root" data-view="library" style={PREVIEW_VIEWPORT_STYLE}>
      <section className="dsg-gallery" aria-label="设计资料库">
        <h2 className="dsg-readable-hidden">设计资料库</h2>
        <div className="dsg-toolbar">
          <div className="dsg-toolbar-search">
            <Filter
              label="检索设计"
              actions={
                <Button size="md" variant="neutral" data-action="search" onClick={submitSearch}>
                  搜索
                </Button>
              }
            >
              <Input
                value={queryInput}
                size="md"
                placeholder="搜索名称、标签、说明…"
                aria-label="检索关键字"
                data-field="search-query"
                onChange={(event) => setQueryInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submitSearch()
                  }
                }}
              />
            </Filter>
          </div>
          <div className="dsg-toolbar-actions">
            <Button size="md" variant="primary" data-action="new-design" onClick={openCreate}>
              新建条目
            </Button>
            <Button
              size="md"
              variant="ghost"
              loading={listLoading}
              data-action="refresh-list"
              onClick={() => void loadList({ offset, q: submittedQuery, tag })}
            >
              刷新
            </Button>
            <Button size="md" variant="ghost" data-action="toggle-guide" onClick={openGuide}>
              使用指南
            </Button>
          </div>
        </div>
        <div className="dsg-toolbar-meta">
          {list === null ? null : (
            <p className="dsg-note" data-list-summary="">
              共 {list.total} 条匹配 / 库内 {list.libraryTotal} 条 · 第 {page} / {pages} 页
              {list.mode === 'keyword' ? ' · 关键字' : list.mode === 'fuzzy' ? ' · 模糊' : ''}
            </p>
          )}
          {list === null ? null : (
            <div className="dsg-tagbar" data-tag-bar="" role="group" aria-label="按标签筛选">
              <Chip label="全部" size="sm" selected={tag === ''} onClick={() => chooseTag('')} />
              {list.tags.map((entry) => (
                <Chip
                  key={entry.tag}
                  label={`${entry.tag} ${String(entry.count)}`}
                  size="sm"
                  selected={tag === entry.tag}
                  onClick={() => chooseTag(entry.tag)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {undo === null ? null : (
        <div className="dsg-banner" data-undo-banner="">
          <p className="dsg-banner-text">
            已删除「{undo.name}」（删除前版本 rev {undo.revision}）。撤销会用相同 id 新建并恢复完整字段。
          </p>
          <div className="dsg-banner-actions">
            <Button
              size="sm"
              variant="primary"
              loading={undoBusy}
              data-action="undo-delete"
              onClick={() => void undoDelete()}
            >
              撤销删除
            </Button>
            <Button size="sm" variant="ghost" disabled={undoBusy} onClick={() => setUndo(null)}>
              忽略
            </Button>
          </div>
        </div>
      )}
      {undoError === null ? null : (
        <StatusAlert tone="danger" title="撤销失败">
          {undoError}
        </StatusAlert>
      )}
      {pageNotice === '' ? null : (
        <StatusAlert tone="ok" title="完成">
          <span data-notice="">{pageNotice}</span>
        </StatusAlert>
      )}
      {pageActionError === '' ? null : (
        <StatusAlert tone="danger" title="操作未完成">
          {pageActionError}
        </StatusAlert>
      )}

      {listError !== null ? (
        <StatusAlert
          tone={listError.code === 'unauthorized' || listError.code === 'forbidden' ? 'warn' : 'danger'}
          title={listError.code === 'unauthorized' ? '未授权' : '列表读取失败'}
          action={
            listError.code === 'unauthorized' || listError.code === 'forbidden' ? undefined : (
              <Button
                size="sm"
                data-action="retry-list"
                onClick={() => void loadList({ offset, q: submittedQuery, tag })}
              >
                重试
              </Button>
            )
          }
        >
          <span data-list-error="">{listError.message}</span>
        </StatusAlert>
      ) : null}

      {list === null && listLoading ? <Loading>正在读取设计资料…</Loading> : null}
      {list !== null && list.designs.length === 0 ? (
        <EmptyState
          title="没有匹配的设计"
          description="换个关键字，或清空标签筛选再看。"
          action={
            <Button
              size="sm"
              data-action="clear-filters"
              onClick={() => {
                setQueryInput('')
                setSubmittedQuery('')
                setTag('')
                setOffset(0)
                void loadList({ offset: 0, q: '', tag: '' })
              }}
            >
              清空筛选
            </Button>
          }
        />
      ) : null}
      {list !== null && list.designs.length > 0 ? (
        <Grid minColumnWidth="240px" className="dsg-gallery-grid" data-gallery-grid="">
          {list.designs.map((entry) => (
            <LibraryCard
              key={entry.id}
              entry={entry}
              previewStore={previewStore}
              roleVars={roleVars}
              onOpen={(id) => void selectDesign(id)}
            />
          ))}
        </Grid>
      ) : null}
      {list !== null && list.total > LIBRARY_PAGE_SIZE ? (
        <div className="dsg-gallery-foot">
          <Pagination page={page} pageCount={pages} onChange={changePage} label="设计列表分页" />
        </div>
      ) : null}

      <Dialog
        open={detailOpen}
        onClose={closeDetail}
        title={detail?.design.name ?? detailId ?? '设计详情'}
        size="2xl"
        headless
        className="dsg-detail-dialog"
        bodyClassName="dsg-detail-body"
      >
        <div className="dsg-detail-split" style={PREVIEW_VIEWPORT_STYLE}>
          <section className="dsg-detail-left" aria-label="设计演示">
            {detailLoading ? (
              <div className="dsg-detail-stage">
                <div className="dsg-detail-center">
                  <Loading>正在读取详情…</Loading>
                </div>
              </div>
            ) : detailError !== null ? (
              <div className="dsg-detail-stage">
                <div className="dsg-detail-center">
                  <Text as="p" variant="caption" muted>
                    详情读取失败，重试后再看演示。
                  </Text>
                </div>
              </div>
            ) : detail !== null ? (
              <DetailPreview
                detail={detail}
                previewStore={previewStore}
                roleVars={roleVars}
                frameKey={frameKey}
                copiedNote={copiedNote}
                onRetry={() => previewStore.retry(detail.design.id, detail.design.revision, { priority: true })}
                onCopySource={(text) => void copyText(text, '源码')}
              />
            ) : (
              <div className="dsg-detail-stage">
                <div className="dsg-detail-center">
                  <Loading>正在读取详情…</Loading>
                </div>
              </div>
            )}
          </section>
          <aside className="dsg-detail-right" aria-label="设计信息">
            {dialogNotice === '' ? null : (
              <StatusAlert tone="ok" title="完成">
                <span data-notice="">{dialogNotice}</span>
              </StatusAlert>
            )}
            {dialogError === '' ? null : (
              <StatusAlert tone="danger" title="操作未完成">
                {dialogError}
              </StatusAlert>
            )}
            {detailLoading ? (
              <Loading>正在读取详情…</Loading>
            ) : detailError !== null ? (
              <StatusAlert
                tone={detailError.code === 'not-found' || detailError.code === 'unauthorized' ? 'warn' : 'danger'}
                title={detailError.code === 'not-found' ? '没找到这条设计' : '详情读取失败'}
                action={
                  <Button size="sm" data-action="retry-detail" onClick={() => void selectDesign(detailId ?? '')}>
                    重试
                  </Button>
                }
              >
                {detailError.message}
              </StatusAlert>
            ) : detail !== null ? (
              <div
                className="dsg-detail"
                data-detail-id={detail.design.id}
                data-detail-revision={detail.design.revision}
                data-detail-source={detail.design.source}
                data-detail-review={detail.design.reviewStatus}
              >
                <div className="dsg-detail-head">
                  <div className="dsg-row">
                    <h2 className="dsg-detail-name">{detail.design.name}</h2>
                    <Badge tone="neutral">{sourceLabel(detail.design)}</Badge>
                    <Badge tone={detail.design.reviewStatus === 'reviewed' ? 'ok' : 'warn'}>
                      {detail.design.reviewStatus === 'reviewed' ? '已审 · 可执行' : '未审 · 只读'}
                    </Badge>
                    {detail.design.edited ? <Badge tone="warn">已修改</Badge> : null}
                  </div>
                  <div className="dsg-detail-meta">
                    <span className="dsg-mono">{detail.design.id}</span>
                    <span>rev {detail.design.revision}</span>
                    <span>创建 {formatTimestamp(detail.design.createdAt)}</span>
                    <span>更新 {formatTimestamp(detail.design.updatedAt)}</span>
                  </div>
                  <div className="dsg-detail-tags">
                    {detail.design.tags.length === 0
                      ? null
                      : detail.design.tags.map((entry) => (
                        <span key={entry} data-tag-jump={entry}>
                          <Chip
                            label={`#${entry}`}
                            size="sm"
                            selected={tag === entry}
                            onClick={() => jumpToTag(entry)}
                          />
                        </span>
                      ))}
                  </div>
                </div>

                <div className="dsg-row" data-detail-actions="">
                  <Button
                    size="sm"
                    variant="primary"
                    loading={formEditLoading}
                    data-action="edit-design"
                    onClick={() => void openEdit()}
                  >
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={deletePrepBusy}
                    data-action="delete-design"
                    onClick={() => void requestDelete()}
                  >
                    删除
                  </Button>
                </div>

                <div className="dsg-detail-block">
                  <h3 className="dsg-detail-block-title">摘要与用法</h3>
                  <dl className="dsg-kv">
                    {detail.design.summary === '' ? null : (
                      <>
                        <dt>摘要</dt>
                        <dd data-detail-field="summary">{detail.design.summary}</dd>
                      </>
                    )}
                    {detail.design.usage === '' ? null : (
                      <>
                        <dt>适用</dt>
                        <dd data-detail-field="usage">{detail.design.usage}</dd>
                      </>
                    )}
                    {detail.design.caution === '' ? null : (
                      <>
                        <dt>注意</dt>
                        <dd data-detail-field="caution">{detail.design.caution}</dd>
                      </>
                    )}
                    {detail.design.hint === '' ? null : (
                      <>
                        <dt>提示</dt>
                        <dd data-detail-field="hint">{detail.design.hint}</dd>
                      </>
                    )}
                    {detail.design.inspiration === '' ? null : (
                      <>
                        <dt>灵感</dt>
                        <dd data-detail-field="inspiration">{detail.design.inspiration}</dd>
                      </>
                    )}
                    {detail.design.summary === '' &&
                    detail.design.usage === '' &&
                    detail.design.caution === '' &&
                    detail.design.hint === '' &&
                    detail.design.inspiration === '' ? (
                      <dd className="dsg-note">这条设计没有填写摘要、适用或注意事项（上游条目常见）。</dd>
                    ) : null}
                    {detail.design.aliases.length === 0 ? null : (
                      <>
                        <dt>别名</dt>
                        <dd>{detail.design.aliases.join('、')}</dd>
                      </>
                    )}
                  </dl>
                </div>

                <div className="dsg-detail-block">
                  <h3 className="dsg-detail-block-title">相关设计</h3>
                  {detail.related.length === 0 ? (
                    <p className="dsg-note">没有关联条目。</p>
                  ) : (
                    <div className="dsg-row" data-related="">
                      {detail.related.map((ref) =>
                        ref.resolved && ref.id !== undefined ? (
                          <Chip
                            key={ref.ref}
                            label={ref.name === undefined ? ref.id : `${ref.name}（${ref.ref}）`}
                            size="sm"
                            onClick={() => void selectDesign(ref.id as string)}
                          />
                        ) : (
                          <Badge key={ref.ref} tone="neutral">
                            {ref.ref}（未解析）
                          </Badge>
                        ),
                      )}
                    </div>
                  )}
                </div>

                <div className="dsg-detail-block">
                  <h3 className="dsg-detail-block-title">可能对应的生产组件</h3>
                  {inferred !== null && (inferred.ready.length > 0 || inferred.planned.length > 0) ? (
                    <div className="dsg-row" data-inferred-contracts="">
                      {inferred.ready.map((name) => (
                        <Badge key={name} tone="ok">
                          {name}
                        </Badge>
                      ))}
                      {inferred.planned.map((name) => (
                        <Badge key={name} tone="neutral">
                          {name}（待实现）
                        </Badge>
                      ))}
                      <span className="dsg-note">按标签推断，仅供参考。</span>
                    </div>
                  ) : (
                    <p className="dsg-note" data-inferred-contracts="none">
                      暂无对应生产组件（上游资料是视觉参考，不必强行套用 51 项契约）。
                    </p>
                  )}
                </div>

                <div className="dsg-detail-block">
                  <div className="dsg-row">
                    <h3 className="dsg-detail-block-title">PROMPT</h3>
                    <Button
                      size="sm"
                      variant="ghost"
                      data-action="copy-prompt"
                      onClick={() => void copyText(detail.prompt, ' prompt')}
                    >
                      复制 prompt
                    </Button>
                    {copiedNote === '' ? null : (
                      <span className="dsg-note" data-copied-note="">
                        {copiedNote}
                      </span>
                    )}
                  </div>
                  <pre className="dsg-detail-code dsg-detail-prompt" data-detail-prompt="">
                    {detail.prompt}
                  </pre>
                </div>
              </div>
            ) : (
              <Loading>正在读取详情…</Loading>
            )}
          </aside>
        </div>
        <div className="dsg-detail-close">
          <IconButton
            label="关闭详情"
            icon={<span aria-hidden="true">×</span>}
            size="md"
            variant="neutral"
            tooltip={false}
            modalAutofocus
            data-action="close-detail"
            onClick={closeDetail}
          />
        </div>
      </Dialog>

      <Dialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title="设计库使用指南"
        description="上游资料库的使用约定与检索说明（按需从 /guide 读取）。"
        size="lg"
        footer={
          <Button variant="ghost" onClick={() => setGuideOpen(false)}>
            关闭
          </Button>
        }
      >
        {guideLoading ? (
          <Loading>正在读取使用指南…</Loading>
        ) : guideError !== null ? (
          <StatusAlert
            tone="danger"
            title="指南读取失败"
            action={
              <Button size="sm" data-action="retry-guide" onClick={() => void loadGuide()}>
                重试
              </Button>
            }
          >
            {guideError.message}
          </StatusAlert>
        ) : guide === null ? (
          <Loading>正在读取使用指南…</Loading>
        ) : guide.available ? (
          <pre className="dsg-guide" data-guide-text="">
            {guide.text}
          </pre>
        ) : (
          <StatusAlert tone="warn" title="指南资源缺失">
            宿主没有找到使用指南资源（assets 未就绪）。
          </StatusAlert>
        )}
      </Dialog>

      <Dialog
        open={formOpen}
        onClose={closeForm}
        title={formMode === 'create' ? '新建设计条目' : '编辑设计条目'}
        description={
          formMode === 'create'
            ? '个人条目只写进 $DSH_HOME/design-library/records；demoHtml 会被视为未审内容，只读展示、不执行。'
            : '提交时带 expectedRevision；版本不一致（409）会保留草稿，并请你在冲突提示里刷新版本或放弃。'
        }
        size="lg"
        busy={formBusy}
        footer={
          <div className="dsg-demo-actions">
            <Button variant="ghost" disabled={formBusy} onClick={closeForm}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={formBusy}
              disabled={formConflict !== null}
              data-action="save-design"
              onClick={() => void submitForm()}
            >
              {formMode === 'create' ? '新建' : '保存修改'}
            </Button>
          </div>
        }
      >
        <div className="dsg-stack" data-design-form="">
          {formError === null ? null : (
            <StatusAlert tone="danger" title="提交未成功">
              <span data-form-error="">{formError}</span>
            </StatusAlert>
          )}
          {formConflict === null ? null : (
            <StatusAlert
              tone="warn"
              title="版本冲突（草稿已保留）"
              action={
                <div className="dsg-row">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={formBusy}
                    data-action="conflict-retry"
                    onClick={() => void retryConflict()}
                  >
                    刷新版本并重试
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={formBusy}
                    data-action="conflict-discard"
                    onClick={() => void discardConflict()}
                  >
                    放弃这次修改
                  </Button>
                </div>
              }
            >
              <span data-form-conflict="">{formConflict}</span>
              。你的修改还在表单里；也可以先改完再点「刷新版本并重试」。
            </StatusAlert>
          )}
          <div className="dsg-form-grid">
            <Field label="名称" required hint="最多 60 字，不能与可见条目重名">
              <Input
                data-field="name"
                value={formFields.name}
                onChange={(event) => setField('name', event.target.value)}
              />
            </Field>
            {formMode === 'create' ? (
              <Field label="id（可选）" hint="留空自动生成；只允许字母数字与 . _ -，最长 80">
                <Input
                  data-field="id"
                  value={formFields.id}
                  onChange={(event) => setField('id', event.target.value)}
                />
              </Field>
            ) : (
              <Field label="id" hint="id 不可修改">
                <Input data-field="id" value={formFields.id} disabled />
              </Field>
            )}
            <Field label="标签" hint="逗号分隔，最多 8 个，每个 ≤20 字">
              <Input
                data-field="tags"
                value={formFields.tags}
                placeholder="例如：按钮, 提示"
                onChange={(event) => setField('tags', event.target.value)}
              />
            </Field>
            <Field label="别名" hint="逗号分隔，最多 8 个，每个 ≤40 字">
              <Input
                data-field="aliases"
                value={formFields.aliases}
                onChange={(event) => setField('aliases', event.target.value)}
              />
            </Field>
            <Field label="关联" hint="相关设计的 id 或名字，逗号分隔，最多 8 个">
              <Input
                data-field="related"
                value={formFields.related}
                onChange={(event) => setField('related', event.target.value)}
              />
            </Field>
            <Field label="摘要" hint="一句话说明它是什么（≤300 字）">
              <Input
                data-field="summary"
                value={formFields.summary}
                onChange={(event) => setField('summary', event.target.value)}
              />
            </Field>
            <Field label="适用场景" hint="什么时候用它（≤240 字）">
              <Input
                data-field="usage"
                value={formFields.usage}
                onChange={(event) => setField('usage', event.target.value)}
              />
            </Field>
            <Field label="注意" hint="别怎么用（≤240 字）">
              <Input
                data-field="caution"
                value={formFields.caution}
                onChange={(event) => setField('caution', event.target.value)}
              />
            </Field>
            <Field label="提示" hint="使用小贴士（≤120 字）">
              <Input
                data-field="hint"
                value={formFields.hint}
                onChange={(event) => setField('hint', event.target.value)}
              />
            </Field>
            <Field label="灵感" hint="参考来源或设计动机（≤300 字）">
              <Input
                data-field="inspiration"
                value={formFields.inspiration}
                onChange={(event) => setField('inspiration', event.target.value)}
              />
            </Field>
            <div className="dsg-form-wide">
              <Field label="prompt" required hint="用来复现这条设计的提示词（≤32 KB）">
                <Textarea
                  rows={5}
                  data-field="prompt"
                  value={formFields.prompt}
                  onChange={(event) => setField('prompt', event.target.value)}
                />
              </Field>
            </div>
            <div className="dsg-form-wide">
              <Field label="demoHtml" required hint="示例 HTML（≤400 KB）；未审内容之后只展示源码，不在页面执行">
                <Textarea
                  rows={7}
                  data-field="demoHtml"
                  value={formFields.demoHtml}
                  onChange={(event) => setField('demoHtml', event.target.value)}
                />
              </Field>
            </div>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={deleteTarget === null ? '删除条目？' : `删除「${deleteTarget.design.name}」？`}
        description={
          deleteTarget === null
            ? '删除后可以撤销恢复。'
            : `内置条目删除后会变成墓碑（隐藏），个人条目会被删除记录隐藏；两者都能用「撤销删除」以相同 id 恢复（当前版本 rev ${deleteTarget.design.revision}）。`
        }
        confirmLabel="删除"
        cancelLabel="保留"
        tone="danger"
        acknowledgeLabel="我确认删除这条设计"
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (deleteBusy) return
          setDeleteConfirmOpen(false)
          setDeleteTarget(null)
          setDeleteDemoHtml('')
        }}
      />
    </div>
  )
}
