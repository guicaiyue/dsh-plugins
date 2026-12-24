/**
 * dsh-harness/memory —— 记忆模块宿主行（旧包 `dsh-horon` 的宿主半边，本地无服务运行时）。
 *
 * 一行承载四件事（旧包一行 `dsh-horon` 的等价物）：
 *   ① `horon` 工具、记忆策略提示词段落与生命周期钩子（`harness.ts`）；
 *   ② `/dsh-horon/_dsh/*` 配置 / 状态 / 图谱 / 维护接口与 `/dsh-horon/` 控制台页面；
 *   ③ `horon-cli` / `horon-project` 两个 skill 的 provider；
 *   ④ 本地运行时（uv + Python 3.12 + 内置 Horon 源码）的准备与 `ensureRuntime`。
 *
 * 浏览器半边（驾驶舱四页）不在本轮（ME2）；本模块只保留 K6 的 `harness-memory` 占位页。
 */
import { applyHarness } from './harness.ts'
import {
  log,
  resolveModelCredentials,
  settings,
  type Settings,
} from './config.ts'
import { harnessStats, resetHarnessStats } from './stats.ts'
import { applyHarnessConfigEnv } from './runtime-env.ts'
import { ensureLocalRuntime, localEnv } from './local.ts'
import { registerSkills } from './skills.ts'
import { API_PREFIX, handleApi } from './api.ts'
import { handleConsole, ROUTE } from './console.ts'
import type { HarnessConfig, HostCtx, MemoryConfig } from './types.ts'

/** Loader 行 id（`cordis.patch.yml` 里 `harness-memory` 那一行）。 */
export const name = 'harness-memory'

/** 需要 webServer 才能注册路由；其余服务（tools / systemPrompt / skills / credentials）按可选注入。 */
export const inject = ['webServer']

/** K6 占位模块的匿名信息路由（`packages/dsh-harness/test/kernel.test.mjs` 按它判定这一行装上）。 */
export const INFO_PATH = '/api/harness/memory/info'

function sendInfo(res: { writeHead(status: number, headers?: Record<string, string>): void; end(body?: unknown): void }): string {
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  return JSON.stringify({
    ok: true,
    module: 'memory',
    rowId: 'harness-memory',
    rowName: 'dsh-harness/memory',
  })
}

function registerInfoRoute(ctx: HostCtx): void {
  const route = {
    kind: 'exact',
    path: INFO_PATH,
    auth: 'anonymous',
    handler: (_request: unknown, response: { writeHead(status: number, headers?: Record<string, string>): void; end(body?: unknown): void }) => {
      response.end(sendInfo(response))
    },
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => ctx.webServer?.register(route) ?? (() => {}), 'harness-memory: info route')
    return
  }
  ctx.webServer?.register(route)
}

function registerApiRoute(ctx: HostCtx, config: MemoryConfig | undefined, s: Settings): void {
  ctx.inject?.(['webServer', 'connection'], (web: HostCtx) => {
    web.effect?.(
      () =>
        web.webServer?.register({
          kind: 'prefix',
          path: ROUTE,
          handler: (req: any, res: any, peer?: unknown) => {
            if (peer === undefined) {
              const rejection =
                typeof (web.connection as any)?.requestRejection === 'function'
                  ? (web.connection as any).requestRejection(req)
                  : 401
              if (rejection !== undefined) {
                res.statusCode = rejection
                res.end()
                return
              }
            }
            const incoming = new URL(req.url ?? '/', 'http://dsh.invalid')
            if (incoming.pathname.startsWith(API_PREFIX)) {
              return handleApi(ctx, config, s, req, res, incoming)
            }
            return handleConsole(s, req, res, incoming)
          },
        }) ?? (() => {}),
      'dsh-horon: API route',
    )
  })
}

export function apply(ctx: HostCtx, config?: MemoryConfig | undefined): void {
  // K6 的最小夹具（`packages/dsh-harness/test/kernel.test.mjs`）只有 webServer/effect，
  // 没有 `inject`；那一层只认这条匿名信息路由。真实 cordis ctx 一律有 `inject`，走下面
  // 的真实宿主装配（一行 `/dsh-horon` prefix 路由；旧包行为测试按 routes[0] 断言它）。
  if (typeof ctx.inject !== 'function') {
    registerInfoRoute(ctx)
    return
  }

  const s = settings(config)
  resetHarnessStats()
  let credentialReady: Promise<unknown> = Promise.resolve()
  const harnessConfig: HarnessConfig = {
    ...(config ?? {}),
    root: s.root,
    python: s.python,
    stats: harnessStats,
    project: s.project,
    projectDir: s.projectDir,
    projectMissLog: s.projectMissLog,
    env: localEnv(s.local, s.models),
    ensureRuntime: async () => {
      await credentialReady
      const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
      if (!state.ready) return state.notReady
      harnessConfig.root = state.root
      harnessConfig.python = state.python
      harnessConfig.env = state.env
      return undefined
    },
  }
  const refreshModelCredentials = (credentials: any): Promise<unknown> => {
    credentialReady = resolveModelCredentials(credentials)
      .then((env) => {
        applyHarnessConfigEnv(s.models, harnessConfig.env, env)
      })
      .catch((error: any) => log(`model credentials: ${error?.message ?? error}`))
    return credentialReady
  }
  ctx.inject?.(['credentials'], (scope: HostCtx) => {
    const refresh = (): void => {
      void refreshModelCredentials(scope.credentials)
    }
    scope.on?.('credentials/reference-updated', refresh)
    refresh()
  })
  applyHarness(ctx, harnessConfig)
  registerApiRoute(ctx, config, s)
  if (s.skills)
    registerSkills(ctx, {
      skills: s.skills,
      project: s.project,
      projectDir: s.projectDir,
      sourceDir: s.local.sourceDir,
    })
  if (!s.local.sourceAvailable) {
    log(
      `local runtime source not found at ${s.local.sourceDir}; install a package with horon-src or set root`,
    )
    return
  }
  void ensureLocalRuntime(s.local, s.models, log).then(
    (state) => {
      if (!state.ready) log(`local runtime: ${state.notReady}`)
    },
    (error: any) => log(`local runtime: ${error?.message ?? error}`),
  )
}

/** 模块资产定位的公开出口（发布态 npm 布局探针 `tools/release/npm-layout-probe.mjs` 用）。 */
export { moduleDirCandidates, moduleFile, moduleFileCandidates } from './paths.ts'
/** 发布包里带没带 Horon 运行时源码（`horon-src/frontend/cli.py`）：同样的探针断言它为真。 */
export { bundledSourceAvailable } from './local.ts'
