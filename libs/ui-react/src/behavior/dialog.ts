/**
 * 纯 DOM 的模态适配：非 React 页面（左侧面板、原生插槽）的对话框外壳用。
 *
 * React 组件 Dialog 走同一套语义的宿主 `useModalLayer`（栈内只有顶层拿 Escape/Tab、
 * 关闭后把焦点还给触发控件）；这里不重复实现宿主 hook，而是给裸 DOM 调用方等价能力。
 */

import { createFocusReturn, focusInitial, trapTabKey, documentOf } from './focus.ts'

export interface MountDialogOptions {
  /** Escape 或（可选的）遮罩点击请求关闭。 */
  onClose?: () => void
  /** 初始焦点选择器，默认 `[data-autofocus], [data-modal-autofocus]`。 */
  initialFocus?: string
  /** 关闭时是否把焦点还给挂载前的控件，默认 true。 */
  returnFocus?: boolean
  /** 是否响应 Escape/Tab，默认 true。 */
  keyboard?: boolean
  /** 是否把挂载前的焦点当作归还目标（默认自动捕获）。 */
  document?: Document
}

export interface MountedDialog {
  readonly element: HTMLElement
  /** 解除键盘监听、还焦点并出栈；重复调用无副作用。 */
  destroy(): void
  /** 把焦点重新放进对话框（焦点被页面别处抢走时用）。 */
  refocus(): void
}

/** 当前打开的裸 DOM 对话框栈（每个 document 一份）。 */
const stacks = new WeakMap<Document, HTMLElement[]>()

function stackOf(doc: Document): HTMLElement[] {
  let stack = stacks.get(doc)
  if (stack === undefined) {
    stack = []
    stacks.set(doc, stack)
  }
  return stack
}

/**
 * 把一个已经挂到文档里的对话框元素接到模态行为上：聚焦进入、Escape 关闭、Tab 循环、
 * 关闭后焦点归还。同一文档里可以叠多层，只有栈顶拿键盘事件。
 */
export function mountDialog(element: HTMLElement, options: MountDialogOptions = {}): MountedDialog {
  const doc = options.document ?? documentOf(element)
  const stack = stackOf(doc)
  const keyboard = options.keyboard !== false
  const returnFocus = createFocusReturn(doc)
  returnFocus.capture()
  stack.push(element)
  const initial = focusInitial(element, options.initialFocus ?? '[data-autofocus], [data-modal-autofocus]')

  const onKeydown = (event: KeyboardEvent): void => {
    if (stack[stack.length - 1] !== element) return
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
    if (event.key === 'Escape' && !event.shiftKey) {
      event.preventDefault()
      if (!event.repeat) options.onClose?.()
      return
    }
    trapTabKey(event, element)
  }
  if (keyboard) element.addEventListener('keydown', onKeydown)

  let destroyed = false
  return {
    element,
    refocus(): void {
      if (destroyed) return
      initial.focus()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      element.removeEventListener('keydown', onKeydown)
      const index = stack.indexOf(element)
      const wasTop = index === stack.length - 1
      if (index >= 0) stack.splice(index, 1)
      if (options.returnFocus !== false && wasTop) returnFocus.restore()
    },
  }
}
