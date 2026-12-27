import { useMemo } from 'react'
import { EmptyState, List, ListRow } from '@dsh-harness/ui-react'
import type { GraphData } from '../graph/data.ts'
import type { Translate } from './types.ts'

export function ConnectedNodes({ graph, t, onOpen, preview = false }: {
  graph: GraphData
  t: Translate
  onOpen: (id: number) => void
  preview?: boolean
}) {
  // graph.py 的 degree 只统计电路。这里统计图谱的全部实际连线，包括阅读关联。
  const nodes = useMemo(() => {
    const counts = new Map<number, number>()
    for (const { source, target } of graph.links) {
      counts.set(source, (counts.get(source) ?? 0) + 1)
      counts.set(target, (counts.get(target) ?? 0) + 1)
    }
    return graph.nodes.map(({ id, name, when_to_read }) => ({ id, name, when_to_read, count: counts.get(id) ?? 0 }))
      .sort((a, b) => b.count - a.count)
  }, [graph])
  if (!nodes.length) return <EmptyState title={t('graphEmpty')} />
  return <List selectable label={t('workspaceConnected')}>
    {nodes.slice(0, 8).map(node =>
      <ListRow key={node.id} label={<span title={node.name}>{node.name}</span>}
        description={preview && node.when_to_read
          ? <span className="dshhw-link-when">{node.when_to_read}</span>
          : '#' + String(node.id)}
        meta={t('workspaceRelated', { count: node.count })} onSelect={() => onOpen(node.id)} />)}
  </List>
}
