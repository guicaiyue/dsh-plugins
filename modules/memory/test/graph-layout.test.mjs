import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraphLayout, normalizeGraph } from '../src/client/graph/data.ts'
import { graphLabels } from '../src/client/graph/labels.ts'

test('多标签成员只连向最大标签，次级标签中心保留自身分组与计数', () => {
  const graph = normalizeGraph({
    nodes: [
      { id: 1, name: 'A', tags: ['A'] },
      { id: 2, name: 'B', tags: ['A', 'B'] },
      { id: 3, name: 'C', tags: ['B', 'A'] },
      { id: 4, name: 'D', tags: ['A'] },
    ],
    links: [{ source: 1, target: 2, kind: 'association' }],
  })
  const { nodes, links } = buildGraphLayout(graph)
  assert.deepEqual(nodes.map(n => n.hubSize), [4, 2, 0, 0])
  assert.equal(nodes[0].hue, nodes[2].hue)
  assert.notEqual(nodes[0].hue, nodes[1].hue)
  assert.deepEqual(links.filter(l => l.kind === 'tag').map(l => [l.source, l.target]), [[3, 1], [4, 1]])
  assert.equal(graph.links.length, 1)
})

test('窄屏只常显主标签，焦点优先，放大可读其他节点，移出视口时清除旧标签', () => {
  const nodes = Array.from({ length: 30 }, (_, i) => ({
    id: i, name: String(i), x: 65, y: 30 + i * 50, r: 4, hubSize: [24, 6][i] ?? 0,
  }))
  const labels = nodes.map(() => ({ style: {}, setAttribute() {}, getComputedTextLength: () => 25 }))
  const render = graphLabels({ querySelectorAll: () => labels }, nodes)
  const visible = () => labels.flatMap((label, i) => label.style.visibility === 'visible' ? [i] : [])
  const view = { x: 0, y: 0, width: 350, height: 420, scale: 1 }
  render(view)
  assert.deepEqual(visible(), [0])
  render(view, 3)
  assert.deepEqual(visible(), [0, 3])
  render({ ...view, scale: 2 })
  assert.deepEqual(visible(), [0, 1, 2, 3])
  render({ ...view, x: 360 })
  assert.deepEqual(visible(), [])
})
