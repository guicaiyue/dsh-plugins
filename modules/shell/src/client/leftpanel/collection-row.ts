/**
 * 注入侧栏的「集合」行：建行（一次）与按当前选中重画（旧包 `buildRow` / `fillRow`）。
 *
 * 硬约束（旧包 AGENTS.md）：行必须在 `buildRow()` 时就带 `aria-label` —— 外壳靠
 * 「`nav` 下的行都有可访问名」认行列表，匿名行会让判据失效、行刚插进去就被自己拆掉。
 */
import { CARD_ID, COLLECTION_ATTR } from './constants.ts'
import { chevronGlyph, collectionGlyph } from './glyphs.ts'
import type { PanelEntry, Translate } from './types.ts'

export interface RowDeps {
  readonly doc: Document
  readonly translate: Translate
  /** 当前投影（只用来算选中项的名字）。 */
  selected(): PanelEntry | null
}

/** 建（一次）合成行按钮。 */
export function buildCollectionRow(deps: RowDeps): HTMLElement {
  const doc = deps.doc
  const row = doc.createElement('button')
  row.setAttribute('type', 'button')
  row.className = 'lp-coll dsh-ds'
  row.setAttribute(COLLECTION_ATTR, '')
  row.setAttribute('aria-haspopup', 'dialog')
  row.setAttribute('aria-expanded', 'false')
  row.setAttribute('aria-controls', CARD_ID)
  // 第一帧就带名字：`findRowList` 靠「所有按钮都有可访问名的 <nav>」认行列表。
  row.setAttribute('aria-label', deps.translate('collectionNav'))

  const glyph = doc.createElement('span')
  glyph.className = 'lp-coll-glyph'
  glyph.setAttribute('aria-hidden', 'true')
  glyph.innerHTML = collectionGlyph()

  const label = doc.createElement('span')
  label.className = 'lp-coll-label'

  const badge = doc.createElement('span')
  badge.className = 'lp-coll-count'
  badge.setAttribute('aria-hidden', 'true')

  const slash = doc.createElement('span')
  slash.className = 'lp-coll-slash'
  slash.setAttribute('aria-hidden', 'true')
  slash.textContent = '/'

  const item = doc.createElement('span')
  item.className = 'lp-coll-item'
  const itemGlyph = doc.createElement('span')
  itemGlyph.className = 'lp-coll-glyph'
  itemGlyph.setAttribute('aria-hidden', 'true')
  const itemName = doc.createElement('span')
  itemName.className = 'lp-coll-item-name'
  item.append(itemGlyph, itemName)

  const chev = doc.createElement('span')
  chev.className = 'lp-coll-chev'
  chev.setAttribute('aria-hidden', 'true')
  chev.innerHTML = chevronGlyph()

  row.append(glyph, label, badge, slash, item, chev)
  return row
}

/** 按当前选中重画行上的文字（旧包 `fillRow`）。 */
export function fillCollectionRow(
  deps: RowDeps,
  row: HTMLElement,
  items: readonly { id: string; label: string; glyph: string | null }[],
): void {
  const label = row.querySelector('.lp-coll-label')
  const badge = row.querySelector('.lp-coll-count')
  const slash = row.querySelector('.lp-coll-slash')
  const item = row.querySelector('.lp-coll-item')
  const itemGlyph = item === null ? null : item.querySelector('.lp-coll-glyph')
  const itemName = item === null ? null : item.querySelector('.lp-coll-item-name')
  if (label !== null) label.textContent = deps.translate('collectionNav')
  if (badge !== null) badge.textContent = String(items.length)
  const selected = deps.selected()
  const source = selected === null ? null : items.find((entry) => entry.id === selected.id)
  const show = selected !== null
  if (slash !== null) (slash as HTMLElement).hidden = !show
  if (item !== null) (item as HTMLElement).hidden = !show
  if (show) {
    if (itemGlyph !== null) itemGlyph.innerHTML = source?.glyph ?? ''
    if (itemName !== null) itemName.textContent = selected.label
  }
  row.setAttribute(
    'aria-label',
    show ? `${deps.translate('collectionNav')} / ${selected.label}` : deps.translate('collectionNav'),
  )
}
