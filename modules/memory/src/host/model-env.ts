// Horon source model environment variables, passed through unchanged.
// API keys are resolved from DSH's native credentials seam at runtime.
import { embeddingEnvOf } from './embedding.ts'
 
export const MODEL_ENV_KEYS = Object.freeze([
  'HORON_EMBEDDING_BASE_URL',
  'HORON_EMBEDDING_MODEL',
  'HORON_EMBEDDING_DIMENSIONS',
  'HORON_NAMER_BASE_URL',
  'HORON_NAMER_MODEL',
  'HORON_JEV_BASE_URL',
  'HORON_JEV_MODEL',
] as const)

export const MODEL_SECRET_KEYS = Object.freeze([
  'HORON_EMBEDDING_API_KEY',
  'HORON_NAMER_API_KEY',
  'HORON_JEV_API_KEY',
] as const)

export type ModelEnvKey = (typeof MODEL_ENV_KEYS)[number] | (typeof MODEL_SECRET_KEYS)[number]

export function modelEnv(models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const m = models ?? {}
  const env: Record<string, string> = {}
  for (const key of [...MODEL_ENV_KEYS, ...MODEL_SECRET_KEYS]) {
    // 显式写进 models 的空串也要透传：上游 `load_dotenv(override=False)` 只跳过「env 里已经有」
    // 的变量，空串也算有——off 模式靠这一点挡住 `~/.horon/.env` 里的旧 key 复活。
    if (!(key in m)) continue
    const value = typeof m[key] === 'string' ? (m[key] as string).trim() : ''
    if (value !== '' || m[key] === '') env[key] = value
  }
  // 最后再叠一层嵌入策略：credential 刷新可能刚把 key 写进 models，钉子必须是最后一步。
  Object.assign(env, embeddingEnvOf(m))
  return env
}
