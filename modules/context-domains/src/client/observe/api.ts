/** 入口发布的 `__dshContextDomainsKit.call` 的最小结构签名（不 import kit 模块，避免块间依赖）。 */
interface ObserveKit {
  call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T>
}

/**
 * 本页自己的请求桥：调入口发布的 `__dshContextDomainsKit.call`（与 agents/api.ts 的 contextRequest 同一通道）。
 * 不跨页面块 import 运行时值，避免打包出不含 React 的共享块（见 kit/index.ts 顶部说明）。
 */
export function contextRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const kit = (globalThis as typeof globalThis & { __dshContextDomainsKit?: ObserveKit }).__dshContextDomainsKit
  if (kit === undefined) return Promise.reject(new Error('环境调控浏览器入口尚未就绪。'))
  return kit.call<T>(path, body, signal)
}

export function errorMessage(cause: unknown): string {
  // 跨 realm（vm / iframe）或 DOMException 不保证 instanceof 本 realm Error，优先读 message 字段。
  if (typeof cause === 'object' && cause !== null && typeof (cause as { message?: unknown }).message === 'string' && (cause as { message: string }).message !== '') {
    return (cause as { message: string }).message
  }
  return typeof cause === 'string' && cause !== '' ? cause : '请求未完成。'
}

export function formatDate(value: string | number | undefined): string {
  if (value === undefined) return '未读取'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '未读取' : date.toLocaleString()
}
