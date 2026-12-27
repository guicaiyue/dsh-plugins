/**
 * 集合行打开的浮层卡片（旧包 `buildCard` / `fillCard` / `splitColumns` /
 * `cardRing` / `markFocus` / `placeCard`）。
 *
 * 卡片是**一个列表**：外壳的溢出条目只是同一份列表末尾的更多行 —— 没有分隔线、
 * 没有自己的分组、没有特殊外观。`kind` 只决定点击做什么，从不决定行长什么样。
 */
import { CARD_ATTR, CARD_GAP, CARD_ID, CARD_TITLE_ID, CARD_WIDTH } from './constants.ts'
import type { Translate } from './types.ts'

/** 卡片里的一行：面板条目（`id`）或外壳菜单的动作（`moreLabel`）。 */
export interface CardRow {
  readonly kind: 'panel' | 'more'
  readonly id: string | null
  readonly label: string
  readonly glyph: string | null
}

export interface CardDeps {
  readonly doc: Document
  readonly win: Window | null
  readonly translate: Translate
  selectedId(): string | null
}

/**
 * 把行摊进卡片的两列，逐行铺（不是列优先）。
 *
 * 逐行、不是逐列：溢出条目就是同一份列表的最后几行，它们要填在面板行旁边的空位上，
 * 而不是在第二列里上下叠着（那读起来像一个独立分组，正是这张卡片想避免的特例）。
 */
export function splitColumns<T>(items: readonly T[]): [T[], T[]] {
  const left: T[] = []
  const right: T[] = []
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (item === undefined) continue
    if (index % 2 === 0) left.push(item)
    else right.push(item)
  }
  return [left, right]
}

/** 建（一次）浮层卡片。 */
export function buildCollectionCard(deps: CardDeps): HTMLElement {
  const doc = deps.doc
  const card = doc.createElement('div')
  // 外观走共享 kit 的浮层菜单（`.ds-menu`：`--mat-pop` 底、描边、阴影、圆角、模糊）；
  // 定位（fixed + 贴行）与两列布局仍是本模块自己的 `.lp-fly*`。
  // `dsh-ds` 作用域必须挂在 `.ds-menu` 的**祖先**上：kit 的选择器是 `.dsh-ds .ds-menu`，
  // 同挂一个元素上不匹配（卡片挂 body 下，外面没有 `.dsh-ds` 子树）。
  card.className = 'lp-fly dsh-ds'
  card.setAttribute(CARD_ATTR, '')
  card.setAttribute('id', CARD_ID)
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-labelledby', CARD_TITLE_ID)
  // 浮层自己可聚焦：没有可聚焦子项时 Tab 循环与焦点进入仍有落点。
  card.setAttribute('tabindex', '-1')
  card.hidden = true

  // 标题只给读屏用（视觉上仍是两列条目 + 底部提示，不多个页头）。
  const title = doc.createElement('h2')
  title.className = 'lp-fly-title'
  title.setAttribute('id', CARD_TITLE_ID)
  title.textContent = deps.translate('collectionNav')

  const cols = doc.createElement('div')
  cols.className = 'lp-fly-cols'
  const left = doc.createElement('div')
  left.className = 'lp-fly-col'
  left.setAttribute('data-column', '0')
  const right = doc.createElement('div')
  right.className = 'lp-fly-col'
  right.setAttribute('data-column', '1')
  cols.append(left, right)

  const foot = doc.createElement('div')
  foot.className = 'lp-fly-foot'
  const hintMove = doc.createElement('span')
  hintMove.setAttribute('data-role', 'hint-move')
  const hintOpen = doc.createElement('span')
  hintOpen.setAttribute('data-role', 'hint-open')
  foot.append(hintMove, hintOpen)

  const menu = doc.createElement('div')
  menu.className = 'lp-fly-menu ds-menu'
  menu.append(title, cols, foot)
  card.append(menu)
  return card
}

/** 按当前条目与选中项重画卡片。 */
export function fillCard(
  deps: CardDeps,
  card: HTMLElement,
  panels: readonly { id: string; label: string; glyph: string | null }[],
  more: readonly { label: string; glyph: string }[],
): void {
  const rows: CardRow[] = [
    ...panels.map((item) => ({ kind: 'panel' as const, id: item.id, label: item.label, glyph: item.glyph })),
    ...more.map((entry) => ({ kind: 'more' as const, id: null, label: entry.label, glyph: entry.glyph })),
  ]
  const [left, right] = splitColumns(rows)
  const columns = [left, right]
  const selectedId = deps.selectedId()
  const cols = card.querySelector('.lp-fly-cols')
  if (cols === null) return
  for (let column = 0; column < 2; column += 1) {
    const host = cols.children[column]
    if (host === undefined) continue
    host.textContent = ''
    for (const row of columns[column] ?? []) {
      const button = deps.doc.createElement('button')
      button.setAttribute('type', 'button')
      button.className = 'lp-fly-item ds-menu__item'
      button.setAttribute('data-column', String(column))
      if (row.kind === 'more') {
        button.setAttribute('data-more-label', row.label)
      } else if (row.id !== null) {
        button.setAttribute('data-id', row.id)
        if (row.id === selectedId) {
          button.setAttribute('data-selected', 'true')
          // 当前项用 kit 菜单的「已选中」态（底色 + 勾）；`data-selected` 仍是本模块的钩子。
          button.setAttribute('data-state', 'checked')
        }
        button.setAttribute('aria-current', row.id === selectedId ? 'true' : 'false')
      }
      const glyph = deps.doc.createElement('span')
      glyph.className = 'lp-fly-item-glyph'
      glyph.setAttribute('aria-hidden', 'true')
      glyph.innerHTML = row.glyph ?? ''
      const name = deps.doc.createElement('span')
      name.className = 'lp-fly-item-name ds-menu__label'
      name.textContent = row.label
      button.append(glyph, name)
      host.append(button)
    }
  }
  const foot = card.querySelector('.lp-fly-foot')
  if (foot === null) return
  const move = foot.querySelector('[data-role="hint-move"]')
  const open = foot.querySelector('[data-role="hint-open"]')
  if (move !== null) move.textContent = deps.translate('collectionKeysMove')
  if (open !== null) {
    open.innerHTML = ''
    const parts = deps.translate('collectionKeysOpen').split(' · ')
    for (const part of parts) {
      const kbd = deps.doc.createElement('kbd')
      kbd.className = 'ds-kbd'
      kbd.textContent = part.split(' ')[0] ?? ''
      const rest = deps.doc.createElement('span')
      rest.textContent = ` ${part.split(' ').slice(1).join(' ')} `
      open.append(kbd, rest)
    }
  }
}

/**
 * 卡片里的行，按视觉阅读顺序：逐行、先左后右。
 *
 * 必须与 `splitColumns` 一致，否则方向键会在卡片里乱跳，而不是走它。
 */
export function cardRing(card: HTMLElement): HTMLElement[] {
  const left = [...card.querySelectorAll('.lp-fly-item[data-column="0"]')] as HTMLElement[]
  const right = [...card.querySelectorAll('.lp-fly-item[data-column="1"]')] as HTMLElement[]
  const ring: HTMLElement[] = []
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = left[index]
    if (l !== undefined) ring.push(l)
    const r = right[index]
    if (r !== undefined) ring.push(r)
  }
  return ring
}

/** 把键盘高亮落到卡片行上。 */
export function markFocus(card: HTMLElement, focus: { ring: number }): void {
  const ring = cardRing(card)
  const target = ring[focus.ring]
  for (const item of card.querySelectorAll('.lp-fly-item')) {
    if (item === target) {
      item.setAttribute('data-focus', 'true')
      // kit 菜单的悬停/高亮态；键盘环在没有真正移动 DOM 焦点时（刚打开）也要有高亮。
      item.setAttribute('data-highlighted', '')
    } else {
      item.removeAttribute('data-focus')
      item.removeAttribute('data-highlighted')
    }
  }
}

/** 把卡片贴着行摆，并夹进视口。 */
export function placeCard(deps: CardDeps, card: HTMLElement, row: HTMLElement): void {
  const win = deps.win
  if (win === null) return
  const rowRect = row.getBoundingClientRect()
  const height = card.offsetHeight
  const maxTop = win.innerHeight - height - 8
  const top = Math.max(8, Math.min(rowRect.top, maxTop))
  const left = Math.min(rowRect.right + CARD_GAP, win.innerWidth - CARD_WIDTH - 8)
  card.style.left = `${Math.max(8, left)}px`
  card.style.top = `${top}px`
  card.style.width = `${CARD_WIDTH}px`
}
