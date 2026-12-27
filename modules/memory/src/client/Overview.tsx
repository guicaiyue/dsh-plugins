import { useEffect, useState } from 'react'
import { Button, EmptyState, List, ListRow, Loading, StatusAlert } from '@dsh-harness/ui-react'
import type { HoronKit, ReviewItem } from './kit/types.ts'
import { Glyph } from './kit/icons.tsx'
import { ConnectedNodes } from './kit/ConnectedNodes.tsx'
import type { GraphData } from './graph/data.ts'

function lastChange(item: ReviewItem): number {
  return Math.max(Date.parse(item.created_at ?? '') || 0,
    ...(item.changes ?? []).map(change => Date.parse(change.created_at ?? '') || 0))
}

/** 只取当前总览所需的摘要。图谱与待审各自加载，不跟随运行时轮询。 */
export function Overview({ kit, go }: { kit: HoronKit; go: (view: 'horon-review' | 'horon-graph', id?: number) => void }) {
  const { t, api, consoleApi } = kit
  const [refresh, setRefresh] = useState(0)
  const [graph, setGraph] = useState<GraphData>()
  const [reviews, setReviews] = useState<ReviewItem[]>()
  const [graphError, setGraphError] = useState<string>()
  const [reviewError, setReviewError] = useState<string>()

  useEffect(() => {
    let current = true
    setGraph(undefined)
    setReviews(undefined)
    setGraphError(undefined)
    setReviewError(undefined)
    void api<GraphData>('/graph').then(payload => {
      if (!current) return
      if (!Array.isArray(payload?.nodes) || !Array.isArray(payload?.links)) throw new Error(t('workspaceUnknown'))
      setGraph(payload)
    }).catch((err: Error) => { if (current) setGraphError(err.message) })
    void consoleApi.reviews().then(payload => {
      if (!current) return
      if (!Array.isArray(payload)) throw new Error(t('workspaceUnknown'))
      setReviews(payload.slice().sort((a, b) => lastChange(b) - lastChange(a)))
    }).catch((err: Error) => { if (current) setReviewError(err.message) })
    return () => { current = false }
  }, [refresh, api, consoleApi, t])

  const metrics = [
    [t('workspaceNodes'), graph?.nodes.length],
    [t('workspaceLinks'), graph?.links.length],
    [t('graphDetailTags'), graph?.stats?.tags],
    [t('workspacePending'), reviews?.length],
  ] as const
  const loading = (!graph && graphError === undefined) || (!reviews && reviewError === undefined)
  return <section className="dshhw-overview">
    <div className="dshhw-overview-heading">
      <h3>{t('workspaceOverview')}</h3>
      <Button size="sm" variant="ghost" loading={loading} title={t('reviewRefresh')} aria-label={t('reviewRefresh')}
        onClick={() => setRefresh(refresh + 1)}><Glyph name="refresh" /></Button>
    </div>
    <dl className="dshhw-metrics">
      {metrics.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{typeof count === 'number' ? count.toLocaleString() : '—'}</dd></div>)}
    </dl>
    <div className="dshhw-overview-columns">
      <section>
        <div className="dshhw-overview-heading">
          <h4>{t('workspaceRecent')}</h4>
          <Button size="sm" variant="ghost" onClick={() => go('horon-review')}>{t('workspaceOpenReview')}</Button>
        </div>
        {reviewError !== undefined ? <StatusAlert tone="danger">{t('reviewLoadFailed', { message: reviewError })}</StatusAlert>
          : !reviews ? <Loading>{t('reviewLoading')}</Loading>
          : !reviews.length ? <EmptyState title={t('reviewEmpty')} />
          : <List selectable label={t('workspaceRecent')}>
            {reviews.slice(0, 8).map(item => {
              const time = lastChange(item)
              return <ListRow key={item.concept_id} label={item.concept_name ?? '#' + String(item.concept_id)}
                description={t(item.is_deleted ? 'reviewDeletedNode' : item.is_creation ? 'reviewNewNode' : 'workspaceUpdated')}
                meta={time ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : undefined}
                onSelect={() => go('horon-review', item.concept_id)} />
            })}
          </List>}
      </section>
      <section>
        <div className="dshhw-overview-heading">
          <h4>{t('workspaceConnected')}</h4>
          <Button size="sm" variant="ghost" onClick={() => go('horon-graph')}>{t('workspaceOpenGraph')}</Button>
        </div>
        {graphError !== undefined ? <StatusAlert tone="danger">{t('graphError', { message: graphError })}</StatusAlert>
          : !graph ? <Loading>{t('graphLoading')}</Loading>
          : <ConnectedNodes graph={graph} onOpen={id => go('horon-graph', id)} t={t} />}
      </section>
    </div>
  </section>
}
