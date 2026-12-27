/**
 * @dsh-harness/ui-react —— 设计系统 `ui-spec.json` 51 项契约的 React 实现。
 *
 * 外观走 `libs/ui/spec/kit.css` 的 `.ds-*` 类与主题 token；
 * 模态/焦点/外部点击等行为复用宿主 `@deepseek-ai/dsh-client-ui-primitives`
 *（useModalLayer / useDismissOnOutsidePointer / focusWithoutRing），不重造。
 * 非 React 页面用 `./behavior` 子路径里的等价纯 DOM 实现。
 *
 * 样式由根入口并入常驻基础样式（theme 的 DESIGN_CSS）：入口只 import `@dsh-harness/ui-react/styles`
 * 取 `UI_REACT_CSS`（纯字符串，无 React/无其它 import），页面只 import 根入口 —— 二者不共享模块。
 * `injectUIReactStyles()` 只作为测试/独立场景的幂等兜底，仍从 `/styles` 导出。
 */
export * from './components/index.ts'
export * from './behavior/index.ts'
export { useReducedMotion } from './use-reduced-motion.ts'
export { cx } from './cx.ts'
