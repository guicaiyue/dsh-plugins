/**
 * 会话策略：这个 agent 能碰什么。
 *
 * 三件事集中在这里，因为它们必须一致：
 *   1. **工具白名单**（`tools.restrict` 的 allow，模型看得见什么）；
 *   2. **执行层守卫**（`tools.guard`，拦不在名单里的工具、拦非 archify 的 skill）；
 *   3. **skill 收口口径**（唯一允许的名字）。
 *
 * 为什么必须在 `agent.ctx` 上装：`tools.restrict` 的实现第一行是
 * `scopeOf(this.ctx)` —— 根 ctx 直接抛「requires a scoped context (agent.ctx)」。
 * 在 runner 里、会话刚建好、第一条 prompt 之前装，顺带拿到「只影响本插件起的会话」
 * 这个性质：别的 preset 起的 agent 一个都不动。
 *
 * 两档工具面（2027-01-01 经维护者确认放宽的边界）：
 *   - **自带工具**（`required`）：preset 行自己声明，一定注册；
 *   - **宿主只读增强**（`optional`）：GitNexus 只读图查询，由 Profile 的 MCP 行或
 *     shell 模块的 `mcpManager` 装配，本模块不强制存在。
 *     没注册就静默跳过，注册了才进白名单 —— 不允许因为宿主没装就把整条白名单丢掉。
 *     项目记忆不是工具：直接用 read/glob 读仓内 `docs/horon/`（`horon` 工具的 project
 *     子命令按会话 cwd 找仓库，archify 会话的 cwd 是运行工作目录，拿不到被分析的仓库）。
 */

import type { ScopedAgentCtx, ToolExecutionLike } from './context.js'

/** 唯一的 skill 名。 */
export const ARCHIFY_SKILL_NAME = 'archify'

/** GitNexus MCP 工具在模型眼里的名字前缀（`mcp__<serverName>__<tool>`）。 */
export const GRAPH_TOOL_PREFIX = 'mcp__gitnexus__'

/**
 * 允许的 GitNexus 只读工具。
 *
 * 与上游 `dist/mcp/read-only-policy.js` 的 `MCP_READ_ONLY_TOOLS` 同集合：上游把
 * `rename`（会改源码）、`cypher`、`group_list` / `group_sync`（分组与契约文件）排除在只读之外，
 * 这里照抄同一个口径，不自己划名单。上游另有 `MCP_READ_ONLY_ALIASES`（search / explore / overview），
 * 当前服务端工具表里没有这几个名字；出现时只表现为少能力，不会误放。
 */
export const GRAPH_READONLY_TOOLS = [
  'api_impact', 'check', 'context', 'detect_changes', 'explain', 'impact', 'list_repos',
  'pdg_query', 'query', 'route_map', 'shape_check', 'tool_map', 'trace',
] as const

/**
 * 上游只读模式拒绝的分组路由：`repo: "@group"` 会跨仓库读索引，
 * `crossDepth` / `subgroup` 只在分组路径上有意义。本会话只查当前仓库。
 * 见 gitnexus `dist/mcp/read-only-policy.js` 的 `assertMcpReadOnlyToolCall`。
 */
const GRAPH_GROUP_KEYS = ['crossDepth', 'subgroup'] as const

/**
 * 基础工具白名单（不含 shell，shell 按平台补）。
 *
 * `todo_write` 必须在内：restrict 是按名字收口的，漏掉它模型就「看不到」这个工具
 * （实测 agent 会在回复里写「I don't have a todo_write tool」），页面也就没有进度。
 * 它只写自己的计划，不扩大任何能力面。
 */
const BASE_ALLOW = ['read', 'write', 'edit', 'glob', 'grep', 'skill', 'todo_write'] as const

/**
 * 问答会话的白名单：只读代码 + 加载 archify（不需要出图，但保留 skill 方便看口径）。
 * 没有 shell、没有写工具 —— 用户要求「会话只剩 archify 和读代码的能力」。
 */
const READONLY_ALLOW = ['read', 'glob', 'grep', 'skill', 'todo_write'] as const

/** 一档工具面：自带工具 + 宿主只读增强。 */
export interface ToolAllowlist {
  /** preset 行自带、一定已注册的工具。 */
  readonly required: readonly string[]
  /** 宿主提供的只读增强；没注册就跳过，不拖累自带工具的收口。 */
  readonly optional: readonly string[]
}

/**
 * 只读增强的全集：GitNexus 只读图查询。
 *
 * 为什么没有把宿主 memory 模块的 `horon` 工具列进来：它只放行只读的 `project`
 * 子命令，而 `project` 子命令按**会话 cwd**（runner 给的是运行工作目录
 * `dataDir/workspace/<projectId>`，不是被分析的仓库）推导仓库根
 * （`modules/memory/src/host/tool.ts` → `project.ts` 的 `git rev-parse --show-toplevel`）。
 * 在 archify 会话里这条路径恒为空；若 `$DSH_HOME` 恰好落在别的 git 仓库里还会读错仓库。
 * 项目记忆改由 `read` / `glob` 直接读 `docs/horon/`（提示词里给的索引路径），不经过这个工具。
 */
export function optionalToolNames(): readonly string[] {
  return GRAPH_READONLY_TOOLS.map((name) => `${GRAPH_TOOL_PREFIX}${name}`)
}

/** 出图会话的工具面（自带工具 + 平台 shell + 只读增强）。 */
export function drawToolAllowlist(platform: string = process.platform): ToolAllowlist {
  return {
    required: [...BASE_ALLOW, platform === 'win32' ? 'pwsh' : 'bash'],
    optional: optionalToolNames(),
  }
}

/** 只读问答会话的工具面：读文件、找文件、加载 archify，外加同一套只读增强。 */
export function askToolAllowlist(): ToolAllowlist {
  return { required: [...READONLY_ALLOW], optional: optionalToolNames() }
}

/**
 * 期望的完整工具名（守卫用全集）。
 *
 * 注意分工：`restrict` 的 `allow` 只写实际授予的名字；guard 拿全集放行，
 * 它只在 `restrict` 掉线时兜住「白名单外的工具一律执行不了」，不承担「收紧增强面」的职责
 * （没注册 / 被 restrict 挡住的工具根本到不了 execute）。
 */
export function allowlistNames(list: ToolAllowlist): readonly string[] {
  return [...list.required, ...list.optional]
}

/**
 * 执行层守卫：单调、同步、返回字符串即拒绝。
 *
 * 三道检查合在一个函数里，因为 guard 只能注册一次，且必须同步给结论：
 *   - `skill` 只认 archify；
 *   - `mcp__gitnexus__*` 只查当前仓库（拒绝 `@group` 路由与分组参数）；
 *   - 其余工具必须在白名单里。
 *
 * 白名单已经收过一遍了，这里仍再查一次 —— restrict 可能因为「未知工具名」降级，
 * 而 guard 不看注册表，是最后一道能真正拦住执行的闸。
 */
export function makeGuard(
  allow: readonly string[],
): (exec: ToolExecutionLike) => string | undefined {
  const allowed = new Set(allow)
  return (exec: ToolExecutionLike): string | undefined => {
    if (!allowed.has(exec.name)) {
      return `工具 "${exec.name}" 在这个会话里被禁用：本会话只允许 ${allow.join(' / ')}`
    }
    if (exec.name === 'skill') {
      const requested = readSkillName(exec.arguments)
      if (requested !== ARCHIFY_SKILL_NAME) {
        return `这个会话只允许加载 archify skill（请求的是 ${requested ?? '(未指定)'}）`
      }
    }
    if (exec.name.startsWith(GRAPH_TOOL_PREFIX)) return checkGraphArgs(exec.name, exec.arguments)
    return undefined
  }
}

/** 只读图查询只查当前仓库：`repo: "@group"` 会跨仓库读，按上游只读口径拒绝。 */
function checkGraphArgs(name: string, args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const record = args as Record<string, unknown>
  const repo = record.repo
  if (typeof repo === 'string' && repo.trim().startsWith('@')) {
    return `${name} 在这个会话只查当前仓库，不路由分组（repo 不能以 @ 开头）`
  }
  for (const key of GRAPH_GROUP_KEYS) {
    if (record[key] !== undefined) return `${name} 在这个会话不支持分组参数 ${key}`
  }
  return undefined
}

function readSkillName(args: unknown): string | null {
  if (typeof args !== 'object' || args === null) return null
  const name = (args as { name?: unknown }).name
  return typeof name === 'string' ? name : null
}

/** 收口结果，给调用方记日志用。 */
export interface TightenResult {
  readonly restricted: boolean
  readonly guarded: boolean
  readonly message: string | null
  /** 实际进了白名单的只读增强工具（宿主没注册的不会出现在这里）。 */
  readonly granted: readonly string[]
}

/**
 * 装白名单 + 守卫。
 *
 * 两步各自容错：`restrict` 对未注册的名字会抛，抛了也继续装 guard ——
 * 少了哪一层都要在日志里说清楚，不静默降级。
 *
 * 只读增强按「注册了才收」处理：先问注册表（`tools.getRegistration`），
 * 拿不到就不写进 allow；万一写进去仍被 restrict 拒绝，退回只约束自带工具。
 * 这样宿主没装 GitNexus 时，自带工具的收口不受影响。
 *
 * `getRegistration` 不传 scope 时只读**全局层**（`dsh-tools/src/index.ts` 的
 * `getRegistration(name, scope?)`）：宿主行注册的 MCP 工具在那里，探测能命中；
 * 按 agent 作用域注册的工具（如 `toolLoading` 模式）会探测不到，只表现为少能力、不会误放。
 */
export function tightenAgent(
  scope: ScopedAgentCtx | undefined,
  list: ToolAllowlist,
  warn: (message: string) => void,
): TightenResult {
  if (scope === undefined || scope.tools === undefined) {
    const message = 'agent 作用域没有 tools 服务：白名单未生效'
    warn(message)
    return { restricted: false, guarded: false, message, granted: [] }
  }
  const tools = scope.tools
  let restricted = false
  let guarded = false
  let message: string | null = null
  let granted: readonly string[] = []
  let restrictionOff: (() => void) | undefined

  /** 探针说注册了、`restrict` 仍拒绝的名字：不再重试（真实宿主上不可达，只防日志噪音）。 */
  const blocked = new Set<string>()

  /** 问注册表：这个名字现在有没有注册。宿主没有查询接口时按「没有」处理。 */
  const available = (name: string): boolean => {
    if (blocked.has(name)) return false
    const probe = tools.getRegistration
    if (typeof probe !== 'function') return false
    try {
      return probe.call(tools, name) !== undefined
    } catch {
      return false
    }
  }

  const installRestriction = (allow: readonly string[]): (() => void) => {
    if (typeof tools.restrict !== 'function') throw new Error('宿主没有 tools.restrict')
    return tools.restrict({ allow })
  }

  /**
   * 重挂白名单。
   *
   * 顺序有讲究：`tools.restrict` 会同步 emit `tools/change`（`ScopedLayers.effect` 在
   * action 之后立刻 onChange），所以整个重挂期间必须挂 `applying` 标志，否则监听器会在
   * install 返回前重入自己、无界递归（真实宿主上会直接栈溢出）。撤旧 → 换 `granted` →
   * 装新：撤失败时不改 `granted`，下一次事件还会重试。
   * 装不上就用 `required` 兜底，绝不留在「旧限制已撤、新限制没装」的空档。
   *
   * 初始安装不走这里：它发生在监听器注册之前（没有重入风险），且要把 disposer 交给
   * `scope.effect`（见下方 `run(...)`）；这里重挂的 restriction 由 `tools.restrict`
   * 自己挂在 agent ctx 上，随会话销毁。
   */
  let applying = false
  const applyRestriction = (next: readonly string[]): void => {
    applying = true
    try {
      restrictionOff?.()
      restrictionOff = undefined
      granted = next
      try {
        restrictionOff = installRestriction([...list.required, ...next])
      } catch (err) {
        for (const name of next) blocked.add(name)
        granted = []
        warn(`图谱工具未进白名单（${describe(err)}）；本次会话只收口自带工具`)
        restrictionOff = installRestriction([...list.required])
      }
    } finally {
      applying = false
    }
  }

  try {
    granted = list.optional.filter(available)
    try {
      run(scope, () => (restrictionOff = installRestriction([...list.required, ...granted])), 'dsh-archify-projects: tool allowlist')
    } catch (err) {
      if (granted.length === 0) throw err
      // 注册表说注册了、restrict 仍拒绝（名字不在可继承集合里）：退回只约束自带工具。
      granted = []
      warn(`图谱工具未进白名单（${describe(err)}）；本次会话只收口自带工具`)
      run(scope, () => (restrictionOff = installRestriction([...list.required])), 'dsh-archify-projects: tool allowlist')
    }
    restricted = true
  } catch (err) {
    message = `工具白名单未生效：${describe(err)}`
    warn(message)
  }

  try {
    if (typeof tools.guard !== 'function') throw new Error('宿主没有 tools.guard')
    run(
      scope,
      () => tools.guard(makeGuard(allowlistNames(list))),
      'dsh-archify-projects: tool guard',
    )
    guarded = true
  } catch (err) {
    const text = `工具守卫未生效：${describe(err)}`
    warn(text)
    message = message === null ? text : `${message}；${text}`
  }

  // MCP 行可能比会话建得晚（GitNexus 客户端还在连）：工具注册后重挂一次白名单。
  if (typeof scope.on === 'function' && list.optional.length > 0) {
    try {
      scope.on('tools/change', () => {
        if (applying) return
        try {
          const next = list.optional.filter(available)
          if (next.join(',') === granted.join(',')) return
          if (typeof tools.restrict !== 'function') return
          applyRestriction(next)
        } catch (err) {
          // 监听器里抛错会让宿主回滚那次工具注册，这里只能记日志。
          // 返回值是建会话那一刻的快照，调用方感知不到；此时只剩 guard 拦执行。
          warn(`工具白名单重挂失败（已无白名单，仅守卫生效）：${describe(err)}`)
        }
      })
    } catch (err) {
      warn(`监听 tools/change 失败：${describe(err)}`)
    }
  }

  return { restricted, guarded, message, granted }
}

/** 有 `effect` 就交给它管生命周期，没有就直接装。 */
function run(scope: ScopedAgentCtx, install: () => (() => void) | undefined, label: string): void {
  if (typeof scope.effect === 'function') {
    scope.effect(() => install() ?? undefined, label)
    return
  }
  install()
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
