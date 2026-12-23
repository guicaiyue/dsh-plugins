// 好样例：旧 API 名只出现在注释和字符串里，都不是调用，必须 0 命中。
// connection.requestRejection(req) / tools.definitions() / ReactDOM.render(root) / findDOMNode(node)
export const commentSample =
  'connection.requestRejection(req); tools.definitions(); ReactDOM.render(root); findDOMNode(node)'

export const templateSample =
  `connection.requestRejection(req) tools.definitions() ReactDOM.render(root) findDOMNode(node)`
