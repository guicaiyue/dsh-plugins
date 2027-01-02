/**
 * 页面里可复用的小组件：标签、状态点、三个对话框。
 *
 * 只做展示与受控输入；请求与状态全部留在 page.tsx —— 组件不碰 fetch，
 * 测试才能只渲染、不 mock 网络。
 *
 * 对话框、字段、输入、选择、分段控件、标签、状态点全部走 `@dsh-harness/ui-react`
 * 与设计系统 kit；本文件只保留旧导出名（`Chip` / `Dot` / `*Dialog`）与业务布局。
 */

import { useId, useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  Badge,
  Button,
  Chip as SharedChip,
  Dialog,
  Field,
  Input,
  SegmentedControl,
  Select,
  StatusAlert,
  Switch,
  Textarea,
} from '@dsh-harness/ui-react'
import type {
  GitNexusWatchState,
  GitNexusWatchStatus,
  ModelRef,
  SettingsValue,
} from '../shared/protocol.js'
import { modelKey } from '../shared/model-key.js'
import {
  ARCHIFY_TYPES,
  type ArchifyType,
  type Concept,
  type Persistence,
  type Project,
} from '../shared/types.js'
import type { Translate } from './panel.js'

/** 运行记录里的时钟：按本地时区显示 HH:mm:ss。 */
export function clockText(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso.slice(11, 19)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
}

/** 小标签（`.ds-badge`）。`dot` 时在文字前挂一个跟随文字色的状态点。 */
export function Chip({
  tone = 'default',
  dot = false,
  children,
}: {
  tone?: 'default' | 'ok' | 'warn' | 'accent' | 'danger'
  dot?: boolean
  children: ReactNode
}): ReactElement {
  return (
    <Badge tone={tone === 'default' ? 'neutral' : tone}>
      {dot ? <span className="ds-status-dot dap-chipdot" aria-hidden="true" /> : null}
      {children}
    </Badge>
  )
}

/** 状态点（`.ds-status-dot`）；`run` 用运行中色 + 脉冲（`prefers-reduced-motion` 下停）。 */
export function Dot({ tone = 'ok' }: { tone?: 'ok' | 'warn' | 'err' | 'run' }): ReactElement {
  const cls =
    tone === 'ok'
      ? 'ds-status-dot ds-status-dot--ok'
      : tone === 'warn'
        ? 'ds-status-dot ds-status-dot--warn'
        : tone === 'err'
          ? 'ds-status-dot ds-status-dot--danger'
          : 'ds-status-dot dap-dot--run'
  return <span className={cls} aria-hidden="true" />
}

/** 对话框页脚：左侧一句说明，右侧动作按钮。 */
function DialogFooter({
  note,
  children,
}: {
  note: ReactNode
  children: ReactNode
}): ReactElement {
  return (
    <div className="dap-foot">
      <span className="dap-foot__note">{note}</span>
      <div className="dap-foot__actions">{children}</div>
    </div>
  )
}

/** 新增项目对话框。 */
export function NewProjectDialog({
  t,
  busy,
  onClose,
  onSubmit,
}: {
  t: Translate
  busy: boolean
  onClose: () => void
  onSubmit: (name: string, repoPath: string) => void
}): ReactElement {
  const [name, setName] = useState('')
  const [repoPath, setRepoPath] = useState('')
  const [invalid, setInvalid] = useState(false)

  const submit = (): void => {
    if (repoPath.trim().length === 0) {
      setInvalid(true)
      return
    }
    onSubmit(name.trim(), repoPath.trim())
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialog.addTitle')}
      description={t('empty.body')}
      closeLabel={t('action.close')}
      busy={busy}
      footer={
        <DialogFooter note={t('git.noRepoHint')}>
          <Button size="sm" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button size="sm" variant="primary" onClick={submit} loading={busy}>
            {t('action.submit')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="dap-dialog__stack">
        <Field label={t('field.name')}>
          <Input
            value={name}
            placeholder={t('field.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            modalAutofocus
          />
        </Field>
        <Field label={t('field.path')} error={invalid ? t('field.pathRequired') : undefined}>
          <Input
            value={repoPath}
            placeholder={t('field.pathPlaceholder')}
            onChange={(e) => {
              setRepoPath(e.target.value)
              setInvalid(false)
            }}
          />
        </Field>
      </div>
    </Dialog>
  )
}

/** 编辑项目对话框：改项目名称 + 开关 GitNexus 索引自动更新（代码库路径只读）。 */
export function EditProjectDialog({
  t,
  project,
  watch,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  t: Translate
  project: Project
  watch: GitNexusWatchState | null
  busy: boolean
  /** 保存失败的文案；null = 没有错误。 */
  error: string | null
  onClose: () => void
  onSubmit: (name: string, gitnexusAutoUpdate: boolean) => void
}): ReactElement {
  const [name, setName] = useState(project.name)
  const [autoUpdate, setAutoUpdate] = useState(project.gitnexusAutoUpdate)
  const hintId = useId()
  const status = project.gitnexusAutoUpdate ? (watch?.status ?? 'starting') : 'stopped'
  const statusLabel = project.gitnexusAutoUpdate
    ? gitnexusStatusLabel(t, status)
    : t('gitnexus.status.off')

  const submit = (): void => {
    onSubmit(name.trim(), autoUpdate)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialog.editProject')}
      description={t('dialog.editProjectSub')}
      closeLabel={t('action.close')}
      busy={busy}
      footer={
        <DialogFooter note={t('dialog.editProjectFoot')}>
          <Button size="sm" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button size="sm" variant="primary" onClick={submit} loading={busy}>
            {t('action.save')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="dap-dialog__stack">
        {error !== null ? <StatusAlert tone="danger">{error}</StatusAlert> : null}
        <Field label={t('field.name')} hint={t('field.namePlaceholder')}>
          <Input
            value={name}
            placeholder={t('field.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            modalAutofocus
          />
        </Field>
        <div className="dap-group">
          <span className="dap-group__label">{t('field.repoPathReadonly')}</span>
          <span className="dap-editpath" title={project.repoPath}>
            {project.repoPath}
          </span>
        </div>
        <div className="dap-toggle">
          <div className="dap-toggle__text">
            <span className="dap-toggle__title">{t('field.gitnexusAutoUpdate')}</span>
            <span className="dap-hint" id={hintId}>
              {t('field.gitnexusAutoUpdateHint')}
            </span>
          </div>
          <Switch
            checked={autoUpdate}
            onChange={setAutoUpdate}
            label={t('field.gitnexusAutoUpdate')}
            describedBy={hintId}
            disabled={busy}
          />
        </div>
        {project.gitnexusAutoUpdate ? (
          <div className="dap-watchstate">
            <Chip tone={gitnexusWatchTone(status)} dot>
              {statusLabel}
            </Chip>
            {watch?.detail != null ? (
              <span className="dap-hint dap-watchstate__detail">{watch.detail}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}

/** 监听状态 → 共享徽标/Chip 色调（`watching` 才是成功色；`starting` 只是过渡态）。 */
export function gitnexusWatchTone(
  status: GitNexusWatchStatus | null | undefined,
): 'default' | 'ok' | 'warn' | 'danger' {
  if (status === 'watching') return 'ok'
  if (status === 'error') return 'danger'
  if (status === 'stopped') return 'default'
  return 'warn'
}

/** 监听状态 → 页面文案（未知状态按启动中展示）。 */
export function gitnexusStatusLabel(
  t: Translate,
  status: GitNexusWatchStatus | null | undefined,
): string {
  const key =
    status === 'watching' ||
    status === 'starting' ||
    status === 'stopped' ||
    status === 'error'
      ? status
      : 'starting'
  return t(`gitnexus.status.${key}`)
}

export interface DiagramDraft {
  readonly title: string
  readonly prompt: string
  readonly persistence: Persistence
  readonly parentId: string | null
  readonly conceptIds: readonly string[]
  readonly renderer: ArchifyType | null
  readonly pathScope: readonly string[]
}

/** 从概念证据里推几个目录候选，够弹窗做「目录范围」。 */
export function scopeOptions(project: Project): readonly string[] {
  const dirs = new Set<string>()
  for (const concept of project.concepts) {
    for (const evidence of concept.evidence) {
      const parts = evidence.split('/').filter((part) => part.length > 0)
      if (parts.length === 0) continue
      const top = parts[0] as string
      dirs.add(
        parts.length >= 2 && (top === 'src' || top === 'packages' || top === 'apps')
          ? `${top}/${parts[1] as string}`
          : top,
      )
    }
  }
  const out = [...dirs].slice(0, 8)
  return out.length > 0 ? out : ['src']
}

/** 新建图对话框。 */
export function NewDiagramDialog({
  t,
  project,
  selectedId,
  busy,
  onClose,
  onSubmit,
}: {
  t: Translate
  project: Project
  selectedId: string | null
  busy: boolean
  onClose: () => void
  onSubmit: (draft: DiagramDraft) => void
}): ReactElement {
  const [prompt, setPrompt] = useState('')
  const [persistence, setPersistence] = useState<Persistence>('permanent')
  const [underCurrent, setUnderCurrent] = useState(selectedId !== null)
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [renderer, setRenderer] = useState<ArchifyType | null>(null)
  const [pathScope, setPathScope] = useState<readonly string[]>([])
  const concepts = useMemo(() => project.concepts.slice(0, 24), [project.concepts])
  const scopes = useMemo(() => scopeOptions(project), [project])

  const toggleConcept = (id: string): void => {
    setChosen((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }
  const toggleScope = (dir: string): void => {
    setPathScope((prev) => (prev.includes(dir) ? prev.filter((x) => x !== dir) : [...prev, dir]))
  }

  const submit = (): void => {
    onSubmit({
      title: prompt.trim().slice(0, 24),
      prompt: prompt.trim(),
      persistence,
      parentId: underCurrent && selectedId !== null ? selectedId : null,
      conceptIds: chosen,
      renderer,
      pathScope,
    })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialog.newDiagram')}
      description={t('dialog.newDiagramSub')}
      size="lg"
      closeLabel={t('action.close')}
      busy={busy}
      footer={
        <DialogFooter note={t('qa.mergeHint')}>
          <Button size="sm" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={submit}
            loading={busy}
            disabled={prompt.trim().length === 0}
          >
            {t('action.submit')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="dap-dialog__stack">
        <div className="dap-group">
          <span className="dap-group__label">{t('field.renderer')}</span>
          <span className="dap-hint">{t('field.rendererHint')}</span>
          <div className="dap-typebar">
            <SharedChip
              size="sm"
              selected={renderer === null}
              onClick={() => setRenderer(null)}
              label={
                <>
                  {t('renderer.auto')} <span className="dap-type-pick__k">agent</span>
                </>
              }
            />
            {ARCHIFY_TYPES.map((kind) => (
              <SharedChip
                key={kind}
                size="sm"
                selected={renderer === kind}
                onClick={() => setRenderer(kind)}
                label={
                  <>
                    {t(`renderer.${kind}`)} <span className="dap-type-pick__k">{kind}</span>
                  </>
                }
              />
            ))}
          </div>
          <div className="dap-type-detail">
            {renderer === null ? (
              <div className="dap-type-detail__empty">{t('renderer.autoHint')}</div>
            ) : (
              <>
                <div className="dap-type-detail__head">
                  <b>{t(`renderer.${renderer}`)}</b>
                  <code>{renderer}</code>
                </div>
                <div className="dap-type-detail__row">
                  <span>{t('renderer.fit')}</span>
                  <p>{t(`renderer.${renderer}.fit`)}</p>
                </div>
                <div className="dap-type-detail__row">
                  <span>{t('renderer.show')}</span>
                  <p>{t(`renderer.${renderer}.show`)}</p>
                </div>
                <div className="dap-type-detail__row">
                  <span>{t('renderer.grasp')}</span>
                  <p>{t(`renderer.${renderer}.grasp`)}</p>
                </div>
              </>
            )}
          </div>
        </div>

        <Field label={t('field.prompt')}>
          <Textarea
            value={prompt}
            rows={4}
            placeholder={
              renderer === null
                ? t('field.promptPlaceholder')
                : `${t(`renderer.${renderer}`)}：${t('field.promptPlaceholder')}`
            }
            onChange={(e) => setPrompt(e.target.value)}
            modalAutofocus
          />
        </Field>

        <div className="dap-group">
          <span className="dap-group__label">{t('field.concepts')}</span>
          <div className="dap-concepts">
            {concepts.map((concept: Concept) => (
              <SharedChip
                key={concept.id}
                size="sm"
                selected={chosen.includes(concept.id)}
                onClick={() => toggleConcept(concept.id)}
                label={<span title={concept.summary}>{concept.name}</span>}
              />
            ))}
          </div>
          <p className="dap-hint">{t('scope.conceptHint')}</p>
        </div>

        <div className="dap-group">
          <span className="dap-group__label">{t('field.pathScope')}</span>
          <div className="dap-concepts">
            {scopes.map((dir) => (
              <SharedChip
                key={dir}
                size="sm"
                selected={pathScope.includes(dir)}
                onClick={() => toggleScope(dir)}
                label={dir}
              />
            ))}
          </div>
          <p className="dap-hint">{t('scope.pathHint')}</p>
        </div>

        <div className="dap-group">
          <span className="dap-group__label">{t('field.persistence')}</span>
          <SegmentedControl
            size="sm"
            label={t('field.persistence')}
            value={persistence}
            onChange={(value) => setPersistence(value === 'temporary' ? 'temporary' : 'permanent')}
            options={[
              { value: 'permanent', label: t('persistence.permanent') },
              { value: 'temporary', label: t('persistence.temporary') },
            ]}
          />
          <p className="dap-hint">
            {persistence === 'permanent'
              ? t('persistence.permanentHint')
              : t('persistence.temporaryHint')}
          </p>
        </div>

        <div className="dap-group">
          <span className="dap-group__label">{t('field.parent')}</span>
          <SegmentedControl
            size="sm"
            label={t('field.parent')}
            value={underCurrent ? 'current' : 'none'}
            onChange={(value) => setUnderCurrent(value === 'current')}
            options={[
              { value: 'none', label: t('parent.none') },
              { value: 'current', label: t('parent.current'), disabled: selectedId === null },
            ]}
          />
        </div>
      </div>
    </Dialog>
  )
}

/** 铅笔图标（编辑项目入口）。尺寸跟随字号，颜色跟随按钮。 */
export function EditIcon({ size = 13 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" />
      <path d="M13.5 6.5l3 3" />
    </svg>
  )
}

/** 齿轮图标（设置入口）。尺寸跟随字号，颜色跟随按钮。 */
export function GearIcon({ size = 13 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.47V21a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1.05-1.47 1.6 1.6 0 0 0-1.77.32l-.06.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-1.47-.97H3a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.47-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.06a1.9 1.9 0 1 1 2.7-2.7l.06.06A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 .97-1.47V3a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 .97 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.06a1.6 1.6 0 0 0-.32 1.77V9a1.6 1.6 0 0 0 1.47.97H21a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.47.97z" />
    </svg>
  )
}

/**
 * 设置对话框：**只有一个字段**——分析用哪个模型。
 *
 * 模型选项不是插件编的，是宿主 `modelCatalog()` 列出来的（用户在 DSH 里
 * 配好、当前真的能路由到的那些）。目录拿不到时只留「跟随宿主默认」一项，
 * 并且把原因写在提示里，不假装能选。
 */
export function SettingsDialog({
  t,
  settings,
  busy,
  onClose,
  onSubmit,
}: {
  t: Translate
  settings: SettingsValue | null
  busy: boolean
  onClose: () => void
  onSubmit: (model: ModelRef | null) => void
}): ReactElement {
  const catalog = settings?.catalog ?? null
  const current = settings?.model ?? null
  const [chosen, setChosen] = useState<string>(current === null ? '' : modelKey(current))
  const options = catalog?.options ?? []
  const selectedOption = options.find((option) => option.key === chosen) ?? null

  const submit = (): void => {
    onSubmit(
      selectedOption === null
        ? null
        : { provider: selectedOption.provider, model: selectedOption.model },
    )
  }

  const fallbackText =
    catalog !== null && catalog.fallback !== null
      ? `${catalog.fallback.provider} / ${catalog.fallback.model}`
      : null

  const hint =
    catalog === null || catalog.source === 'unavailable'
      ? t('settings.unavailable')
      : options.length === 0
        ? t('settings.noModels')
        : t('field.modelHint')

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialog.settings')}
      description={t('dialog.settingsSub')}
      closeLabel={t('action.close')}
      busy={busy}
      footer={
        <DialogFooter note={t('settings.scopeHint')}>
          <Button size="sm" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </Button>
          <Button size="sm" variant="primary" onClick={submit} loading={busy}>
            {t('action.save')}
          </Button>
        </DialogFooter>
      }
    >
      <div className="dap-dialog__stack">
        <Field label={t('field.model')} hint={hint}>
          <Select
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
            modalAutofocus
            options={[
              {
                value: '',
                label:
                  fallbackText === null
                    ? t('model.followDefault')
                    : t('model.followDefaultNamed', { model: fallbackText }),
              },
              ...options.map((option) => ({
                value: option.key,
                label: `${option.providerName} · ${option.name}`,
              })),
            ]}
          />
        </Field>
        {selectedOption?.description != null ? (
          <p className="dap-hint">{selectedOption.description}</p>
        ) : null}
        {catalog !== null && catalog.failures.length > 0 ? (
          <StatusAlert tone="warn">
            {t('settings.providerFailed', {
              list: catalog.failures.map((f) => f.providerName).join('、'),
            })}
          </StatusAlert>
        ) : null}
        <div className="dap-group">
          <span className="dap-group__label">{t('field.sessionMode')}</span>
          <span className="dap-hint">
            {settings?.subagentSessions === true
              ? t('settings.sessionSubagent')
              : t('settings.sessionPlain')}
          </span>
        </div>
      </div>
    </Dialog>
  )
}
