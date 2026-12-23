// 坏样例：可选链接收者 `x?.method()` / 可选调用 `x.method?.()` 也必须命中。
declare const connection: { requestRejection?: (req: string) => unknown } | undefined
declare const tools: { definitions?: () => unknown } | undefined
declare const ReactDOM: { render?: (a: unknown, b: unknown) => void } | undefined
declare const node: { findDOMNode?: () => unknown } | undefined

export function callOptional(): void {
  connection?.requestRejection('req')
  connection.requestRejection?.('req')
  tools?.definitions()
  tools?.definitions?.()
  ReactDOM?.render(null, null)
  node?.findDOMNode()
}
