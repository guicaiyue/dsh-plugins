// 门禁用例（坏样例）：跨行的 provider\n  .register(——第一版逐行匹配抓不到（F5）。
import { TracerProvider } from '@opentelemetry/sdk-trace'

export function install(): void {
  const tracerProvider = new TracerProvider({ spanProcessors: [] }) as unknown as { register(): void }
  tracerProvider
    .register()
}
