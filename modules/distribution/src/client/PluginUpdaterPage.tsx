/**
 * 驾驶舱「插件更新」页（`cockpit.page` key `plugin-updater`，order 40，标签「插件更新」）。
 *
 * 只做**自更新**：受管条目只有合包 `dsh-harness` 自己。页面读 Host 认证路由
 * `/api/plugin-updater/state`，点「更新到 x.y.z」时 POST `/api/plugin-updater/update`，
 * 由 Host 侧 `pluginManager.installBundle` 安装版本化 Release tarball。
 *
 * 阶段 2 试点（DSG4）：按钮、状态徽标、卡片、空态、加载态、错误/状态提示改用共享组件
 * `@dsh-harness/ui-react`；页面 `styles.ts` 只留头部/列表间距/响应式布局。失败（首屏或
 * 刷新）都给共享 Alert + 重试按钮，不只剩一行裸文字。
 *
 * 可重入（M0 V1）：组件没有模块级副作用；样式注入、定时器、事件监听都在 effect 里并清理。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, EmptyState, Loading, StatusAlert } from '@dsh-harness/ui-react'
import type { AlertTone } from '@dsh-harness/ui-react'
import { describeError, fetchState, requestUpdate } from './api.ts'
import { UpdaterItem } from './UpdaterItem.tsx'
import {
  AUTO_CHECK_MS,
  REFRESH_DEBOUNCE_MS,
  STYLE_ATTRIBUTE,
  UPDATER_CSS,
} from './styles.ts'
import { createUpdaterTranslate } from './translate.ts'
import {
  formatTime,
  isReadyState,
  outcomeToStatus,
  summarizePackages,
} from './view.ts'
import type { InstallStatus, Translate, UpdateOutcomeView } from './view.ts'
import type { PackageState, UpdaterState } from '../shared/types.ts'

type Phase = 'loading' | 'ready' | 'error'

function statusNoticeText(status: InstallStatus, t: Translate): string {
  if (status.phase === 'installing') {
    return t('installStart', { title: status.title, version: status.version })
  }
  if (status.phase === 'error') {
    return t('installFailed', { message: status.message ?? t('installFailedGeneric') })
  }
  if (status.phase === 'restart') {
    return t('installRestart', { title: status.title, version: status.version })
  }
  return t('installDone', { title: status.title, version: status.version })
}

/** 安装提示 → 共享 Alert 色调（错误立即播报，其余为礼貌状态提示）。 */
function statusNoticeTone(status: InstallStatus): AlertTone {
  if (status.phase === 'error') return 'danger'
  if (status.phase === 'restart') return 'warn'
  if (status.phase === 'done') return 'ok'
  return 'info'
}

export function PluginUpdaterPage() {
  const t = createUpdaterTranslate()
  const [state, setState] = useState<UpdaterState | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState<InstallStatus | null>(null)
  const requestId = useRef(0)

  const load = useCallback(async (refresh: boolean, silent: boolean) => {
    const id = ++requestId.current
    if (!silent) {
      setRefreshing(true)
      setPhase((current) => (current === 'ready' ? current : 'loading'))
    }
    try {
      const value = await fetchState({ refresh })
      if (id !== requestId.current) return
      setState(value)
      setError(null)
      setPhase('ready')
    } catch (cause) {
      if (id !== requestId.current) return
      setError(describeError(cause))
      setPhase((current) => (current === 'ready' ? current : 'error'))
    } finally {
      if (id === requestId.current) setRefreshing(false)
    }
  }, [])

  // 首次打开强制检查；之后每 5 分钟、切回标签页时静默刷新。
  useEffect(() => {
    void load(true, false)
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load(false, true)
    }, AUTO_CHECK_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(false, true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  // 页面布局样式注入（旧客户端在 apply 里注入同一个 <style data-dsh-plugin-updater>）；卸载整块移除。
  useEffect(() => {
    const style = document.createElement('style')
    style.setAttribute(STYLE_ATTRIBUTE, '')
    style.textContent = UPDATER_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  const startUpdate = (pkg: PackageState) => {
    const title = pkg.name
    const version = pkg.latest?.version ?? ''
    setStatus({ phase: 'installing', title, version })
    void requestUpdate({ name: pkg.name }).then(
      (envelope) => {
        const outcome: UpdateOutcomeView | undefined =
          envelope.results.find((item) => item.name === pkg.name) ?? envelope.results[0]
        setStatus(outcomeToStatus(outcome, title, t))
        window.setTimeout(() => void load(false, true), REFRESH_DEBOUNCE_MS)
      },
      (cause: unknown) => {
        setStatus({ phase: 'error', title, version, message: describeError(cause) })
      },
    )
  }

  if (phase === 'loading' && state === null) {
    return (
      <div className="dsh-pu-cockpit dsh-ds" data-harness-page="distribution:plugin-updater">
        <div className="dsh-pu" data-plugin-tab="plugin-updater">
          <Loading>{t('checking')}</Loading>
        </div>
      </div>
    )
  }

  if (phase === 'error' && state === null) {
    return (
      <div className="dsh-pu-cockpit dsh-ds" data-harness-page="distribution:plugin-updater">
        <div className="dsh-pu" data-plugin-tab="plugin-updater">
          <StatusAlert
            tone="danger"
            action={(
              <Button onClick={() => void load(true, false)} loading={refreshing}>
                {t('retry')}
              </Button>
            )}
          >
            {t('loadFailed', { message: error ?? 'unknown' })}
          </StatusAlert>
        </div>
      </div>
    )
  }

  const ready = isReadyState(state) ? state : null
  const packages = ready?.packages ?? []
  const summary = summarizePackages(packages, t)
  const staleError = ready?.stale === true ? (ready.errors[0]?.message ?? null) : null
  const otherErrors = ready?.stale === true ? [] : (ready?.errors ?? []).map((item) => item.message)
  const managerUnavailable = ready?.manager.available === false
  const busy = status?.phase === 'installing'

  return (
    <div className="dsh-pu-cockpit dsh-ds" data-harness-page="distribution:plugin-updater">
      {status === null ? null : (
        <StatusAlert tone={statusNoticeTone(status)}>{statusNoticeText(status, t)}</StatusAlert>
      )}
      <div className="dsh-pu" data-plugin-tab="plugin-updater">
        <div className="dsh-pu-head">
          <div className="dsh-pu-heading">
            <h3 className="dsh-pu-title">{t('title')}</h3>
            <p className="dsh-pu-lede">{t('lede')}</p>
            <div className="dsh-pu-meta">
              <span className="dsh-pu-repo">{ready?.repo ?? t('repoUnknown')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {ready?.checkedAt
                  ? t('lastChecked', { time: formatTime(ready.checkedAt) })
                  : t('never')}
              </span>
              <span aria-hidden="true">·</span>
              <span>{summary}</span>
            </div>
          </div>
          <div className="dsh-pu-actions">
            <Button
              onClick={() => void load(true, false)}
              loading={refreshing}
              data-plugin-action="refresh"
            >
              {refreshing ? t('checking') : t('refresh')}
            </Button>
          </div>
        </div>
        {error === null ? null : (
          <StatusAlert
            tone="danger"
            action={(
              <Button onClick={() => void load(true, false)} loading={refreshing}>
                {t('retry')}
              </Button>
            )}
          >
            {t('loadFailed', { message: error })}
          </StatusAlert>
        )}
        {staleError === null ? null : (
          <StatusAlert tone="warn">
            {t('staleWarning', { message: staleError })}
          </StatusAlert>
        )}
        {otherErrors.map((message, index) => (
          <StatusAlert tone="danger" key={`err-${index}`}>
            {message}
          </StatusAlert>
        ))}
        {managerUnavailable ? (
          <StatusAlert tone="warn">{t('managerUnavailable')}</StatusAlert>
        ) : null}
        {packages.length === 0 ? (
          <EmptyState title={t('empty')} />
        ) : (
          <ul className="dsh-pu-list">
            {packages.map((pkg) => (
              <UpdaterItem
                key={pkg.name}
                pkg={pkg}
                t={t}
                busy={busy}
                managerUnavailable={managerUnavailable}
                onUpdate={startUpdate}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
