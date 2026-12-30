// 会话观测测试共用事件构造小工具（非测试文件）。

export const sys = (sections, texts, extra = {}, time = 1000) => ({
  type: 'system/message',
  time,
  data: { message: { content: texts.map((text) => ({ type: 'text', text })), source: { kind: 'system-prompt', sections, ...extra } } },
})
export const userMsg = (source, texts, time = 2000) => ({
  type: 'user/message',
  time,
  data: { role: 'user', content: texts.map((text) => ({ type: 'text', text })), source },
})
export const header = (reason, tools, time = 3000) => ({
  type: 'request/header',
  time,
  data: { reason, header: { config: { provider: 'p', model: 'm' }, tools } },
})
export const baseInput = (extra = {}) => ({
  sessionId: 'session-1', mcpHost: { available: false, reason: '测试无 mcpManager' }, ...extra,
})
