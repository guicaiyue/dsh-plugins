/**
 * 设计库视图（DSG5）：检索上游 974 条资料 + 个人条目增改删 + 沙箱预览 + 撤销。
 *
 * 数据全部走宿主只读/写入路由 `/api/harness/design-library`（见 `api.ts`）：
 *   - 首屏不请求 `/get` / `/preview`；切到本视图才拉 `/list`（一次）；
 *   - 选中条目 → `/get?id=` 详情；点「预览沙箱」→ `/preview?id=`；
 *   - 已审（`executable:true`）→ iframe `sandbox="allow-scripts"` + 宿主 CSP 的 srcdoc；
 *   - 未审（所有个人内容）→ 不生成 srcdoc、不渲染 iframe，只 `<pre>` 展示源码；
 *   - 删除前先 `/preview` 取回 demoHtml（撤销要用完整字段 create 同 id 恢复）；删后显示
 *     「已删除 + 撤销」；撤销 = 用保存的完整字段 create 同 id 恢复（内置墓碑与个人条目都可恢复）；
 *   - 新建/编辑走 `/create`、`/update`（带 `expectedRevision`）；409 保留草稿并提供
 *     「刷新版本并重试」/「放弃这次修改」；401 显示未授权提示；503 显示可重试；
 *   - 页面从不读 `localStorage` 或 `html[data-ds-design]`，设计与明暗只从主题桥快照取
 *     （预览 iframe 的配色变量用当前设计的角色 token 注入）。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Badge,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Filter,
  Input,
  List,
  ListRow,
  Loading,
  Pagination,
  StatusAlert,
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
import { LIBRARY_PAGE_SIZE } from '../constants.ts'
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

interface UndoRecord {
  readonly name: string
  readonly revision: number
  readonly input: DesignInput
}

export interface LibraryViewProps {
  readonly bridge: ThemeBridge | null
  /** 视图是否当前可见：首次可见才拉列表；切走再切回保留状态、不重复请求。 */
  readonly active: boolean
  /** 可选注入客户端（单测用）；不传时用默认 fetch 客户端。 */
  readonly client?: LibraryClient
}

function sourceLabel(meta: DesignViewMeta): string {
  return meta.source === 'builtin' ? '内置' : '个人'
}

function reviewLabel(review: DesignViewMeta['reviewStatus']): string {
  return review === 'reviewed' ? '已审' : '未审'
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

export function LibraryView({ bridge, active, client: injected }: LibraryViewProps) {
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [fallbackClient] = useState(() => createLibraryClient())
  const client = injected ?? fallbackClient

  // ---------- 列表 ----------
  const [queryInput, setQueryInput] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [tag, setTag] = useState('')
  const [offset, setOffset] = useState(0)
  const [list, setList] = useState<ListResult | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState<LibraryError | null>(null)

  // ---------- 详情 / 预览 / 指南 ----------
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<DesignDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<LibraryError | null>(null)
  const [rawPreview, setRawPreview] = useState<DesignPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<LibraryError | null>(null)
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
  const previewSeq = useRef(0)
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
      setSelectedId(id)
      setDetail(null)
      setDetailError(null)
      setDetailLoading(true)
      setRawPreview(null)
      setPreviewError(null)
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

  // 首次可见才拉列表；之后切走再切回保留状态、不重复请求。
  useEffect(() => {
    if (!active || loadedOnceRef.current) return
    loadedOnceRef.current = true
    void loadList({ offset: 0, q: '', tag: '' })
  }, [active, loadList])

  const loadPreview = async (id: string): Promise<void> => {
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    setPreviewError(null)
    // 先清掉旧预览：失败时不能把上一次的 iframe 留在「预览读取失败」下面当成功结果看。
    setRawPreview(null)
    const res = await client.preview(id)
    if (!aliveRef.current || seq !== previewSeq.current) return
    setPreviewLoading(false)
    if (res.ok) setRawPreview(res.value)
    else setPreviewError(res.error)
  }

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
    let demoHtml = ''
    if (rawPreview !== null && rawPreview.id === target.design.id) {
      demoHtml = demoHtmlOf(rawPreview)
    } else {
      setFormEditLoading(true)
      const res = await client.preview(target.design.id)
      if (!aliveRef.current) return
      setFormEditLoading(false)
      if (!res.ok) {
        setActionError(`无法打开编辑：读取示例内容失败（${res.error.message}）。没有改动任何数据。`)
        return
      }
      setRawPreview(res.value)
      demoHtml = demoHtmlOf(res.value)
    }
    const fields = fieldsOf(target, demoHtml)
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
    setRawPreview(null)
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
    setRawPreview(null)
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
    const res = await client.preview(target.design.id)
    if (!aliveRef.current) return
    setDeletePrepBusy(false)
    if (!res.ok) {
      setActionError(`无法准备删除：读取示例内容失败（${res.error.message}）。没有删除任何数据。`)
      return
    }
    const demoHtml = demoHtmlOf(res.value)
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
    setUndo(saved)
    setUndoError(null)
    setDeleteTarget(null)
    setDeleteDemoHtml('')
    setDetail(null)
    setSelectedId(null)
    setRawPreview(null)
    setPreviewError(null)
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
  const previewSpec = rawPreview === null ? null : buildPreviewFrame(rawPreview, { roleVars })
  const page = pageOfOffset(offset, LIBRARY_PAGE_SIZE)
  const pages = pageCount(list?.total ?? 0, LIBRARY_PAGE_SIZE)
  const inferred = detail === null ? null : inferContracts(detail.design.tags)

  return (
    <div className="dsg-view-body" data-view="library">
      <section className="dsg-panel" aria-labelledby="dsg-library-head-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-library-head-title">
              设计资料库
            </h2>
            <p className="dsg-panel-desc">
              上游 974 条只读资料 + 你自己的条目（写进 $DSH_HOME/design-library/records）。检索、详情与预览按需请求；首屏不拉详情与预览。
            </p>
          </div>
          <div className="dsg-row">
            <Button size="sm" variant="primary" data-action="new-design" onClick={openCreate}>
              新建条目
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={listLoading}
              data-action="refresh-list"
              onClick={() => void loadList({ offset, q: submittedQuery, tag })}
            >
              刷新列表
            </Button>
            <Button size="sm" variant="ghost" data-action="toggle-guide" onClick={openGuide}>
              查看使用指南
            </Button>
          </div>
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
      {notice === '' ? null : (
        <StatusAlert tone="ok" title="完成">
          <span data-notice="">{notice}</span>
        </StatusAlert>
      )}
      {actionError === '' ? null : (
        <StatusAlert tone="danger" title="操作未完成">
          {actionError}
        </StatusAlert>
      )}

      <div className="dsg-lib-layout">
        <section className="dsg-lib-list" aria-label="设计列表">
          <Filter
            label="检索设计"
            actions={
              <Button size="sm" variant="primary" data-action="search" onClick={submitSearch}>
                搜索
              </Button>
            }
          >
            <Input
              value={queryInput}
              size="sm"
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
          {list !== null ? (
            <div className="dsg-row" data-tag-bar="">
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
          ) : null}
          {list === null ? null : (
            <p className="dsg-note" data-list-summary="">
              共 {list.total} 条匹配 / 库内 {list.libraryTotal} 条 · 第 {page} / {pages} 页
              {list.mode === 'keyword' ? ' · 关键字' : list.mode === 'fuzzy' ? ' · 模糊' : ''}
            </p>
          )}
          {listError !== null ? (
            <StatusAlert
              tone={listError.code === 'unauthorized' || listError.code === 'forbidden' ? 'warn' : 'danger'}
              title={listError.code === 'unauthorized' ? '未授权' : '列表读取失败'}
              action={
                listError.code === 'unauthorized' || listError.code === 'forbidden' ? undefined : (
                  <Button size="sm" data-action="retry-list" onClick={() => void loadList({ offset, q: submittedQuery, tag })}>
                    重试
                  </Button>
                )
              }
            >
              <span data-list-error="">{listError.message}</span>
            </StatusAlert>
          ) : null}
          {listLoading && list === null ? (
            <Loading>正在读取设计资料…</Loading>
          ) : list !== null && list.designs.length === 0 ? (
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
          ) : list !== null ? (
            <div className="dsg-lib-scroll" data-list-scroll="">
              <List label="设计条目" selectable>
                {list.designs.map((entry) => (
                  <ListRow
                    key={entry.id}
                    label={entry.name}
                    description={entry.summary === '' ? entry.id : entry.summary}
                    meta={`${sourceLabel(entry)}${entry.edited ? ' · 已修改' : ''} · ${reviewLabel(entry.reviewStatus)} · rev ${String(entry.revision)}`}
                    selected={selectedId === entry.id}
                    onSelect={() => void selectDesign(entry.id)}
                  />
                ))}
              </List>
            </div>
          ) : null}
          {list !== null && list.total > LIBRARY_PAGE_SIZE ? (
            <Pagination page={page} pageCount={pages} onChange={changePage} label="设计列表分页" />
          ) : null}
        </section>

        <section className="dsg-lib-detail" aria-label="设计详情">
          {selectedId === null ? (
            <EmptyState
              title="选择一条设计"
              description="在左侧列表里挑一条看详情，或点「新建条目」写一条个人记录。"
              action={
                <Button size="sm" data-action="new-design-empty" onClick={openCreate}>
                  新建条目
                </Button>
              }
            />
          ) : detailLoading ? (
            <Loading>正在读取详情…</Loading>
          ) : detailError !== null ? (
            <StatusAlert
              tone={detailError.code === 'not-found' || detailError.code === 'unauthorized' ? 'warn' : 'danger'}
              title={detailError.code === 'not-found' ? '没找到这条设计' : '详情读取失败'}
              action={
                <Button size="sm" data-action="retry-detail" onClick={() => void selectDesign(selectedId)}>
                  重试
                </Button>
              }
            >
              {detailError.message}
            </StatusAlert>
          ) : detail !== null ? (
            <div
              className="dsg-lib-detail"
              data-detail-id={detail.design.id}
              data-detail-revision={detail.design.revision}
              data-detail-source={detail.design.source}
              data-detail-review={detail.design.reviewStatus}
            >
              <div className="dsg-lib-detail-head">
                <div className="dsg-row">
                  <h3 className="dsg-lib-name">{detail.design.name}</h3>
                  <Badge tone="neutral">{sourceLabel(detail.design)}</Badge>
                  <Badge tone={detail.design.reviewStatus === 'reviewed' ? 'ok' : 'warn'}>
                    {detail.design.reviewStatus === 'reviewed' ? '已审 · 可执行' : '未审 · 只读'}
                  </Badge>
                  {detail.design.edited ? <Badge tone="warn">已修改</Badge> : null}
                </div>
                <div className="dsg-lib-meta">
                  <span className="dsg-mono">{detail.design.id}</span>
                  <span>rev {detail.design.revision}</span>
                  <span>创建 {formatTimestamp(detail.design.createdAt)}</span>
                  <span>更新 {formatTimestamp(detail.design.updatedAt)}</span>
                </div>
                <div className="dsg-lib-tags">
                  {detail.design.tags.length === 0
                    ? null
                    : detail.design.tags.map((entry) => (
                      <Button
                        key={entry}
                        size="sm"
                        variant="ghost"
                        data-tag-jump={entry}
                        onClick={() => chooseTag(entry)}
                      >
                        #{entry}
                      </Button>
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

              <div className="dsg-lib-block">
                <h4 className="dsg-lib-block-title">摘要与用法</h4>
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

              <div className="dsg-lib-block">
                <h4 className="dsg-lib-block-title">相关设计</h4>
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

              <div className="dsg-lib-block">
                <h4 className="dsg-lib-block-title">可能对应的生产组件</h4>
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

              <div className="dsg-lib-block">
                <div className="dsg-row">
                  <h4 className="dsg-lib-block-title">prompt</h4>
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
                <pre className="dsg-lib-source" data-detail-prompt="">
                  {detail.prompt}
                </pre>
              </div>

              <div className="dsg-lib-block" data-lib-preview="">
                <div className="dsg-row">
                  <h4 className="dsg-lib-block-title">沙箱预览</h4>
                  <Button
                    size="sm"
                    variant="neutral"
                    loading={previewLoading}
                    data-action="load-preview"
                    onClick={() => void loadPreview(detail.design.id)}
                  >
                    {rawPreview === null ? '预览沙箱' : '重新加载预览'}
                  </Button>
                  {rawPreview === null ? null : (
                    <Badge tone={rawPreview.executable ? 'ok' : 'warn'}>
                      {rawPreview.executable ? '已审 · 可执行（沙箱 iframe）' : '未审 · 只读源码'}
                    </Badge>
                  )}
                  {rawPreview === null ? null : (
                    <span className="dsg-note">
                      {rawPreview.bytes} 字节 · rev {rawPreview.revision} · {rawPreview.mode}
                    </span>
                  )}
                </div>
                {previewError === null ? null : (
                  <StatusAlert
                    tone="danger"
                    title="预览读取失败"
                    action={
                      <Button size="sm" data-action="retry-preview" onClick={() => void loadPreview(detail.design.id)}>
                        重试
                      </Button>
                    }
                  >
                    {previewError.message}
                  </StatusAlert>
                )}
                {rawPreview === null ? (
                  <p className="dsg-note">
                    点击「预览沙箱」读取宿主 /preview：已审内容放进只给 allow-scripts 的 iframe；未审内容只展示源码、不执行。
                  </p>
                ) : previewSpec === null || !previewSpec.executable ? (
                  <>
                    <StatusAlert tone="warn" title="未审内容只读">
                      未审示例不执行脚本：不生成 srcdoc、不渲染 iframe，只展示源码。
                    </StatusAlert>
                    <div className="dsg-row">
                      <Button
                        size="sm"
                        variant="ghost"
                        data-action="copy-source"
                        onClick={() => void copyText(previewSpec?.sourceText ?? '', '源码')}
                      >
                        复制源码
                      </Button>
                      <span className="dsg-note">
                        含脚本：{rawPreview.signals.hasScript ? '是' : '否'} · 含表单：
                        {rawPreview.signals.hasForm ? '是' : '否'} · 含内联处理器：
                        {rawPreview.signals.hasInlineHandler ? '是' : '否'} · 外链{' '}
                        {rawPreview.signals.externalUrls.length} 个
                      </span>
                    </div>
                    <pre className="dsg-lib-source" data-preview-source="">
                      {previewSpec?.sourceText ?? ''}
                    </pre>
                  </>
                ) : (
                  <>
                    <div className="dsg-lib-frame-wrap" data-preview-frame-wrap="">
                      <iframe
                        key={`${rawPreview.id}:${rawPreview.revision}:${snapshot.design}:${snapshot.colorScheme}`}
                        className="dsg-lib-frame"
                        data-preview-frame="sandbox"
                        data-preview-id={rawPreview.id}
                        data-preview-sandbox={previewSpec.sandbox ?? ''}
                        title={previewSpec.title}
                        sandbox={previewSpec.sandbox ?? undefined}
                        srcDoc={previewSpec.srcdoc ?? undefined}
                        referrerPolicy="no-referrer"
                      />
                    </div>
                    <p className="dsg-note">
                      沙箱 iframe：sandbox=allow-scripts（不给 allow-same-origin、存储与弹窗）；CSP 用宿主响应的
                      csp，外部请求被拦截。示例配色由当前设计 {snapshot.design} ·{' '}
                      {snapshot.colorScheme === 'dark' ? '深色' : '浅色'} 的角色 token 注入。
                    </p>
                    <div className="dsg-row">
                      <span className="dsg-note">
                        含脚本：{rawPreview.signals.hasScript ? '是' : '否'} · 含表单：
                        {rawPreview.signals.hasForm ? '是' : '否'} · 含 iframe：
                        {rawPreview.signals.hasIframe ? '是' : '否'} · 内联处理器：
                        {rawPreview.signals.hasInlineHandler ? '是' : '否'} · 外链{' '}
                        {rawPreview.signals.externalUrls.length} 个
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            <Loading>正在读取详情…</Loading>
          )}
        </section>
      </div>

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
