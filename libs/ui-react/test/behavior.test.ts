/**
 * 非 React 行为层（behavior/）的纯 DOM 测试：node --test + JSDOM。
 * 覆盖焦点、Tab 循环、漫游键盘、reduced-motion、字段 aria 关联与裸 DOM 模态栈。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import {
  REDUCED_MOTION_QUERY,
  createFocusReturn,
  createIdFactory,
  enabledEdge,
  fieldAria,
  fieldIds,
  focusInitial,
  getFocusable,
  mergeDescribedBy,
  motionDurationMs,
  mountDialog,
  prefersReducedMotion,
  rovingKeydown,
  subscribeReducedMotion,
  trapTabKey,
} from '../src/behavior/index.ts'

function dom(body: string): JSDOM {
  return new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { pretendToBeVisual: true })
}

function keyEvent(dom: JSDOM, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
}

void test('getFocusable 只返回可 Tab 到达的元素（跳过 disabled / hidden / inert / tabindex=-1）', () => {
  const page = dom(`
    <div id="root">
      <button id="a">a</button>
      <button id="b" disabled>b</button>
      <input id="c" />
      <div hidden><button id="hidden">h</button></div>
      <div inert><button id="inert">i</button></div>
      <button id="neg" tabindex="-1">n</button>
      <a id="link" href="#x">l</a>
      <span id="span" tabindex="0">s</span>
    </div>
  `)
  const root = page.window.document.getElementById('root')!
  const ids = getFocusable(root).map((element) => element.id)
  assert.deepEqual(ids, ['a', 'c', 'link', 'span'])
})

void test('focusInitial 优先 data-modal-autofocus，其次首个可聚焦元素，最后是容器本身', () => {
  const page = dom(`
    <div id="dlg" tabindex="-1">
      <button id="first">first</button>
      <button id="preferred" data-modal-autofocus>preferred</button>
    </div>
  `)
  const doc = page.window.document
  const dlg = doc.getElementById('dlg')!
  assert.equal(focusInitial(dlg).id, 'preferred')
  dlg.querySelector('[data-modal-autofocus]')!.remove()
  assert.equal(focusInitial(dlg).id, 'first')
  dlg.querySelector('button')!.remove()
  assert.equal(focusInitial(dlg), dlg)
  assert.equal(doc.activeElement, dlg)
})

void test('trapTabKey 在首尾回绕，焦点不在容器内时 Tab 进入第一个 / Shift+Tab 进入最后一个', () => {
  const page = dom(`
    <div id="dlg" tabindex="-1"><button id="a">a</button><button id="b">b</button></div>
    <button id="outside">out</button>
  `)
  const doc = page.window.document
  const dlg = doc.getElementById('dlg')!
  const a = doc.getElementById('a') as HTMLButtonElement
  const b = doc.getElementById('b') as HTMLButtonElement

  a.focus()
  const fromFirstBack = keyEvent(page, 'Tab', { shiftKey: true })
  assert.equal(trapTabKey(fromFirstBack, dlg), true)
  assert.equal(fromFirstBack.defaultPrevented, true)
  assert.equal(doc.activeElement, b)

  const fromLast = keyEvent(page, 'Tab')
  assert.equal(trapTabKey(fromLast, dlg), true)
  assert.equal(doc.activeElement, a)

  const middle = keyEvent(page, 'Tab')
  assert.equal(trapTabKey(middle, dlg), false)
  assert.equal(middle.defaultPrevented, false)

  dlg.focus()
  const fromContainer = keyEvent(page, 'Tab')
  assert.equal(trapTabKey(fromContainer, dlg), true)
  assert.equal(doc.activeElement, a)

  const outside = doc.getElementById('outside') as HTMLButtonElement
  outside.focus()
  const fromOutside = keyEvent(page, 'Tab', { shiftKey: true })
  assert.equal(trapTabKey(fromOutside, dlg), true)
  assert.equal(doc.activeElement, b)

  const notTab = keyEvent(page, 'Enter')
  assert.equal(trapTabKey(notTab, dlg), false)
})

void test('createFocusReturn 捕获并归还焦点，目标已断开时跳过', () => {
  const page = dom('<button id="opener">open</button><button id="other">other</button>')
  const doc = page.window.document
  const opener = doc.getElementById('opener') as HTMLButtonElement
  const other = doc.getElementById('other') as HTMLButtonElement
  opener.focus()
  const focusReturn = createFocusReturn(doc)
  focusReturn.capture()
  other.focus()
  focusReturn.restore()
  assert.equal(doc.activeElement, opener)

  opener.focus()
  focusReturn.capture()
  opener.remove()
  other.focus()
  focusReturn.restore()
  assert.equal(doc.activeElement, other)
})

void test('rovingKeydown：跳过禁用项、回绕、Home/End、方向过滤与 wrap=false', () => {
  const moves: number[] = []
  const isDisabled = (index: number): boolean => index === 1
  const event = (key: string): { key: string; preventDefault(): void } => ({
    key,
    preventDefault() {},
  })
  const run = (key: string, current: number, extra: { wrap?: boolean; orientation?: 'vertical' | 'horizontal' | 'both' } = {}): boolean =>
    rovingKeydown(event(key), {
      count: 4,
      current,
      isDisabled,
      ...extra,
      onMove: (index) => moves.push(index),
    })

  assert.equal(run('ArrowDown', 0), true)
  assert.deepEqual(moves, [2])
  moves.length = 0
  assert.equal(run('ArrowDown', 2), true)
  assert.deepEqual(moves, [3])
  moves.length = 0
  assert.equal(run('ArrowDown', 3), true)
  assert.deepEqual(moves, [0])
  moves.length = 0
  assert.equal(run('ArrowUp', 0), true)
  assert.deepEqual(moves, [3])
  moves.length = 0
  assert.equal(run('Home', 3), true)
  assert.deepEqual(moves, [0])
  moves.length = 0
  assert.equal(run('End', 0), true)
  assert.deepEqual(moves, [3])
  moves.length = 0

  assert.equal(run('ArrowDown', 2, { wrap: false }), true)
  assert.deepEqual(moves, [3])
  moves.length = 0
  assert.equal(run('ArrowDown', 3, { wrap: false }), true)
  assert.deepEqual(moves, [])
  moves.length = 0

  assert.equal(run('ArrowDown', 0, { orientation: 'horizontal' }), false)
  assert.deepEqual(moves, [])
  assert.equal(run('ArrowRight', 0, { orientation: 'horizontal' }), true)
  assert.deepEqual(moves, [2])
  assert.equal(run('Enter', 0), false)
  assert.equal(run('ArrowDown', -1), true)
  assert.deepEqual(moves, [2, 0])
})

void test('enabledEdge 返回首个/最后一个启用项；全禁用或空列表返回 undefined', () => {
  assert.equal(enabledEdge(4, 'first', (index) => index === 0), 1)
  assert.equal(enabledEdge(4, 'last', (index) => index === 3), 2)
  assert.equal(enabledEdge(3, 'first', () => true), undefined)
  assert.equal(enabledEdge(0, 'last'), undefined)
})

void test('prefersReducedMotion / motionDurationMs / subscribeReducedMotion 读取并订阅系统偏好', () => {
  let matches = true
  let listener: ((event: { matches: boolean }) => void) | undefined
  const media = {
    get matches(): boolean { return matches },
    addEventListener: (_type: 'change', handler: (event: { matches: boolean }) => void): void => { listener = handler },
    removeEventListener: (_type: 'change', handler: (event: { matches: boolean }) => void): void => {
      if (listener === handler) listener = undefined
    },
  }
  const view = { matchMedia: (query: string) => (query === REDUCED_MOTION_QUERY ? media : { ...media, matches: false }) }
  assert.equal(prefersReducedMotion(view), true)
  assert.equal(motionDurationMs(180, view), 0)
  matches = false
  assert.equal(prefersReducedMotion(view), false)
  assert.equal(motionDurationMs(180, view), 180)

  const seen: boolean[] = []
  const unsubscribe = subscribeReducedMotion((reduced) => seen.push(reduced), view)
  listener?.({ matches: true })
  listener?.({ matches: false })
  unsubscribe()
  assert.deepEqual(seen, [true, false])
  assert.equal(listener, undefined)
  assert.equal(prefersReducedMotion(null), false)
  assert.equal(motionDurationMs(120, null), 120)
})

void test('fieldIds / fieldAria：错误优先于 hint、追加去重、required', () => {
  assert.deepEqual(fieldIds('f'), { control: 'f', label: 'f-label', hint: 'f-hint', error: 'f-error' })

  assert.deepEqual(fieldAria({ id: 'f' }), { id: 'f' })
  assert.deepEqual(fieldAria({ id: 'f', hint: true }), { id: 'f', 'aria-describedby': 'f-hint' })
  assert.deepEqual(fieldAria({ id: 'f', invalid: true, hint: true, error: true }), {
    id: 'f',
    'aria-invalid': true,
    'aria-describedby': 'f-error',
  })
  assert.deepEqual(fieldAria({ id: 'f', hint: true, describedBy: 'f-hint extra' }), {
    id: 'f',
    'aria-describedby': 'f-hint extra',
  })
  assert.deepEqual(fieldAria({ id: 'f', invalid: true, error: true, required: true, describedBy: 'extra' }), {
    id: 'f',
    'aria-invalid': true,
    'aria-describedby': 'f-error extra',
    'aria-required': true,
  })
  assert.equal(mergeDescribedBy('a b', undefined, 'b c', false), 'a b c')
  assert.equal(mergeDescribedBy(), undefined)

  const nextId = createIdFactory('field')
  assert.equal(nextId(), 'field-1')
  assert.equal(nextId(), 'field-2')
})

void test('mountDialog：初始焦点、Tab 循环、Escape 仅顶层、关闭还焦点、可重复销毁', () => {
  const page = dom(`
    <button id="opener">open</button>
    <div id="bottom" tabindex="-1">
      <button id="bottom-a">a</button>
      <button id="bottom-b">b</button>
    </div>
    <div id="top" tabindex="-1">
      <button id="top-a">a</button>
      <button id="top-b" data-modal-autofocus>b</button>
    </div>
  `)
  const doc = page.window.document
  const opener = doc.getElementById('opener') as HTMLButtonElement
  const bottom = doc.getElementById('bottom')!
  const top = doc.getElementById('top')!
  const bottomA = doc.getElementById('bottom-a') as HTMLButtonElement
  const bottomB = doc.getElementById('bottom-b') as HTMLButtonElement
  const topA = doc.getElementById('top-a') as HTMLButtonElement
  const topB = doc.getElementById('top-b') as HTMLButtonElement

  let bottomClosed = 0
  let topClosed = 0
  opener.focus()
  const bottomDialog = mountDialog(bottom, { onClose: () => { bottomClosed += 1 } })
  assert.equal(doc.activeElement, bottomA)

  bottomB.focus()
  const tab = keyEvent(page, 'Tab')
  bottomB.dispatchEvent(tab)
  assert.equal(doc.activeElement, bottomA)

  const shiftTab = keyEvent(page, 'Tab', { shiftKey: true })
  bottomA.dispatchEvent(shiftTab)
  assert.equal(doc.activeElement, bottomB)

  const topDialog = mountDialog(top, { onClose: () => { topClosed += 1 } })
  assert.equal(doc.activeElement, topB)

  const escapeTop = keyEvent(page, 'Escape')
  topB.dispatchEvent(escapeTop)
  assert.equal(topClosed, 1)
  assert.equal(bottomClosed, 0)
  assert.equal(escapeTop.defaultPrevented, true)

  const repeat = keyEvent(page, 'Escape', { repeat: true })
  topB.dispatchEvent(repeat)
  assert.equal(topClosed, 1)

  const escapeOnBottomWhileTop = keyEvent(page, 'Escape')
  bottomA.dispatchEvent(escapeOnBottomWhileTop)
  assert.equal(bottomClosed, 0)

  const ctrlEscape = keyEvent(page, 'Escape', { ctrlKey: true })
  topB.dispatchEvent(ctrlEscape)
  assert.equal(topClosed, 1)

  topDialog.destroy()
  topDialog.destroy()
  assert.equal(doc.activeElement, bottomB)

  const escapeBottom = keyEvent(page, 'Escape')
  bottomB.dispatchEvent(escapeBottom)
  assert.equal(bottomClosed, 1)

  bottomDialog.refocus()
  assert.equal(doc.activeElement, bottomA)

  bottomDialog.destroy()
  assert.equal(doc.activeElement, opener)

  const afterDestroy = keyEvent(page, 'Escape')
  bottomA.dispatchEvent(afterDestroy)
  assert.equal(bottomClosed, 1)
})

void test('mountDialog returnFocus=false 不归还焦点，keyboard=false 不响应 Escape/Tab', () => {
  const page = dom('<button id="opener">open</button><div id="dlg" tabindex="-1"><button id="x">x</button></div>')
  const doc = page.window.document
  const opener = doc.getElementById('opener') as HTMLButtonElement
  const dlg = doc.getElementById('dlg')!
  const x = doc.getElementById('x') as HTMLButtonElement
  opener.focus()
  let closed = 0
  const dialog = mountDialog(dlg, {
    keyboard: false,
    returnFocus: false,
    onClose: () => { closed += 1 },
  })
  assert.equal(doc.activeElement, x)
  x.dispatchEvent(keyEvent(page, 'Escape'))
  assert.equal(closed, 0)
  dialog.destroy()
  assert.equal(doc.activeElement, x)
})
