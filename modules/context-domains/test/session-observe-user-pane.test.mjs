// 「会话观测」第 6 个分区「用户消息」的浏览器单测：跑真实构建产物 client.SessionObservePage.js（经 _client-harness）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { chooseObservedSession } from './_observe-picker.mjs'
import { formatDate } from '../src/client/observe/api.ts'

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })

const SUMMARY = {
  sessionId: 'session-user-0001', kind: 'main', running: false, title: '用户消息会话', cwd: '/repo/archify', updatedAt: 10,
}

function detailFor(overrides = {}) {
  const section = { complete: true, reasons: [], items: [] }
  return {
    session: { sessionId: SUMMARY.sessionId, kind: 'main', running: false, isSeeded: false, lastEventTime: 5000 },
    inheritedEventCount: 0, eventCount: 4, readSource: 'sessionQuery.readSession', readWarnings: [],
    observedAt: '2027-01-01T00:00:00.000Z',
    systemPrompt: { ...section, activeCount: 0, activeBytes: 0 },
    injections: { complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 0, notice: 0, unclassified: 0 }, messages: [] },
    userMessages: {
      complete: true, reasons: [], unrecognizedCount: 0,
      items: [
        { index: 1, time: 1000, turn: 1, sourceKind: 'unlabeled', label: '任务输入', text: 'ARCHIFY-PROMPT-给这张图建模：支付服务', bytes: 41 },
        { index: 2, time: 2000, sourceKind: 'user', label: '用户输入', text: 'HUMAN-QUESTION-这张图的边界在哪', bytes: 39 },
      ],
    },
    tools: { ...section, headerCount: 0 },
    mcp: { complete: true, reasons: [], items: [], resourceServers: [], hostAvailable: true },
    skills: { ...section, incomplete: false, unlistedInvocations: [] },
    ...overrides,
  }
}

async function mount(detail = detailFor()) {
  const runtime = createRuntime({
    fetch: async (url) => {
      const u = String(url)
      if (u === '/api/harness/registry') return ok({ rows: [{ moduleId: null, active: true }], activeModules: ['context-domains'] })
      if (u.startsWith('/api/left-panel')) return ok({ leftPanel: { state: null } })
      if (u === '/context-domains/api/observe/sessions') {
        return ok({ sessions: [SUMMARY], total: 1, limit: 300, truncated: false, source: 'sessionController.list', degraded: false, warnings: [], observedAt: '2027-01-01T00:00:00.000Z' })
      }
      if (u.startsWith('/context-domains/api/observe/session?')) return ok(detail)
      throw new Error(`unexpected fetch ${u}`)
    },
  })
  installEntry(runtime)
  await settle(runtime)
  runtime.mountPage('client.SessionObservePage.js', 'SessionObservePage')
  await settle(runtime, 8)
  await chooseObservedSession(runtime, SUMMARY.sessionId)
  return runtime
}

const tree = (runtime) => runtime.mini.tree
const userPane = (runtime) => findAll(tree(runtime), (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-user')[0]

function navButtons(runtime) {
  const nav = findAll(tree(runtime), (n) => n.type === 'nav' && n.props?.['aria-label'] === '观测分区')[0]
  assert.ok(nav, '缺少分区导航')
  return findAll(nav, (n) => n.type === 'button')
}

test('第 6 个常驻分区「用户消息」排在注入之后，点击切显隐并显示消息正文、计数徽标与单条复制', async () => {
  const runtime = await mount()
  const navs = navButtons(runtime)
  assert.deepEqual(navs.map((n) => n.props['aria-controls']), [
    'cdx-so-pane-system', 'cdx-so-pane-injections', 'cdx-so-pane-user',
    'cdx-so-pane-tools', 'cdx-so-pane-mcp', 'cdx-so-pane-skills',
  ], '六个分区导航，用户消息在自动注入之后、工具之前')
  assert.ok(textOf(navs[2]).includes('用户消息'))
  assert.ok(textOf(navs[2]).includes('2'), `计数徽标为 2（实得 ${textOf(navs[2])}）`)

  assert.equal(userPane(runtime).props.hidden, true, '常驻但非当前分区时 hidden')

  navs[2].props.onClick(fakeEvent())
  await settle(runtime, 4)
  assert.equal(userPane(runtime).props.hidden, false, '点击后用户消息分区可见')
  assert.equal(findAll(tree(runtime), (n) => n.type === 'section' && n.props?.id === 'cdx-so-pane-system')[0].props.hidden, true, '只切显隐，其它分区隐藏')

  const body = textOf(userPane(runtime))
  assert.match(body, /投递给模型的用户消息与任务提示词（不含自动注入的系统提醒）/)
  assert.match(body, /共 2 条 · 用户输入 1 条 · 任务输入 1 条/)
  assert.ok(body.includes('ARCHIFY-PROMPT-给这张图建模：支付服务'), '任务 prompt 正文可见')
  assert.ok(body.includes('HUMAN-QUESTION-这张图的边界在哪'), '用户输入正文可见')
  assert.ok(body.includes(formatDate(1000)) && body.includes(formatDate(2000)), '每条显示时间')
  assert.match(body, /第 1 轮/)
  assert.match(body, /任务输入/)
  assert.match(body, /用户输入/)

  const copyAll = findAll(userPane(runtime), (n) => n.type === 'button' && textOf(n) === '复制全部')
  assert.equal(copyAll.length, 1, '提供复制全部')
  assert.equal(findAll(userPane(runtime), (n) => n.type === 'button' && textOf(n) === '复制这条').length, 2, '每条消息一个单条复制')
  assert.equal(findAll(userPane(runtime), (n) => n.props?.className === 'ds-collapsible__trigger').length, 0, '用户消息分区无折叠框')
  assert.equal(findAll(userPane(runtime), (n) => n.props?.['data-tip'] !== undefined).length, 0, '不使用 data-tip')
  assert.equal(findAll(userPane(runtime), (n) => n.props?.className === 'cdx-so-rail').length, 1, '保留右侧进度轨')
})

test('未读全原因、正文截断与空态如实显示（空态不出复制按钮）', async () => {
  const broken = detailFor({
    userMessages: {
      complete: false, unrecognizedCount: 1,
      reasons: ['1 条用户消息的 content 既不是数组也不是字符串，已跳过正文折叠。'],
      items: [{ index: 1, sourceKind: 'unlabeled', label: '任务输入', text: '很长的正文', bytes: 300000, truncated: true }],
    },
  })
  const runtime = await mount(broken)
  navButtons(runtime)[2].props.onClick(fakeEvent())
  await settle(runtime, 4)
  const body = textOf(userPane(runtime))
  assert.match(body, /用户消息未读全/)
  assert.match(body, /content 既不是数组也不是字符串/)
  assert.match(body, /正文超过 256 KiB/)
  assert.match(body, /时间未记录/)

  const empty = detailFor({ userMessages: { complete: true, reasons: [], unrecognizedCount: 0, items: [] } })
  const emptyRuntime = await mount(empty)
  const navs = navButtons(emptyRuntime)
  assert.ok(textOf(navs[2]).includes('0'), '空分区计数为 0')
  navs[2].props.onClick(fakeEvent())
  await settle(emptyRuntime, 4)
  const emptyBody = textOf(userPane(emptyRuntime))
  assert.match(emptyBody, /此会话还没有用户消息/)
  assert.equal(findAll(userPane(emptyRuntime), (n) => n.type === 'button' && textOf(n) === '复制全部').length, 0, '空态不显示复制全部')
})
