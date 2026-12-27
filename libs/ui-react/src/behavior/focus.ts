/**
 * 焦点与 Tab 循环的纯 DOM 行为。
 *
 * React 组件的 Dialog 把键盘所有权交给宿主 `useModalLayer`（见 components/Dialog.tsx）；
 * 这里给**非 React 页面**（左侧面板 / 原生 DOM 插槽）以及其它自有浮层（Menu、Popover、
 * Tooltip）共用，两边保持同一套可聚焦元素判定与 Tab 循环语义。
 */

/** 可聚焦元素选择器（排除 disabled 与 tabindex=-1 的容器本身）。 */
export const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'textarea:not(:disabled)',
  'select:not(:disabled)',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/** 是否是可聚焦且可 Tab 到达的元素（跳过隐藏/inert 与负 tabindex）。 */
export function isTabbable(element: Element): element is HTMLElement {
  // 用元素自己的 window 判类型：纯 DOM 测试（node --test + JSDOM）里没有全局 HTMLElement。
  const view = element.ownerDocument?.defaultView
  if (view === null || view === undefined || !(element instanceof view.HTMLElement)) return false
  if (element.hasAttribute('disabled')) return false
  if (element.tabIndex < 0) return false
  if (element.closest('[hidden], [inert], [aria-hidden="true"]') !== null) return false
  return true
}

/** 容器内可 Tab 到达的元素，按文档顺序。 */
export function getFocusable(container: ParentNode): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isTabbable)
}

/**
 * 把焦点放进容器：优先 `[data-autofocus]` / `[data-modal-autofocus]`，否则首个可聚焦元素，
 * 都没有就把容器本身（应先设 `tabindex="-1"`）聚焦。返回实际获得焦点的元素。
 */
export function focusInitial(
  container: HTMLElement,
  selector = '[data-autofocus], [data-modal-autofocus]',
): HTMLElement {
  const preferred = container.querySelector<HTMLElement>(selector)
  const target = preferred !== null && isTabbable(preferred)
    ? preferred
    : getFocusable(container)[0] ?? container
  target.focus()
  return target
}

/**
 * 在容器内循环 Tab。返回 true 表示事件已被处理（调用方应 preventDefault）。
 * 语义对齐宿主 `useModalLayer`：容器本身持有焦点或焦点不在容器内时，Tab 进第一个、
 * Shift+Tab 进最后一个；到达首尾时回绕。
 */
export function trapTabKey(event: KeyboardEvent, container: HTMLElement): boolean {
  if (event.key !== 'Tab') return false
  const items = getFocusable(container)
  const first = items[0] ?? container
  const last = items[items.length - 1] ?? container
  const active = documentOf(container).activeElement
  const inside = active !== null && container.contains(active)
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

/** 打开浮层前记住当前焦点，关闭时还回去（目标已断开或仍在浮层内则跳过）。 */
export interface FocusReturn {
  capture(): void
  restore(): void
}

export function createFocusReturn(doc: Document = document): FocusReturn {
  let previous: HTMLElement | null = null
  return {
    capture(): void {
      const active = doc.activeElement
      previous = active !== null && typeof (active as HTMLElement).focus === 'function'
        ? active as HTMLElement
        : null
    },
    restore(): void {
      if (previous !== null && previous.isConnected && !previous.closest('[inert], [hidden]')) {
        previous.focus()
      }
      previous = null
    },
  }
}

/** 所属 document（节点被移出文档后仍能用它的 ownerDocument）。 */
export function documentOf(node: Node): Document {
  return node.ownerDocument ?? document
}
