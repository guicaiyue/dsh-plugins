// 门禁用例（好样例）：自己建 provider、只挂自己的导出器，**不注册全局**。
import { TracerProvider } from '@opentelemetry/sdk-trace'

export function makeProvider(): TracerProvider {
  const provider = new TracerProvider({ spanProcessors: [] })
  const tracer = provider.getTracer('fixture-good')
  const span = tracer.startSpan('ok')
  span.end()
  return provider
}
