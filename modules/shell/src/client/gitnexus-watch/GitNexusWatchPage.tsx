/**
 * 驾驶舱「GitNexus 索引」页（`cockpit.page` key `gitnexus-watch`，order 39，标签「GitNexus 索引」）。
 *
 * 默认展示环境首页；仅在文件变更监听标签下读取与轮询仓库状态。
 * 数据来自宿主认证路由 `GET /api/harness/gitnexus-watch`；每个仓库的开关发
 * `PUT /api/harness/gitnexus-watch { path, enabled }`，宿主返回写入后的完整快照。
 *
 * 语义边界（页面文案与状态都要守住）：
 *   - 开关是「用户选择」（`enabled`），徽标是「监听进程状态」（`status`），两者分开显示；
 *   - `watching` 只表示文件变更监听在运行，**不等于**索引已经刷新或最新（页面有常驻说明）；
 *   - 不做乐观成功：开关在宿主确认前保持旧值，成功后才采用宿主返回的快照；失败保留旧状态并
 *     给出错误提示（`error` / `detail` 原样展示，不把 `error` 说成正常）。写入成功但监听进程
 *     仍是 `error` / 未启动时，提示改成「已保存配置，但监听没有正常启动」而不是「已开启」。
 *
 * 刷新与并发：
 *   - 打开时读一次、可见时每 10 秒静默轮询、切回标签页时补读；单次 GET 有 10 秒超时。
 *   - 同一时间只允许一个 GET（静默轮询不会顶掉慢的手动刷新；手动刷新可以中止在途轮询）。
 *   - 写入是串行的（同一时间只有一个 PUT）：开始时作废在途 GET，写入期间跳过轮询与刷新，
 *     因此旧 GET 响应不会覆盖写入结果；写入成功后刷新状态由宿主快照决定。
 *
 * 可重入：没有模块级副作用；样式、定时器、事件监听与在途请求都在 effect 里创建并清理。
 * 页面根：`.dsh-gnw-root.dsh-ds` + `data-harness-page="shell:gitnexus-watch"`。
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Badge, Button, Card, EmptyState, Loading, StatusAlert, Switch, Tabs } from '@dsh-harness/ui-react'
import { EnvironmentHome } from './EnvironmentHome.tsx'
import type { AlertTone, BadgeTone } from '@dsh-harness/ui-react'
import {
  WATCH_POLL_MS,
  describeWatchError,
  fetchWatchSnapshot,
  setWatchEnabled,
} from './api.ts'
import type { WatchRepository, WatchSnapshot, WatchStatus } from './api.ts'
import { WATCH_CSS, WATCH_STYLE_ATTRIBUTE } from './styles.ts'

type Phase = 'loading' | 'ready' | 'error'

interface Notice {
  readonly tone: AlertTone
  readonly text: string
}

interface ActiveGet {
  readonly controller: AbortController
  readonly seq: number
  readonly silent: boolean
}

/** 状态读取可能要等宿主清理失效的监听进程；读写都有上限。 */
const WATCH_REQUEST_TIMEOUT_MS = 25_000
const WATCH_STARTING_POLL_MS = 2_000

/** 监听状态 → 共享徽标色调（`watching` 才是成功色；`starting` 只是过渡态）。 */
export function watchStateTone(status: WatchStatus): BadgeTone {
  if (status === 'watching') return 'ok'
  if (status === 'starting') return 'accent'
  if (status === 'error') return 'danger'
  return 'neutral'
}

/** 监听状态 → 中文标签（与宿主给的 `status` 一一对应，未知值按 `error` 展示）。 */
export function watchStateLabel(status: WatchStatus): string {
  if (status === 'watching') return '监听中'
  if (status === 'starting') return '启动中'
  if (status === 'error') return '出错'
  return '已停止'
}

/** 宿主 `updatedAt`（ISO 8601）→ 本地时间文本；无法解析时原样显示。 */
export function formatUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

/**
 * PUT 成功后的提示：把「配置已保存」与「监听真的在跑」分开说。
 * 返回的快照里该仓库状态不是预期时用 warn，并带上宿主细节。
 */
export function describeToggleResult(
  repo: WatchRepository,
  next: boolean,
  snapshot: WatchSnapshot,
): Notice {
  const updated = snapshot.repositories.find((item) => item.path === repo.path)
  const detail = updated?.detail === undefined ? '。' : `：${updated.detail}`
  if (updated === undefined) {
    return {
      tone: 'warn',
      text: `已保存：${repo.name} 的监听开关已${next ? '开启' : '关闭'}，但宿主返回的快照里没有这个仓库，请刷新确认。`,
    }
  }
  if (next) {
    if (updated.status === 'watching') {
      return { tone: 'ok', text: `已保存：${repo.name} 的监听开关已开启。` }
    }
    if (updated.status === 'starting') {
      return { tone: 'info', text: `已保存：${repo.name} 的监听开关已开启，请查看该仓库的监听状态。` }
    }
    if (updated.status === 'error') {
      return {
        tone: 'danger',
        text: `已保存：${repo.name} 的监听开关已开启，但监听没有启动成功${detail}`,
      }
    }
    return {
      tone: 'warn',
      text: `已保存：${repo.name} 的监听开关已开启，但监听进程仍处于「${watchStateLabel(updated.status)}」。`,
    }
  }
  if (updated.status === 'stopped') {
    return { tone: 'ok', text: `已保存：${repo.name} 的监听已关闭。` }
  }
  if (updated.status === 'error') {
    return {
      tone: 'danger',
      text: `已保存：${repo.name} 的监听开关已关闭，但监听进程报告错误${detail}`,
    }
  }
  return {
    tone: 'warn',
    text: `已保存：${repo.name} 的监听开关已关闭，但监听进程仍处于「${watchStateLabel(updated.status)}」，请刷新确认。`,
  }
}

interface RepositoryRowProps {
  readonly repo: WatchRepository
  readonly index: number
  readonly idBase: string
  readonly busy: boolean
  readonly disabled: boolean
  readonly onToggle: (repo: WatchRepository, next: boolean) => void
}

function RepositoryRow({ repo, index, idBase, busy, disabled, onToggle }: RepositoryRowProps) {
  const stateId = `${idBase}-repo-${index}-state`
  const detailId = `${idBase}-repo-${index}-detail`
  const describedBy = repo.detail === undefined ? stateId : `${stateId} ${detailId}`
  const toggleText = busy ? '保存中…' : repo.enabled ? '监听开关：已开启' : '监听开关：已关闭'
  const stateLabel = !repo.enabled && repo.status === 'stopped' && repo.updatedAt === undefined
    ? '未开启'
    : watchStateLabel(repo.status)

  return (
    <li
      className="dsh-gnw-row"
      data-gnw-repo={repo.path}
      data-gnw-state={repo.status}
      data-gnw-enabled={repo.enabled ? 'true' : 'false'}
      data-gnw-busy={busy ? 'true' : 'false'}
    >
      <Card className="dsh-gnw-item">
        <div className="dsh-gnw-main">
          <div className="dsh-gnw-row-head">
            <span className="dsh-gnw-name" title={repo.name}>
              {repo.name}
            </span>
            <span
              id={stateId}
              className="dsh-gnw-state"
              data-gnw-state-label=""
            >
              <Badge tone={watchStateTone(repo.status)}>{stateLabel}</Badge>
            </span>
          </div>
          <code className="dsh-gnw-path" title={repo.path}>
            {repo.path}
          </code>
          {repo.detail === undefined ? null : (
            <p
              id={detailId}
              className={`dsh-gnw-detail${repo.status === 'error' ? ' dsh-gnw-detail-error' : ''}`}
              data-gnw-detail=""
            >
              {repo.detail}
            </p>
          )}
          {repo.updatedAt === undefined ? null : (
            <p className="dsh-gnw-updated" data-gnw-updated="">
              更新于 <time dateTime={repo.updatedAt}>{formatUpdatedAt(repo.updatedAt)}</time>
            </p>
          )}
        </div>
        <div className="dsh-gnw-side">
          <span className="dsh-gnw-toggle-text" data-gnw-toggle-text="">
            {toggleText}
          </span>
          <Switch
            checked={repo.enabled}
            onChange={(next) => onToggle(repo, next)}
            label={`${repo.name} 的文件变更监听（${repo.path}）`}
            busy={busy}
            disabled={disabled}
            describedBy={describedBy}
          />
        </div>
      </Card>
    </li>
  )
}

export function GitNexusWatchPage() {
  const [view, setView] = useState('home')
  const id = useId()
  useEffect(() => {
    const style = document.createElement('style')
    style.setAttribute(WATCH_STYLE_ATTRIBUTE, '')
    style.textContent = WATCH_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  return (
    <div className="dsh-gnw-root dsh-ds" data-harness-page="shell:gitnexus-watch" data-gnw-page="">
      <h3 className="dsh-gnw-title">GitNexus 索引</h3>
      <Tabs label="GitNexus 索引" value={view} onChange={setView} panelId={(key) => `${id}-${key}`}
        items={[{ value: 'home', label: '首页' }, { value: 'watch', label: '文件变更监听' }]} />
      <section role="tabpanel" aria-label="首页" id={`${id}-home`} hidden={view !== 'home'}>
        <EnvironmentHome />
      </section>
      <section role="tabpanel" aria-label="文件变更监听" id={`${id}-watch`} hidden={view !== 'watch'}>
        {view === 'watch' && <WatchPanel />}
      </section>
    </div>
  )
}

function WatchPanel() {
  const [snapshot, setSnapshot] = useState<WatchSnapshot | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [busyPath, setBusyPath] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  const idBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const seqRef = useRef(0)
  const busyRef = useRef(false)
  const getRef = useRef<ActiveGet | null>(null)
  const controllersRef = useRef<Set<AbortController>>(new Set())

  const load = useCallback(
    async (options: { readonly silent: boolean; readonly announce?: boolean }) => {
      if (busyRef.current) return
      const { silent, announce = false } = options
      const active = getRef.current
      if (active !== null) {
        // 静默轮询永远不顶替在途请求（慢的手动刷新不会被轮询作废）；手动刷新可以中止在途轮询。
        if (silent || !active.silent) return
        active.controller.abort()
      }
      const seq = ++seqRef.current
      const controller = new AbortController()
      const entry: ActiveGet = { controller, seq, silent }
      getRef.current = entry
      controllersRef.current.add(controller)
      let timedOut = false
      const timeout = window.setTimeout(() => {
        timedOut = true
        controller.abort()
      }, WATCH_REQUEST_TIMEOUT_MS)
      if (!silent) {
        setRefreshing(true)
        setPhase((current) => (current === 'ready' ? current : 'loading'))
      }
      try {
        const value = await fetchWatchSnapshot({ signal: controller.signal })
        if (controller.signal.aborted || getRef.current !== entry || seq !== seqRef.current) return
        setSnapshot(value)
        setError(null)
        setPhase('ready')
        if (announce) setNotice({ tone: 'ok', text: '已重新读取监听状态。' })
      } catch (cause) {
        if (controller.signal.aborted || getRef.current !== entry || seq !== seqRef.current) {
          // 超时中止与主动中止共用 AbortError；只有仍在当前请求上才算超时失败。
          if (timedOut && getRef.current === entry && seq === seqRef.current) {
            setError('读取监听状态超时，请重试。')
            setPhase((current) => (current === 'ready' ? current : 'error'))
          }
          return
        }
        setError(describeWatchError(cause))
        setPhase((current) => (current === 'ready' ? current : 'error'))
      } finally {
        window.clearTimeout(timeout)
        controllersRef.current.delete(controller)
        if (getRef.current === entry) {
          getRef.current = null
          if (!silent) setRefreshing(false)
        }
      }
    },
    [],
  )

  const toggle = useCallback((repo: WatchRepository, next: boolean) => {
    if (busyRef.current) return
    busyRef.current = true
    // 作废在途 GET；写入期间 load() 直接返回，旧响应不会覆盖写入后的快照。
    const activeGet = getRef.current
    if (activeGet !== null) {
      getRef.current = null
      controllersRef.current.delete(activeGet.controller)
      activeGet.controller.abort()
    }
    const seq = ++seqRef.current
    setRefreshing(false)
    setBusyPath(repo.path)
    setNotice(null)
    const controller = new AbortController()
    controllersRef.current.add(controller)
    let timedOut = false
    const timeout = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, WATCH_REQUEST_TIMEOUT_MS)
    void setWatchEnabled({ path: repo.path, enabled: next }, { signal: controller.signal }).then(
      (value) => {
        if (controller.signal.aborted || seq !== seqRef.current) return
        setSnapshot(value)
        setError(null)
        setPhase('ready')
        setNotice(describeToggleResult(repo, next, value))
      },
      (cause: unknown) => {
        if (seq !== seqRef.current) return
        if (timedOut) {
          setNotice({ tone: 'warn', text: `等待 ${repo.name} 的保存结果超时，配置可能已生效，请重新读取状态确认。` })
          return
        }
        if (controller.signal.aborted) return
        // 不做乐观更新：开关保持旧值，只提示保存失败与宿主给的原因。
        setNotice({ tone: 'danger', text: `${repo.name} 保存失败：${describeWatchError(cause)}` })
      },
    ).finally(() => {
      window.clearTimeout(timeout)
      controllersRef.current.delete(controller)
      if (seq !== seqRef.current || (controller.signal.aborted && !timedOut)) return
      busyRef.current = false
      setBusyPath(null)
    })
  }, [])

  const hasStarting = snapshot?.repositories.some((repo) => repo.status === 'starting') ?? false
  // 首次打开读状态，切回标签页时补读；卸载时中止在途请求。
  useEffect(() => {
    void load({ silent: false })
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load({ silent: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      getRef.current = null
      seqRef.current++
      for (const controller of controllersRef.current) controller.abort()
      controllersRef.current.clear()
    }
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load({ silent: true })
    }, hasStarting ? WATCH_STARTING_POLL_MS : WATCH_POLL_MS)
    return () => window.clearInterval(timer)
  }, [hasStarting, load])

  const repositories = snapshot?.repositories ?? []
  const enabledCount = repositories.filter((repo) => repo.enabled).length
  const warning = snapshot?.warning
  const writing = busyPath !== null
  const emptyTitle = warning === undefined ? '还没有可监听的仓库' : '暂时读不到仓库列表'
  const emptyDescription =
    warning === undefined
      ? '请按「首页」的命令为仓库建立索引，再回到本页开启文件变更监听。'
      : '首次使用还没有注册表？请按「首页」的命令建立索引。已有索引时，请检查上方提示后重新读取状态。'

  return (
    <>
      <div className="dsh-gnw-head">
        <div className="dsh-gnw-heading">
          <p className="dsh-gnw-lede">
            对 GitNexus 已登记的仓库开启文件变更监听。开启后保存文件会触发索引；关闭只停止监听，不删除已有索引。
          </p>
          {snapshot === null || (warning !== undefined && repositories.length === 0) ? null : (
            <div className="dsh-gnw-meta">
              <span data-gnw-summary="">
                {`共 ${repositories.length} 个仓库 · ${enabledCount} 个监听开关已开启`}
              </span>
            </div>
          )}
        </div>
        <div className="dsh-gnw-actions">
          <Button
            onClick={() => void load({ silent: false, announce: true })}
            loading={refreshing}
            disabled={writing}
            data-gnw-action="refresh"
          >
            {refreshing ? '读取中…' : '重新读取状态'}
          </Button>
        </div>
      </div>

      {notice === null ? null : (
        <div data-gnw-notice="">
          <StatusAlert tone={notice.tone}>{notice.text}</StatusAlert>
        </div>
      )}

      {error === null ? null : (
        <div data-gnw-error="">
          <StatusAlert
            tone="danger"
            action={(
              <Button
                onClick={() => void load({ silent: false, announce: true })}
                loading={refreshing}
                disabled={writing}
              >
                重试
              </Button>
            )}
          >
            {`读取监听状态失败：${error}`}
          </StatusAlert>
        </div>
      )}

      {warning === undefined ? null : (
        <div data-gnw-warning="">
          <StatusAlert tone="warn">宿主提示：{warning}</StatusAlert>
        </div>
      )}

      <div data-gnw-freshness-note="">
        <StatusAlert tone="info">
          「重新读取状态」不会触发索引。「监听中」只表示监听进程在运行，不代表查询已读到最新索引。
        </StatusAlert>
      </div>

      {snapshot === null ? (
        phase === 'error' ? null : (
          <div className="dsh-gnw-loading" data-gnw-loading="">
            <Loading>正在读取监听状态…</Loading>
          </div>
        )
      ) : repositories.length === 0 ? (
        <div data-gnw-empty="">
          <EmptyState title={emptyTitle} description={emptyDescription} />
        </div>
      ) : (
        <ul className="dsh-gnw-list" aria-label="GitNexus 仓库监听" data-gnw-list="">
          {repositories.map((repo, index) => (
            <RepositoryRow
              key={repo.path}
              repo={repo}
              index={index}
              idBase={idBase}
              busy={busyPath === repo.path}
              disabled={writing}
              onToggle={toggle}
            />
          ))}
        </ul>
      )}
    </>
  )
}
