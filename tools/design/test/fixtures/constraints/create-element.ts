// Fixture: React createElement / h calls (not document.createElement).
import { createElement, h } from 'react'

export const a = createElement('button', { className: 'demopage-btn' })
export const b = h('select', {
  style: { fontSize: 15, color: '#abcdef', borderRadius: 8 },
  className: 'demopage-pill',
})
export const c = h('div', { role: 'dialog' })
