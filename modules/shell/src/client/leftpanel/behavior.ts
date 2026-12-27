/**
 * 左侧面板浮层的本地焦点 / 弹层行为（入口块用）。
 *
 * 为什么自己写：`mountLeftpanel` 随入口套件打进 `dist/client.js`，而冻结的
 * `packages/dsh-harness/test/entry.test.mjs` 要求入口块只 `require` 宿主的 `react` /
 * `react/jsx-runtime` —— 入口闭包不能 import `@dsh-harness/ui-react`（含 `behavior`），
 * 否则构建会拆出额外公共块并被入口 require，直接破冻结测试。
 *
 * 语义照 `libs/ui-react/src/behavior/focus.ts` / `dialog.ts` / `motion.ts` 对齐：
 *   1. 打开时把焦点移进浮层（优先 `[data-autofocus]` / `[data-modal-autofocus]`，否则
 *      首个可聚焦元素，否则浮层本身 —— 浮层带 `tabindex="-1"`）；
 *   2. Tab / Shift+Tab 在浮层内循环（首尾回绕；焦点不在浮层内时拉回第一个 / 最后一个）；
 *   3. 关闭时把焦点还给打开前的元素（目标已断开、仍在浮层内或藏在 hidden 祖先里就跳过）；
 *   4. `prefers-reduced-motion` 时不做平滑滚动。
 *
 * 与共享实现重复的只有这几十行；已记入 `docs/plan/design-system/MIGRATION-SHELL.md`
 * 的缺口（入口块能 import ui-react 后删掉本文件，改用 `@dsh-harness/ui-react/behavior`）。
 * 与共享实现的差别只有一处：判定「能不能 Tab 到」用属性 + `hidden` 属性/属性祖先，
 * 不依赖 `instanceof` 或 `tabIndex` 反射 —— 测试夹具（`test/helpers/leftpanel-dom.mjs`）
 * 是最小 DOM，没有这些反射，行为要和真实浏览器一致。
 */

/** 可聚焦元素选择器（与 `behavior/focus.ts` 的 `FOCUSABLE_SELECTOR` 同口径）。 */
export const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'textarea:not(:disabled)',
  'select:not(:disabled)',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/** 所属 document（节点被移出文档后仍能用它的 ownerDocument）。 */
export function documentOf(node: Node): Document {
  return (node.ownerDocument ?? (typeof document === 'undefined' ? null : document)) as Document
}

/** 是否藏在 hidden / aria-hidden 祖先里（属性或 DOM 反射都算）。 */
function isHidden(element: Element): boolean {
  let current: Element | null = element
  while (current !== null && current !== undefined) {
    if ((current as HTMLElement).hidden === true) return true
    if (typeof current.hasAttribute === 'function') {
      if (current.hasAttribute('hidden') || current.hasAttribute('inert')) return true
      if (current.getAttribute('aria-hidden') === 'true') return true
    }
    current = current.parentElement
  }
  return false
}

/** 可聚焦且可 Tab 到达的元素（跳过 disabled、负 tabindex 与隐藏）。 */
export function isTabbable(element: Element): element is HTMLElement {
  if (typeof (element as HTMLElement).focus !== 'function') return false
  if (element.hasAttribute('disabled')) return false
  if (element.getAttribute('tabindex') === '-1') return false
  return !isHidden(element)
}

/** 容器内可 Tab 到达的元素，按文档顺序。 */
export function focusablesIn(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isTabbable)
}

/**
 * 把焦点放进容器：优先 `[data-autofocus]` / `[data-modal-autofocus]`，否则首个可聚焦
 * 元素，都没有就把容器本身（应先设 `tabindex="-1"`）聚焦。返回实际获得焦点的元素。
 */
export function focusInitial(container: HTMLElement): HTMLElement | null {
  const preferred =
    container.querySelector<HTMLElement>('[data-autofocus]') ??
    container.querySelector<HTMLElement>('[data-modal-autofocus]')
  const target =
    preferred !== null && isTabbable(preferred) ? preferred : (focusablesIn(container)[0] ?? container)
  if (typeof target.focus !== 'function') return null
  target.focus()
  return target
}

/**
 * 在容器内循环 Tab。返回 true 表示事件已被接管（调用方应 `preventDefault`）。
 * 语义对齐宿主 `useModalLayer` 与共享 `trapTabKey`：容器本身持有焦点或焦点不在容器
 * 内时，Tab 进第一个、Shift+Tab 进最后一个；到达首尾时回绕；中间位置返回 false，
 * 让浏览器自己走（这样容器里的输入控件仍然正常）。
 */
export function trapTabKey(event: KeyboardEvent, container: HTMLElement): boolean {
  if (event.key !== 'Tab') return false
  const items = focusablesIn(container)
  const first = items[0] ?? container
  const last = items[items.length - 1] ?? container
  const active = (documentOf(container).activeElement ?? null) as HTMLElement | null
  const inside = active !== null && typeof container.contains === 'function' && container.contains(active)
  if (!inside || active === container) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
    return true
  }
  const atEdge = event.shiftKey ? active === first : active === last
  if (!atEdge) return false
  event.preventDefault()
  ;(event.shiftKey ? last : first).focus()
  return true
}

/** 打开浮层前记住当前焦点，关闭时还回去（目标已断开 / 仍在浮层内 / 藏起来就跳过）。 */
export interface FocusReturn {
  capture(): void
  /** 把焦点还给捕获到的元素；返回是否真的还了。 */
  restore(): boolean
}

export function createFocusReturn(doc: Document | null): FocusReturn {
  let previous: HTMLElement | null = null
  return {
    capture(): void {
      const active = (doc?.activeElement ?? null) as HTMLElement | null
      previous = active !== null && typeof active.focus === 'function' ? active : null
    },
    restore(): boolean {
      const target = previous
      previous = null
      if (target === null) return false
      if (target.isConnected === false) return false
      if (isHidden(target)) return false
      target.focus()
      return true
    },
  }
}

/**
 * 程序化移焦点的静音闸：`run()` 执行期间「聚焦即打开」的行监听器不生效。
 * 关掉浮层 → 把焦点还给行时要用它，否则行一拿到焦点卡片又弹回来（Esc 等于没按）。
 */
export interface FocusGuard {
  /** 在静音状态下执行一次移焦点的动作（同步）。 */
  run(action: () => void): void
  /** 当前是否在静音状态（行/卡片的 focus 监听器据此跳过）。 */
  suppressed(): boolean
}

export function createFocusGuard(): FocusGuard {
  let flag = false
  return {
    run(action: () => void): void {
      flag = true
      try {
        action()
      } finally {
        flag = false
      }
    },
    suppressed(): boolean {
      return flag
    },
  }
}

/** 只依赖 matchMedia 的最小视图（真实 window 与测试替身都能传）。 */
export interface MotionView {
  matchMedia?: (query: string) => { matches?: boolean } | null | undefined
}

/** 读取当前是否要求减少动效；无 window / matchMedia 时按 false。 */
export function prefersReducedMotion(view?: MotionView | null): boolean {
  const target = view ?? (typeof window === 'undefined' ? null : (window as unknown as MotionView))
  if (target === null || target === undefined || typeof target.matchMedia !== 'function') return false
  try {
    return target.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
  } catch {
    return false
  }
}

/**
 * 把键盘高亮行滚进视口（浮层可能比视口高）。减少动效时不传 `smooth`；
 * 没有 `scrollIntoView` 的最小 DOM（测试）里什么也不做。
 */
export function reveal(view: MotionView | null | undefined, element: HTMLElement | null | undefined): void {
  if (element === null || element === undefined) return
  if (typeof element.scrollIntoView !== 'function') return
  try {
    element.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      ...(prefersReducedMotion(view) ? {} : { behavior: 'smooth' as ScrollBehavior }),
    })
  } catch {
    // 老浏览器/最小 DOM：滚动失败不影响键盘环。
  }
}
