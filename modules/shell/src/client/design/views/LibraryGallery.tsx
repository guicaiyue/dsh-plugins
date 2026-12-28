/**
 * 设计库画廊卡片：以实际演示效果缩略图为主，下面是名称、一两行摘要、少量 tag 与必要状态。
 *
 * 缩略图硬约束（性能与安全）：
 *   - 进入视口（IntersectionObserver）才请求 `/preview`，请求经 `preview-store` 的并发闸与
 *     `id@revision` 缓存；离开视口卸载 iframe，避免几十个动画演示同时跑；翻页 / 切走视图时
 *     卡片卸载，iframe 不堆积；
 *   - iframe 固定设计尺寸（`THUMB_DESIGN_WIDTH × THUMB_DESIGN_HEIGHT`）渲染，再按卡片宽度
 *     `transform: scale(...)`（CSS 自定义属性 `--dsg-shot-scale`，由 ResizeObserver 更新）；
 *   - 缩略图不可交互：`pointer-events: none`、`tabIndex=-1`、`aria-hidden`；点击落在卡片上；
 *   - 卡片是 `role="button"` + `tabIndex=0`，Enter / 空格打开详情弹窗（焦点环由 `.ds-card`
 *     的 focus-visible 规则提供）；
 *   - 只给 `sandbox="allow-scripts"`（`buildPreviewFrame` 决定）；未审内容只显示源码文本，
 *     绝不生成 srcdoc。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Badge, Card, Chip, Skeleton, Text } from '@dsh-harness/ui-react'
import type { DesignViewMeta } from '../api.ts'
import { THUMB_DESIGN_WIDTH } from '../constants.ts'
import type { PreviewStore } from '../preview-store.ts'
import { buildPreviewFrame } from '../sandbox.ts'

/** 卡片上最多展示几个 tag（其余折叠成 +N）。 */
const CARD_TAG_LIMIT = 3
/** 未审条目在缩略图里最多展示多少字符源码（完整源码在详情弹窗里看）。 */
const CARD_SOURCE_LIMIT = 600

export interface LibraryCardProps {
  readonly entry: DesignViewMeta
  readonly previewStore: PreviewStore
  readonly roleVars: Readonly<Record<string, string>>
  readonly onOpen: (id: string) => void
}

export function LibraryCard({ entry, previewStore, roleVars, onOpen }: LibraryCardProps) {
  const shotRef = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)
  useSyncExternalStore(previewStore.subscribe, previewStore.getSnapshot, previewStore.getSnapshot)
  const stored = previewStore.getEntry(entry.id, entry.revision)

  useEffect(() => {
    const element = shotRef.current
    if (element === null) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      previewStore.request(entry.id, entry.revision)
      return undefined
    }
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (record.isIntersecting) {
            setInView(true)
            previewStore.request(entry.id, entry.revision)
          } else {
            setInView(false)
          }
        }
      },
      { rootMargin: '120px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [previewStore, entry.id, entry.revision])

  // 固定设计宽度 → 卡片宽度：只写 CSS 自定义属性（测量），不改共享控件外观。
  useEffect(() => {
    const element = shotRef.current
    if (element === null) return undefined
    const apply = (): void => {
      const width = element.clientWidth
      if (width <= 0) return
      element.style.setProperty('--dsg-shot-scale', String(width / THUMB_DESIGN_WIDTH))
    }
    apply()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(apply)
      observer.observe(element)
      return () => observer.disconnect()
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', apply)
      return () => window.removeEventListener('resize', apply)
    }
    return undefined
  }, [])

  const preview = stored?.status === 'ok' ? stored.preview : null
  const frame = preview === null ? null : buildPreviewFrame(preview, { roleVars })
  const executable = frame !== null && frame.executable && frame.srcdoc !== null
  const sourceText = preview !== null && !preview.executable ? (preview.sourceText ?? '') : ''

  const badges: string[] = []
  if (entry.reviewStatus !== 'reviewed') badges.push('未审')
  if (entry.edited) badges.push('已修改')
  if (entry.source === 'user') badges.push('个人')

  const open = (): void => onOpen(entry.id)

  return (
    <Card
      variant="raised"
      className="dsg-gal-item"
      role="button"
      tabIndex={0}
      aria-label={`打开「${entry.name}」`}
      data-gallery-item={entry.id}
      data-gallery-revision={entry.revision}
      data-gallery-review={entry.reviewStatus}
      data-gallery-source={entry.source}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        open()
      }}
    >
      <div className="dsg-gal-shot" ref={shotRef} data-gallery-shot="">
        {inView && executable ? (
          <iframe
            className="dsg-gal-frame"
            data-preview-frame="thumb"
            data-preview-id={preview?.id ?? entry.id}
            data-preview-sandbox={frame?.sandbox ?? ''}
            title={frame?.title ?? ''}
            sandbox={frame?.sandbox ?? undefined}
            srcDoc={frame?.srcdoc ?? undefined}
            referrerPolicy="no-referrer"
            tabIndex={-1}
            aria-hidden="true"
          />
        ) : inView && preview !== null && !preview.executable ? (
          <pre className="dsg-gal-source" data-thumb-source="">
            {sourceText.slice(0, CARD_SOURCE_LIMIT)}
          </pre>
        ) : inView && stored?.status === 'error' ? (
          <Text as="p" variant="caption" muted className="dsg-gal-shot-note" data-thumb-error="">
            演示加载失败
          </Text>
        ) : (
          <Skeleton className="dsg-gal-skel" />
        )}
      </div>
      <div className="dsg-gal-body">
        <Text as="span" variant="title" className="dsg-gal-name">
          {entry.name}
        </Text>
        <Text as="p" variant="body" muted className="dsg-gal-summary">
          {entry.summary === '' ? entry.id : entry.summary}
        </Text>
        <div className="dsg-gal-tags">
          {entry.tags.slice(0, CARD_TAG_LIMIT).map((tag) => (
            <Chip key={tag} label={`#${tag}`} size="sm" />
          ))}
          {entry.tags.length > CARD_TAG_LIMIT ? (
            <Text as="span" variant="caption" muted>
              +{entry.tags.length - CARD_TAG_LIMIT}
            </Text>
          ) : null}
        </div>
        {badges.length === 0 ? null : (
          <div className="dsg-gal-status">
            {badges.map((label) => (
              <Badge key={label} tone={label === '个人' ? 'neutral' : 'warn'}>
                {label}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}
