// @vitest-environment node
/**
 * 会话策略：白名单 + 守卫。
 *
 * 这是「无关工具禁用 / skill 只有 archify / 只读图查询」的**执行层**，所以断言写死拒绝理由，
 * 不做「返回了字符串就算过」的松断言。
 */

import { describe, expect, test, vi } from 'vitest'
import {
  askToolAllowlist,
  allowlistNames,
  drawToolAllowlist,
  GRAPH_READONLY_TOOLS,
  GRAPH_TOOL_PREFIX,
  makeGuard,
  optionalToolNames,
  tightenAgent,
  type ToolAllowlist,
} from '../../src/host/policy.js'
import type { ToolsLike } from '../../src/host/context.js'

const requiredOf = (list: ToolAllowlist): readonly string[] => list.required
const GRAPH = (name: string): string => `${GRAPH_TOOL_PREFIX}${name}`

describe('工具面：自带工具 + 宿主只读增强', () => {
  test('Windows 给 pwsh，其它平台给 bash', () => {
    expect(requiredOf(drawToolAllowlist('win32'))).toContain('pwsh')
    expect(requiredOf(drawToolAllowlist('win32'))).not.toContain('bash')
    expect(requiredOf(drawToolAllowlist('linux'))).toContain('bash')
    expect(requiredOf(drawToolAllowlist('linux'))).not.toContain('pwsh')
  })

  test('自带工具不含会破坏只读出图语义的工具', () => {
    for (const forbidden of ['web_search', 'web_fetch', 'subagent', 'workflow', 'present', 'rename']) {
      expect(requiredOf(drawToolAllowlist('linux'))).not.toContain(forbidden)
      expect(requiredOf(askToolAllowlist())).not.toContain(forbidden)
    }
  })

  test('todo_write 必须在白名单里，否则模型看不到它、页面没有进度', () => {
    expect(requiredOf(drawToolAllowlist('linux'))).toContain('todo_write')
    expect(requiredOf(askToolAllowlist())).toContain('todo_write')
  })

  test('问答会话仍然没有 shell 和写工具', () => {
    expect(requiredOf(askToolAllowlist())).toEqual(['read', 'glob', 'grep', 'skill', 'todo_write'])
    expect(requiredOf(askToolAllowlist())).not.toContain('bash')
    expect(requiredOf(askToolAllowlist())).not.toContain('write')
    expect(requiredOf(askToolAllowlist())).not.toContain('edit')
  })

  test('只读增强只有 GitNexus 只读工具（不开放 horon 工具，项目记忆走 read）', () => {
    const optional = optionalToolNames()
    for (const name of GRAPH_READONLY_TOOLS) expect(optional).toContain(GRAPH(name))
    // horon 的 project 子命令按会话 cwd 找仓库，archify 会话 cwd 是运行工作目录，恒为空。
    expect(optional).not.toContain('horon')
    // 上游只读口径之外的图工具（改名、分组、生成）不开放。
    for (const name of ['rename', 'cypher', 'group_list', 'group_sync', 'generate_map', 'detect_impact']) {
      expect(optional).not.toContain(GRAPH(name))
    }
    expect(optional).toHaveLength(GRAPH_READONLY_TOOLS.length)
  })

  test('allowlistNames 是自带工具与只读增强的并集（守卫用全集）', () => {
    const list = askToolAllowlist()
    expect(allowlistNames(list)).toEqual([...list.required, ...list.optional])
  })
})

describe('makeGuard', () => {
  const guard = makeGuard(allowlistNames(drawToolAllowlist('win32')))

  test('skill 只放 archify', () => {
    expect(guard({ name: 'skill', arguments: { name: 'archify' } })).toBeUndefined()
    expect(guard({ name: 'skill', arguments: { name: 'lark-im' } })).toContain('archify')
    expect(guard({ name: 'skill', arguments: {} })).toContain('未指定')
    expect(guard({ name: 'skill', arguments: null })).toContain('archify')
  })

  test('白名单内的工具放行', () => {
    for (const name of ['read', 'write', 'edit', 'glob', 'grep', 'pwsh']) {
      expect(guard({ name, arguments: {} })).toBeUndefined()
    }
  })

  test('白名单外的工具拒绝，理由里带工具名', () => {
    expect(guard({ name: 'web_fetch', arguments: {} })).toContain('web_fetch')
    expect(guard({ name: 'subagent', arguments: {} })).toContain('禁用')
    expect(guard({ name: 'horon', arguments: { args: ['project', 'root'] } })).toContain('horon')
    expect(guard({ name: 'mcp__gitnexus__rename', arguments: {} })).toContain('mcp__gitnexus__rename')
    expect(guard({ name: 'mcp__open-design__list_projects', arguments: {} })).toContain('禁用')
    expect(makeGuard(['read'])({ name: 'skill', arguments: { name: 'archify' } })).toContain('禁用')
  })

  test('GitNexus 只读工具放行', () => {
    for (const name of GRAPH_READONLY_TOOLS) {
      expect(guard({ name: GRAPH(name), arguments: { repo: 'dsh-plugins' } })).toBeUndefined()
    }
  })

  test('图查询只查当前仓库：拒绝 @group 路由与分组参数', () => {
    expect(guard({ name: GRAPH('query'), arguments: { repo: '@group' } })).toContain('当前仓库')
    expect(guard({ name: GRAPH('impact'), arguments: { repo: ' @group/x' } })).toContain('当前仓库')
    expect(guard({ name: GRAPH('context'), arguments: { repo: 'dsh-plugins', crossDepth: 2 } })).toContain('crossDepth')
    expect(guard({ name: GRAPH('context'), arguments: { repo: 'dsh-plugins', subgroup: 'a' } })).toContain('subgroup')
    // 只读工具里 list_repos 不收 repo，参数检查不误伤。
    expect(guard({ name: GRAPH('list_repos'), arguments: {} })).toBeUndefined()
    expect(guard({ name: GRAPH('query'), arguments: null })).toBeUndefined()
  })
})

describe('tightenAgent', () => {
  interface Harness {
    tools: ToolsLike
    restrict: ReturnType<typeof vi.fn>
    guard: ReturnType<typeof vi.fn>
    registered: Set<string>
  }

  /**
   * 造一套工具 API：`registered` 里有的名字才算注册过（`getRegistration` 有实现时）。
   * `probe: false` 模拟没有查询接口的旧宿主（按「增强工具不存在」处理）。
   */
  function tools(
    behaviour: {
      restrictThrows?: boolean
      probe?: boolean
      registered?: readonly string[]
    } = {},
  ): Harness {
    const registered = new Set(behaviour.registered ?? [])
    const restrict = vi.fn((_filter: { allow?: readonly string[]; deny?: readonly string[] }) => {
      if (behaviour.restrictThrows === true) throw new Error('unknown global tool "bash"')
      return () => {}
    })
    const guard = vi.fn((_guard: unknown) => () => {})
    const api: Record<string, unknown> = { restrict, guard }
    if (behaviour.probe !== false) {
      api.getRegistration = (name: string) => (registered.has(name) ? { name } : undefined)
    }
    return { tools: api as unknown as ToolsLike, restrict, guard, registered }
  }

  test('两步都装上；没有注册表探测时不写只读增强', () => {
    const harness = tools({ probe: false })
    const result = tightenAgent({ tools: harness.tools }, askToolAllowlist(), () => {})
    expect(result).toMatchObject({ restricted: true, guarded: true, message: null, granted: [] })
    expect(harness.restrict).toHaveBeenCalledWith({ allow: ['read', 'glob', 'grep', 'skill', 'todo_write'] })
    expect(harness.guard).toHaveBeenCalledTimes(1)
  })

  test('只把已注册的只读增强写进 allow', () => {
    const harness = tools({ registered: [GRAPH('query')] })
    const result = tightenAgent({ tools: harness.tools }, askToolAllowlist(), () => {})
    expect(result.granted).toEqual([GRAPH('query')])
    const allow = harness.restrict.mock.calls[0]?.[0] as { allow: string[] }
    expect(allow.allow).toEqual(['read', 'glob', 'grep', 'skill', 'todo_write', GRAPH('query')])
    // 守卫拿全集（含未注册的增强名）：注册表里没有它，执行不到。
    expect(harness.guard.mock.calls[0]?.[0]).toBeTypeOf('function')
  })

  test('restrict 抛了也要装 guard，并留下原因', () => {
    const harness = tools({ restrictThrows: true })
    const warn = vi.fn()
    const result = tightenAgent({ tools: harness.tools }, askToolAllowlist(), warn)
    expect(result.restricted).toBe(false)
    expect(result.guarded).toBe(true)
    expect(result.message).toContain('unknown global tool')
    expect(warn).toHaveBeenCalled()
    expect(harness.guard).toHaveBeenCalledTimes(1)
  })

  test('只读增强被 restrict 拒绝时退回自带工具，自带收口不受影响', () => {
    const registered = [GRAPH('query')]
    let calls = 0
    const restrict = vi.fn((_filter: { allow?: readonly string[]; deny?: readonly string[] }) => {
      calls += 1
      if (calls === 1) throw new Error(`unknown inherited tool "${GRAPH('query')}"`)
      return () => {}
    })
    const guard = vi.fn((_guard: unknown) => () => {})
    const api = {
      restrict,
      guard,
      getRegistration: (name: string) => (registered.includes(name) ? { name } : undefined),
    } as unknown as ToolsLike
    const warn = vi.fn()
    const result = tightenAgent({ tools: api }, askToolAllowlist(), warn)
    expect(result).toMatchObject({ restricted: true, guarded: true, granted: [] })
    expect(restrict).toHaveBeenCalledTimes(2)
    expect(restrict.mock.calls[1]?.[0]).toEqual({ allow: ['read', 'glob', 'grep', 'skill', 'todo_write'] })
    expect(warn.mock.calls.some(([text]) => String(text).includes('只收口自带工具'))).toBe(true)
  })

  test('晚注册的 MCP 工具在 tools/change 后补进白名单，且监听器不会重入递归', () => {
    const registered = new Set<string>()
    const listeners: Array<() => void> = []
    const emit = (): void => {
      for (const listener of [...listeners]) listener()
    }
    // 真实宿主：restrict 内部同步 emit `tools/change`（ScopedLayers.effect → onChange）。
    const restrict = vi.fn((_filter: { allow?: readonly string[] }) => {
      emit()
      return () => emit()
    })
    const guard = vi.fn((_guard: unknown) => () => {})
    const api = {
      restrict,
      guard,
      getRegistration: (name: string) => (registered.has(name) ? { name } : undefined),
    } as unknown as ToolsLike
    const scope = {
      tools: api,
      on: (event: string, listener: () => void) => {
        if (event === 'tools/change') listeners.push(listener)
      },
    }
    tightenAgent(scope, askToolAllowlist(), () => {})
    expect(restrict).toHaveBeenCalledTimes(1)
    expect(listeners).toHaveLength(1)

    registered.add(GRAPH('query'))
    emit()
    // 只多装一次：重入被标志挡住，不会指数增长（否则 3 万层栈溢出）。
    expect(restrict).toHaveBeenCalledTimes(2)
    expect(restrict.mock.calls[1]?.[0]).toEqual({
      allow: ['read', 'glob', 'grep', 'skill', 'todo_write', GRAPH('query')],
    })
  })

  test('重挂时增强被拒绝就退回自带工具，不留在无白名单状态', () => {
    const registered = new Set<string>()
    const listeners: Array<() => void> = []
    const restrict = vi.fn((filter: { allow?: readonly string[] }) => {
      if (filter.allow?.includes(GRAPH('query')) === true) throw new Error('unknown inherited tool')
      return () => {}
    })
    const guard = vi.fn((_guard: unknown) => () => {})
    const api = {
      restrict,
      guard,
      getRegistration: (name: string) => (registered.has(name) ? { name } : undefined),
    } as unknown as ToolsLike
    const scope = {
      tools: api,
      on: (event: string, listener: () => void) => {
        if (event === 'tools/change') listeners.push(listener)
      },
    }
    const warn = vi.fn()
    tightenAgent(scope, askToolAllowlist(), warn)
    registered.add(GRAPH('query'))
    for (const listener of [...listeners]) listener()
    // 1：初始安装；2：带增强的安装（抛）；3：退回自带工具。
    expect(restrict).toHaveBeenCalledTimes(3)
    expect(restrict.mock.calls[2]?.[0]).toEqual({ allow: ['read', 'glob', 'grep', 'skill', 'todo_write'] })
    expect(warn.mock.calls.some(([text]) => String(text).includes('只收口自带工具'))).toBe(true)

    // 被判死的增强名不再重试：再发事件不增加安装次数，也不重复告警。
    const warnsBefore = warn.mock.calls.length
    for (const listener of [...listeners]) listener()
    expect(restrict).toHaveBeenCalledTimes(3)
    expect(warn.mock.calls.length).toBe(warnsBefore)
  })

  test('没有 tools 服务时明确说清楚，而不是静默放行', () => {
    const warn = vi.fn()
    const result = tightenAgent(undefined, askToolAllowlist(), warn)
    expect(result).toMatchObject({ restricted: false, guarded: false })
    expect(warn.mock.calls[0]?.[0]).toContain('白名单未生效')
  })

  test('宿主缺少 API 不会记成已安装策略', () => {
    const result = tightenAgent({ tools: {} as ToolsLike }, askToolAllowlist(), () => {})
    expect(result).toMatchObject({ restricted: false, guarded: false })
    expect(result.message).toContain('tools.restrict')
    expect(result.message).toContain('tools.guard')
  })

  test('作用域有 effect 时把 disposer 交给它管', () => {
    const harness = tools({ probe: false })
    const effect = vi.fn((fn: () => (() => void) | void) => fn())
    tightenAgent({ tools: harness.tools, effect }, askToolAllowlist(), () => {})
    expect(effect).toHaveBeenCalledTimes(2)
  })
})
