/**
 * 嵌入（向量）外发策略层：默认 off（零外发、不阻塞本地读写），显式 remote 才真的发出去。
 *
 * 为什么需要这一层（锁定上游 99ae275e 的三条事实，均已核对源码）：
 *   ① `backend/llm.py:199-219` 的 `_post_json`：key 为空时**只是不发 Authorization 头、照样发
 *     请求**（`if api_key: headers["Authorization"] = …`），并没有「没 key 就先抛错」。
 *     所以「把 key 清空」≠「零外发」：写 `when_to_read` 仍会对默认地址 openrouter.ai 发一次
 *     请求，隔离复核的 `Post-commit hook failed: <urlopen error …>` 就是这么来的。
 *   ② `backend/_db_common.py:210-220` 把后置钩子的异常吞成 `_logger.warning("Post-commit
 *     hook failed: %s")`——写操作照样 `Success.`，验收会把「写成功了」当成功。
 *   ③ `backend/llm.py:84-88` 的 `_endpoint` 读 `HORON_{EMBEDDING,NAMER,JEV}_BASE_URL`
 *     （空则用默认 OpenRouter 地址），所以**显式 base URL 是被上游支持的**；
 *     `backend/env_file.py:32-33,62-72` 读 `.env` 前会把旧名 `OPENROUTER_API_KEY` 改写成
 *     `HORON_*_API_KEY`；`load_dotenv(override=False)` 意味着「进程 env 里已有（空值也算）
 *     同名变量」时文件值不生效。
 *
 * 策略（只动集成层，不改上游源码）：
 *   - `off`（默认/未配置）：spawn 前把子进程环境钉死——`HORON_EMBEDDING_BASE_URL` 指向
 *     **非网络 scheme** `off://embedding.invalid`（`urllib.request.urlopen` 在 `unknown url type`
 *     处立刻抛错：**不建 socket、不读代理、不等待**），`HORON_EMBEDDING_API_KEY` /
 *     `OPENROUTER_API_KEY` 清成空串（空串也算「已有变量」，挡住 `.env` 里的旧 key 复活）。
 *     本地读写、检索、审核/回退全都不受影响。
 *   - 为什么不再用「本机不可达回环 `http://127.0.0.1:1`」（F1a 修掉的缺陷）：urllib 会读
 *     `http_proxy`/`HTTP_PROXY`/`all_proxy`/`ALL_PROXY` 等宿主代理变量；宿主设了代理而
 *     `no_proxy` 没排除 127.0.0.1 时，请求以绝对 URL 发给代理，**完整 `when_to_read` 文本就出
 *     本机了**（用户实测：无代理 0 条 / 有代理且无 no_proxy 1 条带全文 / no_proxy 排除回环 0 条）。
 *     off 现在根本不建连接，代理与 `no_proxy` 怎么配都发不出去；同时再补一层 `no_proxy`/
 *     `NO_PROXY` 合并回环做双保险（只追加回环，不改用户外部代理用法、不改用户 env）。
 *   - `remote`（必须显式配置才开）：把配置的 base URL / key / model 原样透传，行为与上游一致。
 *     若 base URL 的主机是回环（本地 llama.cpp / 自建网关），同样合并 `no_proxy`/`NO_PROXY`
 *     排除回环，免得本地端点被宿主代理劫持；外部端点不注入，用户代理怎么用还怎么用。
 *   - 上游 stderr 里的 `Post-commit hook failed` 行由 `takeEmbeddingFailures` 收走：
 *     remote 模式记 `lastError` + `degraded`，并在工具输出补一句「向量未写入 + 原因」；
 *     off 模式是预期内的（`unknown url type: off`，请求没离开进程），只计数，不污染工具输出、
 *     不标 degraded。
 *
 * 未实现/未验（如实写）：上游只有「按服务配置 base URL」，没有单独给嵌入用的「禁用嵌入」
 * 开关；插件不动上游源码，所以 off 靠的是一个上游解析不了的 scheme（而不是上游的开关）。
 * 回归见 `embedding.test.mjs` 的「代理外发回归（F1a）」：off 在 13 组代理变量下代理收到 0 条、
 * 且失败原因是 `unknown url type: off`（没有任何指向 127.0.0.1:1 的连接尝试）。
 */
import type { EmbeddingMode, EmbeddingSettings, EmbeddingStatus, MemoryConfig } from './types.ts'

/**
 * off 模式钉住的嵌入地址：非网络 scheme。上游 `_post_json` 的 `urllib.request.urlopen` 在
 * `unknown url type` 处立刻抛错（实测 ~3ms），不建 socket、不读代理环境变量，所以「不发送」
 * 不依赖端口拒绝，也不受宿主 `http_proxy`/`no_proxy` 影响。
 */
export const OFF_BASE_URL = 'off://embedding.invalid'

/** 回环排除项（no_proxy 合并用）：IPv4 回环、`localhost`、IPv6 回环两种写法。 */
export const LOOPBACK_NO_PROXY = ['127.0.0.1', 'localhost', '::1', '[::1]'] as const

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

/** 模式在 models 记录里的内部标记（不进子进程 env；`modelEnv` 只透传上游认识的那几个名字）。 */
export const EMBEDDING_MODE_MARKER = 'dsh.embedding.mode'

/** 上游会读/会迁移的嵌入 key 名（off 模式全部清成空串，挡住 `.env` 与宿主环境里的旧值）。 */
export const EMBEDDING_KEY_NAMES = ['HORON_EMBEDDING_API_KEY', 'OPENROUTER_API_KEY'] as const

const OFF_STATUS: EmbeddingStatus = {
  mode: 'off',
  configured: false,
  degraded: false,
  lastError: null,
  suppressed: 0,
}

/** 进程级状态：`/dsh-horon/_dsh/status` 与工具输出共用同一份（与 `stats.ts` 同形）。 */
let state: EmbeddingStatus = { ...OFF_STATUS }

export function resetEmbeddingStatus(): void {
  state = { ...OFF_STATUS }
}

export function embeddingStatus(): EmbeddingStatus {
  return state
}

/** 记下当前生效的嵌入配置（`/status` 的 `embedding` 段从这里读）。 */
export function setEmbeddingSettings(e: EmbeddingSettings): void {
  state = { ...state, mode: e.mode, configured: e.configured }
}

/** 测试用：直接塞一份状态。 */
export function primeEmbeddingStatus(patch: Partial<EmbeddingStatus>): void {
  state = { ...state, ...patch }
}

const text = (value: unknown): string =>
  typeof value === 'string' && value.trim() ? value.trim() : ''

/** 配置里的模式：`embeddingMode` 优先，`embedding.mode` 作兼容别名；只有明确写 remote 才开。 */
export function resolveEmbeddingMode(config?: MemoryConfig | undefined): { mode: EmbeddingMode; explicit: boolean } {
  const c = config ?? {}
  const flat = text(c.embeddingMode)
  const nested = text((c.embedding as Record<string, unknown> | undefined)?.mode)
  const raw = flat || nested
  if (raw === '') return { mode: 'off', explicit: false }
  if (raw === 'remote') return { mode: 'remote', explicit: true }
  if (raw === 'off') return { mode: 'off', explicit: true }
  // 写错的值当 off 处理（不因为一个拼写错误就把请求放出去），由配置页/自检提示。
  return { mode: 'off', explicit: true }
}

/** 配置里显式给的 key（不写进可编辑字段，只能从 profile patch 或环境读）。 */
function configuredKey(config?: MemoryConfig | undefined): string {
  const c = config ?? {}
  const nested = (c.embedding as Record<string, unknown> | undefined)?.apiKey
  return text(nested) || text(c.embeddingApiKey) || text(process.env.HORON_EMBEDDING_API_KEY) || text(process.env.OPENROUTER_API_KEY)
}

/**
 * 由配置 + 已解析的模型环境推出嵌入设置。
 * `configured` 只表示「remote 模式下能拿到 key」；off 模式永远是 false。
 */
export function embeddingSettings(
  config?: MemoryConfig | undefined,
  models?: Readonly<Record<string, unknown>> | undefined,
): EmbeddingSettings {
  const { mode, explicit } = resolveEmbeddingMode(config)
  const fromModels = text(models?.HORON_EMBEDDING_API_KEY)
  const apiKey = mode === 'remote' ? fromModels || configuredKey(config) : ''
  const baseUrl = mode === 'off' ? OFF_BASE_URL : text(models?.HORON_EMBEDDING_BASE_URL) || text(config?.HORON_EMBEDDING_BASE_URL)
  return {
    mode,
    explicit,
    configured: mode === 'remote' && apiKey !== '',
    apiKey,
    baseUrl,
    model: text(models?.HORON_EMBEDDING_MODEL) || text(config?.HORON_EMBEDDING_MODEL),
  }
}

/**
 * 把嵌入策略写进 models 记录：off 模式钉死地址 + 清空 key；remote 模式写回显式 key。
 * models 是「子进程 env 的来源」，`modelEnv` 按 marker 施加同样的钉子（credential 刷新后再钉一次）。
 */
export function applyEmbeddingPolicy(
  models: Record<string, unknown>,
  e: EmbeddingSettings,
): void {
  models[EMBEDDING_MODE_MARKER] = e.mode
  if (e.mode === 'off') {
    models.HORON_EMBEDDING_BASE_URL = OFF_BASE_URL
    for (const key of EMBEDDING_KEY_NAMES) models[key] = ''
    return
  }
  if (e.apiKey !== '') models.HORON_EMBEDDING_API_KEY = e.apiKey
  if (e.baseUrl !== '') models.HORON_EMBEDDING_BASE_URL = e.baseUrl
}

/** models 里的生效模式（没有 marker 表示调用方直接给了一份原始 env 映射：按原样透传）。 */
export function embeddingModeOf(models?: Readonly<Record<string, unknown>> | undefined): EmbeddingMode | undefined {
  const marker = models?.[EMBEDDING_MODE_MARKER]
  return marker === 'off' || marker === 'remote' ? marker : undefined
}

/**
 * 子进程嵌入环境（`modelEnv` 调用）：off 模式在这里最后再钉一次——credential 刷新可能刚把
 * key 写回 models，钉子必须是「最后一步」才不会漏。
 * 同时补 `no_proxy`/`NO_PROXY`（双保险）：off 一律补回环；remote 只在 base URL 是回环时补。
 * 没有 marker（调用方直接给原始 models 映射）时，只对指向回环的显式 base URL 补 no_proxy。
 */
export function embeddingEnvOf(models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const mode = embeddingModeOf(models)
  const baseUrl = text(models?.HORON_EMBEDDING_BASE_URL) || text(process.env.HORON_EMBEDDING_BASE_URL)
  if (mode === undefined) {
    return isLoopbackBaseUrl(baseUrl) ? loopbackNoProxyEnv() : {}
  }
  if (mode === 'off') {
    return {
      HORON_EMBEDDING_BASE_URL: OFF_BASE_URL,
      HORON_EMBEDDING_API_KEY: '',
      OPENROUTER_API_KEY: '',
      ...loopbackNoProxyEnv(),
    }
  }
  // remote：外部端点（openrouter 等）不注入 no_proxy，用户代理用法原样保留。
  return isLoopbackBaseUrl(baseUrl) ? loopbackNoProxyEnv() : {}
}

/**
 * credential 刷新之后重新施加策略（`applyHarnessConfigEnv` 会把新解析到的 key 写进 models/env）。
 * 返回刷新后的设置，供 `setEmbeddingSettings` 更新状态。
 */
export function applyEmbeddingGuard(
  models: Record<string, string>,
  env: Record<string, string> | undefined,
  e: EmbeddingSettings,
): EmbeddingSettings {
  // credential 刷新可能刚把 key 写进 models：remote 模式的 apiKey/configured 要以刷新后的值为准。
  // 两种来源都可能为空：`applyHarnessConfigEnv` 会先把 `HORON_*_API_KEY` 从 models/env 里删掉
  // 再写回 credentials 解析到的值；配置里显式写的 key（`e.apiKey`）在没用 credentials 时要留住。
  const fromModels = (models.HORON_EMBEDDING_API_KEY ?? '').trim()
  const apiKey = e.mode === 'remote' ? fromModels || e.apiKey : ''
  const next: EmbeddingSettings = {
    ...e,
    apiKey,
    configured: e.mode === 'remote' && apiKey.trim() !== '',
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
    state = { ...state, suppressed: state.suppressed + failures.length }
    return { text: cleaned, failures, note: undefined }
  }
  state = { ...state, degraded: true, lastError: reason }
  return {
    text: cleaned,
    failures,
    note: `向量未写入：${reason === '' ? 'Post-commit hook failed' : reason}（本地读写已提交；嵌入为 remote 模式，请检查 key / base URL / 网络）`,
  }
}
