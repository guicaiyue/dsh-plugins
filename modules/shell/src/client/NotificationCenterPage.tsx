import { useState, useSyncExternalStore } from 'react'
import {
  Badge, Button, Card, EmptyState, List, ListRow, SegmentedControl, StatusAlert, Switch, Tabs,
} from '@dsh-harness/ui-react'
import type { InboxStore, Notice } from './notifications/store.ts'
import { centerCss } from './notifications/center-styles.ts'

function icon(path: string) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
}
const plane = icon('M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3')
const tabs = [
  ['通知记录', 'M3 12 6 4h12l3 8v7H3Zm0 0h5l2 3h4l2-3h5'],
  ['定制规则', 'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z'],
  ['报表表盘', 'M4 3v17h17M9 15v-4m5 4V5m5 10V9'],
].map(([value = '', path = '']) => ({ value, label: <span className="hn-label">{icon(path)}{value}</span> }))
const storage = <small>当前浏览器仅保留最近 500 条通知。</small>

function Trend({ rows, period, mini = false }: { rows: Notice[]; period: number; mini?: boolean }) {
  const days = Array.from({ length: period }, (_, index) => {
    const d = new Date()
    d.setDate(d.getDate() + index - period + 1)
    const items = rows.filter(row => new Date(row.at).toDateString() === d.toDateString())
    const date = `${d.getMonth() + 1}/${d.getDate()}`
    return { date, label: index === period - 1 ? '今天' : mini ? '日一二三四五六'[d.getDay()] : date,
      total: items.length, alerts: items.filter(row => row.reminded).length }
  })
  const peak = Math.max(4, ...days.map(day => day.total))
  const sum = days.reduce((n, day) => n + day.total, 0)
  const alerts = days.reduce((n, day) => n + day.alerts, 0)
  if (!sum && !mini) return <EmptyState title={`近 ${period} 天暂无通知`} />
  return <>
    <small>共 {sum} 条通知</small>
    <div className={`hn-bars ${mini ? 'hn-mini' : ''}`} data-period={period}>
      {days.map(({ date, label, total, alerts: count }) => {
        const title = `${date}，共 ${total} 条，短提醒 ${count} 条，仅记录 ${total - count} 条`
        return <div key={date} className="hn-col" role="img" title={title} aria-label={title}>
          <div className="hn-well">
            {total > 0 && <div className="hn-ink" style={{ height: `${100 * total / peak}%` }}>
              <b>{total}</b>{!mini && <i style={{ height: `${100 * (total - count) / total}%` }} />}
            </div>}
          </div><small>{label}</small>
        </div>
      })}
    </div>
    {!mini && <small className="hn-label"><i className="hn-key" />右下角短提醒 {alerts}　<i className="hn-key hn-pale" />仅记录 {sum - alerts}</small>}
  </>
}

function Report({ rows, unread }: { rows: Notice[]; unread: number }) {
  const [period, setPeriod] = useState('7')
  const read = rows.length - unread
  const pct = rows.length ? 100 * read / rows.length : 0
  return <div className="hn-stack">
    <Card><div className="hn-metrics">
      <div><small>通知总数</small><strong>{rows.length}</strong></div>
      <div><small>未读</small><strong>{unread}</strong></div>
      <div><small>短提醒</small><strong>{rows.filter(row => row.reminded).length}</strong></div>
    </div></Card>
    <div className="hn-columns">
      <Card><div className="hn-stack">
        <div className="hn-between"><b>通知趋势</b>
          <SegmentedControl label="统计时间" options={['7', '14'].map(value => ({ value, label: `近 ${value} 天` }))}
            value={period} onChange={setPeriod} />
        </div>
        <Trend rows={rows} period={Number(period)} />
      </div></Card>
      <Card><div className="hn-stack">
        <div className="hn-between"><b>阅读状态</b><small>全部记录</small></div>
        <div className="hn-ring">
          <svg viewBox="0 0 120 120" fill="none" strokeWidth="10" aria-hidden="true">
            <circle cx="60" cy="60" r="54" stroke="var(--border)" />
            <circle cx="60" cy="60" r="54" stroke="var(--ok)" pathLength="100" strokeDasharray={`${pct} 100`} transform="rotate(-90 60 60)" />
          </svg>
          <div><strong>{rows.length ? `${Math.round(pct)}%` : '—'}</strong><small>已读率</small></div>
        </div>
        <div className="hn-between"><small>已读</small><b>{read}</b></div>
        <div className="hn-between"><small>未读</small><b>{unread}</b></div>
      </div></Card>
    </div>{storage}
  </div>
}

function Center({ store }: { store: InboxStore }) {
  const [view, setView] = useState('通知记录')
  const [filter, setFilter] = useState('all')
  const { rows, remind, temporary } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const unread = rows.filter(row => !row.read).length
  const groups = new Map<string, Notice[]>()
  const today = new Date().toLocaleDateString()
  for (const row of rows) {
    if (filter === 'unread' && row.read) continue
    const day = new Date(row.at).toLocaleDateString()
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day)?.push(row)
  }
  const badge = <Badge tone={remind ? 'ok' : 'neutral'}>{remind ? '右下角短提醒' : '仅记录'}</Badge>
  return <div className="hn-workspace hn-stack">
    <div className="hn-between"><h2>通知中心</h2>
      <Button variant="primary" onClick={store.sendTest}>{plane} 发送测试通知</Button>
    </div>
    <Tabs label="通知中心" items={tabs} value={view} onChange={setView} />
    {temporary && <StatusAlert tone="warn">浏览器无法保存，当前更改仅在本窗口有效。</StatusAlert>}
    <section role="tabpanel" aria-label={view}>
      {view === '通知记录' && <div className="hn-columns">
        <div className="hn-stack">
          <Card>
            <div className="hn-between">
              <SegmentedControl label="阅读状态" value={filter} onChange={setFilter} options={[
                { value: 'all', label: `全部 ${rows.length}` }, { value: 'unread', label: `未读 ${unread}` },
              ]} />
              <Button size="sm" variant="ghost" disabled={!unread} onClick={() => store.mark()}>全部已读</Button>
            </div>
            {groups.size === 0 && <EmptyState title={rows.length ? '没有未读通知' : '暂无通知'}
              action={rows.length ? <Button variant="ghost" onClick={() => setFilter('all')}>查看全部记录</Button> : undefined} />}
            {[...groups].map(([day, items]) => <div key={day}>
              <div className="hn-day">{day === today && '今天　'}{day}</div>
              <List selectable label={day}>{items.map(row => <ListRow key={row.id} onSelect={() => !row.read && store.mark(row.id)}
                label={<span className="hn-label"><span className="hn-stamp">{row.read ? '✓' : plane}</span>{store.title(row)}</span>}
                description={row.reminded ? '右下角短提醒' : '仅记录'}
                meta={<span className="hn-label"><span className={row.read ? '' : 'hn-new'}>{new Date(row.at).toLocaleTimeString()} · {row.read ? '已读' : '未读 ●'}</span>
                  {row.diagram && <Button size="sm" onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); store.jump(row) }}>跳转</Button>}
                </span>} />)}</List>
            </div>)}
          </Card>{storage}
        </div>
        <aside className="hn-stack">
          <Card><div className="hn-stack">
            <div className="hn-between"><b>提醒方式</b>{badge}</div>
            <small>{remind ? '每条显示 3 秒。点击即已读，超时仍保留为未读。' : '新通知只更新记录和未读角标。'}</small>
            <div><Button variant="ghost" size="sm" onClick={() => setView('定制规则')}>调整规则 →</Button></div>
          </div></Card>
          <Card><div className="hn-stack">
            <div className="hn-between"><b>近 7 天</b><Button variant="ghost" size="sm" onClick={() => setView('报表表盘')}>查看报表 →</Button></div>
            <Trend rows={rows} period={7} mini />
          </div></Card>
        </aside>
      </div>}
      {view === '定制规则' && <div className="hn-columns">
        <div className="hn-stack">
          <Card><div className="hn-stack">
            <b className="hn-label">{plane} 架构建模出图与测试通知</b>
            <div className="hn-rule"><div><b>在右下角显示短提醒</b><p>每条单独计时 3 秒，点击标为已读。关闭后只更新记录和角标。</p></div>
              <Switch label="在右下角显示短提醒" checked={remind} onChange={store.setRemind} /></div>
            <div className="hn-rule"><div><b>通知记录与未读角标</b><p>超时消失的提醒仍可从会话右上角铃铛查看。</p></div><small>✓ 始终开启</small></div>
          </div></Card>
          <small>更改立即生效，不影响已发出的通知。</small>
        </div>
        <Card><div className="hn-stack"><div className="hn-between"><b>效果预览</b>{badge}</div>
          <div className="hn-preview">{remind ? <div className="hn-sample"><span className="hn-stamp">{plane}</span><div>测试通知<small>点击标为已读</small></div></div> : '不显示短提醒'}</div>
        </div></Card>
      </div>}
      {view === '报表表盘' && <Report rows={rows} unread={unread} />}
    </section>
  </div>
}

export function NotificationCenterPage() {
  const store = Reflect.get(globalThis, Symbol.for('dsh-harness.notifications')) as InboxStore | undefined
  return <div className="dsh-ds hn-center" data-harness-page="shell:notification-center">
    <style>{centerCss}</style>
    {store ? <Center store={store} /> : <StatusAlert tone="warn">通知服务尚未就绪，请刷新页面。</StatusAlert>}
  </div>
}
