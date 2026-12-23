// 组装：store ↔ skill 目录 ↔ 压缩预算 ↔ HTTP。这里是唯一知道所有部件的地方。
import { normalizeConfig } from './config.mjs'
import { createStore } from './store.mjs'
import { createCompactionBudget } from './compaction.mjs'
import { registerHttp } from './http.mjs'
import { stateFile, dataDir } from './paths.mjs'
import { trackSessions } from './projects.mjs'
import { createPresetMasker } from './preset-hide.mjs'

export async function createRuntime(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const store = createStore({ file: stateFile(), logger: ctx.logger })
  await store.load()

  const budget = createCompactionBudget({ ctx, store, logger: ctx.logger })
  const presetMasker = createPresetMasker({ ctx, store, logger: ctx.logger })
  const http = registerHttp(ctx, { store, config, budget, presetMasker, logger: ctx.logger })

  // 压缩阈值接管：引擎随 preset 懒挂载，所以启动 + 每 4s 扫一次（见 lib/compaction.js）
  ctx.effect(() => budget.start(), 'context-domains: compaction budget')

  // 会话起来就重扫一次：新 preset 的引擎是随会话挂载的；同时按当前隐藏名单遮罩预设级 skill
  ctx.on('agent/created', async ({ agent }) => {
    budget.kick()
    await presetMasker.attach(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    void presetMasker.detach(agent.id)
  })
  // 插件加载（或 HMR 重载）时已经活着的会话补一遍遮罩
  void presetMasker.attachLive()
  ctx.effect(() => () => presetMasker.disposeAll(), 'context-domains: preset mask')
  // 记住会话的工作目录：项目级 skill 只有带 cwd 读才看得见
  trackSessions(ctx)

  ctx.logger?.info?.(`[context-domains] ready · state=${stateFile()} · dir=${dataDir()}`)

  return { store, http, budget, config }
}
