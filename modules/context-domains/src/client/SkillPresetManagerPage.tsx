/**
 * 驾驶舱「会话技能名单」页（`cockpit.page` key `context-domains-presets`，order 36，标签「会话技能名单」）。
 *
 * 搬自旧包 `packages/dsh-context-domains/client.js` 的 `SkillPresetManagerPage`：
 * 新建 / 编辑 / 删除会话技能名单（名字 + 说明 + 保留名单），只限制 skill —— 保留名单里的 skill
 * 在该会话可见，其余用户 / 插件 / 预设 / 项目级 skill 全部软隐藏（文件不动）。
 *
 * 拆分：编辑卡片在 `PresetEditor.tsx`（全受控），这里只留状态、请求与列表。
 * 行为与旧包一致：首屏并发拉 `/catalog` + `/presets`（项目级不进勾选清单），follow focus 重拉；
 * 保存前校验名称非空；删除前 `window.confirm`（没有 confirm 的环境直接删）；改完重拉列表。
 * 可重入（M0 V1）：没有模块级副作用；focus 监听在 effect 里装并清理。
 *
 * 迁移（DSG6 阶段 4）：按钮 / 徽标 / 空态 / 错误条与提示条改用 `@dsh-harness/ui-react` 的
 * `Button` / `Badge` / `EmptyState` / `StatusAlert`；列表容器仍用 kit 的 `.ds-list` / `.ds-list__item`
 * 骨架（行里是自定义多行布局：标题 + 徽标 + 说明 + 保留名单 + 动作），`cdx-preset-*` 只留布局。
 * 错误条包在一个稳定 id 的容器里：编辑卡片里的名称输入框用 `aria-describedby` 指向它。
 */

import { Badge, Button, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { Catalog, PresetList, PresetView, SkillEntry as PresetSkill } from './kit/types.ts'
import { presetKit } from './preset-kit.ts'
import { PresetEditor } from './PresetEditor.tsx'
import type { PresetDraft } from './PresetEditor.tsx'

/** 页面级错误条容器的 id（编辑卡片把名称输入框的 `aria-describedby` 指过来）。 */
export const PRESET_ERROR_ID = 'cdx-preset-error'

/** 名称为空时的校验文案（页面错误条与名称字段的 `aria-invalid` 共用）。 */
export const PRESET_NAME_EMPTY = '预设名称不能为空'

/** 驾驶舱「会话技能名单」页。 */
export function SkillPresetManagerPage(): ReactElement {
  const kit = presetKit()
  const [skills, setSkills] = useState<readonly PresetSkill[]>([])
  const [presets, setPresets] = useState<readonly PresetView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<PresetDraft | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [catalog, list] = await Promise.all([kit.call<Catalog>('/catalog'), kit.call<PresetList>('/presets')])
      setSkills((catalog?.skills ?? []).filter((skill) => skill.level !== 'project'))
      setPresets(list?.presets ?? [])
      setError(null)
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const openNew = (): void => {
    setDraft({ id: '', name: '', description: '', keep: [] })
    setQuery('')
    setError(null)
    setNotice('')
  }
  const openEdit = (preset: PresetView): void => {
    setDraft({
      id: preset.id,
      name: preset.name,
      description: preset.description ?? '',
      keep: [...kit.keepOf(preset)],
    })
    setQuery('')
    setError(null)
    setNotice('')
  }
  const toggleKeep = (name: string): void => {
    setDraft((prev) => {
      if (prev === null) return prev
      const keep = prev.keep.includes(name)
        ? prev.keep.filter((item) => item !== name)
        : [...prev.keep, name]
      return { ...prev, keep }
    })
  }
  const save = async (): Promise<void> => {
    if (draft === null || busy) return
    if (draft.name.trim() === '') {
      setError(PRESET_NAME_EMPTY)
      return
    }
    setBusy(true)
    try {
      await kit.call('/presets/save', {
        id: draft.id,
        name: draft.name,
        description: draft.description,
        keep: draft.keep,
      })
      setDraft(null)
      setError(null)
      setNotice(`已保存会话技能名单「${draft.name.trim()}」`)
      await load()
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (preset: PresetView): Promise<void> => {
    if (busy) return
    if (
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm(`删除会话技能名单「${preset.name}」？`)
    ) {
      return
    }
    setBusy(true)
    try {
      await kit.call('/presets/delete', { id: preset.id })
      setError(null)
      setNotice(`已删除会话技能名单「${preset.name}」`)
      if (draft?.id === preset.id) setDraft(null)
      await load()
    } catch (cause) {
      setError(kit.describeCause(cause))
    } finally {
      setBusy(false)
    }
  }

  const skillByName = new Map(skills.map((skill) => [skill.name, skill]))
  const standardCountOf = (keep: readonly string[] | undefined): number =>
    (keep ?? []).filter((name) => {
      const skill = skillByName.get(name)
      return skill !== undefined && kit.isStandardVisible(skill)
    }).length

  return (
    <div className="cdx-page dsh-ds" data-harness-page="context-domains:context-domains-presets">
      <div className="cdx-head">
        <div className="cdx-head-main">
          <h2 className="cdx-title">会话技能名单</h2>
          <p className="cdx-sub">
            在新会话发首条消息前选择一份保留名单，限制该会话中模型可见和可调用的技能。也可以在自定义 Preset 的「技能」中复制名单快照。
          </p>
        </div>
        {draft === null ? (
          <div className="cdx-preset-actions">
            <Button size="sm" variant="ghost" data-profile-view="context-domains-agents"
              onClick={(event) => event.currentTarget.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', {
                bubbles: true,
                detail: 'context-domains-agents',
              }))}>
              返回 Preset
            </Button>
            <Button variant="primary" size="sm" onClick={openNew}>
              新建名单
            </Button>
          </div>
        ) : null}
      </div>
      {error !== null ? (
        <div id={PRESET_ERROR_ID}>
          <StatusAlert
            tone="danger"
            role="alert"
            action={
              <Button variant="ghost" size="sm" onClick={() => setError(null)}>
                知道了
              </Button>
            }
          >
            {error}
          </StatusAlert>
        </div>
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
      {draft === null ? null : (
        <PresetEditor
          draft={draft}
          busy={busy}
          skills={skills}
          query={query}
          standardCount={standardCountOf(draft.keep)}
          onName={(name) => setDraft((prev) => (prev === null ? prev : { ...prev, name }))}
          onDescription={(description) => setDraft((prev) => (prev === null ? prev : { ...prev, description }))}
          onQuery={setQuery}
          onToggleKeep={toggleKeep}
          onCancel={() => setDraft(null)}
          onSave={() => void save()}
          errorId={error === null ? undefined : PRESET_ERROR_ID}
          nameInvalid={error === PRESET_NAME_EMPTY}
        />
      )}
      {loading && presets.length === 0 ? (
        <EmptyState title="读取中…" />
      ) : presets.length === 0 ? (
        <EmptyState title="还没有会话技能名单。点「新建名单」创建第一个。" />
      ) : (
        <div className="ds-list cdx-preset-list" role="list">
          {presets.map((preset) => {
            const keep = kit.keepOf(preset)
            const total = keep.length
            const standard = standardCountOf(keep)
            return (
              <div
                key={preset.id}
                className="ds-list__item cdx-preset-item"
                role="listitem"
                title={preset.id}
              >
                <div className="cdx-preset-info">
                  <div className="cdx-preset-title">
                    <span className="cdx-preset-name">{preset.name}</span>
                    <Badge>{`保留 ${String(total)}`}</Badge>
                    {standard === 0 ? (
                      <Badge
                        tone="warn"
                        title="标准模式会话里，这个预设会把所有 skill 都隐藏（保留名单里没有标准可见的 skill）"
                      >
                        标准会话全隐藏
                      </Badge>
                    ) : null}
                    {standard > 0 && standard < total ? (
                      <Badge>{`标准可见 ${String(standard)}`}</Badge>
                    ) : null}
                  </div>
                  {preset.description !== undefined && preset.description !== '' ? (
                    <span className="cdx-preset-desc">{preset.description}</span>
                  ) : null}
                  {total > 0 ? (
                    <p className="cdx-preset-hidden">{`保留：${keep.join('、')}`}</p>
                  ) : (
                    <p className="cdx-preset-hidden">模型可见技能为 0 项</p>
                  )}
                </div>
                <div className="cdx-preset-actions">
                  <Button size="sm" onClick={() => openEdit(preset)}>
                    编辑
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => void remove(preset)}>
                    删除
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
