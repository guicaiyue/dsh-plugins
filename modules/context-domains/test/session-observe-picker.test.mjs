import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { observeFilter, observePicker, observeSelect } from './_observe-picker.mjs'

const sessions = [
  { sessionId: 'child', kind: 'subagent', parentSessionId: 'main', agentPreset: 'other', presetName: '审查员', cwd: '/work/a', updatedAt: 1767225600000 },
  { sessionId: 'main', kind: 'main', title: '计划', agentPreset: 'standard' },
  { sessionId: 'orphan', kind: 'subagent', parentSessionId: 'not-listed', agentPreset: '  ' },
  { sessionId: 'side', kind: 'side', parentSessionId: 'main' },
  { sessionId: 'fork', kind: 'main', parentSessionId: 'main', agentPreset: 'hc-other', presetName: '审查员' },
  { sessionId: 'rewind', kind: 'rewind', parentSessionId: 'main' },
]

async function mount() {
  const runtime = createRuntime({ fetch: async (url) => {
    const value = { sessions, total: sessions.length, limit: 300, warnings: [] }
    const body = url === '/api/harness/registry' ? { rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] }
      : { ok: true, value: url === '/context-domains/api/observe/sessions' ? value : {} }
    return { ok: true, status: 200, json: async () => body }
  } })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  const select = () => observeSelect(runtime)
  const picker = () => observePicker(runtime)
  const dropdown = (placeholder) => findAll(picker(), (node) => node.type === 'select' && textOf(node).startsWith(placeholder))[0]
  const ids = () => findAll(select(), (node) => node.type === 'option' && node.props.value).map((node) => node.props.value)
  const button = (label) => findAll(picker(), (node) => node.type === 'button' && textOf(node) === label)[0]
  const status = () => findAll(picker(), (node) => node.props?.role === 'status')[0]
  const click = async (label) => { button(label).props.onClick(fakeEvent()); await settle(runtime, 4) }
  const change = async (node, value) => { node.props.onChange(fakeEvent({ currentTarget: { value } })); await settle(runtime, 4) }
  return { runtime, picker, select, ids, dropdown, button, click, change, status }
}

test('预设、类型、目录筛选叠加；其它（无预设）不混入同 ID 的预设，缺失的父会话不可跳转', async () => {
  const { runtime, picker, select, ids, dropdown, button, click, change } = await mount()
  assert.deepEqual(findAll(select(), (node) => node.type === 'optgroup').map((node) => node.props.label), ['主会话', '子会话', '侧会话', '回溯会话'])
  assert.match(textOf(dropdown('全部预设')), /审查员（hc-other）/)
  assert.match(textOf(dropdown('全部预设')), /审查员（other）/)
  assert.match(textOf(dropdown('全部预设')), /其它（无预设）/)
  await change(dropdown('全部预设'), 'other')
  assert.deepEqual(ids(), ['orphan', 'side', 'rewind'])
  await click('子会话 1')
  await change(select(), 'orphan')
  assert.match(textOf(picker()), /父会话：not-listed（不在当前清单中）/)
  assert.equal(button('选中主会话'), undefined)
  await change(dropdown('全部预设'), 'preset:other')
  assert.deepEqual(ids(), ['child'])
  assert.equal(button('查看会话').props.disabled, true)
  await change(observeFilter(runtime), '/work/b')
  assert.equal(select().props.disabled, true)
  await change(observeFilter(runtime), '/WORK/A')
  assert.deepEqual(ids(), ['child'])
})

test('按 ID 跨预设双向选中直属父子，不将侧会话、回溯和分叉算作子会话，也不预读详情', async () => {
  const { runtime, picker, select, dropdown, click, change, status } = await mount()
  await change(dropdown('全部预设'), 'preset:standard')
  await change(select(), 'main')
  assert.match(textOf(picker()), /关联子会话（1）/)
  await change(dropdown('选择关联子会话'), 'child')
  assert.equal(select().props.value, 'child')
  assert.equal(runtime.document.activeElement, select())
  assert.match(textOf(status()), /已定位到子会话「child」，已切换类型筛选、已清除预设筛选/)
  assert.match(textOf(picker()), /父会话：计划/)
  await click('选中主会话')
  assert.equal(select().props.value, 'main')
  assert.equal(runtime.document.activeElement, select())
  assert.match(textOf(status()), /已定位到主会话「计划」，已切换类型筛选/)
  assert.equal(runtime.fetches.filter((call) => call.url.includes('/observe/session?')).length, 0)
})

test('下拉选项与选中信息展示最后修改时间，缺时间时不硬凑选项尾巴', async () => {
  const { select, change, picker } = await mount()
  const labels = new Map(findAll(select(), (node) => node.type === 'option' && node.props.value).map((node) => [node.props.value, textOf(node)]))
  assert.equal(labels.get('child'), `子会话 · child · a · 最后修改 ${new Date(1767225600000).toLocaleString()}`)
  assert.equal(labels.get('main'), '主会话 · 计划')
  await change(select(), 'child')
  assert.ok(textOf(picker()).includes(`最后修改：${new Date(1767225600000).toLocaleString()}`))
  await change(select(), 'main')
  assert.ok(textOf(picker()).includes('最后修改：未读取'))
})
