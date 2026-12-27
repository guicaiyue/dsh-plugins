// @vitest-environment jsdom
/**
 * 测试别名把 `@deepseek-ai/dsh-client-ui-primitives` 指到 test/support/host-primitives.ts，
 * 它转出的是宿主真实源码（不是 mock）：确认组件测试跑在宿主行为上。
 */
import { expect, test } from 'vitest'
import * as host from '@deepseek-ai/dsh-client-ui-primitives'

test('宿主行为 shim 暴露真实 hook 与纯函数', () => {
  expect(typeof host.useModalLayer).toBe('function')
  expect(typeof host.useDismissOnOutsidePointer).toBe('function')
  expect(typeof host.focusWithoutRing).toBe('function')
  expect(typeof host.closeTopModal).toBe('function')
  expect(typeof host.isBehindModal).toBe('function')
  expect(host.modalSelector).toContain('[role="dialog"][aria-modal="true"]')
  expect(host.modalSelector).toContain('[role="menu"]')
})
