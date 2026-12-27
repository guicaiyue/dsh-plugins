/**
 * 阅读弹层的本地焦点管理（入口块用）。
 *
 * 为什么自己写：`SkillReaderModal` 随入口套件打进 `dist/client.js`，而冻结的
 * `packages/dsh-harness/test/entry.test.mjs` 要求入口块只 `require` 宿主的 `react` /
 * `react/jsx-runtime` —— 入口块不能 import `@dsh-harness/ui-react`（含 `behavior/focus`），
 * 否则构建会拆出 `client.src.js` 并被入口 require，直接破冻结测试。
 * 语义照 `libs/ui-react/src/behavior/focus.ts` 与宿主的 `useModalLayer` 对齐：
 *   1. 打开时把焦点移进弹层（优先 `[data-autofocus]`，否则首个可聚焦元素，否则弹层本身）；
 *   2. Tab / Shift+Tab 在弹层内循环（首尾回绕；焦点不在弹层内时拉回第一个 / 最后一个）；
 *   3. Escape 关闭；
 *   4. 关闭时把焦点还给打开前的元素（焦点恢复）。
 *
 * 与共享实现重复的只有这 ~40 行；已记入 `docs/plan/design-system/MIGRATION-CONTEXT-DOMAINS.md`
 * 的缺口（入口块能 import ui-react 后删掉本文件，改用 `@dsh-harness/ui-react/behavior`）。
 */

/** 可聚焦元素（与 `behavior/focus.ts` 的 `FOCUSABLE_SELECTOR` 同口径）。 */
export const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/** 弹层内按文档序的可聚焦元素。 */
export function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.getAttribute('tabindex') !== '-1' && element.hasAttribute('disabled') !== true,
  )
}

/** 打开时把焦点移进弹层。 */
export function focusInitial(root: HTMLElement): void {
  const preferred =
    root.querySelector<HTMLElement>('[data-autofocus]') ??
    root.querySelector<HTMLElement>('[data-modal-autofocus]')
  const target = preferred ?? focusablesIn(root)[0] ?? root
  target.focus()
}

/**
 * Tab 循环：焦点在最后一个再 Tab 回第一个、在第一个再 Shift+Tab 回最后一个；
 * 焦点不在弹层内（或停在弹层容器上）时，Tab 进第一个、Shift+Tab 进最后一个。
 * 返回 `true` 表示已接管这次按键（调用方不必再做别的）。
 */
export function trapTabKey(event: KeyboardEvent, root: HTMLElement): boolean {
  if (event.key !== 'Tab') return false
  const items = focusablesIn(root)
  const first = items[0]
  const lastItem = items[items.length - 1]
  if (first === undefined || lastItem === undefined) {
    event.preventDefault()
    root.focus()
    return true
  }
  const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
  const index = active === null ? -1 : items.indexOf(active)
  const last = items.length - 1
  const next = event.shiftKey
    ? index <= 0
      ? lastItem
      : (items[index - 1] ?? first)
    : index === -1 || index === last
      ? first
      : (items[index + 1] ?? first)
  event.preventDefault()
  next.focus()
  return true
}
