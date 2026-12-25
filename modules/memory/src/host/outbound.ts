/**
 * 三个模型服务（embedding / namer / jev）统一的外发策略层。
 *
 * 锁定上游 `99ae275e` 的事实（F1a 已核对，见 `embedding.ts` 顶部与 F1a RESULT）：
 *   ① `backend/llm.py` 的 `_post_json` 在 key 为空时**只是不发 Authorization、照样发请求**；
 *      `_endpoint` 读 `HORON_{EMBEDDING,NAMER,JEV}_{BASE_URL,API_KEY,MODEL}`，空则用默认
 *      OpenRouter 地址（NAMER `https://openrouter.ai/api/v1/chat/completions`、JEV
 *      `https://openrouter.ai/api/alpha/decisions`）。
 *   ② 写 `when_to_read` 的嵌入后置钩子、`suggest_name` / `audit --concept`（维护页人工入口）、
 *      网关的 `ask_jev`（带 `--jev` 题的旧传感器）都会调用这些服务；key 为空也会发。
 *   ③ `backend/env_file.py` 会把旧名 `OPENROUTER_API_KEY` 改写成三个 `HORON_*_API_KEY`；
 *      `load_dotenv(override=False)` 让「进程 env 里已有同名变量（空串也算）」挡住 `.env` 复活。
 *
 * 策略（只动集成层，不改上游源码）：
 *   - 三个服务各自 `mode: off | remote`，**默认 off**（`embeddingMode` / `namerMode` / `jevMode`，
 *     兼容嵌套别名 `embedding.mode` / `namer.mode` / `jev.mode`）。
 *   - off：spawn 前把该服务的 base URL 钉成**非网络 scheme** `off://<svc>.invalid`
 *     （`urllib.request.urlopen` 在 `unknown url type` 处立刻抛错：不建 socket、不读代理、不等待），
 *     并把它自己的 `HORON_<SVC>_API_KEY` 与旧名 `OPENROUTER_API_KEY` 清成空串；同时把
 *     `no_proxy`/`NO_PROXY` 合并进回环做双保险（只追加、不改用户 env）。
 *   - remote：把配置的 base URL / key / model 原样透传（`HORON_*` 或嵌套 `baseUrl/apiKey/model`
 *     或扁平 `*ApiKey`）；**明确配置的本地服务** = remote + 回环 base URL（key 可空，`_post_json`
 *     本来就不要求 key）。回环 base URL 同样合并 no_proxy，避免本地端点被宿主代理劫持；
 *     外部端点不注入，用户代理怎么用还怎么用。
 *   - `configured` 的含义是「这个 remote 服务能真的用」：有 key，或 base URL 是回环（本地服务
 *     不需要 key）。off 永远 false。
 *
 * 每个服务在 models 记录里有一个内部 marker（`dsh.<svc>.mode`）；`modelEnv` 按 marker 在
 * spawn 前最后再钉一次（credential 刷新后也钉），所以「off 下强行塞 key」绕不过去。
 */
import type {
  MemoryConfig,
  OutboundMode,
  OutboundServiceId,
  OutboundServiceSettings,
  OutboundSettings,
  OutboundStatus,
  OutboundStatusMap,
} from './types.ts'

/** 回环排除项（no_proxy 合并用）：IPv4 回环、`localhost`、IPv6 回环两种写法。 */
export const LOOPBACK_NO_PROXY = ['127.0.0.1', 'localhost', '::1', '[::1]'] as const

/** 每个服务 off 模式钉住的非网络 scheme 地址。 */
export const OFF_BASE_URLS: Readonly<Record<OutboundServiceId, string>> = Object.freeze({
  embedding: 'off://embedding.invalid',
  namer: 'off://namer.invalid',
  jev: 'off://jev.invalid',
})

/** 兼容 F1a 的导出名。 */
export const OFF_BASE_URL = OFF_BASE_URLS.embedding

export interface ServiceDescriptor {
  readonly id: OutboundServiceId
  readonly label: string
  readonly envPrefix: string
  readonly modeKey: string
  readonly nestedKey: string
  readonly apiKeyKey: string
  readonly baseKey: string
  readonly modelKey: string
  readonly marker: string
  readonly offBaseUrl: string
}

export const SERVICE_DESCRIPTORS: Readonly<Record<OutboundServiceId, ServiceDescriptor>> = Object.freeze({
  embedding: {
    id: 'embedding',
    label: '嵌入',
    envPrefix: 'HORON_EMBEDDING',
    modeKey: 'embeddingMode',
    nestedKey: 'embedding',
    apiKeyKey: 'embeddingApiKey',
    baseKey: 'embeddingBaseUrl',
    modelKey: 'embeddingModel',
    marker: 'dsh.embedding.mode',
    offBaseUrl: OFF_BASE_URLS.embedding,
  },
  namer: {
    id: 'namer',
    label: '起名',
    envPrefix: 'HORON_NAMER',
    modeKey: 'namerMode',
    nestedKey: 'namer',
    apiKeyKey: 'namerApiKey',
    baseKey: 'namerBaseUrl',
    modelKey: 'namerModel',
    marker: 'dsh.namer.mode',
    offBaseUrl: OFF_BASE_URLS.namer,
  },
  jev: {
    id: 'jev',
    label: 'Jev',
    envPrefix: 'HORON_JEV',
    modeKey: 'jevMode',
    nestedKey: 'jev',
    apiKeyKey: 'jevApiKey',
    baseKey: 'jevBaseUrl',
    modelKey: 'jevModel',
    marker: 'dsh.jev.mode',
    offBaseUrl: OFF_BASE_URLS.jev,
  },
})

export const OUTBOUND_SERVICES: readonly OutboundServiceId[] = ['embedding', 'namer', 'jev']

const text = (value: unknown): string =>
  typeof value === 'string' && value.trim() ? value.trim() : ''

/** base URL 的主机是不是回环（remote 模式下本地端点被宿主代理劫持的防线）。 */
export function isLoopbackBaseUrl(baseUrl: unknown): boolean {
  const raw = typeof baseUrl === 'string' ? baseUrl.trim() : ''
  if (raw === '') return false
  let host = ''
  try {
    host = new URL(raw).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0') return true
  return /^127(?:\.\d{1,3}){3}$/.test(host)
}

/**
 * 把回环并入用户的 `no_proxy` / `NO_PROXY`：只追加，不删用户的条目、不写 `process.env`。
 * 两个写法给同一份合并结果：urllib 只按小写 `no_proxy` 键读，用户可能只写了其中一种。
 */
export function loopbackNoProxyEnv(base: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const tokens: string[] = []
  const seen = new Set<string>()
  const add = (raw: string): void => {
    const token = raw.trim()
    if (token === '' || seen.has(token.toLowerCase())) return
    seen.add(token.toLowerCase())
    tokens.push(token)
  }
  for (const key of ['no_proxy', 'NO_PROXY']) {
    for (const token of (base[key] ?? '').split(',')) add(token)
  }
  for (const token of LOOPBACK_NO_PROXY) add(token)
  const merged = tokens.join(',')
  return { no_proxy: merged, NO_PROXY: merged }
}

const OFF_STATUS: OutboundStatus = {
  mode: 'off',
  configured: false,
  degraded: false,
  lastError: null,
  suppressed: 0,
}

/** 进程级状态：`/dsh-horon/_dsh/status` 与工具输出共用同一份（每个服务各一份）。 */
let states: Record<OutboundServiceId, OutboundStatus> = {
  embedding: { ...OFF_STATUS },
  namer: { ...OFF_STATUS },
  jev: { ...OFF_STATUS },
}

export function resetOutboundStatus(): void {
  states = { embedding: { ...OFF_STATUS }, namer: { ...OFF_STATUS }, jev: { ...OFF_STATUS } }
}

export function outboundStatus(): OutboundStatusMap {
  return { embedding: states.embedding, namer: states.namer, jev: states.jev }
}

/** 记下当前生效的三个服务设置（`/status` 的 `outbound` 段从这里读）。 */
export function setOutboundSettings(o: OutboundSettings): void {
  for (const id of OUTBOUND_SERVICES) {
    setServiceStatus(id, o[id])
  }
}

/** 只更新一个服务的 mode/configured（兼容层的 `setEmbeddingSettings` 用）。 */
export function setServiceStatus(id: OutboundServiceId, s: Pick<OutboundServiceSettings, 'mode' | 'configured'>): void {
  states[id] = { ...states[id], mode: s.mode, configured: s.configured }
}

/** 测试/内部用：直接改某个服务的状态。 */
export function primeOutboundStatus(id: OutboundServiceId, patch: Partial<OutboundStatus>): void {
  states[id] = { ...states[id], ...patch }
}

/** off 模式下被拦下、没发出去的一次调用（计数证明「挡过」）。 */
export function noteOutboundSuppressed(id: OutboundServiceId, count = 1): void {
  if (count <= 0) return
  states[id] = { ...states[id], suppressed: states[id].suppressed + count }
}

/** remote 模式真失败：degraded + lastError，不静默。 */
export function markOutboundFailure(id: OutboundServiceId, message: string): void {
  const reason = text(message) || 'unknown error'
  states[id] = { ...states[id], degraded: true, lastError: reason }
}

/** 配置里的模式：`<svc>Mode` 优先，嵌套 `<svc>.mode` 作兼容别名；只有明确写 remote 才开。 */
export function resolveServiceMode(
  config: MemoryConfig | undefined,
  id: OutboundServiceId,
): { mode: OutboundMode; explicit: boolean } {
  const c = (config ?? {}) as Record<string, unknown>
  const d = SERVICE_DESCRIPTORS[id]
  const flat = text(c[d.modeKey])
  const nested = text((c[d.nestedKey] as Record<string, unknown> | undefined)?.mode)
  const raw = flat || nested
  if (raw === '') return { mode: 'off', explicit: false }
  if (raw === 'remote') return { mode: 'remote', explicit: true }
  if (raw === 'off') return { mode: 'off', explicit: true }
  // 写错的值当 off 处理（不因为一个拼写错误就把请求放出去），由配置页/自检提示。
  return { mode: 'off', explicit: true }
}

/** 配置/环境里显式给的 key（不写进可编辑字段）。 */
function configuredKey(config: MemoryConfig | undefined, id: OutboundServiceId): string {
  const c = (config ?? {}) as Record<string, unknown>
  const d = SERVICE_DESCRIPTORS[id]
  const nested = (c[d.nestedKey] as Record<string, unknown> | undefined)?.apiKey
  return (
    text(nested) ||
    text(c[d.apiKeyKey]) ||
    text(process.env[`${d.envPrefix}_API_KEY`]) ||
    text(process.env.OPENROUTER_API_KEY)
  )
}

/**
 * 由配置 + 已解析的模型环境推出某个服务的设置。
 * `configured` 只表示「remote 模式下这个服务能真的用」：有 key，或 base URL 是回环（本地服务
 * 不需要 key）；off 模式永远是 false。
 */
export function serviceSettings(
  config: MemoryConfig | undefined,
  models: Readonly<Record<string, unknown>> | undefined,
  id: OutboundServiceId,
): OutboundServiceSettings {
  const c = (config ?? {}) as Record<string, unknown>
  const d = SERVICE_DESCRIPTORS[id]
  const nested = (c[d.nestedKey] as Record<string, unknown> | undefined) ?? {}
  const { mode, explicit } = resolveServiceMode(config, id)
  const fromModels = text(models?.[`${d.envPrefix}_API_KEY`])
  const apiKey = mode === 'remote' ? fromModels || configuredKey(config, id) : ''
  const baseUrl =
    mode === 'off'
      ? d.offBaseUrl
      : text(models?.[`${d.envPrefix}_BASE_URL`]) ||
        text(c[`${d.envPrefix}_BASE_URL`]) ||
        text(nested.baseUrl) ||
        text(c[d.baseKey])
  const model =
    text(models?.[`${d.envPrefix}_MODEL`]) ||
    text(c[`${d.envPrefix}_MODEL`]) ||
    text(nested.model) ||
    text(c[d.modelKey])
  const configured = mode === 'remote' && (apiKey !== '' || isLoopbackBaseUrl(baseUrl))
  return { service: id, mode, explicit, configured, apiKey, baseUrl, model }
}

/** 三个服务的设置（默认全 off）。 */
export function outboundSettings(
  config?: MemoryConfig | undefined,
  models?: Readonly<Record<string, unknown>> | undefined,
): OutboundSettings {
  return {
    embedding: serviceSettings(config, models, 'embedding'),
    namer: serviceSettings(config, models, 'namer'),
    jev: serviceSettings(config, models, 'jev'),
  }
}

/**
 * 把某个服务的策略写进 models 记录：off 钉死地址 + 清空 key；remote 写回显式 key/base/model。
 * models 是「子进程 env 的来源」，`modelEnv` 按 marker 施加同样的钉子（credential 刷新后再钉一次）。
 */
export function applyServicePolicy(models: Record<string, unknown>, s: OutboundServiceSettings): void {
  const d = SERVICE_DESCRIPTORS[s.service]
  models[d.marker] = s.mode
  const baseKey = `${d.envPrefix}_BASE_URL`
  const keyKey = `${d.envPrefix}_API_KEY`
  if (s.mode === 'off') {
    models[baseKey] = d.offBaseUrl
    models[keyKey] = ''
    models.OPENROUTER_API_KEY = ''
    return
  }
  if (s.apiKey !== '') models[keyKey] = s.apiKey
  if (s.baseUrl !== '') models[baseKey] = s.baseUrl
  if (s.model !== '') models[`${d.envPrefix}_MODEL`] = s.model
}

export function applyOutboundPolicy(models: Record<string, unknown>, o: OutboundSettings): void {
  for (const id of OUTBOUND_SERVICES) applyServicePolicy(models, o[id])
}

/** models 里的生效模式（没有 marker 表示调用方直接给了一份原始 env 映射：按原样透传）。 */
export function modeOf(
  models: Readonly<Record<string, unknown>> | undefined,
  id: OutboundServiceId,
): OutboundMode | undefined {
  const marker = models?.[SERVICE_DESCRIPTORS[id].marker]
  return marker === 'off' || marker === 'remote' ? marker : undefined
}

function baseOf(models: Readonly<Record<string, unknown>> | undefined, id: OutboundServiceId): string {
  const d = SERVICE_DESCRIPTORS[id]
  return text(models?.[`${d.envPrefix}_BASE_URL`]) || text(process.env[`${d.envPrefix}_BASE_URL`])
}

/** 这个服务是否需要在子进程里补回环 no_proxy（off 一律补；remote 仅回环 base 补）。 */
export function needsLoopbackProxy(
  models: Readonly<Record<string, unknown>> | undefined,
  id: OutboundServiceId,
): boolean {
  const mode = modeOf(models, id)
  const base = baseOf(models, id)
  if (mode === 'off') return true
  if (mode === 'remote') return isLoopbackBaseUrl(base)
  return isLoopbackBaseUrl(base)
}

/**
 * 某个服务在子进程 env 里的钉子（不含 no_proxy）。
 * 只有 off 需要钉子（把地址钉死、把 key 清空，压住 `.env` 与宿主环境里的旧值）；remote 的
 * base/key/model 已经由 `applyServicePolicy` 写进 models、`modelEnv` 原样透传，这里不再重复。
 */
export function servicePinsOf(
  models: Readonly<Record<string, unknown>> | undefined,
  id: OutboundServiceId,
): Record<string, string> {
  const d = SERVICE_DESCRIPTORS[id]
  const mode = modeOf(models, id)
  const baseKey = `${d.envPrefix}_BASE_URL`
  const keyKey = `${d.envPrefix}_API_KEY`
  if (mode === undefined) return {}
  if (mode === 'off') {
    return { [baseKey]: d.offBaseUrl, [keyKey]: '', OPENROUTER_API_KEY: '' }
  }
  return {}
}

/**
 * 子进程环境（`modelEnv` 调用）：三个服务各自按 marker 最后再钉一次；只要有一个服务 off 或
 * remote 指向回环，就把回环并入 `no_proxy`/`NO_PROXY`（双保险）。
 */
export function outboundEnvOf(models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const env: Record<string, string> = {}
  let loopback = false
  for (const id of OUTBOUND_SERVICES) {
    Object.assign(env, servicePinsOf(models, id))
    if (needsLoopbackProxy(models, id)) loopback = true
  }
  if (loopback) Object.assign(env, loopbackNoProxyEnv())
  return env
}

/** 某个服务自己的 env（兼容 `embeddingEnvOf`）：只含该服务的钉子与它的回环判断。 */
export function serviceEnvOf(
  models: Readonly<Record<string, unknown>> | undefined,
  id: OutboundServiceId,
): Record<string, string> {
  const env = servicePinsOf(models, id)
  if (needsLoopbackProxy(models, id)) Object.assign(env, loopbackNoProxyEnv())
  return env
}

/** 给子进程的显式模式标记（网关包装脚本读它；不写进 models 记录）。 */
export function outboundModeEnv(models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const env: Record<string, string> = {}
  for (const id of OUTBOUND_SERVICES) {
    const mode = modeOf(models, id)
    if (mode !== undefined) env[`DSH_HORON_${id.toUpperCase()}_MODE`] = mode
  }
  return env
}

/**
 * credential 刷新之后重新施加三个服务的策略（`applyHarnessConfigEnv` 会把新解析到的 key 写进
 * models/env）。返回刷新后的设置，供 `setOutboundSettings` 更新状态。
 */
export function applyOutboundGuard(
  models: Record<string, string>,
  env: Record<string, string> | undefined,
  o: OutboundSettings,
): OutboundSettings {
  const next: OutboundSettings = {
    embedding: guardOne(models, o.embedding),
    namer: guardOne(models, o.namer),
    jev: guardOne(models, o.jev),
  }
  applyOutboundPolicy(models, next)
  const pinned = new Set<string>()
  for (const id of OUTBOUND_SERVICES) {
    const d = SERVICE_DESCRIPTORS[id]
    pinned.add(`${d.envPrefix}_BASE_URL`)
    pinned.add(`${d.envPrefix}_API_KEY`)
  }
  pinned.add('OPENROUTER_API_KEY')
  for (const [key, value] of Object.entries(outboundEnvOf(models)) as [string, string][]) {
    // 钉子只写进 models（下一条 spawn 的来源）；no_proxy/NO_PROXY 只进子进程 env，不进 models 记录。
    if (pinned.has(key)) models[key] = value
    if (env !== undefined) env[key] = value
  }
  for (const id of OUTBOUND_SERVICES) {
    const s = next[id]
    const d = SERVICE_DESCRIPTORS[id]
    if (s.mode === 'remote' && s.apiKey !== '') {
      models[`${d.envPrefix}_API_KEY`] = s.apiKey
      if (env !== undefined) env[`${d.envPrefix}_API_KEY`] = s.apiKey
    }
  }
  return next
}

function guardOne(models: Record<string, string>, e: OutboundServiceSettings): OutboundServiceSettings {
  const d = SERVICE_DESCRIPTORS[e.service]
  const fromModels = (models[`${d.envPrefix}_API_KEY`] ?? '').trim()
  const apiKey = e.mode === 'remote' ? fromModels || e.apiKey : ''
  return {
    ...e,
    apiKey,
    configured: e.mode === 'remote' && (apiKey.trim() !== '' || isLoopbackBaseUrl(e.baseUrl)),
  }
}

/** `/status` 与 `/config` 共用的 `outbound` 段：进程级实测状态 + 当前生效设置。 */
export function outboundStatusOf(o: OutboundSettings | undefined): OutboundStatusMap {
  const live = outboundStatus()
  if (o === undefined) return live
  return {
    embedding: { ...live.embedding, mode: o.embedding.mode, configured: o.embedding.configured },
    namer: { ...live.namer, mode: o.namer.mode, configured: o.namer.configured },
    jev: { ...live.jev, mode: o.jev.mode, configured: o.jev.configured },
  }
}
