// Lifecycle hooks: dsh events become Horon gateway calls (UserPromptSubmit, PreToolUse,
// PostToolUse, Stop, SessionStart, Interrupt); guard denies and Stop continuations reach the
// model; failures are fail-open and announced once; compaction resets per-session state.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  API,
  callRoute,
  cleanupTempDirs,
  findPython,
  isolateHome,
  jsonBody,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()
const dataDir = await tempDir('dsh-horon-hooks-')
const logDir = await tempDir('dsh-horon-gateway-log-')
const gatewayLog = path.join(logDir, 'gateway.jsonl')
process.env.HORON_TEST_GATEWAY_LOG = gatewayLog

const plugin = await makePlugin({
  source,
  python,
  dataDir,
  hooks: true,
  project: false,
  skills: false,
  wait: true,
})

const preStep = plugin.handlers.get('agent/pre-step')?.[0]
const preExec = plugin.handlers.get('tools/pre-execute')?.[0]
const postExec = plugin.handlers.get('tools/post-execute')?.[0]
const turnStopping = plugin.handlers.get('agent/turn-stopping')?.[0]
const sessionEvent = plugin.handlers.get('session/event')?.[0]
const disposed = plugin.handlers.get('agent/disposed')?.[0]

after(async () => {
  delete process.env.HORON_TEST_GATEWAY_LOG
  await cleanupTempDirs()
})

function clearLog() {
  fs.rmSync(gatewayLog, { force: true })
}

function readLog() {
  if (!fs.existsSync(gatewayLog)) return []
  return fs
    .readFileSync(gatewayLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function textsOf(decision) {
  return (decision.messages ?? []).map((message) =>
    Array.isArray(message.content)
      ? message.content.map((block) => block?.text ?? '').join('\n')
      : String(message.content ?? ''),
  )
}

const userMessage = (text) => ({ source: { kind: 'user' }, content: text })
const enterNext = (messages) => async () => ({ kind: 'enter', messages })

test('the hooks are registered and tools/pre-execute forwards the dsh payload', async () => {
  assert.ok(preStep, 'agent/pre-step is registered')
  assert.ok(preExec, 'tools/pre-execute is registered')
  assert.ok(postExec, 'tools/post-execute is registered')
  assert.ok(turnStopping, 'agent/turn-stopping is registered')
  assert.ok(sessionEvent, 'session/event is registered')
  assert.ok(disposed, 'agent/disposed is registered')

  clearLog()
  const nextResult = { kind: 'ok' }
  const res = await preExec(
    { agent: { id: 'h1' }, name: 'bash', arguments: { command: 'ls' } },
    async () => nextResult,
  )
  assert.deepEqual(res, nextResult)
  const log = readLog()
  assert.equal(log.length, 1)
  assert.equal(log[0].event, 'PreToolUse')
  assert.deepEqual(log[0].argv, ['PreToolUse', '--adapter', 'dsh'])
  assert.deepEqual(log[0].stdin, {
    session_id: 'h1',
    tool_name: 'bash',
    tool_input: { command: 'ls' },
  })
})

test('tools/pre-execute turns a gateway deny into a sanitised deny decision', async () => {
  clearLog()
  const res = await preExec(
    { agent: { id: 'h1b' }, name: 'bash', arguments: { command: 'blocked' } },
    async () => ({ kind: 'ok' }),
  )
  assert.equal(res.kind, 'deny')
  assert.match(res.reason, /STUB_DENY/)
  assert.match(res.reason, /Horon 运行时拦截：直接遵守并停止该操作/)
  assert.doesNotMatch(res.reason, /compile|frontend\/cli|read_hook/)
  const log = readLog()
  assert.equal(log.at(-1).event, 'PreToolUse')
  assert.equal(log.at(-1).stdin.tool_input.command, 'blocked')
})

test('a failed guard fails open and the pre-step announces it once', async () => {
  clearLog()
  const h2 = { id: 'h2', session: { header: { cwd: process.cwd() } } }
  const allowed = await preExec(
    { agent: h2, name: 'bash', arguments: { command: 'explode' } },
    async () => ({ kind: 'ok' }),
  )
  assert.deepEqual(allowed, { kind: 'ok' }, 'a dead gateway never blocks a tool')
  assert.equal(readLog().at(-1).event, 'PreToolUse')

  const status = jsonBody(await callRoute(plugin, { method: 'GET', url: `${API}/status` }))
  assert.equal(status.hooks.failed, 1, 'the failed gateway call is counted')
  assert.equal(status.hooks.degraded, true)

  clearLog()
  const first = await preStep(
    { agent: h2, messages: [userMessage('hi')] },
    enterNext([userMessage('hi')]),
  )
  const firstTexts = textsOf(first)
  assert.ok(
    firstTexts.some((text) => text.includes('运行时提醒与拦截暂时不可用')),
    'the model is told the guard chain is down',
  )
  const downgradeBanners = firstTexts.filter((text) => text.includes('运行时提醒与拦截暂时不可用'))
  assert.equal(downgradeBanners.length, 1)

  const second = await preStep(
    { agent: h2, messages: [userMessage('again')] },
    enterNext([userMessage('again')]),
  )
  const secondTexts = textsOf(second)
  assert.ok(
    !secondTexts.some((text) => text.includes('运行时提醒与拦截暂时不可用')),
    'the degradation notice is not repeated on the next step',
  )
  assert.ok(secondTexts.some((text) => text.includes('USERCTX:again')))
})

test('a typed message becomes UserPromptSubmit and the opening reminder appears once', async () => {
  clearLog()
  const h3 = { id: 'h3', session: { header: { cwd: process.cwd() } } }
  const first = await preStep(
    { agent: h3, messages: [userMessage('hello')] },
    enterNext([userMessage('hello')]),
  )
  const log = readLog()
  assert.equal(log.length, 1)
  assert.equal(log[0].event, 'UserPromptSubmit')
  assert.deepEqual(log[0].stdin, { session_id: 'h3', prompt: 'hello' })

  const texts = textsOf(first)
  assert.equal(texts[0], 'hello', 'the decision keeps the original messages first')
  assert.ok(texts.some((text) => text.includes('USERCTX:hello')))
  const reminder = texts.find((text) => text.includes('需要跨会话背景'))
  assert.ok(reminder, 'the opening reminder is injected')
  assert.match(reminder, /\["login"\]/)
  assert.match(reminder, /horon-project/)

  const banner = first.messages.find((message) => message.source?.kind === 'horon')
  assert.ok(banner, 'the gateway context enters as a horon banner message')
  assert.equal(banner.role, 'user')
  assert.equal(banner.source.form, 'notice')
  assert.ok(Array.isArray(banner.content))
  assert.equal(banner.content[0].type, 'text')
  assert.equal(typeof banner.id, 'string')

  const second = await preStep(
    { agent: h3, messages: [userMessage('second')] },
    enterNext([userMessage('second')]),
  )
  const secondTexts = textsOf(second)
  assert.ok(secondTexts.some((text) => text.includes('USERCTX:second')))
  assert.ok(
    !secondTexts.some((text) => text.includes('需要跨会话背景')),
    'the opening reminder is only injected once per session',
  )
})

test('child agents do not get the opening reminder but still reach the gateway', async () => {
  clearLog()
  const child = { id: 'h4', session: { header: { cwd: process.cwd(), parentSession: 'parent-1' } } }
  const result = await preStep(
    { agent: child, messages: [userMessage('child prompt')] },
    enterNext([userMessage('child prompt')]),
  )
  const log = readLog()
  assert.equal(log[0].event, 'UserPromptSubmit')
  assert.equal(log[0].stdin.prompt, 'child prompt')
  const texts = textsOf(result)
  assert.ok(texts.some((text) => text.includes('USERCTX:child prompt')))
  assert.ok(!texts.some((text) => text.includes('需要跨会话背景')))
})

test('compaction resets the gateway and re-injects the opening reminder', async () => {
  clearLog()
  const h5 = { id: 'h5', session: { header: { cwd: process.cwd() } } }
  await preStep({ agent: h5, messages: [userMessage('one')] }, enterNext([userMessage('one')]))
  sessionEvent({ id: 'h5' }, { type: 'compaction/end', data: {} })
  clearLog()
  const result = await preStep(
    { agent: h5, messages: [userMessage('two')] },
    enterNext([userMessage('two')]),
  )
  const log = readLog()
  assert.equal(log.at(-1).event, 'UserPromptSubmit')
  assert.deepEqual(log.at(-1).stdin, { session_id: 'h5', prompt: 'two', reset: true })
  const texts = textsOf(result)
  assert.ok(texts.some((text) => text.includes('USERCTX:two reset')))
  assert.ok(
    texts.some((text) => text.includes('需要跨会话背景')),
    'the reminder returns after a compaction',
  )
})

test('a compacted session with no typed message sends SessionStart', async () => {
  clearLog()
  const h6 = { id: 'h6', session: { header: { cwd: process.cwd() } } }
  sessionEvent({ id: 'h6' }, { type: 'compaction/end', data: {} })
  const other = { source: { kind: 'assistant' }, content: [{ type: 'text', text: 'continue' }] }
  const result = await preStep({ agent: h6, messages: [other] }, enterNext([other]))
  const log = readLog()
  assert.equal(log.at(-1).event, 'SessionStart')
  assert.deepEqual(log.at(-1).stdin, { session_id: 'h6', source: 'compact' })
  const texts = textsOf(result)
  assert.ok(texts.some((text) => text.includes('SESSIONSTART:compact')))
  assert.ok(texts.some((text) => text.includes('需要跨会话背景')))
})

test('tools/post-execute adds gateway context after the result', async () => {
  clearLog()
  const h7 = { id: 'h7' }
  const downstream = { kind: 'ok', content: [{ type: 'text', text: 'sensor-me output' }] }
  const res = await postExec(
    { agent: h7, name: 'bash', arguments: { command: 'ls' } },
    { content: [] },
    async () => downstream,
  )
  assert.equal(res.kind, 'ok')
  assert.equal(res.additionalContexts.length, 1)
  const banner = res.additionalContexts[0]
  assert.equal(banner.source.kind, 'horon')
  assert.equal(banner.source.summary, 'Horon Harness · bash')
  assert.match(banner.content[0].text, /POSTCTX/)
  assert.doesNotMatch(banner.content[0].text, /compile|frontend\/cli|read_hook/)
  const log = readLog()
  assert.equal(log.at(-1).event, 'PostToolUse')
  assert.deepEqual(log.at(-1).stdin, {
    session_id: 'h7',
    tool_name: 'bash',
    tool_output: 'sensor-me output',
    tool_input: { command: 'ls' },
  })

  const block = { kind: 'block', feedback: [{ type: 'text', text: 'sensor-me blocked' }] }
  const blocked = await postExec(
    { agent: h7, name: 'edit', arguments: { path: 'x' } },
    { content: [] },
    async () => block,
  )
  assert.equal(blocked.kind, 'block', 'a downstream block is preserved')
  assert.equal(blocked.additionalContexts.length, 1)
  assert.equal(readLog().at(-1).stdin.tool_output, 'sensor-me blocked')

  const plain = { kind: 'ok', content: [{ type: 'text', text: 'plain output' }] }
  const untouched = await postExec(
    { agent: h7, name: 'bash', arguments: {} },
    { content: [] },
    async () => plain,
  )
  assert.equal(untouched, plain, 'no gateway context returns the downstream decision as-is')
})

test('a Stop block steers the agent and sets stop_hook_active next time', async () => {
  clearLog()
  const steers = []
  const h8 = { id: 'h8', steer: (message) => steers.push(message) }
  sessionEvent(
    { id: 'h8' },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'continue-me' }] } } },
  )
  await turnStopping({ agent: h8 })
  assert.equal(steers.length, 1)
  assert.equal(steers[0].role, 'user')
  assert.equal(steers[0].source.kind, 'horon')
  const steerText = steers[0].content[0].text
  assert.match(steerText, /STOP_REASON/)
  assert.match(steerText, /Horon 运行时提醒：直接遵守/)
  assert.doesNotMatch(steerText, /compile|frontend\/cli|read_hook/)
  const firstLog = readLog().at(-1)
  assert.equal(firstLog.event, 'Stop')
  assert.deepEqual(firstLog.stdin, {
    session_id: 'h8',
    last_assistant_message: 'continue-me',
    stop_hook_active: false,
  })

  clearLog()
  await turnStopping({ agent: h8 })
  assert.equal(steers.length, 1, 'the Stop after a steer does not block again')
  const secondLog = readLog().at(-1)
  assert.equal(secondLog.event, 'Stop')
  assert.deepEqual(secondLog.stdin, {
    session_id: 'h8',
    last_assistant_message: '',
    stop_hook_active: true,
  })
})

test('aborting a turn sends Interrupt instead of Stop', async () => {
  clearLog()
  const steers = []
  await turnStopping({ agent: { id: 'h9', steer: (message) => steers.push(message) }, signal: { aborted: true } })
  assert.equal(steers.length, 0)
  const log = readLog()
  assert.equal(log.at(-1).event, 'Interrupt')
  assert.deepEqual(log.at(-1).stdin, { session_id: 'h9' })
})

test('agent/disposed clears per-session state so the reminder returns', async () => {
  clearLog()
  const h10 = { id: 'h10', session: { header: { cwd: process.cwd() } } }
  const first = await preStep({ agent: h10, messages: [userMessage('a')] }, enterNext([userMessage('a')]))
  assert.ok(textsOf(first).some((text) => text.includes('需要跨会话背景')))
  disposed({ agent: h10 })
  const second = await preStep({ agent: h10, messages: [userMessage('b')] }, enterNext([userMessage('b')]))
  assert.ok(
    textsOf(second).some((text) => text.includes('需要跨会话背景')),
    'disposed clears the opened set',
  )
})

test('HORON_HOOKS=off flips the reported hook state', async () => {
  const { hooksEnabled } = await import('../src/host/harness.ts')
  assert.equal(hooksEnabled({ hooks: true }), true)
  process.env.HORON_HOOKS = 'off'
  try {
    assert.equal(hooksEnabled({ hooks: true }), false)
    const status = jsonBody(await callRoute(plugin, { method: 'GET', url: `${API}/status` }))
    assert.equal(status.hooks.enabled, false)
  } finally {
    delete process.env.HORON_HOOKS
  }
  const restored = jsonBody(await callRoute(plugin, { method: 'GET', url: `${API}/status` }))
  assert.equal(restored.hooks.enabled, true)
})

test('hooks:false keeps the tool and policy but registers no lifecycle hooks', async () => {
  const dataDir2 = await tempDir('dsh-horon-hooks-off-')
  const off = await makePlugin({
    source,
    python,
    dataDir: dataDir2,
    hooks: false,
    project: false,
    skills: false,
    wait: true,
  })
  for (const event of [
    'agent/pre-step',
    'tools/pre-execute',
    'tools/post-execute',
    'agent/turn-stopping',
    'agent/created',
    'session/event',
    'agent/disposed',
  ]) {
    assert.ok(!(off.handlers.get(event) ?? []).length, `${event} is not registered`)
  }
  assert.ok(off.tools.get('horon'), 'the tool stays')
  assert.equal(off.sections.length, 1, 'the memory policy section stays')
  const status = jsonBody(await callRoute(off, { method: 'GET', url: `${API}/status` }))
  assert.equal(status.hooks.enabled, false)
})
