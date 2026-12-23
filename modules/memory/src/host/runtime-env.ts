/** 凭证刷新：把解析出的 `HORON_*_API_KEY` 写进模型 env（不动非密钥字段）。 */
import { MODEL_SECRET_KEYS } from './model-env.ts'

export function applyHarnessConfigEnv(
  models: Record<string, string>,
  env: Record<string, string> | undefined,
  values: Record<string, string>,
): void {
  for (const key of MODEL_SECRET_KEYS) delete models[key]
  Object.assign(models, values)
  if (env !== undefined) {
    for (const key of MODEL_SECRET_KEYS) delete env[key]
    Object.assign(env, values)
  }
}
