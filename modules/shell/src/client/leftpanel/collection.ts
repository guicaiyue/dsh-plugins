/**
 * 集合模式：把面板行折成一行「集合」，悬浮/聚焦展开双列卡片（旧包
 * `mountCollection` / `unmountCollection` / `wireCollection` / `paint`）。
 *
 * 降级原则（旧包 AGENTS.md 硬约束 4）：集合模式只有在它自己的行真的进了行列表之后
 * 才允许折起面板行；注入失败就保持面板行可见。「什么都不隐藏」永远是安全降级，
 * 绝不是「把菜单藏了却回不去」。
 */
import {
  CARD_CLOSE_DELAY,
  MORE_HIDE_ATTR,
  PIN_ATTR,
  RAIL_WIDTH,
} from './constants.ts'
import { createFocusGuard, createFocusReturn, focusInitial, reveal, trapTabKey } from './behavior.ts'
import {
  buildCollectionCard,
  cardRing,
  fillCard,
  markFocus,
  placeCard,
  type CardDeps,
} from './collection-card.ts'
import { buildCollectionRow, fillCollectionRow, type RowDeps } from './collection-row.ts'
import { applyRowMarks, findMoreLauncher, findRowList, readRowModel } from './dom.ts'
import { createOverflow } from './overflow.ts'
import type { CollectionSetting, PanelEntry, Translate } from './types.ts'

export interface CollectionDeps {
  readonly doc: Document | null
  readonly win: Window | null
  readonly translate: Translate
  getPanels(): readonly PanelEntry[]
  getHidden(): readonly string[]
  getCollection(): CollectionSetting
  /** 本地改集合设置（写镜像 + 通知订阅者）；返回是否真的变了。 */
  setCollection(next: CollectionSetting): boolean
  /** 落盘集合设置（宿主）。 */
  persistCollection(next: CollectionSetting): void
  /** 打开某个面板：优先 layout 服务，拿不到再点真实行。 */
  openPanel(id: string): void
}

export interface CollectionController {
  /** 按当前状态重画侧栏（挂载 / 刷新 / 拆卸）。 */
  paint(): void
  mount(): boolean
  unmount(): void
  row(): HTMLElement | null
  card(): HTMLElement | null
}

export function createCollection(deps: CollectionDeps): CollectionController {
  /** 注入的行按钮。 */
  let row: HTMLElement | null = null
  /** 浮层卡片。 */
  let card: HTMLElement | null = null
  /** 行/卡片是为哪一副行列表建的（id:label 串 + 选中项）。 */
  let signature = ''
  /** 「指针离开」的延迟关闭计时器。 */
  let closeTimer = 0
  /** 文档级「点外面关掉卡片」监听器。 */
  let outsideListener: ((event: Event) => void) | null = null
  /** 打开前的焦点（关掉时还给触发控件）。 */
  const focusReturn = createFocusReturn(deps.doc)
  /** 已经发起过一次「更多」菜单读取（失败会复位）。 */
  let harvestStarted = false
  /** 主动关掉卡片后把焦点还给行时，别让「聚焦即打开」立刻撤销它（见 behavior.ts）。 */
  const focusGuard = createFocusGuard()
  /** 键盘高亮在卡片环里的位置。 */
  const cardFocus = { ring: 0 }

  const overflow = createOverflow({
    doc: deps.doc,
    win: deps.win,
    findLauncher: () => findMoreLauncher(deps.doc),
  })

  function timer(fn: () => void, ms: number): number {
    const win = deps.win
    if (win !== null && typeof win.setTimeout === 'function') return win.setTimeout(fn, ms) as unknown as number
    return setTimeout(fn, ms) as unknown as number
  }

  function clearTimer(id: number): void {
    const win = deps.win
    if (win !== null && typeof win.clearTimeout === 'function') win.clearTimeout(id as unknown as number)
    else clearTimeout(id as unknown as number)
  }

  function selectedPanel(): PanelEntry | null {
    const { selectedId } = deps.getCollection()
    if (selectedId === null) return null
    return deps.getPanels().find((panel) => panel.id === selectedId) ?? null
  }

  function rowDeps(): RowDeps {
    return { doc: deps.doc as Document, translate: deps.translate, selected: selectedPanel }
  }

  function cardDeps(): CardDeps {
    return {
      doc: deps.doc as Document,
      win: deps.win,
      translate: deps.translate,
      selectedId: () => deps.getCollection().selectedId,
    }
  }

  function setCardOpen(open: boolean, options: { focus?: boolean } = {}): void {
    if (row === null || card === null) return
    if (open && deps.getCollection().enabled !== true) return
    const wasOpen = card.hidden === false
    row.setAttribute('aria-expanded', open ? 'true' : 'false')
    card.hidden = !open
    if (!open) {
      for (const item of card.querySelectorAll('.lp-fly-item')) {
        item.removeAttribute('data-focus')
        item.removeAttribute('data-highlighted')
      }
      // 焦点还在浮层里（键盘导航 / 点击条目后）才还焦点；指针划过关闭不该抢走别处的焦点。
      const active = deps.doc?.activeElement ?? null
      if (active !== null && card.contains(active)) focusGuard.run(() => focusReturn.restore())
      return
    }
    if (!wasOpen) focusReturn.capture()
    placeCard(cardDeps(), card, row)
    const first = card.querySelector('.lp-fly-item')
    if (first !== null) {
      cardFocus.ring = 0
      markFocus(card, cardFocus)
    }
    // 弹层语义：键盘/点击打开时把焦点移进浮层（悬停打开不抢焦点，别打断正在输入的人）。
    if (options.focus === true) focusInitial(card)
  }

  /** 选一个面板：落盘选中项，然后真的打开它。 */
  function choose(id: string): void {
    const next: CollectionSetting = { enabled: true, selectedId: id }
    deps.setCollection(next)
    deps.persistCollection(next)
    setCardOpen(false)
    deps.openPanel(id)
  }

  /** 把行与卡片接好（只接一次）。 */
  function wire(): void {
    if (row === null || card === null) return
    const doc = deps.doc
    const rowEl = row
    const cardEl = card

    const open = (focusIn = false): void => {
      if (closeTimer !== 0) {
        clearTimer(closeTimer)
        closeTimer = 0
      }
      setCardOpen(true, { focus: focusIn })
    }
    const openFromPointer = (): void => {
      open(false)
    }
    const closeNow = (): void => {
      if (closeTimer !== 0) {
        clearTimer(closeTimer)
        closeTimer = 0
      }
      setCardOpen(false)
    }
    const scheduleClose = (): void => {
      if (closeTimer !== 0) clearTimer(closeTimer)
      closeTimer = timer(() => {
        closeTimer = 0
        setCardOpen(false)
      }, CARD_CLOSE_DELAY)
    }

    rowEl.addEventListener('pointerenter', openFromPointer)
    rowEl.addEventListener('pointerleave', scheduleClose)
    rowEl.addEventListener('focus', () => {
      if (focusGuard.suppressed()) return
      open(true)
    })
    cardEl.addEventListener('pointerenter', openFromPointer)
    cardEl.addEventListener('pointerleave', scheduleClose)
    rowEl.addEventListener('click', () => {
      const selected = selectedPanel()
      // 首次使用永不导航：什么都没选时，这一行只负责把卡片露出来，这正是这个模式的全部。
      if (selected === null) {
        open(true)
        return
      }
      choose(selected.id)
    })
    rowEl.addEventListener('keydown', (event) => {
      const key = (event as KeyboardEvent).key
      if (key === 'Enter' || key === ' ' || key === 'ArrowDown') {
        event.preventDefault()
        open(true)
        const first = cardEl.querySelector('.lp-fly-item')
        if (first !== null) (first as HTMLElement).focus()
      }
    })
    outsideListener = (event) => {
      if (card === null || card.hidden) return
      const target = event.target
      if (card.contains(target as Node) || row?.contains(target as Node) === true) return
      closeNow()
    }
    doc?.addEventListener('pointerdown', outsideListener, true)
    cardEl.addEventListener('click', (event) => {
      const target = event.target as Element | null
      const button = target?.closest?.('.lp-fly-item') ?? null
      if (button === null || button === undefined) return
      // 外壳的溢出条目是动作，不是面板：跑它真实的菜单项，而不是选面板。
      const moreLabel = button.getAttribute('data-more-label')
      if (moreLabel !== null) {
        setCardOpen(false)
        void overflow.activate(moreLabel)
        return
      }
      const id = button.getAttribute('data-id')
      if (id !== null) choose(id)
    })
    // 键盘：整个卡片一个环，按阅读顺序（左列自上而下、右列，然后溢出行）。
    cardEl.addEventListener('keydown', (event) => {
      const key = (event as KeyboardEvent).key
      // Tab 在浮层内循环（弹层焦点圈；Esc 是唯一出口）。
      if (key === 'Tab') {
        trapTabKey(event as KeyboardEvent, cardEl)
        return
      }
      const items = [...cardEl.querySelectorAll('.lp-fly-item')]
      if (items.length === 0) return
      const ring = cardRing(cardEl)
      if (ring.length === 0) return
      const currentAt = ring.findIndex((node) => node.getAttribute('data-focus') === 'true')

      if (key === 'Escape') {
        event.preventDefault()
        closeNow()
        focusGuard.run(() => rowEl.focus())
        return
      }
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        const step = key === 'ArrowDown' ? 1 : -1
        const from = currentAt === -1 ? (step === 1 ? -1 : 0) : currentAt
        cardFocus.ring = (from + step + ring.length) % ring.length
      } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
        event.preventDefault()
        // 逐行布局：同一视觉行里的邻居沿环正好一步，所以左右是一步、到端点就停，
        // 不绕到另一列去。
        const step = key === 'ArrowRight' ? 1 : -1
        const from = currentAt === -1 ? 0 : currentAt
        const next = from + step
        if (next < 0 || next >= ring.length) return
        cardFocus.ring = next
      } else if (key === 'Enter' || key === ' ') {
        event.preventDefault()
        const active = ring[currentAt === -1 ? 0 : currentAt]
        if (active === undefined) return
        const moreLabel = active.getAttribute('data-more-label')
        if (moreLabel !== null) {
          setCardOpen(false)
          void overflow.activate(moreLabel)
          return
        }
        const id = active.getAttribute('data-id')
        if (id !== null) choose(id)
        return
      } else {
        return
      }
      markFocus(cardEl, cardFocus)
      ring[cardFocus.ring]?.focus()
      reveal(deps.win, ring[cardFocus.ring])
    })
  }

  function mount(): boolean {
    const doc = deps.doc
    if (doc === null) return false
    const model = readRowModel(doc, deps.getPanels())
    if (model === null) return false
    const { rowList, items } = model
    // 钉列表，不是钉行：行列表的盒子归外壳所有，而所有面板行折起来之后那个盒子的
    // 高度就等于集合行。它留在滚动区顶部，会话列表在它底下滚。
    rowList.setAttribute(PIN_ATTR, '')
    const collection = deps.getCollection()
    const nextSignature = `${items.map((item) => `${item.id}:${item.label}`).join('|')}@${collection.selectedId ?? ''}`
    if (row === null || row.parentElement !== rowList) {
      row?.remove()
      row = buildCollectionRow(rowDeps())
      // `firstElementChild` 而不是 `firstChild`：外壳可能在行前面留一个空白文本节点，
      // 注入的行必须落在第一个*元素*上面。
      rowList.insertBefore(row, rowList.firstElementChild)
    }
    if (card === null) {
      card = buildCollectionCard(cardDeps())
      wire()
      doc.body.append(card)
    }
    // 外壳的溢出启动器也折进来；它的条目变成卡片的第二层，所以藏掉这一行不丢东西。
    const launcher = findMoreLauncher(doc)
    if (launcher !== null) launcher.wrapper.setAttribute(MORE_HIDE_ATTR, '')
    if (!harvestStarted) {
      harvestStarted = true
      void overflow.harvest().then((ok) => {
        if (ok) {
          signature = ''
          paint()
          return
        }
        // 读取失败不能让溢出菜单不可达：把启动器放回来，并停止折它。
        harvestStarted = false
        findMoreLauncher(doc)?.wrapper.removeAttribute(MORE_HIDE_ATTR)
      })
    }
    // 折叠轨（侧栏收起）没地方放文字：行只留字形，选中项的字形变成角标。
    const narrow = rowList.getBoundingClientRect().width < RAIL_WIDTH
    row.setAttribute('data-collapsed', narrow ? 'true' : 'false')
    row.setAttribute('data-has-selection', selectedPanel() === null ? 'false' : 'true')
    if (nextSignature !== signature) {
      signature = nextSignature
      fillCard(cardDeps(), card, items, overflow.entries())
      fillCollectionRow(rowDeps(), row, items)
    }
    if (row.getAttribute('aria-expanded') === 'true') placeCard(cardDeps(), card, row)
    return row.parentElement === rowList
  }

  /** 摘掉注入的行与卡片（若在）。 */
  function unmount(): void {
    const doc = deps.doc
    const rowList = findRowList(doc)
    if (rowList !== null) rowList.removeAttribute(PIN_ATTR)
    const launcher = findMoreLauncher(doc)
    if (launcher !== null) launcher.wrapper.removeAttribute(MORE_HIDE_ATTR)
    if (card !== null) {
      const active = doc?.activeElement ?? null
      if (active !== null && card.contains(active)) focusGuard.run(() => focusReturn.restore())
    }
    row?.remove()
    card?.remove()
    if (outsideListener !== null && doc !== null) {
      doc.removeEventListener('pointerdown', outsideListener, true)
    }
    outsideListener = null
    if (closeTimer !== 0) {
      clearTimer(closeTimer)
      closeTimer = 0
    }
    row = null
    card = null
    signature = ''
  }

  /**
   * 从当前状态重跑一次表现层遍历。
   *
   * 关掉集合模式（或挂载失败）时**必须**把注入的行、卡片、`nav` 上的钉标记与折起的
   * 「更多」一起清掉：旧实现只在 `enabled === true` 时动 DOM，运行时关掉模式后这些
   * 东西全留在页面上（K12a 独立复现的 bug ①）。
   */
  function paint(): void {
    let folded = false
    if (deps.getCollection().enabled === true) {
      try {
        folded = mount()
      } catch {
        folded = false
      }
    }
    if (!folded) {
      try {
        unmount()
      } catch {
        // 行从来没挂上就没有要清的。
      }
    }
    try {
      // 只有面板行折。外壳的溢出启动器（「更多」）另说：它带的是
      // `sidebar.panellist.actions`，卡片不列它，藏掉就丢条目。
      const effective = folded ? deps.getPanels().map((panel) => panel.id) : deps.getHidden()
      applyRowMarks(deps.doc, effective, deps.getPanels())
    } catch {
      // 表现层遍历失败绝不能把页面带下去。
    }
  }

  return {
    paint,
    mount,
    unmount,
    row: () => row,
    card: () => card,
  }
}
