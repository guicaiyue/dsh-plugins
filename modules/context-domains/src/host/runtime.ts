/**
 * 组装：store ↔ skill 目录 ↔ 压缩预算 ↔ 遮罩 ↔ HTTP。这里是唯一知道所有部件的地方。
 *
 * 入口可重入：所有副作用都在 `createRuntime` 里建，注册与定时器都挂到 `ctx.effect`，
 * 卸载/热更时由 Cordis 统一撤（压缩预算还回原生 config、遮罩 stub 全撤、路由注销）。
 */
import { prepareAgentService } from './agents/service.ts'
import { createCompactionBudget } from './compaction.ts'
import { normalizeConfig } from './config.ts'
import { registerHttp } from './http/router.ts'
import { dataDir, stateFile } from './paths.ts'
import type { BlankVerificationCache } from './observe/blank-check.ts'
import type { TitleCache } from './observe/title-fill.ts'
import { createPresetMasker } from './preset-hide.ts'
import { trackSessions } from './projects.ts'
import { createStore, type ContextDomainsStore } from './store.ts'
import type { AgentLike, HostCtx } from './types.ts'

export interface RuntimeHandle {
  readonly store: ContextDomainsStore
  readonly http: ReturnType<typeof registerHttp>
  readonly budget: ReturnType<typeof createCompactionBudget>
  readonly config: Record<string, never>
}

export async function createRuntime(ctx: HostCtx, rawConfig: unknown, blankCache?: BlankVerificationCache, titleCache?: TitleCache): Promise<RuntimeHandle> {
  const config = normalizeConfig(rawConfig)
  const store = createStore({ file: stateFile(), logger: ctx.logger })
  await store.load()

  const budget = createCompactionBudget({ ctx, store, logger: ctx.logger })
  const agentRuntime = prepareAgentService(ctx, store)
  const presetMasker = createPresetMasker({ ctx, store, logger: ctx.logger, managedKeep: agentRuntime.managedKeep })
  const agents = agentRuntime.start(presetMasker)
  const http = registerHttp(ctx, { store, config, budget, presetMasker, agents, logger: ctx.logger, ...(blankCache !== undefined ? { blankCache } : {}), ...(titleCache !== undefined ? { titleCache } : {}) })

  // 压缩阈值接管：引擎随 preset 懒挂载，所以启动 + 每 4s 扫一次（见 compaction.ts）
  ctx.effect?.(() => budget.start(), 'context-domains: compaction budget')

  // 会话起来就重扫一次：新 preset 的引擎是随会话挂载的；同时按当前隐藏名单遮罩预设级 skill
  ctx.on?.('agent/created', async ({ agent }: { agent?: AgentLike }) => {
    budget.kick()
    await presetMasker.attach(agent)
  })
  ctx.on?.('agent/disposed', ({ agent }: { agent?: AgentLike }) => {
    void presetMasker.detach(agent?.id ?? '')
  })
  // 插件加载（或 HMR 重载）时已经活着的会话补一遍遮罩
  void presetMasker.attachLive()
  ctx.effect?.(() => () => presetMasker.disposeAll(), 'context-domains: preset mask')
  // 记住会话的工作目录：项目级 skill 只有带 cwd 读才看得见
  trackSessions(ctx)

  ctx.logger?.info?.(`[context-domains] ready · state=${stateFile()} · dir=${dataDir()}`)

  return { store, http, budget, config }
}
