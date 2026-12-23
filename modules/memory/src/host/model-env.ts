// Horon source model environment variables, passed through unchanged.
// API keys are resolved from DSH's native credentials seam at runtime.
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
    const value = typeof m[key] === 'string' ? (m[key] as string).trim() : ''
    if (value) env[key] = value
  }
  return env
}
