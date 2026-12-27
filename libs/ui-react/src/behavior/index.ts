/** 非 React 路径与 React 组件共用的纯 DOM 行为。 */
export {
  FOCUSABLE_SELECTOR,
  createFocusReturn,
  documentOf,
  focusInitial,
  getFocusable,
  isTabbable,
  trapTabKey,
} from './focus.ts'
export type { FocusReturn } from './focus.ts'
export { enabledEdge, rovingKeydown } from './keyboard.ts'
export type { Orientation, RovingOptions } from './keyboard.ts'
export {
  REDUCED_MOTION_QUERY,
  motionDurationMs,
  prefersReducedMotion,
  subscribeReducedMotion,
} from './motion.ts'
export type { MediaQueryLike } from './motion.ts'
export { createIdFactory, fieldAria, fieldIds, mergeDescribedBy } from './aria.ts'
export type { FieldAriaInput, FieldControlAria, FieldIds } from './aria.ts'
export { mountDialog } from './dialog.ts'
export type { MountDialogOptions, MountedDialog } from './dialog.ts'
