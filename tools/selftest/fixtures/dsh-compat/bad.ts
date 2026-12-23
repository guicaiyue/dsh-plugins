// 坏样例：四条 DSH 兼容规则各命中一处真实的旧 API 调用。
declare const connection: { requestRejection(req: string): unknown }
declare const tools: { definitions(): unknown }
declare const ReactDOM: { render(node: unknown, container: unknown): void }
declare const node: { findDOMNode(): unknown }

export function callRemovedApis(): void {
  connection.requestRejection('req')
  tools.definitions()
  ReactDOM.render(node, node)
  node.findDOMNode()
}
