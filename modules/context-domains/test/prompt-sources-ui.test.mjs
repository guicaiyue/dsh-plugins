import test from 'node:test'
import assert from 'node:assert/strict'
import { createJiti } from 'jiti'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('prompt panel keeps static sources visible without a session', async () => {
  const jiti = createJiti(import.meta.url, { jsx: true, fsCache: false })
  globalThis.React = React
  const { PromptPanel } = await jiti.import('../src/client/agents/PromptInjections.tsx')
  const html = renderToStaticMarkup(React.createElement(PromptPanel, {
    data: {
      presetId: 'standard', observedAt: new Date(0).toISOString(), complete: false,
      sessions: [], sections: [], messages: [],
      staticSources: [{ source: 'skill-catalog', plugin: 'skill-plugin', timing: '每轮', condition: '技能启用', status: 'possible' }],
      staticWarning: '正文需要会话观测',
    }, session: '', busy: false, error: '', presetId: 'standard', refresh() {}, setSession() {},
  }))
  assert.match(html, /静态来源/)
  assert.match(html, /skill-catalog/)
  assert.match(html, /正文需要会话观测/)
})
