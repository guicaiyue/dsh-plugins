import assert from 'node:assert/strict'
import { fakeEvent, findAll, settle, textOf } from './_client-harness.mjs'

export const observePicker = (runtime) => findAll(runtime.mini.tree,
  (n) => n.props?.role === 'dialog' && n.props?.['aria-modal'] === 'true' && textOf(n).includes('选择会话'))[0]
export const observeSelect = (runtime) => findAll(observePicker(runtime), (n) => n.type === 'select' && n.props['data-testid'] === 'observe-session-select')[0]
export const observeFilter = (runtime) => findAll(observePicker(runtime), (n) => n.type === 'input')[0]

export async function chooseObservedSession(runtime, sessionId) {
  const select = observeSelect(runtime)
  assert.ok(select, '选择会话弹窗内有下拉菜单')
  assert.ok(findAll(select, (n) => n.type === 'option' && n.props.value === sessionId).length > 0)
  select.props.onChange(fakeEvent({ currentTarget: { value: sessionId } }))
  await settle(runtime, 4)
  const confirm = findAll(observePicker(runtime), (n) => n.type === 'button' && textOf(n) === '查看会话')[0]
  assert.equal(confirm.props.disabled, false)
  confirm.props.onClick(fakeEvent())
  await settle(runtime, 8)
}
