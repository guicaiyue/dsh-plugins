import test from 'node:test'
import assert from 'node:assert/strict'
import { createJiti } from 'jiti'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('prompt panel renders session snapshot sections and cumulative injections without fetching', async () => {
  const jiti = createJiti(import.meta.url, { jsx: true, fsCache: false })
  globalThis.React = React
  const { PromptPanel } = await jiti.import('../src/client/agents/PromptInjections.tsx')
  const html = renderToStaticMarkup(React.createElement(PromptPanel, {
    presetId: 'standard',
    state: {
      busy: false, error: '', refresh() {}, selectSession() {},
      data: {
        presetId: 'standard', observedAt: new Date(0).toISOString(), complete: true, reasons: [],
        session: { sessionId: 's1', title: '快照会话', main: true, running: false, presetId: 'standard', lastRequestAt: 1 },
        sessions: [{ sessionId: 's1', main: true, running: false, lastRequestAt: 1 }],
        detail: {
          systemPrompt: { complete: true, reasons: [], activeCount: 1, activeBytes: 4, items: [
            { name: 'persona:prefix', source: '@deepseek-ai/dsh-persona', state: 'active', order: 100, bytes: 4, text: '你好世界' },
          ] },
          injections: { complete: true, reasons: [], unrecognizedCount: 0, groupMessageCounts: { context: 2, notice: 0, unclassified: 0 }, messages: [
            { kind: 'time-context', label: '时间上下文', category: 'context', sourcePlugin: 't', time: 1, bytes: 3, text: 'T1' },
            { kind: 'time-context', label: '时间上下文', category: 'context', sourcePlugin: 't', time: 2, bytes: 3, text: 'T2' },
          ] },
          tools: { complete: true, reasons: [], headerCount: 1, items: [] },
          mcp: { complete: true, reasons: [], hostAvailable: true, resourceServers: [], items: [] },
          skills: { complete: true, reasons: [], incomplete: false, items: [] },
        },
      },
    },
  }))
  assert.match(html, /来自最近会话的请求快照/)
  assert.match(html, /快照会话/)
  assert.match(html, /系统提示词 · 1 段生效/)
  assert.match(html, /persona:prefix/)
  assert.match(html, /共 2 条消息（2 段正文）/)
  assert.match(html, /同类型多次注入不合并/)
})
