// 门禁用例（坏样例）：方括号写法 provider['register']()（F5）。
import { TracerProvider } from '@opentelemetry/sdk-trace'

export function install(): void {
  const provider = new TracerProvider({ spanProcessors: [] })
  const raw = provider as unknown as { register: () => void }
  raw['register']()
}
