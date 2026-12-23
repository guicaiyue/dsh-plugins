// 坏样例（JS）：四条 DSH 兼容规则各命中一处，验证 -js 规则。
const connection = { requestRejection(req) { return req } }
const tools = { definitions() { return 0 } }
const ReactDOM = { render(node, container) { return [node, container] } }
const node = { findDOMNode() { return null } }

export function callRemovedApis() {
  connection.requestRejection('req')
  tools.definitions()
  ReactDOM.render(node, node)
  node.findDOMNode()
}
