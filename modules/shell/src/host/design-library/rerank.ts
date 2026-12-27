/**
 * 可选语义重排的独立适配接口（默认关闭，不联网）。
 *
 * 上游 `lib/embedding.js` 默认跳过，但一旦用户在 `config.json` 里启用，就会把 query 与候选摘要发到
 * 配置的 OpenAI 兼容端点（外发）。本仓**不移植**那份实现：这里只留一个独立适配接口与默认关闭的配置，
 * 不读配置文件、不发任何网络请求，也不接进 `searchDesigns`（搜索默认完全本地）。
 *
 * 以后若要接本地 WASM / 自托管向量：实现方显式注册 `SemanticRerankAdapter`，并显式构造
 * `{ enabled: true, adapterId }` 配置传进来；缺配置、`enabled` 不是 `true` 或找不到适配器时一律
 * 视为「功能关闭」，沿用本地检索顺序。
 */
import type { DesignMeta } from './types.ts'

export interface SemanticRerankInput {
  readonly query: string
  readonly candidates: readonly DesignMeta[]
  readonly limit: number
}

export interface SemanticRerankAdapter {
  readonly id: string
  /** 返回按相关度排序的 id 列表；返回 null 表示放弃重排、沿用本地结果。 */
  rerank(input: SemanticRerankInput): Promise<readonly string[] | null>
}

export interface SemanticRerankConfig {
  readonly enabled: boolean
  readonly adapterId?: string | undefined
}

/** 默认配置：关闭。没有任何网络默认值，也没有默认端点。 */
export const SEMANTIC_RERANK_DEFAULT_CONFIG: SemanticRerankConfig = Object.freeze({ enabled: false })

/** 适配器登记表：只有显式注册 + 显式启用才解析出适配器，否则返回 null（= 关闭）。 */
export class SemanticRerankRegistry {
  private readonly adapters = new Map<string, SemanticRerankAdapter>()

  register(adapter: SemanticRerankAdapter): () => void {
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) === adapter) this.adapters.delete(adapter.id)
    }
  }

  resolve(config: SemanticRerankConfig = SEMANTIC_RERANK_DEFAULT_CONFIG): SemanticRerankAdapter | null {
    if (config.enabled !== true) return null
    const id = config.adapterId
    if (typeof id !== 'string' || id === '') return null
    return this.adapters.get(id) ?? null
  }
}
