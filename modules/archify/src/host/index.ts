/**
 * 宿主行入口：`dsh-harness/archify`（行 id `harness-archify`；搬自旧包 dsh-archify-projects）。
 *
 * 这里只做装配，不含业务逻辑：
 *   ① 解析配置、准备台账与工作区；
 *   ② 注册一条 prefix HTTP 路由（前缀 `/dsh-archify-projects`，冻结），把所有请求交给 routes.ts 的分发器；
 *   ③ 把 archify skill 目录做一次懒解析并缓存（preset 侧与提示词侧共用同一份答案）；
 *   ④ 登记两个内部执行组合（不进全局 Preset 列表；会话 `setup` 里直挂并收紧权限）。
 *
 * 页面由 dsh-harness 的唯一浏览器模块按模块清单登记（`cockpit.page` key `archify-projects`），
 * 模块自己的浏览器贡献在 `src/client/install.ts`（文案 + 样式）。
 */

import path from 'node:path'
import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { ROUTE_PREFIX } from '../shared/protocol.js'
import { resolveArchifySkillDir, resolveBundledSkillRoot } from './archify-skill.js'
import {
  dshHome,
  ledgerPath,
  resolveConfig,
  workspaceRoot,
  type RawPluginConfig,
} from './config.js'
import { serviceOf, type HostContext } from './context.js'
import { GitNexusAutoUpdater } from './gitnexus.js'
import { archifySelfCheck } from './harness-self-check.js'
import { makeFence } from './http.js'
import { registerArchifyPresets } from './presets.js'
import { createDispatcher } from './routes.js'
import { canCreateSubagentSessions, reconcileArtifacts, Runner } from './runner.js'
import { ProjectStore } from './store.js'
import { ensureWorkspace } from './workspace.js'

/** 宿主行名（模块清单 hostRows[0].id；浏览器与 kernel 注册表按它判定活跃行）。 */
export const name = 'harness-archify'

/** 需要 webServer 才能注册 prefix 路由；`agentPresets` 是可选能力，走 apply 里的动态 inject。 */
export const inject = ['webServer']

/** 与模块 package.json 的 version 保持一致（有单测守着）。 */
export const VERSION = '0.2.3'

/** 宿主行入口（cordis `apply`）。 */
export function apply(ctx: HostContext, rawConfig?: unknown): void {
  const warnings: string[] = []
  const config = resolveConfig(rawConfig as RawPluginConfig | undefined, warnings)
  for (const warning of warnings) log(ctx, 'warn', warning)

  // 宿主自检（数据目录可写 / 项目台账可读）：登记进根行 `harness` 服务，行停掉时随 effect 注销。
  // 根行服务未就绪时 `registerHarnessSelfCheck` 自己 inject 等它；拿不到就静默跳过，绝不影响挂载。
  const selfCheck = archifySelfCheck(config)
  const registerSelfCheck = (): (() => void) => registerHarnessSelfCheck(ctx, selfCheck)
  if (typeof ctx.effect === 'function') {
    ctx.effect(registerSelfCheck, 'harness-archify: self-check')
  } else {
    registerSelfCheck()
  }

  const store = new ProjectStore(ledgerPath(config))

  let cachedSkill: Promise<string | null> | undefined
  const skillDir = (): Promise<string | null> => {
    cachedSkill ??= resolveArchifySkillDir(config.archifySkillDir)
    return cachedSkill
  }

  const runner = new Runner({ ctx, store, config, skillDir })
  // 按项目代码库目录自动更新 GitNexus 索引：只托管用户显式开启的项目（`gitnexusAutoUpdate`）。
  const gitnexus = new GitNexusAutoUpdater({
    dshHome: dshHome(),
    logger: { warn: (message) => log(ctx, 'warn', `GitNexus 自动更新：${message}`) },
  })
  const disposeGitNexus = (): void => {
    void gitnexus.dispose().catch((err: unknown) => {
      log(ctx, 'warn', `停止 GitNexus 监听失败：${describe(err)}`)
    })
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeGitNexus, 'harness-archify: gitnexus updaters')
  }
  // 惰性探测：DSH 0.3 下 sessionController / agents 可能晚于本插件激活，
  // apply 时读到的 undefined 不代表运行时没有（health / runner 每次调用再读）。
  const hasSessionService = (): boolean =>
    serviceOf(ctx, 'sessionController') !== undefined || serviceOf(ctx, 'agents') !== undefined

  const dispatcher = createDispatcher({
    ctx,
    store,
    config,
    runner,
    gitnexus,
    fence: makeFence(ctx),
    skillDir,
    version: VERSION,
    hasSessionService,
    // 惰性探测：此刻宿主服务可能还没装好（见 RouteState 的注释）
    subagentSessions: () => canCreateSubagentSessions(ctx),
  })

  // 两个内部执行组合：不进全局 agentPresets 花名册，由 Runner 在会话 setup 里按需直挂。
  registerArchifyPresets(ctx, {
    bundledSkillDir: resolveBundledSkillRoot(),
    warn: (message) => log(ctx, 'warn', message),
  })

  // 路由必须挂在 inject 出来的子 ctx 上：cordis 的 proxy 在没 inject 时读
  // `ctx.webServer` 会直接抛，注册就会被静默跳过（页面表现为「HTTP 404」）。
  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(
      () =>
        scoped.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: (req, res) => {
            void dispatcher(req, res)
          },
        }),
      'dsh-archify-projects: http routes',
    )
    log(ctx, 'info', `HTTP 路由已注册：${ROUTE_PREFIX}`)
  })

  // 恢复台账里已开启的 GitNexus 监听（不阻塞宿主启动；失败的进程状态会显示在页面上）
  void store.list().then(
    (projects) => gitnexus.restore(projects),
    (err: unknown) => log(ctx, 'warn', `读取台账恢复 GitNexus 监听失败：${describe(err)}`),
  )

  // 开库对账：把上次没记完的产物认回来（宿主重启/断连后最常见的「明明有图却显示失败」）
  void reconcileArtifacts(store, config).then(
    (adopted) => {
      for (const line of adopted) log(ctx, 'info', `已认领磁盘上的产物：${line}`)
    },
    (err: unknown) => log(ctx, 'warn', `产物对账失败：${describe(err)}`),
  )

  // 工作区准备是异步的，不阻塞宿主启动；失败也不致命
  void ensureWorkspace(ctx, config, {
    warn: (message) => log(ctx, 'warn', message),
  }).then(
    (info) => {
      log(ctx, 'info', `工作区就绪：${path.basename(info.root)}（${ROUTE_PREFIX}）`)
      const drained = store.drainWarnings()
      for (const warning of drained) log(ctx, 'warn', warning)
    },
    (err: unknown) => log(ctx, 'warn', `准备插件工作区失败：${describe(err)}`),
  )

  log(
    ctx,
    'info',
    `已挂载 v${VERSION}，台账 ${ledgerPath(config)}，工作区 ${workspaceRoot(config)}`,
  )
}

function log(ctx: HostContext, level: 'info' | 'warn', message: string): void {
  try {
    ctx.logger[level](`[dsh-archify-projects] ${message}`)
  } catch {
    // 日志器不可用不影响功能
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 自带 skill 定位的公开出口（发布态 npm 布局探针用；放文件末尾避免挪动已有行号）。 */
export { bundledSkillRootCandidates, resolveArchifySkillDir, resolveBundledSkillRoot } from './archify-skill.js'
