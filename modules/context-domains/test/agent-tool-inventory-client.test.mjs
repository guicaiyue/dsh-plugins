import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, fakeEvent, findAll, installEntry, settle, textOf } from './_client-harness.mjs'
import { canChooseTool, isDerivedTool, matchesInventoryQuery, matchesTool, toolAvailability } from '../src/client/agents/tool-inventory.ts'

const native = { name: 'read', source: 'tool-fs', sourceKind: 'native', control: 'assemble', category: 'files', available: true, writes: false }
const mcp = {
  name: 'mcp__workspace__view', source: 'MCP', category: 'other', available: true, writes: false,
  control: 'allow', sourceKind: 'mcp', mcpServer: 'workspace', entryId: 'workspace-mcp', observedIn: ['profile'],
}

test('工具目录区分装配、允许名单、派生和仅观测能力', () => {
  const observed = { ...native, name: 'agent_config', category: 'other', control: 'observe' }
  const derived = { ...native, name: 'skill', category: 'derived' }
  assert.equal(canChooseTool(native), true)
  assert.equal(canChooseTool(mcp), true)
  assert.equal(isDerivedTool(derived), true)
  assert.equal(canChooseTool(derived), false)
  assert.equal(canChooseTool(observed), false)
  assert.equal(canChooseTool({ ...native, available: false }), false)
  assert.equal(toolAvailability(mcp), '可加入允许名单')
  assert.equal(toolAvailability(derived), '由配置派生')
  assert.equal(toolAvailability(observed), '不可勾选')
})

test('工具搜索命中原名、中文用途、MCP 服务器、作用域和插件行', () => {
  assert.equal(matchesTool(native, 'READ 读取文件'), true)
  assert.equal(matchesTool(mcp, ' workspace-mcp   PROFILE '), true)
  assert.equal(matchesTool(mcp, 'workspace__view'), true)
  assert.equal(matchesTool({ ...native, reason: '插件未就绪' }, '未就绪'), true)
  assert.equal(matchesTool(mcp, 'workspace other-server'), false)
  assert.equal(matchesInventoryQuery('', []), true)
  assert.equal(matchesTool(mcp, null), true)
})

test('草稿工具区展示观测总数与来源，只为可配置的工具提供勾选', async () => {
  const prefix = '/context-domains/api/agents/'
  const runtime = createRuntime({ fetch: async (url) => {
    const endpoint = url.slice(prefix.length)
    const catalog = {
      defaultModel: null, models: [], skills: [], skillPresets: [], presets: [], diagnostics: [],
      tools: [
        { ...native, observedIn: ['profile'] }, mcp,
        { ...native, name: 'web_search', category: 'search', available: false },
        { name: 'plugin_query', source: 'query-plugin', entryId: 'plugin-query', observedIn: ['profile'], control: 'observe',
          category: 'other', available: false, writes: false, reason: '当前宿主未开放自定义配置。' },
      ],
      skillsComplete: true,
      capabilities: { profile: 'fixture', hostVersion: 'fixture', skillPick: true, variables: [], toolPolicy: 'native-allow' },
      toolInventory: { complete: false, observedCount: 41, scopes: ['profile'], mcpAvailable: true, mcpServers: [], contributions: [] },
    }
    const value = endpoint === 'catalog' ? catalog : endpoint === 'list' ? [] : {}
    return { ok: true, status: 200, json: async () => ({ ok: true, value }) }
  } })
  installEntry(runtime)
  runtime.mountPage('client.AgentsPage.js', 'default')
  await settle(runtime)
  const click = async (label) => {
    const button = findAll(runtime.mini.tree, (node) => node.type === 'button' && (
      textOf(node) === label || node.props['aria-label'] === label
    ))[0]
    assert.ok(button, label)
    button.props.onClick(fakeEvent())
    await settle(runtime)
  }
  await click('创建一个只读评审示例')
  await click('工具')
  let content = textOf(runtime.mini.tree)
  assert.match(content, /宿主观测到 41 个工具（去重） · 1 个仅配置候选/)
  assert.match(content, /可勾选 2 项/)
  assert.doesNotMatch(content, /plugin_query/)
  assert.match(content, /仅供查看的工具 · 2 项/)
  await click('仅供查看的工具 · 2 项')
  content = textOf(runtime.mini.tree)
  assert.match(content, /plugin_query.*plugin-query.*不可勾选.*当前宿主未开放自定义配置/)
  assert.ok(!findAll(runtime.mini.tree, (node) => node.type === 'label').map(textOf).includes('read'))
  await click('基础只读工具')
  const labels = findAll(runtime.mini.tree, (node) => node.type === 'label').map(textOf)
  assert.ok(labels.includes('read'))
  assert.ok(labels.includes(mcp.name))
  assert.ok(!labels.includes('plugin_query'))
  const filter = findAll(runtime.mini.tree, (node) => node.props['aria-label'] === '工具可选状态')[0]
  assert.ok(filter)
  filter.props.onChange(fakeEvent({ target: { value: 'readonly' } }))
  await settle(runtime)
  content = textOf(runtime.mini.tree)
  assert.match(content, /plugin_query/)
  assert.doesNotMatch(content, /mcp__workspace__view/)
  filter.props.onChange(fakeEvent({ target: { value: 'candidate' } }))
  await settle(runtime)
  content = textOf(runtime.mini.tree)
  assert.match(content, /web_search/)
  assert.doesNotMatch(content, /plugin_query/)
})

test('运行检查可按 ID 查看普通 DSH 会话的注册表与最近一步工具名单', async () => {
  const runtime = createRuntime({ fetch: async (url) => {
    if (url.includes('/inspect?')) return {
      ok: false, status: 404, json: async () => ({ ok: false, error: { code: 'agent-session-not-found', message: '找不到可检查的会话。' } }),
    }
    const value = url.endsWith('/catalog?sessionId=built-in-session') ? {
      sessionContext: {
        sessionId: 'built-in-session', tools: [native, mcp], complete: true,
        step: { tools: ['read'], observedAt: '2026-12-27T12:00:00Z' },
        contributions: [{ name: 'skill-catalog', source: 'tool-skill', scope: '会话', detail: '注入技能目录', status: 'observed' }],
      },
    } : url.endsWith('/catalog') ? {
      tools: [], skills: [], models: [], skillPresets: [], presets: [], diagnostics: [],
      capabilities: { profile: 'fixture', variables: [] },
    } : []
    return { ok: true, status: 200, json: async () => ({ ok: true, value }) }
  } })
  installEntry(runtime)
  runtime.mountPage('client.AgentsPage.js', 'default')
  await settle(runtime)
  findAll(runtime.mini.tree, (node) => node.type === 'button' && textOf(node) === '运行检查')[0].props.onClick(fakeEvent())
  await settle(runtime)
  findAll(runtime.mini.tree, (node) => node.props.placeholder === '粘贴会话 ID')[0].props.onChange(fakeEvent({ target: { value: 'built-in-session' } }))
  await settle(runtime)
  findAll(runtime.mini.tree, (node) => node.type === 'button' && textOf(node) === '查询会话')[0].props.onClick(fakeEvent())
  await settle(runtime)
  assert.ok(runtime.fetches.some((call) => call.url.endsWith('/catalog?sessionId=built-in-session')))
  assert.match(textOf(runtime.mini.tree), /模型步骤的工具名单.*最近观测于.*read.*会话工具注册表.*mcp__workspace__view.*skill-catalog.*已观测/)
})
