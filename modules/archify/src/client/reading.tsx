import { useEffect, useState, type ReactElement, type RefObject } from 'react'
import { Badge, Button, Text } from '@dsh-harness/ui-react'
import type { DiagramState, Project } from '../shared/types.js'

const CSS = `
.dsh-ds .dap-reading { width:100%; max-width:72ch; min-width:0; margin-inline:auto; box-sizing:border-box; padding:var(--sp-5) var(--sp-4); overflow-wrap:anywhere; }
.dsh-ds .dap-reading section + section { margin-top:var(--sp-6); }
.dsh-ds .dap-reading header { display:flex; align-items:center; flex-wrap:wrap; gap:var(--sp-2); }
.dsh-ds .dap-reading article { display:grid; grid-template-columns:minmax(0,1fr); gap:var(--sp-1); padding-block:var(--sp-3); }
.dsh-ds .dap-reading article + article { border-top:1px solid var(--border); }
.dsh-ds .dap-reading article header { justify-content:space-between; }
.dsh-ds .dap-reading code { color:var(--text-2); font-size:var(--fs-xs); }
`

interface Entry {
  id: string
  label: string
  detail: string
  target?: Element
}

interface Graph {
  nodes: Entry[]
  edges: Entry[]
}

// 只取主图的文本属性，不执行产物脚本、不把标签或节点 ID 拼入 HTML / 选择器。
function readGraph(frame: HTMLIFrameElement): Graph | null {
  const doc = frame.contentDocument
  if (!doc || (frame.src && doc.URL.split('#')[0] !== frame.src.split('#')[0])) return null
  const svg = doc.querySelector('.diagram-container > svg')
  if (!svg) return null
  const nodes = new Map<string, Entry>()
  const edges = new Map<string, Entry>()
  for (const el of svg.querySelectorAll('[data-node-id]')) {
    const id = el.getAttribute('data-node-id')
    if (!id || nodes.has(id)) continue
    const label = el.getAttribute('data-node-label') || el.getAttribute('aria-label')?.replace(/^Focus\s+/, '') || id
    const detail = el.getAttribute('data-node-detail') || el.getAttribute('data-node-sublabel') || ''
    nodes.set(id, { id, label, detail, ...(el.matches('g[aria-pressed]') ? { target: el } : {}) })
  }
  for (const el of svg.querySelectorAll('[data-edge-from][data-edge-to]')) {
    const from = nodes.get(el.getAttribute('data-edge-from') ?? '')
    const to = nodes.get(el.getAttribute('data-edge-to') ?? '')
    if (!from || !to) continue
    // 一条线在 SVG 中可能分成路径、箭头和标签等多个片段。
    const label = el.getAttribute('data-edge-label')
    const id = el.getAttribute('data-edge-key') || el.getAttribute('data-edge-id') || JSON.stringify([from.id, to.id, label])
    const detail = [label, el.getAttribute('data-edge-detail')].filter(Boolean).join(' · ')
    if (!edges.has(id) || detail.length > (edges.get(id)?.detail.length ?? 0)) {
      edges.set(id, { id, label: `${from.label} → ${to.label}`, detail })
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

function reveal(frame: HTMLIFrameElement | null, target: Element): void {
  if (!frame || !target.isConnected || frame.contentDocument !== target.ownerDocument) return
  // 走模板已有的键盘聚焦行为，避免模拟点击触发钻取或链接跳转。
  if (target.getAttribute('aria-pressed') !== 'true') {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  }
  frame.scrollIntoView?.({ block: 'nearest' })
}

export function Reading({ project, diagram, frame }: {
  project: Pick<Project, 'id' | 'concepts'>
  diagram: DiagramState
  frame: RefObject<HTMLIFrameElement | null>
}): ReactElement | null {
  const [graph, setGraph] = useState<Graph | null>(null)
  const [focused, setFocused] = useState<Entry>()
  useEffect(() => {
    const iframe = frame.current
    let observer: MutationObserver | undefined
    const update = (): void => {
      observer?.disconnect()
      setFocused(undefined)
      try {
        const next = iframe ? readGraph(iframe) : null
        setGraph(next)
        if (!next) return
        const sync = () => setFocused(next.nodes.find(node => node.target?.getAttribute('aria-pressed') === 'true'))
        observer = new MutationObserver(sync)
        for (const {target} of next.nodes) {
          if (target) observer.observe(target, {attributes:true, attributeFilter:['aria-pressed']})
        }
        sync()
      } catch {
        // 跨域、沙箱或旧产物不可读时，仍可阅读台账中本图引用的概念。
        setGraph(null)
      }
    }
    iframe?.addEventListener('load', update)
    update()
    return () => {
      observer?.disconnect()
      iframe?.removeEventListener('load', update)
    }
  }, [frame, project.id, diagram.id, diagram.htmlPath, diagram.generatedAt])

  const byId = new Map(project.concepts.map(c => [c.id, c]))
  const concepts = [...new Set(diagram.conceptIds)].flatMap(id => byId.get(id) ?? [])
  if (!concepts.length && !graph?.nodes.length) return null
  const en = document.documentElement.lang.startsWith('en')
  const section = (title: string, entries: Entry[]): ReactElement | null => entries.length ? (
    <section aria-label={title}>
      <header><Text as="h3" variant="heading">{title}</Text><Badge>{entries.length}</Badge></header>
      {entries.map(({ id, label, detail, target }) => (
        <article key={id}>
          <header>
            <strong>{label}</strong>
            {target && <Button variant="ghost" size="sm" onClick={() => reveal(frame.current, target)}>
              {en ? 'Show in diagram' : '图中定位'}
            </Button>}
          </header>
          {detail && <Text as="div">{detail}</Text>}
        </article>
      ))}
    </section>
  ) : null
  const title = en ? 'Concepts and evidence' : '概念与证据'
  return (
    <div className="dap-reading">
      <style>{CSS}</style>
      {focused && <section aria-live="polite">
        <header><Badge tone="accent">{en ? 'Selected' : '当前节点'}</Badge><strong>{focused.label}</strong></header>
        {focused.detail && <Text as="div">{focused.detail}</Text>}
      </section>}
      {concepts.length > 0 && <section aria-label={title}>
        <header><Text as="h3" variant="heading">{title}</Text><Badge>{concepts.length}</Badge></header>
        {concepts.map(c => (
          <article key={c.id}>
            <strong>{c.name}</strong>
            {c.summary && <Text as="div">{c.summary}</Text>}
            {[...new Set(c.evidence)].map(path => <code key={path}>{path}</code>)}
          </article>
        ))}
      </section>}
      {graph && section(en ? 'Nodes' : '图中节点', graph.nodes)}
      {graph && section(en ? 'Relationships' : '节点关系', graph.edges)}
    </div>
  )
}
