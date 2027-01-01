// 「会话观测」宿主纯折叠、读取降级与两条只读路由单测（node --test，不起 DSH、不读写真实 ~/.dsh）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { foldSessionEvents } from '../src/host/observe/fold.ts'
import { foldInjections, foldSystemPrompt } from '../src/host/observe/fold-prompts.ts'
import { foldSkills, foldTools, resolveMcpToolServer } from '../src/host/observe/fold-capabilities.ts'
import { OBSERVE_TEXT_MAX_BYTES } from '../src/shared/observe/types.ts'
import { createObserveHandlers } from '../src/host/http/observe.ts'

import { baseInput, header, sys, userMsg } from './_observe-fixtures.mjs'

test('系统提示词：reset 清空、同名覆盖、retired 与空文本状态、按 order 排序', () => {
  const value = foldSystemPrompt([
    sys([
      { name: 'tool:read', order: 200, state: 'active', contentIndex: 0 },
      { name: 'horon:memory-policy', order: 100, state: 'active', contentIndex: 1 },
      { name: 'tool:gone', order: 150, state: 'active', contentIndex: 2 },
    ], ['read v1', 'horon v1', 'gone v1']),
    sys([{ name: 'horon:memory-policy', order: 100, state: 'active', contentIndex: 0 }], ['horon v2'], {}, 1100),
    sys([
      { name: 'tool:gone', order: 150, state: 'retired', contentIndex: 0 },
      { name: 'mcp:desk', order: 50, state: 'active', contentIndex: 1 },
    ], ['old gone', ''], { reset: true }, 1200),
    sys([{ name: 'mcp:desk', order: 50, state: 'active', contentIndex: 0 }], ['mcp desk text'], {}, 1300),
  ])
  assert.equal(value.complete, true)
  // 第三条消息 reset:true 清空了此前的 tool:read 与 horon，只剩后写的两段（mcp:desk 被下一条覆盖）。
  assert.deepEqual(value.items.map((item) => [item.name, item.state, item.text]), [
    ['mcp:desk', 'active', 'mcp desk text'],
    ['tool:gone', 'retired', 'old gone'],
  ])
  const clean = foldSystemPrompt([
    sys([
      { name: 'a', order: 2, state: 'active', contentIndex: 0 },
      { name: 'b', order: 1, state: 'active', contentIndex: 1 },
    ], ['A1', 'B1']),
    sys([{ name: 'b', order: 1, state: 'active', contentIndex: 0 }], ['B2'], {}, 1001),
  ])
  assert.deepEqual(clean.items.map((i) => [i.name, i.text, i.order]), [['b', 'B2', 1], ['a', 'A1', 2]])
  assert.equal(clean.activeCount, 2)
  assert.equal(clean.activeBytes, Buffer.byteLength('B2A1'))

  const emptyAndRetired = foldSystemPrompt([
    sys([
      { name: 'p:empty', order: 1, state: 'active', contentIndex: 0 },
      { name: 'p:retired', order: 2, state: 'retired' },
    ], ['']),
  ])
  assert.deepEqual(emptyAndRetired.items.map((i) => [i.name, i.state, i.bytes]), [
    ['p:empty', 'empty', 0],
    ['p:retired', 'retired', 0],
  ])
})

test('没有 sections 的旧格式 system/message 直接忽略、清掉已提交段并标 complete=false', () => {
  const value = foldSystemPrompt([
    sys([{ name: 'tool:read', order: 1, state: 'active', contentIndex: 0 }], ['先提交的分段']),
    {
      type: 'system/message',
      time: 2,
      data: { message: { role: 'system', content: [{ type: 'text', text: '整段旧提示词' }], source: { kind: 'system-prompt' } } },
    },
  ])
  assert.equal(value.complete, false)
  assert.deepEqual(value.items, [])
  assert.equal(value.activeCount, 0)
  assert.equal(value.activeBytes, 0)
  assert.match(value.reasons[0], /缺少 sections 分段，旧格式不再支持，已忽略/)
})

test('自动注入 v3 扁平列表：非 user 全部保留不截 20 条，按时间升序同刻保持事件顺序，带 sections 段名与来源', () => {
  const events = [
    userMsg({ kind: 'user' }, ['真人输入'], 1),
    userMsg({ kind: 'time-context', sections: [{ name: 'time-context', text: 'T1' }] }, ['wrapped T1'], 3),
    userMsg({ kind: 'time-context', sections: [{ name: 'time-context', text: 'T2' }] }, ['wrapped T2'], 2),
    userMsg({ kind: 'time-context', sections: [{ name: 'time-context', text: 'T3' }] }, ['wrapped T3'], 2),
    userMsg({ kind: 'runtime-context', sections: [{ name: 'cwd', text: 'dir 1' }, { name: 'sandbox', text: 'sandbox 1' }] }, ['combined'], 4),
    { ...userMsg({ kind: 'goal', plugin: '@x/goal-plugin' }, ['goal-no-time']), time: undefined },
    ...Array.from({ length: 25 }, (_, i) => userMsg({ kind: 'goal' }, [`goal-${i}`], 100 + i)),
  ]
  events.push({ type: 'user/message', time: 999, data: { message: { role: 'user', content: [{ type: 'text', text: 'nested' }], source: { kind: 'custom-kind' } } } })
  const value = foldInjections(events)
  assert.equal(value.complete, true)
  assert.ok(!value.messages.some((m) => m.kind === 'user'), '真人 user 消息不算注入')
  // 同一 kind 25 条全部保留（不再截断成 20 条版本）
  assert.equal(value.messages.filter((m) => m.kind === 'goal' && m.time !== undefined).length, 25, '25 条带时间 goal 全保留')
  // 顺序：无时间 goal 排最前 → time=2 的 T2、T3（同刻保持原事件顺序）→ time=3 的 T1 → time=4 两段 → 100..124 → 999 nested
  assert.equal(value.messages[0].text, 'goal-no-time')
  assert.equal(value.messages[0].time, undefined)
  assert.deepEqual(value.messages.slice(1, 5).map((m) => [m.time, m.text]), [[2, 'T2'], [2, 'T3'], [3, 'T1'], [4, 'dir 1']])
  assert.equal(value.messages[5].text, 'sandbox 1')
  assert.equal(value.messages[5].sectionName, 'sandbox')
  assert.equal(value.messages.at(-1).text, 'nested')
  assert.equal(value.messages.at(-1).sourcePlugin, '未识别来源')
  const goalItem = value.messages.find((m) => m.kind === 'goal' && m.text === 'goal-0')
  assert.equal(goalItem.category, 'unclassified')
  assert.equal(goalItem.label, 'goal')
  assert.equal(value.groupMessageCounts.context, 4, 'context 4 条消息（time-context 3 + runtime-context 1）')
  assert.equal(value.groupMessageCounts.unclassified, 27, 'goal 26 + custom-kind 1')
})

test('工具列表取最后一条请求头；MCP 反查与按名称推定两种模式分明', () => {
  const events = [
    header('initial', [{ name: 'bash', description: 'old', parameters: {} }], 10),
    header('change', [
      { name: 'bash', description: '执行命令\n第二行', parameters: { type: 'object' } },
      { name: 'mcp__server_v2__ping', description: 'ping', parameters: {} },
      { name: 'mcp__open-design__list_files', description: 'od', parameters: {} },
    ], 20),
  ]
  const tools = foldTools(events, { available: true, servers: [{ name: 'server.v2', status: 'connected', toolCount: 3 }] })
  assert.equal(tools.headerCount, 2)
  assert.equal(tools.lastHeaderIndex, 2)
  assert.equal(tools.reason, 'change')
  assert.equal(tools.time, 20)
  assert.deepEqual(tools.items.map((t) => t.name), ['bash', 'mcp__server_v2__ping', 'mcp__open-design__list_files'])
  // 带点号的服务器名 sanitize 成下划线后能精确反查；未在 mcpManager 里配置的回退第一个 __ 推定。
  assert.equal(tools.items[1].mcpServer, 'server.v2')
  assert.equal(tools.items[1].mcpServerInferred, false)
  assert.equal(tools.items[2].mcpServer, 'open-design')
  assert.equal(tools.items[2].mcpServerInferred, true)
  assert.deepEqual(resolveMcpToolServer('mcp__foo__bar__baz', []), { server: 'foo', inferred: true })

  const folded = foldSessionEvents([
    ...events,
    sys([
      { name: 'mcp:server.v2', order: 1, state: 'active', contentIndex: 0 },
      { name: 'mcp-resource-servers', order: 2, state: 'active', contentIndex: 1 },
    ], ['Server v2 prompt body', 'Use ... server argument: ["gitnexus","open-design","rea"].']),
  ], baseInput({
    mcpHost: { available: true, servers: [
      { name: 'server.v2', status: 'connected', toolCount: 7 },
      { name: 'gitnexus', status: 'connecting' },
    ] },
  }))
  assert.equal(folded.tools.items[0].description, '执行命令\n第二行')
  const v2 = folded.mcp.items.find((s) => s.server === 'server.v2')
  assert.equal(v2.toolCount, 1)
  assert.deepEqual(v2.tools, ['mcp__server_v2__ping'])
  assert.equal(v2.promptSection.text, 'Server v2 prompt body')
  assert.deepEqual(v2.host, { status: 'connected', toolCount: 7 })
  assert.equal(v2.inResourceServers, false)
  const od = folded.mcp.items.find((s) => s.server === 'open-design')
  assert.equal(od.inResourceServers, true)
  assert.deepEqual(folded.mcp.resourceServers, ['gitnexus', 'open-design', 'rea'])
  const gitnexus = folded.mcp.items.find((s) => s.server === 'gitnexus')
  assert.deepEqual(gitnexus.host, { status: 'connecting' })

  // mcpManager 不可读：按名称推定，MCP 分区 complete=false 且给原因。
  const degraded = foldSessionEvents(events, baseInput())
  assert.equal(degraded.mcp.complete, false)
  assert.equal(degraded.mcp.hostAvailable, false)
  assert.ok(degraded.mcp.reasons.length > 0)
  assert.equal(degraded.mcp.items[0].serverInferred, true)
})

test('Skill 目录：后一条替换前一条、incomplete、显式调用次数与未列出调用', () => {
  const first = foldSkills([
    userMsg({ kind: 'skill-catalog', form: 'catalog', entries: [{ name: 'alpha', description: 'A' }] }, ['old'], 10),
    userMsg({ kind: 'skill-catalog', form: 'catalog', incomplete: true, entries: [
      { name: 'beta', description: 'B desc' },
      { name: 'alpha', description: 'A2' },
    ] }, ['new'], 20),
    userMsg({ kind: 'skill-invocation', name: 'alpha', form: 'instructions' }, ['alpha body 1'], 21),
    userMsg({ kind: 'skill-invocation', name: 'alpha', form: 'instructions' }, ['alpha body 2'], 22),
    userMsg({ kind: 'skill-invocation', name: 'ghost', form: 'instructions' }, ['ghost body'], 23),
  ])
  assert.deepEqual(first.items, [
    { name: 'beta', description: 'B desc', invokedCount: 0 },
    { name: 'alpha', description: 'A2', invokedCount: 2 },
  ])
  assert.equal(first.incomplete, true)
  assert.equal(first.publishedAt, 20)
  assert.deepEqual(first.unlistedInvocations, [{ name: 'ghost', count: 1 }])

  const missingEntries = foldSkills([
    userMsg({ kind: 'skill-catalog' }, ['<available_skills><skill name="x"/></available_skills>'], 5),
  ])
  assert.equal(missingEntries.complete, false, '不解析正文 XML，缺 entries 标未读全')
  assert.deepEqual(missingEntries.items, [])
})

test('系统提示词来源只给匹配到规则的段落标具体来源，认不出前缀标「来源未确认」', () => {
  const value = foldSystemPrompt([
    sys([
      { name: 'dsh-purge', order: -100000, state: 'active', contentIndex: 0 },
      { name: 'horon:memory-policy', order: 1, state: 'active', contentIndex: 1 },
      { name: 'mcp:open-design', order: 2, state: 'active', contentIndex: 2 },
      { name: 'tool:bash', order: 3, state: 'active', contentIndex: 3 },
      { name: 'team:policy', order: 4, state: 'active', contentIndex: 4 },
      { name: 'weird-unknown', order: 5, state: 'active', contentIndex: 5 },
    ], ['purge', 'horon', 'mcp', 'bash', 'team', 'other']),
  ])
  const sources = Object.fromEntries(value.items.map((item) => [item.name, item.source]))
  assert.equal(sources['dsh-purge'], '来源未确认')
  assert.equal(sources['weird-unknown'], '来源未确认')
  assert.equal(sources['horon:memory-policy'], 'dsh-harness/memory')
  assert.equal(sources['mcp:open-design'], 'MCP 服务器')
  assert.equal(sources['tool:bash'], '@deepseek-ai/dsh-tools')
  assert.equal(sources['team:policy'], '宿主 Agent Teams')
})

test('Y5 系统段 contentIndex 越界或块非文本标 incomplete 而非空文本；真空白文本仍标 empty', () => {
  const value = foldSystemPrompt([
    sys([
      { name: 'oob', order: 1, state: 'active', contentIndex: 9 },
      { name: 'not-text', order: 2, state: 'active', contentIndex: 1 },
      { name: 'truly-empty', order: 3, state: 'active', contentIndex: 2 },
      { name: 'gone', order: 4, state: 'retired' },
    ], ['ok'], {}),
    sys([{ name: 'img', order: 5, state: 'active', contentIndex: 0 }], ['图片块替代文本'].map(() => '占位')) ,
  ])
  // 单独构造 image 块无 text 的情况
  const mixed = foldSystemPrompt([{
    type: 'system/message', time: 1,
    data: { message: { role: 'system', content: [{ type: 'image', data: 'x' }, { type: 'text', text: '' }], source: { kind: 'system-prompt', sections: [
      { name: 'oob', order: 1, state: 'active', contentIndex: 9 },
      { name: 'not-text', order: 2, state: 'active', contentIndex: 0 },
      { name: 'truly-empty', order: 3, state: 'active', contentIndex: 1 },
    ] } } },
  }])
  assert.equal(mixed.complete, false)
  assert.ok(mixed.reasons.some((r) => r.includes('contentIndex')))
  const byName = Object.fromEntries(mixed.items.map((i) => [i.name, i.state]))
  assert.deepEqual(byName, { oob: 'incomplete', 'not-text': 'incomplete', 'truly-empty': 'empty' })
  void value
})

test('Y5 注入 source.kind 非字符串与 content 形状异常计入无法识别事件数并标 complete=false', () => {
  const badContent = userMsg({ kind: 'horon' }, ['ok'])
  badContent.data.content = 42
  const value = foldInjections([
    userMsg({ kind: 123 }, ['bad kind']),
    badContent,
    userMsg({ kind: 'user' }, ['human']),
    userMsg({ kind: 'horon' }, ['good horon'], 9),
  ])
  assert.equal(value.complete, false)
  assert.equal(value.unrecognizedCount, 2)
  assert.match(value.reasons[0], /2 条非 user/)
  assert.equal(value.messages.length, 1)
  assert.equal(value.messages[0].kind, 'horon')
  assert.equal(value.messages[0].text, 'good horon')
})

test('J4 段级展开与消息条数分离：一条多段消息只计 1 条消息', () => {
  const value = foldInjections([
    userMsg({ kind: 'runtime-context', sections: [{ name: 'cwd', text: 'a' }, { name: 'env', text: 'b' }] }, ['merged']),
    userMsg({ kind: 'time-context', sections: [{ name: 'time-context', text: 't' }] }, ['t-wrap']),
  ])
  assert.equal(value.groupMessageCounts.context, 2, '2 条消息，而不是 3 个段')
  assert.equal(value.messages.length, 3, '展开成 3 条带 sectionName 的扁平正文')
  assert.equal(value.messages.filter((m) => m.sectionName !== undefined).length, 3)
})

test('Y4 MCP 服务器名三种依据分开：host 反查 / tool-prefix 推定 / prompt 段落或资源列表', () => {
  const detail = foldSessionEvents([
    header('initial', [
      { name: 'mcp__host_server__ping', description: '', parameters: {} },
      { name: 'mcp__prefix_only__run', description: '', parameters: {} },
      { name: 'mcp__from_prompt__x', description: '', parameters: {} },
    ], 1),
    sys([
      { name: 'mcp:from_prompt', order: 1, state: 'active', contentIndex: 0 },
      { name: 'mcp:rea', order: 2, state: 'active', contentIndex: 1 },
      { name: 'mcp-resource-servers', order: 3, state: 'active', contentIndex: 2 },
    ], ['from prompt body', 'rea body', '["rea","res-only"]']),
  ], baseInput({ mcpHost: { available: true, servers: [{ name: 'host_server', status: 'connected' }] } }))
  const byServer = Object.fromEntries(detail.mcp.items.map((i) => [i.server, i]))
  assert.equal(byServer['host_server'].nameBasis, 'host')
  assert.equal(byServer['host_server'].serverInferred, false)
  assert.equal(byServer['prefix_only'].nameBasis, 'tool-prefix')
  assert.equal(byServer['prefix_only'].serverInferred, true)
  assert.ok(byServer['prefix_only'].toolCount > 0)
  assert.equal(byServer['from_prompt'].nameBasis, 'prompt', '有 mcp: 段落确认名字，不按前缀推定')
  assert.equal(byServer['rea'].nameBasis, 'prompt')
  assert.equal(byServer['rea'].serverInferred, false)
  assert.equal(byServer['rea'].toolCount, 0)
  assert.equal(byServer['res-only'].nameBasis, 'prompt')
  assert.equal(byServer['res-only'].toolCount, 0)
  for (const item of detail.mcp.items) {
    if (item.nameBasis === 'tool-prefix') assert.ok(item.toolCount > 0, '0 工具行绝不为 tool-prefix')
  }
})

test('J1 会话 kind 只看 origin：side/rewind/缺省父会话不误判子会话，isSeeded 仍主会话', () => {
  const make = (h) => foldSessionEvents([], baseInput({ header: h })).session
  assert.equal(make({ origin: 'side', parentSession: 'p' }).kind, 'side')
  assert.equal(make({ origin: 'side', parentSession: 'p' }).origin, 'side')
  assert.equal(make({ origin: 'rewind', parentSession: 'p' }).kind, 'rewind')
  assert.equal(make({ origin: 'subagent', parentSession: 'p' }).kind, 'subagent')
  assert.equal(make({ parentSession: 'p', isSeeded: true }).kind, 'main')
  assert.equal(make({ isSeeded: true }).kind, 'main')
})


test('256 KiB 单条正文截断：bytes 保留原大小并标 truncated', () => {
  const big = 'x'.repeat(OBSERVE_TEXT_MAX_BYTES + 1024)
  const value = foldSystemPrompt([sys([{ name: 'big', order: 1, state: 'active', contentIndex: 0 }], [big])])
  assert.equal(value.items[0].truncated, true)
  assert.equal(value.items[0].bytes, OBSERVE_TEXT_MAX_BYTES + 1024)
  assert.equal(Buffer.byteLength(value.items[0].text), OBSERVE_TEXT_MAX_BYTES)
  assert.equal(value.activeBytes, OBSERVE_TEXT_MAX_BYTES + 1024)
})

const ownerPeer = { principal: { kind: 'owner' } }
function routeRes() {
  const r = { headersSent: false, statusCode: 0, body: '', payload: null }
  r.writeHead = (code) => { r.statusCode = code }
  r.end = (chunk) => { r.headersSent = true; if (chunk !== undefined) r.body = String(chunk); r.payload = JSON.parse(r.body || '{}') }
  return r
}
test('GET /observe/skill 路由：owner 校验、name/cwd 400、服务缺失/找不到/成功/抛错/截断如实降级', async () => {
  const run = async (qs, skillsService, peer = ownerPeer) => {
    const ctx = { get: (name) => (name === 'skills' ? skillsService : undefined) }
    const h = createObserveHandlers(ctx)['GET /observe/skill']
    const res = routeRes()
    await h({}, res, new URL(`http://local/context-domains/api/observe/skill?${qs}`), {}, peer)
    return res
  }
  assert.equal((await run('name=ok', undefined, { principal: { kind: 'user' } })).statusCode, 403)
  for (const qs of ['name=', 'name=..%2Fx', `name=${'a'.repeat(129)}`, 'cwd=/a&name=ok'.replace('cwd=/a', `name=ok&cwd=${'x'.repeat(4097)}`)]) {
    assert.equal((await run(qs, { get: async () => ({}) })).statusCode, 400, qs.slice(0, 30) + ' 应 400')
  }
  const noSvc = (await run('name=ok', undefined)).payload.value
  assert.equal(noSvc.available, false)
  assert.equal(noSvc.reason, '宿主 skills 服务不可用')

  const missing = (await run('name=not-there', { get: async () => undefined })).payload.value
  assert.equal(missing.available, false)
  assert.ok(missing.reason.includes('找不到该技能'))

  let gotArgs = null
  const big = '字'.repeat(120000) // 360,000 字节 > 256 KiB
  const okVal = (await run('name=demo-skill&cwd=%2Frepo%2Fx', {
    get: async (name, opts) => { gotArgs = [name, opts]; return { name, description: 'D', whenToUse: 'W', content: big, provider: 'p', source: 'project', path: '/s/SKILL.md' } },
  })).payload.value
  assert.deepEqual(gotArgs, ['demo-skill', { cwd: '/repo/x' }])
  assert.equal(okVal.available, true)
  assert.equal(okVal.whenToUse, 'W')
  assert.equal(okVal.source, 'provider', '返回里带 source 来源标识供客户端展示')
  assert.equal(okVal.truncated, true)
  assert.equal(okVal.bytes, Buffer.byteLength(big))
  assert.ok(Buffer.byteLength(okVal.content) <= OBSERVE_TEXT_MAX_BYTES && okVal.content.length > 0)

  const threw = (await run('name=demo-skill', { get: async () => { throw new Error('provider disk io failed') } })).payload.value
  assert.equal(threw.available, false)
  assert.ok(threw.reason.includes('provider disk io failed'))
})
