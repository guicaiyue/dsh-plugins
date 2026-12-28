/**
 * 会话头右侧的「项目技能」弹窗（搬自旧包 `client.js` 的 `SkillDock`；
 * 插槽 `conversation.session.header.utilities`，id `context-domains.skill-dock`，order -20）。
 *
 * 为什么 order 是 -20：会话面板的折叠按钮是 -10，这里再往前一格，排在它左边（旧包同值）。
 * 弹窗列出当前打开会话所在项目的项目级 skill（`.dsh/skills` / `.agents/skills`），带级别徽标、
 * 估算 token 与「阅读」（点开走 `SkillReaderModal`，与页面共用）。
 *
 * 行为与旧包一致：点触发按钮按锚点定位（`getBoundingClientRect` → top/right），
 * `Escape` 或点外面关掉；读取失败在弹窗里如实显示一行「读取失败：…」。
 */

import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { LegacySkillBinding } from './LegacySkillBinding.tsx'
import { levelLabel, tokensOf } from './kit/constants.ts'
import { call } from './kit/request.ts'
import { SkillReaderModal } from './kit/SkillReaderModal.tsx'
import type { Catalog, ProjectGroup, ReaderState, SkillEntry } from './kit/types.ts'

interface Anchor {
  readonly top: number
  readonly right: number
}

export function SkillDock({ sessionId }: { sessionId?: string }): ReactElement {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Catalog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reader, setReader] = useState<ReaderState | null>(null)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  const toggle = async (): Promise<void> => {
    if (open) {
      setOpen(false)
      return
    }
    const rect = buttonRef.current?.getBoundingClientRect()
    if (rect !== undefined) {
      setAnchor({ top: rect.bottom + 8, right: Math.max(12, window.innerWidth - rect.right) })
    }
    setOpen(true)
    try {
      setData(await call<Catalog>('/catalog'))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onDown = (event: MouseEvent): void => {
      const target = event.target
      if (cardRef.current?.contains(target as Node) === true || buttonRef.current?.contains(target as Node) === true) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [open])

  const openSkill = async (name: string, cwd: string | undefined): Promise<void> => {
    setReader({ name, loading: true, error: null, content: '', path: '', raw: false })
    try {
      const value = await call<{ content?: string; path?: string }>(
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
        error: cause instanceof Error ? cause.message : String(cause),
        content: '',
        path: '',
        raw: false,
      })
    }
  }

  const projects: readonly ProjectGroup[] = data?.projects ?? []
  const projectCount = projects.reduce((n, project) => n + project.skills.length, 0)
  const totalTokens = projects.reduce(
    (sum, project) => sum + project.skills.reduce((inner, skill) => inner + tokensOf(skill.chars), 0),
    0,
  )

  const skillRow = (skill: SkillEntry, cwd: string | undefined): ReactElement => (
    <div key={`${cwd ?? ''}:${skill.name}`} className="cdx-dock-row" title={skill.path ?? skill.name}>
      <span className="cdx-dock-name">{skill.name}</span>
      <span className="ds-badge">{levelLabel(skill.level)}</span>
      <span className="cdx-dock-tok">{`≈${String(tokensOf(skill.chars))} tok`}</span>
      <button
        className="ds-btn ds-btn--sm ds-btn--ghost"
        type="button"
        title={`阅读 ${skill.name}`}
        onClick={() => void openSkill(skill.name, cwd)}
      >
        阅读
      </button>
    </div>
  )

  const rows = projects.map((project) => (
    <div key={`pr:${project.root}`}>
      <div className="cdx-dock-hd2" title={project.cwd ?? project.root}>
        <span>{`项目 · ${project.root.split('/').pop() || project.root}`}</span>
        <span className="cdx-dock-n">{`${String(project.skills.length)}`}</span>
      </div>
      {project.skills.length === 0 ? (
        <p className="cdx-note">这个项目没有项目 skill</p>
      ) : (
        project.skills.map((skill) => skillRow(skill, project.cwd))
      )}
    </div>
  ))

  return (
    <div className="cdx-dock dsh-ds">
      <button
        ref={buttonRef}
        className="ds-icon-btn ds-icon-btn--sm cdx-dock-trigger"
        type="button"
        title="项目技能"
        aria-label="项目技能"
        aria-expanded={open ? 'true' : 'false'}
        onClick={() => void toggle()}
      >
        <svg width={15} height={15} viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M3 4.5h10M3 8h10M3 11.5h7"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </button>
      {open ? (
        <div
          ref={cardRef}
          className="cdx-dock-pop dsh-ds"
          role="dialog"
          aria-label="项目技能"
          style={anchor === null ? undefined : { top: `${String(anchor.top)}px`, right: `${String(anchor.right)}px` }}
        >
          <div className="cdx-dock-hd">
            <strong>项目技能</strong>
            <span className="cdx-dock-sub">
              {projects.length === 0 ? '没有打开的会话' : `${String(projectCount)} 条 · 约 ${String(totalTokens)} tok`}
            </span>
          </div>
          {sessionId && <LegacySkillBinding key={sessionId} sessionId={sessionId} />}
          {error !== null ? <p className="cdx-note">{`读取失败：${error}`}</p> : null}
          <div className="cdx-dock-list">
            {projects.length === 0 ? (
              <p className="cdx-note">
                项目 skill 跟着会话走：打开一个会话后这里列出它所在项目的 .dsh/skills 与 .agents/skills。
              </p>
            ) : (
              rows
            )}
          </div>
        </div>
      ) : null}
      <SkillReaderModal reader={reader} setReader={setReader} />
    </div>
  )
}
