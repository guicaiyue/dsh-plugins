/**
 * 新会话 hero 行的「技能预设」下拉（搬自旧包 `client.js` 的 `SkillPresetHeroOption`；
 * 插槽 `conversation.hero.options`，id `context-domains.skill-preset`，order 20）。
 *
 * 只做一件事：给当前会话选一个技能预设（写 `session → preset`，走 `POST /session-preset`）。
 * 选了之后该会话里只有预设保留名单里的 skill 可见（软隐藏，文件不动）。
 *
 * 行为与旧包一致：没有 `sessionId` 就不渲染；列表跟 `data.selected` 走；保存失败只在
 * 下拉右边显示一行「读取失败」，`title` 里带原因。
 */

import { useCallback, useEffect, useState } from 'react'
import type { ChangeEvent, ReactElement } from 'react'
import { keepOf } from './kit/constants.ts'
import { call } from './kit/request.ts'
import type { PresetList, PresetView } from './kit/types.ts'

/** 插槽传进来的 props（`conversation.hero.options` 给当前会话 id）。 */
export interface SkillPresetHeroOptionProps {
  readonly sessionId?: string | undefined
}

/** 一个预设在下拉里的文案（旧包口径：保留总数 + 标准会话可见数说明）。 */
function optionLabel(preset: PresetView): string {
  const total = keepOf(preset).length
  const standard = typeof preset.standardKeep === 'number' && Number.isFinite(preset.standardKeep) ? preset.standardKeep : total
  if (total === 0) return `${preset.name}（保留 0 · 全部隐藏）`
  const extra = standard === 0 ? ' · 标准会话全隐藏' : standard === total ? '' : ` · 标准可见 ${String(standard)}`
  return `${preset.name}（保留 ${String(total)}${extra}）`
}

/** 新会话 hero 行的技能预设下拉。 */
export function SkillPresetHeroOption({ sessionId }: SkillPresetHeroOptionProps): ReactElement | null {
  const [data, setData] = useState<PresetList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    try {
      const value = await call<PresetList>(`/presets?sessionId=${encodeURIComponent(sessionId)}`)
      setData(value)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [sessionId])

  useEffect(() => {
    void load()
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  if (typeof sessionId !== 'string' || sessionId === '') return null
  const presets: readonly PresetView[] = data?.presets ?? []
  const selected = data?.selected ?? ''

  const change = async (event: ChangeEvent<HTMLSelectElement>): Promise<void> => {
    const next = typeof event.target.value === 'string' ? event.target.value : ''
    if (busy) return
    setBusy(true)
    try {
      await call('/session-preset', { sessionId, presetId: next })
      setData((prev) => (prev === null ? { presets, selected: next } : { ...prev, selected: next }))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span
      className="cdx-hero-preset dsh-ds"
      title="技能预设只保留勾选的 skill；该会话其余 skill 都不在模型目录与 skill 工具里（文件仍在盘上，扫描能扫到）"
    >
      <span>技能预设</span>
      <select
        className="ds-select ds-select--sm cdx-fit-select"
        aria-label="技能预设"
        value={selected}
        disabled={busy}
        onChange={(event) => void change(event)}
      >
        <option value="">不限制</option>
        {presets.map((preset) => (
          <option key={preset.id} value={preset.id}>
            {optionLabel(preset)}
          </option>
        ))}
      </select>
      {error !== null ? (
        <span className="cdx-preset-desc" title={error}>
          读取失败
        </span>
      ) : null}
    </span>
  )
}
