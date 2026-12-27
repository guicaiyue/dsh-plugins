/**
 * 测试专用的宿主 ui-primitives shim。
 *
 * 生产源码从包根 `@deepseek-ai/dsh-client-ui-primitives` 导入（tsdown 外部化，运行时由 DSH
 * 模块表提供），但 Node/Vitest 里包根解析到的是宿主 `apply`（`lib/index.js`），没有组件/行为
 * 导出。这里在 vitest.config.ts 的 resolve.alias 里把包根指到本文件，再从该包 exports 明确的
 * `./src/*` 子路径转出源码真正用到的那几个纯行为模块 —— 测试跑的是**真实宿主行为**（同一份
 * useModalLayer / focusWithoutRing / useDismissOnOutsidePointer），不是行为替身。
 *
 * 保持这份清单最小：每加一个宿主导入，就把它加在这里并跑一次组件测试。
 */
export {
  closeTopModal,
  isBehindModal,
  modalSelector,
  useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives/src/client/useModalLayer.ts'
export { focusWithoutRing, isMobileDevice } from '@deepseek-ai/dsh-client-ui-primitives/src/client/focus.ts'
export { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/src/client/useDismissOnOutsidePointer.ts'
