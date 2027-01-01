/**
 * dsh-harness/context —— 环境调控模块的宿主行（旧包 `dsh-context-domains` 的宿主半边）。
 *
 * 只做两件事（旧包的契约一条没变）：
 *   1. 把「非项目级」的 skill 按级别（用户 / 插件 / 预设）列给驾驶舱页面，并提供用户 skill
 *      目录搬运、插件启停、预设级 skill 软隐藏、技能预设 / 会话预设；
 *   2. 接管上下文压缩阈值（compaction-basic 的压力线）。
 *
 * 「领域」是早期草稿：把插件设计成「一批 skill / tool 的命名集合 + 会话级整块开关」，
 * 后来确认 skill 的可见性由 preset 组合、运行时注册与磁盘根决定，领域这层抽象既遮不干净
 * 也加不了东西，已整体移除（v0.5）；这里不把它加回来，也不做工具拦截。
 *
 * 路由是一条 prefix 路由 `/context-domains/api`，`auth: 'required'`（见 `http/router.ts`）。
 * 行形状：`name` 用行 id；`inject` 只要 webServer（skills / pluginManager / agentPresets / llm
 * 都是可选服务，缺了要按降级路径报，而不是让整行挂不上）。
 */
import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { contextDomainsSelfCheck } from './harness-self-check.ts'
import { createRuntime, type RuntimeHandle } from './runtime.ts'
import { startWorktreeDevBridge } from './worktree-dev/bridge.ts'
import { BlankVerificationCache } from './observe/blank-check.ts'
import { TitleCache } from './observe/title-fill.ts'
import type { HostCtx } from './types.ts'

/** Loader 行 id（`cordis.patch.yml` 里的 `id:`；用户单行开关用它）。 */
export const name = 'harness-context'

/** 需要 webServer 才能注册路由。`connection` 只在 DSH 0.2 兼容路径里可选读取，不进 inject。 */
export const inject = ['webServer']

/**
 * 行入口：建运行时并注册路由。
 *
 * @param ctx Cordis 上下文
 * @param config 行内配置（cordis.patch.yml 的 config；目前没有旋钮，未知键一律忽略）
 */
export function apply(ctx: HostCtx, config?: unknown): Promise<RuntimeHandle> {
  // 宿主自检：登记进根行 `harness` 服务（诊断入口 / `harness_diagnostics` 读它）。
  // 拿不到 harness 服务时 `registerHarnessSelfCheck` 自己等 `inject(['harness'])` 或静默跳过，
  // 绝不影响本行。**必须同步挂 effect**（`apply` 保持原样返回 createRuntime 的 Promise：
  // 改成 `async` 并在 `await` 之后再挂 effect 会让 cordis 记「Invalid effect」、整行 FAILED）。
  const registerSelfCheck = (): (() => void) => registerHarnessSelfCheck(ctx, contextDomainsSelfCheck(ctx))
  if (typeof ctx.effect === 'function') ctx.effect(registerSelfCheck, 'harness-context: self-check')
  else registerSelfCheck()
  // 会话观测冷会话空白核实的进程内缓存：随本行 apply 同步创建并挂 ctx.effect，卸载/热更时清空、绝不落盘。
  const observeBlankCache = new BlankVerificationCache()
  const observeTitleCache = new TitleCache()
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      observeBlankCache.clear()
      observeTitleCache.clear()
    }, 'context-domains: observe blank cache')
  }
  // worktree 独立开发容器桥接：同步挂载、副作用全包在 ctx.effect，异常只记日志绝不阻塞本行启动。
  // 只在宿主（非容器）生效；环境变量 DSH_WORKTREE_DEV_ENABLED=0 或行配置 worktreeDev.enabled=false 可关。
  try {
    startWorktreeDevBridge(ctx, config)
  } catch (error) {
    ctx.logger?.warn?.('[context-domains] worktree-dev bridge 初始化跳过', error)
  }
  return createRuntime(ctx, config, observeBlankCache, observeTitleCache)
}
