// 门禁用例（坏样例）：context.setGlobalContextManager() 同样写全局注册表（F5）。
import { context } from '@opentelemetry/api'

export function install(manager: unknown): void {
  context.setGlobalContextManager(manager as never)
}
