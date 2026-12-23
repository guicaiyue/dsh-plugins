// 门禁用例（坏样例）：diag.setLogger() 内部就是 registerGlobal('diag', …)（F5）。
import { diag } from '@opentelemetry/api'

export function install(logger: unknown): void {
  diag.setLogger(logger as never)
}
