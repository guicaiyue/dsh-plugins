// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Reading } from '../../src/client/reading.js'
import { createProject, emptyGitSnapshot } from '../../src/shared/types.js'

const now = '2027-01-02T00:00:00.000Z'
const project = {
  ...createProject({ id: 'p', name: 'demo', repoPath: '/demo', now, git: emptyGitSnapshot(now) }),
  concepts: [
    { id: 'other', name: '其他图概念', summary: '', evidence: ['other.ts'], tags: [], updatedAt: now },
    { id: 'store', name: '台账', summary: '合并更新', evidence: ['store.ts:10'], tags: [], updatedAt: now },
  ],
}
const diagram = { ...project.diagrams.structure, conceptIds: ['missing', 'store', 'store'] }

test('跨域时只保留本图引用的概念和证据，缺失或重复引用不扩展至全项目', () => {
  const frame = { current: document.createElement('iframe') }
  Object.defineProperty(frame.current, 'contentDocument', { get() { throw new DOMException('blocked', 'SecurityError') } })
  const { rerender, container } = render(<Reading project={project} diagram={diagram} frame={frame} />)
  expect(screen.getByText('台账')).toBeDefined()
  expect(screen.getByText('合并更新')).toBeDefined()
  expect(screen.getByText('store.ts:10')).toBeDefined()
  expect(screen.queryByText('其他图概念')).toBeNull()
  expect(screen.queryByText('other.ts')).toBeNull()
  rerender(<Reading project={project} diagram={project.diagrams.domain} frame={frame} />)
  expect(container.firstChild).toBeNull()
})

test('独立侧栏中的阅读区使用限域布局，已导航到其他地址的 iframe 不提供节点', () => {
  const current = document.createElement('iframe')
  current.src = '/preview/current'
  const stale = document.implementation.createHTMLDocument()
  stale.body.innerHTML = '<div class="diagram-container"><svg><g data-node-id="旧图节点" /></svg></div>'
  Object.defineProperty(current, 'contentDocument', { value: stale })
  const { container } = render(<section className="dap-rail dsh-ds">
    <Reading project={project} diagram={diagram} frame={{ current }} />
  </section>)
  expect(screen.queryByText('旧图节点')).toBeNull()
  expect(getComputedStyle(container.querySelector('.dap-reading')!).overflowWrap).toBe('anywhere')
})

test('读取主图节点和关系，合并拆分线段，定位复用模板键盘聚焦，重载后清除旧图', () => {
  const frame = { current: document.createElement('iframe') }
  document.body.append(frame.current)
  try {
    const { container } = render(<Reading project={project} diagram={project.diagrams.domain} frame={frame} />)
    const doc = frame.current.contentDocument!
    doc.body.innerHTML = `<div class="diagram-container"><svg>
      <g data-node-id="a" data-node-label="入口" data-node-detail="&lt;img src=x&gt;" role="button" aria-pressed="false" />
      <g data-node-id="b" data-node-label="存储" data-node-sublabel="写入台账" />
      <path data-edge-from="a" data-edge-to="b" data-edge-key="0" />
      <g data-edge-from="a" data-edge-to="b" data-edge-key="0" data-edge-label="提交" />
      <path data-edge-from="a" data-edge-to="x" data-edge-label="缺少终点" />
    </svg></div><svg><g data-node-id="x" data-node-label="缩略图" /></svg>`
    const keydown = vi.fn()
    doc.querySelector('svg')!.addEventListener('keydown', keydown)
    fireEvent.load(frame.current)
    expect(screen.getByText('入口 → 存储')).toBeDefined()
    expect(screen.getByText('提交')).toBeDefined()
    expect(screen.getByText('写入台账')).toBeDefined()
    expect(screen.queryByText('缺少终点')).toBeNull()
    expect(screen.queryByText('缩略图')).toBeNull()
    expect(screen.getByText('<img src=x>')).toBeDefined()
    expect(container.querySelector('img')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '图中定位' }))
    expect(keydown).toHaveBeenCalledWith(expect.objectContaining({ key: 'Enter' }))
    doc.body.replaceChildren()
    fireEvent.load(frame.current)
    expect(container.firstChild).toBeNull()
  } finally {
    frame.current.remove()
  }
})
