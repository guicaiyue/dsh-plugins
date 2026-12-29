import { Button, EmptyState, Input, SettingsGroup, Skeleton, StatusAlert, Tabs } from '@dsh-harness/ui-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { Catalog, CompactionStatus, LevelFilter, ReaderState } from './kit/types.ts'
import { skillsKit } from './skills-kit.ts'
import { PluginImpactDialog } from './PluginImpactDialog.tsx'
import { CompactionCounter, LevelChips } from './skills-controls.tsx'
import { legacyLangOf, legacyNoteText } from './legacy-copy.ts'
import { PluginSection, PresetSection, ProjectSection, UserSection } from './skills-sections.tsx'
import type { PluginTarget, SectionActions } from './skills-sections.tsx'
import { deriveSkillsView } from './skills-view.ts'
import { ENVIRONMENT_TABS, EnvironmentInventory, readProfileInventory } from './EnvironmentInventory.tsx'
import { EnvironmentPlugins } from './EnvironmentPlugins.tsx'
import { ProfileManagement } from './ProfileManagement.tsx'
import { ProfileViewButton } from './ProfileViewButton.tsx'
import { WorkspacePresets } from './WorkspacePresets.tsx'
import type { AgentCatalog } from '../shared/agents/types.ts'

/** `POST /compaction` 的 `value`（页面只读 `status`）。 */
interface CompactionReply {
  readonly status?: CompactionStatus | null | undefined
}

/** 驾驶舱「技能」页。 */
export function SkillsPage(): ReactElement {
  const kit = skillsKit()
  const [section, setSection] = useState('profile')
  const [inventory, setInventory] = useState<AgentCatalog | null>(null)
  const [inventoryError, setInventoryError] = useState('')
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<LevelFilter>('all')
  const [busy, setBusy] = useState<Record<string, boolean | undefined>>({})
  const [reviewPlugin, setReviewPlugin] = useState<PluginTarget | null>(null)
  const [reader, setReader] = useState<ReaderState | null>(null)
  const gate = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const token = ++gate.current
    setLoading(true)
    try {
      const value = await kit.call<Catalog>('/catalog')
      if (gate.current !== token) return
      setCatalog(value)
      setError(null)
    } catch (cause) {
      if (gate.current !== token) return
      setError(kit.describeCause(cause))
    } finally {
      if (gate.current === token) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const loadInventory = useCallback(async (): Promise<void> => {
    try {
      setInventory(await readProfileInventory())
      setInventoryError('')
    } catch (cause) {
      setInventoryError(kit.describeCause(cause))
    }
  }, [])
  useEffect(() => { void loadInventory() }, [loadInventory])

  const mark = (key: string, value: boolean): void => {
    setBusy((prev) => ({ ...prev, [key]: value }))
  }

  const openSkill = async (name: string, cwd?: string | undefined): Promise<void> => {
    setReader({ name, loading: true, error: null, content: '', path: '', raw: false })
    try {
      const value = await kit.call<{ content?: string; path?: string }>(
        '/skill/read',
        cwd === undefined ? { name } : { name, cwd },
      )
      setReader({
        name,
        loading: false,
        error: null,
        content: value.content ?? '',
        path: value.path ?? '',
        raw: false,
      })
    } catch (cause) {
      setReader({
        name,
        loading: false,
        error: kit.describeCause(cause),
        content: '',
        path: '',
        raw: false,
      })
    }
  }

  const toggleSkill = async (root: string, name: string, enabled: boolean): Promise<void> => {
    const key = `skill:${root}:${name}`
    if (busy[key] === true) return
    mark(key, true)
    try {
      await kit.call('/skills/toggle', { root, name, enabled })
      await load()
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      mark(key, false)
    }
  }

  const restorePresetSkill = async (name: string): Promise<void> => {
    const key = `preset:${name}`
    if (busy[key] === true) return
    mark(key, true)
    try {
      await kit.call('/preset-skills/toggle', { name, enabled: true })
      setError(null)
      await load()
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      mark(key, false)
    }
  }

  const togglePlugin = async (group: PluginTarget, enabled: boolean): Promise<void> => {
    const key = `plugin:${group.provider}`
    if (busy[key] === true || group.entryId === undefined) return
    mark(key, true)
    try {
      const value = await kit.call<{ pending?: boolean | undefined }>('/plugins/toggle', {
        provider: group.provider,
        entryId: group.entryId,
        moduleName: group.moduleName,
        enabled,
      })
      setError(null)
      setNotice(
        value?.pending === true
          ? '已写入 profile，重启 dsh 后生效（当前运行中的进程不会立即卸载它）'
          : '',
      )
      await Promise.all([load(), loadInventory()])
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      mark(key, false)
    }
  }

  const linkPlugin = async (provider: string, entryId: string): Promise<void> => {
    if (entryId === '') return
    try {
      await kit.call('/plugins/link', { provider, entryId })
      await load()
    } catch (cause) {
      setError(kit.describeCause(cause))
    }
  }

  const setBudget = async (next: number): Promise<void> => {
    if (busy.budget === true) return
    mark('budget', true)
    try {
      const value = await kit.call<CompactionReply>('/compaction', { tokens: next })
      setCatalog((prev) => ({ ...(prev ?? kit.EMPTY_CATALOG), compaction: value.status }))
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      mark('budget', false)
    }
  }

  const view = deriveSkillsView(catalog, query, level)
  const visibleSkills = level === 'all' || level === 'plugin' ? view.visible - view.shownDisabledPlugins.length : view.visible
  const data = view.data
  const compaction = data.compaction
  const reviewed = reviewPlugin === null ? null : data.pluginGroups?.find((group) => (
    group.entryId === reviewPlugin.entryId && group.provider === reviewPlugin.provider
  )) ?? null
  const actions: SectionActions = {
    busy,
    onRead: (name, cwd) => void openSkill(name, cwd),
    onToggleSkill: (root, name, enabled) => void toggleSkill(root, name, enabled),
    onRestorePresetSkill: (name) => void restorePresetSkill(name),
    onTogglePlugin: (group, enabled) => {
      if (enabled) void togglePlugin(group, true)
      else setReviewPlugin(group)
    },
    onLinkPlugin: (provider, entryId) => void linkPlugin(provider, entryId),
  }
  const hiddenProject = data.hiddenProject ?? 0
  const degraded = data.presetMask?.degraded ?? []
  const lang = legacyLangOf()
  const conflicts = data.conflicts ?? []
  const warnings = data.warnings ?? []

  const body = (() => {
    if (loading && catalog === null) {
      return (
        <div className="cdx-list" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} variant="block" className="cdx-skel-row" />
          ))}
        </div>
      )
    }
    if (error !== null && catalog === null) {
      return (
        <EmptyState
          title={`目录读取失败：${error}`}
          action={
            <Button size="sm" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )
    }
    if (visibleSkills === 0) {
      return (
        <EmptyState
          title={
            view.keywords !== '' ? `没有匹配「${query.trim()}」的 skill` : '这一类级别下还没有 skill'
          }
          action={
            <Button
              size="sm"
              onClick={() => {
                setLevel('all')
                setQuery('')
              }}
            >
              清除筛选
            </Button>
          }
        />
      )
    }
    return (
      <div className="cdx-list" role="list">
        {level === 'all' || level === 'user' ? <UserSection key="user" view={view} actions={actions} /> : null}
        {level === 'all' || level === 'plugin' ? <PluginSection key="plugin" view={view} actions={actions} onManage={() => setSection('plugins')} /> : null}
        {level === 'all' || level === 'preset' ? <PresetSection key="preset" view={view} actions={actions} /> : null}
        {level === 'all' || level === 'project' ? <ProjectSection key="project" view={view} actions={actions} /> : null}
      </div>
    )
  })()

  return (
    <div className="cdx-page dsh-ds" data-harness-page="context-domains:context-domains">
      <div className="cdx-head">
        <div className="cdx-head-main">
          <h2 className="cdx-title">环境管理</h2>
          <p className="cdx-sub">{inventory ? <>当前 DSH Profile <strong>{inventory.capabilities.profile}</strong></> : inventoryError ? 'DSH Profile 暂不可读' : '正在读取 DSH Profile'}</p>
        </div>
        <ProfileViewButton size="sm" variant="ghost" page="context-domains-agents">返回 Preset</ProfileViewButton>
      </div>
      <Tabs className="cdx-environment-tabs" label="环境分组" items={ENVIRONMENT_TABS} value={section} onChange={setSection} />
      {inventoryError && <StatusAlert tone="warn" title="Profile 能力暂不可读" action={
        <Button size="sm" onClick={() => void loadInventory()}>重读能力</Button>
      }>{inventoryError}</StatusAlert>}
      {section === 'profile' && <ProfileManagement />}
      {section === 'workspaces' && <WorkspacePresets />}
      {section === 'skills' && <>
      <p className="cdx-sub">用户技能开关修改共享目录，其他读取同一目录的 Profile 也会看到变更。预设级隐藏状态由共用 DSH 主目录的 Profile 共享。重启其他已运行的 Profile 可确保读到新状态。</p>
      <p className="cdx-sub">
        {`用户 ${String(kit.levelCount(view.counts, 'user'))} · 插件 ${String(kit.levelCount(view.counts, 'plugin'))} · 预设 ${String(kit.levelCount(view.counts, 'preset'))}`}
        {view.userDisabled.length > 0 ? ` · 已关 ${String(view.userDisabled.length)}` : ''}
        {view.hiddenPresetCount > 0 ? ` · 隐藏 ${String(view.hiddenPresetCount)}` : ''}
        {hiddenProject > 0 ? ` · 另有 ${String(hiddenProject)} 条项目级未列出` : ''}
        {data.discoverComplete === false ? ' · 目录未读完，稍后自动重试' : ''}
      </p>
      <div className="cdx-toolbar">
        <div className="cdx-search">
          <Input
            className="cdx-search-input"
            size="sm"
            type="search"
            placeholder="搜索 skill / 插件"
            aria-label="搜索 skill"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className="cdx-search-meta">{`${String(visibleSkills)} 条`}</span>
        </div>
        <LevelChips view={view} level={level} onLevel={setLevel} />
      </div>
      </>}
      {(section === 'skills' || section === 'plugins' || section === 'budget') && <>
      {conflicts.length > 0 ? (
        <StatusAlert
          tone="warn"
          role="status"
          title={lang === 'en' ? 'Legacy switch notice' : '旧开关提示'}
        >
          {conflicts.map((note) => (
            <p key={`w:${String(note.code ?? '')}:${note.provider}`}>
              {legacyNoteText(note, lang)}
            </p>
          ))}
        </StatusAlert>
      ) : null}
      {warnings.map((note) => (
        <p key={`nw:${String(note.code ?? '')}:${note.provider}`} className="cdx-note">
          {legacyNoteText(note, lang)}
        </p>
      ))}
      {error !== null && (catalog !== null || section === 'plugins') ? (
        <StatusAlert
          tone="danger"
          role="alert"
          action={
            <Button size="sm" onClick={() => void load()}>
              重试
            </Button>
          }
        >
          {error}
        </StatusAlert>
      ) : null}
      {notice !== '' ? (
        <StatusAlert
          tone="info"
          role="status"
          action={
            <Button variant="ghost" size="sm" onClick={() => setNotice('')}>
              知道了
            </Button>
          }
        >
          {notice}
        </StatusAlert>
      ) : null}
      {section === 'skills' && body}
      {section === 'plugins' && <EnvironmentPlugins catalog={catalog} inventory={inventory} inventoryError={inventoryError} actions={actions} />}
      {section === 'budget' && <SettingsGroup title="压缩预算" description="预算由共用 DSH 主目录的 Profile 共享。重启其他已运行的 Profile 可确保读到新预算。实际阈值还受模型窗口与宿主压缩策略限制。">
        {compaction ? <CompactionCounter compaction={compaction} busy={busy.budget === true} onStep={(next) => void setBudget(next)} />
          : <EmptyState title={loading ? '正在读取压缩预算' : '当前宿主未返回压缩预算'} />}
      </SettingsGroup>}
      {data.pluginsAvailable === false ? (
        <p className="cdx-note">
          {`插件管理器不可见，插件开关只能看不能动${data.pluginsError !== undefined && data.pluginsError !== '' ? `（${data.pluginsError}）` : ''}。`}
        </p>
      ) : null}
      {data.skillsAvailable === false ? (
        <p className="cdx-note">skill 服务不可见：当前 profile 没有挂 skill provider。</p>
      ) : null}
      {degraded.length > 0 ? (
        <p className="cdx-note">{`预设级遮罩降级：${degraded.join('；')}`}</p>
      ) : null}
      </>}
      {section !== 'skills' && section !== 'plugins' && section !== 'budget' && section !== 'workspaces' && (inventory
        ? <EnvironmentInventory catalog={inventory} section={section} />
        : !inventoryError && <Skeleton variant="block" className="cdx-skel-row" />)}
      {reviewed && <PluginImpactDialog group={reviewed} onClose={() => setReviewPlugin(null)} onConfirm={(group) => {
        setReviewPlugin(null)
        void togglePlugin(group, false)
      }} />}
      <kit.SkillReaderModal reader={reader} setReader={setReader} />
    </div>
  )
}
