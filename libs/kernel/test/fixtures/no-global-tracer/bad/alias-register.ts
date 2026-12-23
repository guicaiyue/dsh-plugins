// 门禁用例（坏样例）：别名上的 .register()——第一版逐行匹配抓不到（F5）。
// （`as` 是为了让坏样例本身也能过 tsc：SDK 2.11 的 TracerProvider 类型上没有 register 方法。）
import { TracerProvider } from '@opentelemetry/sdk-trace'

export function install(): void {
  const provider = new TracerProvider({ spanProcessors: [] })
  const p = provider as unknown as { register(): void }
  p.register()
}
