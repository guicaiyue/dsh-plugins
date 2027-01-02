import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { React, act, createRoot, win } from './design-page-harness.mjs'

const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})
const { installNotifications } = await import('../src/client/notifications/install.tsx')
hooks.deregister()

test('会话工具栏和全局提醒共用未读状态，支持从铃铛进入通知中心', async t => {
  const entries = new Map()
  let dispose, panel
  globalThis.localStorage = win.localStorage
  const bridge = Symbol.for('dsh-harness.notifications')
  installNotifications({
    effect: fn => { dispose = fn() },
    layout: { selectPanel: key => { panel = key } },
    slots: {
      inject: (_, fn) => fn(),
      register(options, render) {
        entries.set(options.name, { ...options, render })
        return () => entries.delete(options.name)
      },
    },
  })
  const header = entries.get('conversation.session.header.utilities')
  const overlay = entries.get('shell.overlay')
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  t.after(async () => {
    await act(async () => root.unmount())
    box.remove()
    dispose()
    delete globalThis.localStorage
    assert.equal(entries.size, 0)
    assert.equal(globalThis[bridge], undefined)
  })
  assert.equal(header.order, -19)
  await act(async () => root.render(React.createElement('div', null, header.render(), overlay.render())))
  const dialog = box.querySelector('dialog')
  const bell = box.querySelector('[aria-haspopup="dialog"]')
  assert.equal(dialog.getAttribute('popover'), 'auto')
  assert.equal(bell.getAttribute('popovertarget'), dialog.id)
  const click = async selector => act(async () => box.querySelector(selector).click())
  await act(async () => { globalThis[bridge].sendTest(); globalThis[bridge].sendTest() })
  assert.equal(box.querySelector('.hn-counter').textContent, '2')
  assert.equal(bell.getAttribute('aria-expanded'), 'false')
  await click('[aria-haspopup="dialog"]')
  // jsdom 没有浏览器顶层，模拟原生 popover 的 toggle 事件。
  await act(async () => dialog.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })))
  assert.equal(bell.getAttribute('aria-expanded'), 'true')
  assert.equal(dialog.open, false)
  await click('.hn-message')
  assert.equal(box.querySelector('.hn-counter').textContent, '1')
  assert.equal(box.querySelectorAll('.hn-toast').length, 1)
  await click('dialog header button')
  assert.equal(box.querySelector('.hn-counter'), null)
  assert.equal(box.querySelector('.hn-toast'), null)
  await click('dialog footer button')
  assert.equal(panel, 'cockpit')
  assert.equal(win.localStorage.getItem('dsh-cockpit:active'), 'notification-center')
  const inbox = globalThis[bridge]
  const diagram = { projectId: 'p', diagramId: 'domain', project: '项目', title: '领域图', at: 100 }
  await act(async () => { inbox.receiveDiagrams([]); inbox.receiveDiagrams([diagram]) })
  assert.match(box.querySelector('.hn-toast').textContent, /项目 · 领域图 已生成/)
  await click('.hn-body')
  assert.equal(inbox.getSnapshot().rows[0].read, true)
  assert.equal(win.localStorage.getItem('dsh-cockpit:active'), 'notification-center')
  await click('.hn-messages .ds-btn')
  assert.equal(win.localStorage.getItem('dsh-cockpit:active'), 'archify-projects')
  const target = Symbol.for('dsh-harness.archify.target')
  assert.deepEqual(globalThis[target], { projectId: 'p', diagramId: 'domain' })
  await act(async () => inbox.receiveDiagrams([{ ...diagram, at: 200 }]))
  await click('.hn-toast .ds-btn')
  assert.equal(inbox.getSnapshot().rows[0].read, true)
  assert.equal(box.querySelector('.hn-toast'), null)
  delete globalThis[target]
})
