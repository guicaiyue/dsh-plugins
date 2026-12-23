/**
 * 左侧面板浏览器半边（旧包 `@xirizhi/dsh-leftpanel` 的 `client/client.js`，1660 行单文件）。
 *
 * 拆成按职责分开的文件（都在本目录）：`constants` 对外契约、`messages` 文案、`state`
 * 纯逻辑与共享状态、`mirror` 首屏镜像、`dom` 行列表遍历、`collection*` 注入的行与卡片、
 * `overflow` 外壳「更多」菜单、`settings` 设置页 section、`host-bridge` 宿主往返。
 * 这里只做「装配」：把上面这些接起来，返回一个可清理的句柄。
 *
 * 可重入（M0 V1）：顶层没有副作用；`mountLeftpanel()` 的每次调用自己建状态、自己注入
 * 样式、自己订阅，`dispose()` 把它们全部摘掉（外壳根行关掉再打开能重建）。
 *
 * 谁调用它：`packages/dsh-harness` 唯一的浏览器入口（`src/client/entry.tsx`，SH4 收口）。
 * 那个入口只允许「注册」，所以这里不读 `window.__ModuleLoader__`、不自己注册模块身份。
 */
import {
  NS,
  SECTION_ID,
  SECTION_ORDER,
  SECTION_SLOT,
  SLOT,
  STYLE_PLUGIN_ATTR,
  STYLE_PLUGIN_VALUE,
} from './constants.ts'
import { createCollection } from './collection.ts'
import { applyRowMarks, readRowModel } from './dom.ts'
import { createHostBridge } from './host-bridge.ts'
import { createFallbackTranslator, dictionaries } from './messages.ts'
import { readCollectionMirror, readHiddenMirror, writeCollectionMirror, writeHiddenMirror } from './mirror.ts'
import { createSettingsSection, type ReactLike } from './settings.ts'
import { REACT, localeTag, resolveService, resolveStorage } from './services.ts'
import { createModel, projectPanels } from './state.ts'
import { LEFTPANEL_CSS } from './styles.ts'
import type {
  CollectionSetting,
  ErrorKind,
  LayoutService,
  LeftpanelActions,
  LeftpanelClientCtx,
  LeftpanelController,
  LocaleService,
  SlotsService,
  Translate,
} from './types.ts'

/** 浏览器入口登记这一份贡献时用的 id（SH4 的入口按它认出左栏半边）。 */
export const LEFTPANEL_CLIENT_ID = 'dsh-harness/leftpanel'

/** 这一份贡献需要的 Cordis 服务：`slots` 必需、`locale` 文案、`layout` 切面板（未声明 inject 时 `ctx.layout` 会让 Cordis 抛）。 */
export const LEFTPANEL_CLIENT_INJECT: readonly string[] = ['slots', 'locale', 'layout']


/** 挂载句柄：视图/动作之外还暴露 `paint()` 与注入的 DOM（测试与出口用）。 */
export interface LeftpanelMount extends LeftpanelController {
  paint(): void
  readonly element: {
    row(): HTMLElement | null
    card(): HTMLElement | null
  }
  /** 设置页 section 组件（入口注册插槽时用；也可单独渲染测试）。 */
  readonly Section: (props?: { t?: Translate }) => unknown
}

/** 挂载选项（测试注入 React 桩；浏览器里不需要传）。 */
export interface LeftpanelMountOptions {
  readonly react?: ReactLike
}

/**
 * 挂载左侧面板。返回句柄；`dispose()` 之后页面上不留任何痕迹（除宿主文件与
 * 两个存储键 —— 那是用户的设置）。
 */
export function mountLeftpanel(ctx: LeftpanelClientCtx = {}, options: LeftpanelMountOptions = {}): LeftpanelMount {
  const doc = typeof document === 'undefined' ? null : document
  const win = typeof window === 'undefined' ? null : window
  const storage = resolveStorage(win)
  const slots: SlotsService | undefined = resolveService(ctx, 'slots', ctx.slots)
  const locale: LocaleService | undefined = resolveService(ctx, 'locale', ctx.locale)
  const layout: LayoutService | undefined = resolveService(ctx, 'layout', ctx.layout)

  // ── 文案 ──────────────────────────────────────────────────────────────
  const fallback = createFallbackTranslator(localeTag(locale))
  const bound = typeof locale?.bind === 'function' ? locale.bind(NS) : null
  const translate: Translate = (key, params) => {
    if (bound !== null) {
      try {
        const value = bound(key, params)
        // DSH 表里没有这条时，有的实现回 key、有的回 `namespace.key`；两种都当「没译到」。
        if (typeof value === 'string' && value !== '' && value !== key && !value.startsWith(`${NS}.`)) return value
      } catch {
        // 翻译器的异常不该把页面带下去。
      }
    }
    return fallback(key, params)
  }

  // ── 状态 ──────────────────────────────────────────────────────────────
  const model = createModel({
    hidden: readHiddenMirror(storage),
    collection: readCollectionMirror(storage),
  })

  function applyHidden(next: unknown, error: ErrorKind = null): boolean {
    const changed = model.setHidden(next, error)
    writeHiddenMirror(storage, model.hidden())
    return changed
  }

  function applyCollection(next: unknown): boolean {
    const changed = model.setCollection(next)
    writeCollectionMirror(storage, model.collection())
    return changed
  }

  // ── 宿主往返 ──────────────────────────────────────────────────────────
  const bridge = createHostBridge({
    onDocument(data) {
      const source = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {}
      applyHidden(source.hidden, null)
      applyCollection(source.collection)
    },
    onFailure(kind) {
      applyHidden(model.hidden(), kind)
    },
  })

  // ── 面板投影 ──────────────────────────────────────────────────────────
  function refreshPanels(): boolean {
    let entries: readonly unknown[] = []
    try {
      entries = slots?.entriesOfSlot?.(SLOT) ?? []
    } catch {
      entries = []
    }
    return model.setPanels(projectPanels(entries))
  }

  /** 打开面板：优先 layout 服务，拿不到就点真实行（与旧包同一条退路）。 */
  function openPanel(id: string): void {
    let opened = false
    try {
      if (typeof layout?.selectPanel !== 'function') throw new Error('no layout.selectPanel')
      layout.selectPanel(id)
      opened = true
    } catch {
      opened = false
    }
    if (opened) return
    const rowModel = readRowModel(doc, model.panels())
    const label = model.panels().find((panel) => panel.id === id)?.label ?? ''
    const row = rowModel?.rows.find((candidate) => {
      const name = candidate.getAttribute('aria-label')
      return name === id || (label !== '' && name === label)
    })
    ;(row as HTMLElement | undefined)?.click()
  }

  // ── 集合模式 ──────────────────────────────────────────────────────────
  const collection = createCollection({
    doc,
    win,
    translate,
    getPanels: () => model.panels(),
    getHidden: () => model.hidden(),
    getCollection: () => model.collection(),
    setCollection: (next) => applyCollection(next),
    persistCollection: (next) => {
      void bridge.save({ collection: next })
    },
    openPanel,
  })

  function paint(): void {
    collection.paint()
  }

  // ── 动作（设置页与快捷键共用） ────────────────────────────────────────
  const actions: LeftpanelActions = {
    toggle(id) {
      const next = new Set(model.hidden())
      if (next.has(id)) next.delete(id)
      else next.add(id)
      applyHidden([...next], null)
      void bridge.save({ hidden: model.hidden() })
    },
    resetAll() {
      applyHidden([], null)
      void bridge.save({ hidden: [] })
    },
    toggleCollection() {
      const current = model.collection()
      const next: CollectionSetting = { enabled: current.enabled !== true, selectedId: current.selectedId }
      applyCollection(next)
      void bridge.save({ collection: next })
      // 关掉时 `paint()` 会把注入的行/卡片/钉标记/折起的「更多」一起清掉（bug ①）。
      paint()
    },
    clearStale() {
      const live = new Set(model.panels().map((panel) => panel.id))
      const kept = model.hidden().filter((id) => live.has(id))
      applyHidden(kept, null)
      void bridge.save({ hidden: kept })
    },
    choose(id) {
      const next: CollectionSetting = { enabled: true, selectedId: id }
      applyCollection(next)
      void bridge.save({ collection: next })
      openPanel(id)
    },
  }

  // ── 设置页 section ────────────────────────────────────────────────────
  const Section = createSettingsSection(options.react ?? REACT, model.view, actions, translate)

  // ── 副作用（全部可清理） ──────────────────────────────────────────────
  const disposers: Array<() => void> = []
  function addEffect(fn: () => (() => void) | void, label: string): void {
    const run = (): void => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
    try {
      if (typeof ctx.effect === 'function') ctx.effect(run, label)
      else run()
    } catch {
      // 一个 effect 注册失败不该让整块半边不工作。
      run()
    }
  }

  addEffect(() => {
    if (typeof locale?.register !== 'function') return undefined
    const dispose = locale.register(NS, dictionaries())
    return typeof dispose === 'function' ? (dispose as () => void) : undefined
  }, 'left-panel: dictionaries')

  addEffect(() => {
    if (doc === null) return undefined
    const style = doc.createElement('style')
    style.setAttribute(STYLE_PLUGIN_ATTR, STYLE_PLUGIN_VALUE)
    style.textContent = LEFTPANEL_CSS
    doc.head.appendChild(style)
    return () => {
      style.remove()
    }
  }, 'left-panel: styles')

  addEffect(() => {
    if (typeof slots?.inject !== 'function' || typeof slots.register !== 'function') return undefined
    const dispose = slots.inject(SECTION_SLOT, () =>
      slots.register?.(
        {
          name: SECTION_SLOT,
          id: SECTION_ID,
          order: SECTION_ORDER,
          label: () => translate('nav'),
          locale: NS,
        },
        Section,
      ),
    )
    return typeof dispose === 'function' ? (dispose as () => void) : undefined
  }, 'left-panel: settings section')

  addEffect(() => {
    const dispose = slots?.subscribe?.(SLOT, () => {
      refreshPanels()
      model.emit()
      paint()
    })
    return typeof dispose === 'function' ? dispose : undefined
  }, 'left-panel: panel entries')

  addEffect(() => {
    const dispose = locale?.subscribe?.(() => {
      refreshPanels()
      model.emit()
      paint()
    })
    return typeof dispose === 'function' ? dispose : undefined
  }, 'left-panel: panel labels')

  // 隐藏集一变就立刻重画侧栏。
  addEffect(() => model.view.subscribe(paint), 'left-panel: hidden set')

  // 外壳在折叠/展开、切语言、插件晚加载时会重渲染行列表。有东西要隐藏时盯着 body
  // 重新打标；没东西要隐藏时保持断开。
  addEffect(() => {
    const Observer = typeof globalThis.MutationObserver === 'function' ? globalThis.MutationObserver : null
    if (doc === null || Observer === null) return undefined
    let observer: MutationObserver | null = null
    let queued = false
    let timerId: ReturnType<typeof setTimeout> | null = null
    const run = (): void => {
      // 两个钩子通常都排着队；先到的那个说了算。
      if (!queued) return
      queued = false
      refreshPanels()
      paint()
    }
    const schedule = (): void => {
      if (queued) return
      queued = true
      // `requestAnimationFrame` 是干净的那个钩子，但后台标签/从不绘制的窗口里不触发，
      // 而行仍然可能晚挂上（插件在侧栏首帧之后才注册面板）。计时器让这次遍历在这两种
      // 情况下都诚实，所以它无条件地和无条件并行挂着，不是 `else` 分支。
      if (win !== null && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run)
      timerId = setTimeout(run, 32)
    }
    const ensure = (): void => {
      // 集合模式也隐藏行，而它用的 `hidden` 集是用户自己的列表（通常为空）——
      // 只看它会让观察器在所有行都被折起时断开。
      if (model.hidden().length === 0 && model.collection().enabled !== true) {
        if (observer !== null) {
          observer.disconnect()
          observer = null
        }
        return
      }
      if (observer !== null) return
      observer = new Observer(schedule)
      observer.observe(doc.body, { childList: true, subtree: true })
    }
    // 每次状态变化都可能改变「要不要观察」，轨道宽度也可能跟着变。
    const off = model.view.subscribe(() => {
      ensure()
      schedule()
    })
    ensure()
    schedule()
    return () => {
      off()
      if (observer !== null) observer.disconnect()
      if (timerId !== null) clearTimeout(timerId)
    }
  }, 'left-panel: row marks')

  // 与宿主对账，然后从权威状态重画。
  addEffect(() => {
    let alive = true
    refreshPanels()
    model.emit()
    paint()
    void bridge.load().then(() => {
      if (!alive) return
      refreshPanels()
      model.emit()
      paint()
    })
    return () => {
      alive = false
    }
  }, 'left-panel: host state')

  let disposed = false
  function dispose(): void {
    if (disposed) return
    disposed = true
    for (const fn of [...disposers].reverse()) {
      try {
        fn()
      } catch {
        // 清理期一个失败不该挡住其它清理。
      }
    }
    disposers.length = 0
    try {
      collection.unmount()
    } catch {
      // 行与卡片可能从来没挂上。
    }
    try {
      // 卸载后打过的隐藏标记要摘掉（否则外壳复原时行还是藏着的，虽然样式已经没了）。
      applyRowMarks(doc, [], model.panels())
    } catch {
      // 没有行列表就没什么可摘。
    }
  }

  return {
    view: model.view,
    actions,
    paint,
    dispose,
    Section,
    element: {
      row: () => collection.row(),
      card: () => collection.card(),
    },
  }
}
