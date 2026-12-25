/** `/dsh-horon/_dsh/*` 接口分发（旧包 index.js 的 handleApi）。 */
import { hooksEnabled } from './policy.ts'
import { sendJson, readJson } from './http.ts'
import { harnessStats } from './stats.ts'
import {
  cleanInput,
  describeConfig,
  embeddingStatusOf,
  log,
  saveConfig,
  settings,
  type Settings,
} from './config.ts'
import { outboundStatusOf } from './outbound.ts'
import { ensureLocalRuntime, localStatus } from './local.ts'
import { runGraph } from './graph.ts'
import { readMaintenanceManual, runMaintenance } from './maintenance.ts'
import type { HostCtx, MemoryConfig, RequestLike, ResponseLike } from './types.ts'

export const API_PREFIX = '/dsh-horon/_dsh/'

export async function handleApi(
  ctx: HostCtx,
  config: MemoryConfig | undefined,
  s: Settings,
  req: RequestLike,
  res: ResponseLike,
  incoming: URL,
): Promise<void> {
  const action = incoming.pathname.slice(API_PREFIX.length).replace(/\/+$/, '')
  const method = req.method ?? 'GET'
  try {
    if (action === 'status' && method === 'GET') {
      sendJson(res, 200, {
        mode: 'local',
        base: null,
        serving: false,
        deploying: false,
        provisioning: false,
        local: localStatus(s.local),
        // 三个模型服务（embedding / namer / jev）的外发状态：默认全 off（零外发），remote 才真发。
        // `outbound` 是统一入口；`embedding` 保留 F1a 的兼容字段（与 outbound.embedding 同形）。
        outbound: outboundStatusOf(s.outbound),
        embedding: embeddingStatusOf(s.embedding),
        hooks: {
          enabled: hooksEnabled(config),
          calls: harnessStats.calls ?? 0,
          denied: harnessStats.denied ?? 0,
          failed: harnessStats.failed ?? 0,
          degraded: harnessStats.degraded === true,
          lastError: harnessStats.lastError ?? null,
        },
      })
      return
    }
    if (action === 'prepare' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      const merged = { ...(config ?? {}), ...cleanInput(body.config) }
      const localSettingsNow = settings(merged)
      void ensureLocalRuntime(localSettingsNow.local, localSettingsNow.models, log, { retry: true })
      sendJson(res, 200, localStatus(localSettingsNow.local))
      return
    }
    if (action === 'config' && method === 'GET') {
      sendJson(res, 200, await describeConfig(ctx, config))
      return
    }
    if (action === 'config' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      const patch = await saveConfig(ctx, body.config)
      sendJson(res, 200, { ok: true, config: patch })
      return
    }
    if (action === 'maintenance/run' && method === 'POST') {
      const body = (await readJson(req)) ?? {}
      sendJson(res, 200, await runMaintenance(s, body))
      return
    }
    if (action === 'maintenance/manual' && method === 'GET') {
      const name = incoming.searchParams.get('name') ?? ''
      sendJson(res, 200, await readMaintenanceManual(s.local, name))
      return
    }
    if (action === 'graph' && method === 'GET') {
      sendJson(res, 200, await runGraph(s, incoming.searchParams.get('session')))
      return
    }
    sendJson(res, 404, { error: `unknown endpoint: ${method} ${action}` })
  } catch (error: any) {
    const status = Number(error?.status) || 500
    log(`settings api ${action} failed: ${error?.message ?? error}`)
    sendJson(res, status, {
      error: String(error?.message ?? error),
      ...(error?.local === undefined ? {} : { local: error.local }),
      ...(error?.details === undefined ? {} : error.details),
    })
  }
}
