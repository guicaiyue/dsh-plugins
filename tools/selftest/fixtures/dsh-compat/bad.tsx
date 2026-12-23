// 坏样例（TSX）：四条 DSH 兼容规则各命中一处，验证 -tsx 规则。
declare const connection: { requestRejection(req: string): unknown }
declare const tools: { definitions(): unknown }
declare const ReactDOM: { render(node: unknown, container: unknown): void }
declare const node: { findDOMNode(): unknown }

export function callRemovedApis(): unknown {
  connection.requestRejection('req')
  tools.definitions()
  ReactDOM.render(node, node)
  return node.findDOMNode()
}
