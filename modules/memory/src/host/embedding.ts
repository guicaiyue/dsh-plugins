/**
 * 嵌入（向量）外发策略的兼容层：策略本体在 `outbound.ts`（三个服务统一）。
 *
 * 这里保留 F1a 的导出名（`OFF_BASE_URL` / `embeddingSettings` / `applyEmbeddingPolicy` /
 * `embeddingEnvOf` / `embeddingModeOf` / `applyEmbeddingGuard` / `embeddingStatus` /
 * `resetEmbeddingStatus` / `setEmbeddingSettings` / `primeEmbeddingStatus` /
 * `takeEmbeddingFailures`）与嵌入专属的失败收尾逻辑：
 *
 *   - 上游 `_db_common.py:210-220` 把嵌入后置钩子的异常吞成
 *     `_logger.warning("Post-commit hook failed: %s")`，写操作照样 `Success.`。
 *   - `takeEmbeddingFailures` 收走这行：remote 模式记 `lastError` + `degraded`，并在工具输出
 *     补一句「向量未写入 + 原因」；off 模式是预期内的（`unknown url type: off`，请求没离开
 *     进程），只累加 `suppressed`，不污染工具输出、不标 degraded。
 *
 * 三个服务为什么默认 off、off 为什么钉 `off://<svc>.invalid` 而不是回环、为什么清
 * `OPENROUTER_API_KEY`：见 `outbound.ts` 顶部与 `docs/plan/worklog/f1a/RESULT.md`。
 */
import {
  applyServicePolicy,
  modeOf,
  noteOutboundSuppressed,
  markOutboundFailure,
  outboundStatus,
  primeOutboundStatus,
  resetOutboundStatus,
  serviceEnvOf,
  serviceSettings,
  setServiceStatus,
  resolveServiceMode,
  OFF_BASE_URL,
  OFF_BASE_URLS,
  isLoopbackBaseUrl,
  loopbackNoProxyEnv,
  SERVICE_DESCRIPTORS,
} from './outbound.ts'
import type { EmbeddingMode, EmbeddingSettings, EmbeddingStatus, MemoryConfig } from './types.ts'

export {
  OFF_BASE_URL,
  OFF_BASE_URLS,
  isLoopbackBaseUrl,
  loopbackNoProxyEnv,
  LOOPBACK_NO_PROXY,
} from './outbound.ts'

/** 模式在 models 记录里的内部标记（不进子进程 env；`modelEnv` 只透传上游认识的那几个名字）。 */
export const EMBEDDING_MODE_MARKER = SERVICE_DESCRIPTORS.embedding.marker

/** 上游会读/会迁移的嵌入 key 名（off 模式全部清成空串，挡住 `.env` 与宿主环境里的旧值）。 */
export const EMBEDDING_KEY_NAMES = ['HORON_EMBEDDING_API_KEY', 'OPENROUTER_API_KEY'] as const

export function resetEmbeddingStatus(): void {
  resetOutboundStatus()
}

export function embeddingStatus(): EmbeddingStatus {
  return outboundStatus().embedding
}

/** 记下当前生效的嵌入配置（`/status` 的 `embedding` 段从这里读）。 */
export function setEmbeddingSettings(e: EmbeddingSettings): void {
  setServiceStatus('embedding', e)
}

/** 测试用：直接塞一份状态。 */
export function primeEmbeddingStatus(patch: Partial<EmbeddingStatus>): void {
  primeOutboundStatus('embedding', patch)
}

/** 配置里的模式：`embeddingMode` 优先，`embedding.mode` 作兼容别名；只有明确写 remote 才开。 */
export function resolveEmbeddingMode(config?: MemoryConfig | undefined): { mode: EmbeddingMode; explicit: boolean } {
  return resolveServiceMode(config, 'embedding')
}

/**
 * 由配置 + 已解析的模型环境推出嵌入设置。
 * `configured` 只表示「remote 模式下能真的用」：有 key，或 base URL 是回环（本地服务 key 可空）。
 */
export function embeddingSettings(
  config?: MemoryConfig | undefined,
  models?: Readonly<Record<string, unknown>> | undefined,
): EmbeddingSettings {
  return serviceSettings(config, models, 'embedding')
}

/** 把嵌入策略写进 models 记录：off 模式钉死地址 + 清空 key；remote 模式写回显式 key。 */
export function applyEmbeddingPolicy(models: Record<string, unknown>, e: EmbeddingSettings): void {
  applyServicePolicy(models, e)
}

/** models 里的生效模式（没有 marker 表示调用方直接给了一份原始 env 映射：按原样透传）。 */
export function embeddingModeOf(models?: Readonly<Record<string, unknown>> | undefined): EmbeddingMode | undefined {
  return modeOf(models, 'embedding')
}

/**
 * 子进程嵌入环境：off 模式钉非网络 scheme + 清 key；同时补 `no_proxy`/`NO_PROXY`（双保险）。
 * 三个服务一起用时走 `outboundEnvOf`（`modelEnv` 已改用它）。
 */
export function embeddingEnvOf(models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  return serviceEnvOf(models, 'embedding')
}

/**
 * credential 刷新之后重新施加嵌入策略（`applyHarnessConfigEnv` 会把新解析到的 key 写进 models/env）。
 * 三个服务一起用时走 `applyOutboundGuard`。
 */
export function applyEmbeddingGuard(
  models: Record<string, string>,
  env: Record<string, string> | undefined,
  e: EmbeddingSettings,
): EmbeddingSettings {
  const fromModels = (models.HORON_EMBEDDING_API_KEY ?? '').trim()
  const apiKey = e.mode === 'remote' ? fromModels || e.apiKey : ''
  const next: EmbeddingSettings = {
    ...e,
    apiKey,
    configured: e.mode === 'remote' && (apiKey.trim() !== '' || isLoopbackBaseUrl(e.baseUrl)),
  }
  applyEmbeddingPolicy(models, next)
  const pinned = new Set<string>(['HORON_EMBEDDING_BASE_URL', 'HORON_EMBEDDING_API_KEY', 'OPENROUTER_API_KEY'])
  for (const [key, value] of Object.entries(embeddingEnvOf(models)) as [string, string][]) {
    // 钉子只写进 models（下一条 spawn 的来源）；no_proxy/NO_PROXY 只进子进程 env，不进 models 记录。
    if (pinned.has(key)) models[key] = value
    if (env !== undefined) env[key] = value
  }
  if (next.mode === 'remote' && next.apiKey !== '') {
    models.HORON_EMBEDDING_API_KEY = next.apiKey
    if (env !== undefined) env.HORON_EMBEDDING_API_KEY = next.apiKey
  }
  return next
}

/** 上游 `_db_common.py` 的 warning 行（`Post-commit hook failed: <reason>`）。 */
const HOOK_FAILURE = /^[ \t]*Post-commit hook failed:[ \t]*(.*)$/gm

const LINE_BREAK = /\n/
const MAX_REASON = 160

function shortReason(raw: string): string {
  const one = raw.split(LINE_BREAK)[0]?.trim() ?? ''
  return one.length > MAX_REASON ? `${one.slice(0, MAX_REASON - 1)}…` : one
}

/**
 * 收走上游 stderr 里的 `Post-commit hook failed` 行，返回清理后的文本。
 *
 * remote 模式：记 `lastError`、`degraded = true`（写操作不再算「干净成功」）；
 * off 模式：预期内的失败（`unknown url type: off`，没建连接），只累加 `suppressed`，不标 degraded。
 * 同时把「向量未写入 + 原因」暴露给调用方（工具输出用），方便用户看见降级。
 */
export function takeEmbeddingFailures(text: string, mode: EmbeddingMode = embeddingStatus().mode): {
  text: string
  failures: string[]
  note: string | undefined
} {
  const failures: string[] = []
  const cleaned = String(text ?? '').replace(HOOK_FAILURE, (_line, reason: unknown) => {
    failures.push(shortReason(String(reason ?? '')))
    return ''
  })
  if (failures.length === 0) return { text: cleaned, failures, note: undefined }
  const reason = failures[failures.length - 1] ?? ''
  if (mode === 'off') {
    noteOutboundSuppressed('embedding', failures.length)
    return { text: cleaned, failures, note: undefined }
  }
  markOutboundFailure('embedding', reason)
  return {
    text: cleaned,
    failures,
    note: `向量未写入：${reason === '' ? 'Post-commit hook failed' : reason}（本地读写已提交；嵌入为 remote 模式，请检查 key / base URL / 网络）`,
  }
}
