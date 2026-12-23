// 门禁用例（坏样例）：必须被 check-no-global-tracer.mjs 抓出来。
// 这行是 V5 检查侧做实验时才用的写法，合包里出现一次就会把 DSH 自带那份的全局 provider 换掉。
import { trace } from '@opentelemetry/api'

export function install(provider: unknown): void {
  trace.setGlobalTracerProvider(provider as never)
}
