/**
 * SKILL.md 阅读弹层（搬自旧包 `client.js` 的 `SkillReaderModal`）。
 *
 * 页面与「会话头技能弹窗」共用：列表里点「阅读」→ 拉 `/skill/read` → 这里渲染正文
 * （frontmatter 头 + 标题目录 + 小解析器渲染的块，「原文」可切纯文本）。
 *
 * DOM 与旧包一致：`.cdx-scrim.dsh-ds` 遮罩 + `.cdx-modal.cdx-modal-read` 对话框，
 * 关窗走 `关闭` 按钮、遮罩左键点击（`event.target === event.currentTarget`）或外部把
 * `reader` 置 null；正文在大纲里点标题滚动到 `[data-sec="<id>"]`。
 * **为什么不再 portal 到 `document.body`**：旧包用 `ReactDOM.createPortal`，那要
 * `require('react-dom')`；而冻结的 `packages/dsh-harness/test/entry.test.mjs` 要求浏览器入口
 * （`dist/client.js`）只从宿主模块表取 `react` / `react/jsx-runtime` —— 阅读弹层随入口套件
 * 一起打在入口里（技能弹窗要用它），所以这里改成普通节点：遮罩本来就 `position:fixed;inset:0`，
 * 直接渲染在调用处、不 portal，DOM 上从 `body` 的子节点变成页面根 / 弹窗节点的子节点。
 * 旧样式里 `.cdx-page{container-type:inline-size}` 会把 `fixed` 子节点框进页面盒子（布局包含），
 * 这条样式没人用（整份 CSS 没有 `@container`），已顺手删掉，遮罩重新贴视口。
 *
 * 焦点与键盘（DSG6 阶段 4 补）：弹层打开时把焦点移进去（`[data-autofocus]` → 首个可聚焦 →
 * 弹层自身）、`Tab`/`Shift+Tab` 在弹层内循环、`Escape` 关闭、关闭后把焦点还给打开前的元素；
 * 标题 `h3` 带 id，弹层用 `aria-labelledby` 关联它（不再只有 `aria-label="阅读 <名字>"`）。
 * 这套焦点语义与宿主 `useModalLayer` / `@dsh-harness/ui-react/behavior` 对齐，但入口块不能
 * import ui-react（见 `kit/focus.ts` 的说明），所以是本地的 `kit/focus.ts` 实现。
 */

import { Fragment, useEffect, useId, useMemo, useRef } from 'react'
import type { ReactElement, SyntheticEvent } from 'react'
import { focusInitial, trapTabKey } from './focus.ts'
import { inlineTokens, parseFrontmatter, parseMarkdown } from './markdown.ts'
import type { MarkdownBlock } from './markdown.ts'
import type { ReaderState } from './types.ts'

/** 弹层的 props：当前阅读状态 + 它的 setter（页面 / 弹窗共用同一份状态）。 */
export interface SkillReaderModalProps {
  readonly reader: ReaderState | null
  readonly setReader: (next: ReaderState | null) => void
}

/** 行内片段：code / strong / link / 纯文本。key 用下标（同一段文字内位置稳定）。 */
function Inline({ text }: { readonly text: string }): ReactElement {
  const tokens = inlineTokens(text)
  return (
    <>
      {tokens.map((token, index) => {
        if (token.kind === 'code') return <code key={index}>{token.text}</code>
        if (token.kind === 'strong') return <strong key={index}>{token.text}</strong>
        if (token.kind === 'link')
          return (
            <a key={index} href={token.href} target="_blank" rel="noreferrer">
              {token.text}
            </a>
          )
        return <Fragment key={index}>{token.text}</Fragment>
      })}
    </>
  )
}

/** 块渲染：标题（+2 级，最高 h6）、代码块、有序 / 无序列表、引用、段落。 */
function blockNode(block: MarkdownBlock): ReactElement {
  if (block.type === 'heading') {
    const level = Math.min(block.level + 2, 6)
    const Heading = `h${String(level)}` as 'h3' | 'h4' | 'h5' | 'h6'
    return (
      <Heading key={block.key} className="cdx-md-h" data-sec={block.id}>
        {block.text}
      </Heading>
    )
  }
  if (block.type === 'code') {
    return (
      <pre key={block.key} data-lang={block.lang}>
        <code>{block.text}</code>
      </pre>
    )
  }
  if (block.type === 'list') {
    const items = block.items.map((item, index) => (
      <li key={`${block.key}-${String(index)}`}>
        <Inline text={item} />
      </li>
    ))
    return block.ordered ? <ol key={block.key}>{items}</ol> : <ul key={block.key}>{items}</ul>
  }
  if (block.type === 'quote') {
    return (
      <blockquote key={block.key}>
        <Inline text={block.text} />
      </blockquote>
    )
  }
  return (
    <p key={block.key}>
      <Inline text={block.text} />
    </p>
  )
}

/** SKILL.md 阅读弹层。`reader === null` 时不渲染；否则渲染在调用处（不 portal，见文件头）。 */
export function SkillReaderModal({ reader, setReader }: SkillReaderModalProps): ReactElement | null {
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  const open = reader !== null
  useEffect(() => {
    if (!open) return
    const root = modalRef.current
    if (root === null) return
    const previous =
      typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
    focusInitial(root)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setReader(null)
        return
      }
      trapTabKey(event, root)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (previous !== null && typeof previous.focus === 'function') previous.focus()
    }
  }, [open, setReader])
  const doc = useMemo(() => {
    if (reader === null || reader.content === '') return null
    const { meta, body } = parseFrontmatter(reader.content)
    return { meta, ...parseMarkdown(body) }
  }, [reader])
  if (reader === null) return null

  const onScrimDown = (event: SyntheticEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) setReader(null)
  }

  return (
    <div className="cdx-scrim dsh-ds" role="presentation" onMouseDown={onScrimDown}>
      <div
        ref={modalRef}
        className="cdx-modal cdx-modal-read"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="cdx-modal-hd">
          <div className="cdx-read-hd">
            <h3 id={titleId} className="cdx-modal-title">{reader.name}</h3>
            {reader.path !== '' ? (
              <span className="cdx-read-sub" title={reader.path}>
                {reader.path}
              </span>
            ) : null}
          </div>
          <div className="cdx-flags">
            {reader.content !== '' ? (
              <button
                className="ds-btn ds-btn--sm ds-btn--ghost"
                type="button"
                onClick={() => setReader({ ...reader, raw: reader.raw !== true })}
              >
                {reader.raw === true ? '渲染' : '原文'}
              </button>
            ) : null}
            <button className="ds-btn ds-btn--sm" type="button" onClick={() => setReader(null)}>
              关闭
            </button>
          </div>
        </div>
        {doc !== null && doc.meta.length > 0 ? (
          <div className="cdx-meta">
            {doc.meta.map((entry) => (
              <span key={entry.key}>
                <span className="cdx-meta-k">{`${entry.key}: `}</span>
                <span className="cdx-meta-v" title={entry.value}>
                  {entry.value}
                </span>
              </span>
            ))}
          </div>
        ) : null}
        {reader.loading === true ? (
          <p className="cdx-note">读取中…</p>
        ) : reader.error !== null ? (
          <p className="cdx-error">{reader.error}</p>
        ) : reader.raw === true ? (
          <pre className="cdx-modal-body">{reader.content}</pre>
        ) : (
          <div className="cdx-read-grid">
            {doc !== null && doc.outline.length > 0 ? (
              <nav className="cdx-toc" aria-label="目录">
                {doc.outline
                  .filter((item) => item.level <= 3)
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="cdx-toc-item"
                      data-level={item.level}
                      title={item.text}
                      onClick={() => {
                        const body = bodyRef.current
                        const target = body?.querySelector<HTMLElement>(`[data-sec="${item.id}"]`)
                        if (body !== null && target !== null && target !== undefined) {
                          body.scrollTop = target.offsetTop - 8
                        }
                      }}
                    >
                      {item.text}
                    </button>
                  ))}
              </nav>
            ) : null}
            <div className="cdx-md" ref={bodyRef}>
              {(doc?.blocks ?? []).map((block) => blockNode(block))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
