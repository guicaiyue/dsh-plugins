/**
 * 驾驶舱「插件更新」页（`cockpit.page` key `plugin-updater`，order 40，标签「插件更新」）。
 *
 * 只做**自更新**：受管条目只有合包 `dsh-harness` 自己。页面读 Host 认证路由
 * `/api/plugin-updater/state`，点「更新到 x.y.z」时 POST `/api/plugin-updater/update`，
 * 由 Host 侧 `pluginManager.installBundle` 安装版本化 Release tarball。
 *
 * 搬自旧包 `packages/dsh-plugin-updater/client/client.js`（`PluginUpdaterTab` +
 * `CockpitUpdaterPage`）：旧页面从 `props` 拿 `t` / `subscribe` / `install`，新架构的页面
 * 组件没有 props，所以文案走 `createUpdaterTranslate`、安装走 Host 更新路由、刷新靠
 * 「更新完成后 + 可见性 + 5 分钟定时」。
 *
 * 可重入（M0 V1）：组件没有模块级副作用；样式注入、定时器、事件监听都在 effect 里并清理。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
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

  // 样式注入（旧客户端在 apply 里注入同一个 <style data-dsh-plugin-updater>）；卸载整块移除。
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
          <div className="dsh-pu-loading" role="status">
            {t('checking')}
          </div>
        </div>
      </div>
    )
  }

  if (phase === 'error' && state === null) {
    return (
      <div className="dsh-pu-cockpit dsh-ds" data-harness-page="distribution:plugin-updater">
        <div className="dsh-pu" data-plugin-tab="plugin-updater">
          <div className="dsh-pu-notice dsh-pu-notice-error" role="alert">
            {t('loadFailed', { message: error ?? 'unknown' })}
          </div>
          <div className="dsh-pu-actions">
            <button
              type="button"
              className="ds-btn"
              onClick={() => void load(true, false)}
              disabled={refreshing}
            >
              {t('retry')}
            </button>
          </div>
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
        <div
          className={
            status.phase === 'error' ? 'dsh-pu-notice dsh-pu-notice-error' : 'dsh-pu-notice'
          }
          role={status.phase === 'error' ? 'alert' : 'status'}
        >
          {statusNoticeText(status, t)}
        </div>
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
            <button
              type="button"
              className="ds-btn"
              onClick={() => void load(true, false)}
              disabled={refreshing}
              aria-busy={refreshing}
              data-plugin-action="refresh"
            >
              {refreshing ? t('checking') : t('refresh')}
            </button>
          </div>
        </div>
        {error === null ? null : (
          <div className="dsh-pu-notice dsh-pu-notice-error" role="alert">
            {t('loadFailed', { message: error })}
          </div>
        )}
        {staleError === null ? null : (
          <div className="dsh-pu-notice" role="status">
            {t('staleWarning', { message: staleError })}
          </div>
        )}
        {otherErrors.map((message, index) => (
          <div className="dsh-pu-notice dsh-pu-notice-error" role="alert" key={`err-${index}`}>
            {message}
          </div>
        ))}
        {managerUnavailable ? (
          <div className="dsh-pu-notice" role="status">
            {t('managerUnavailable')}
          </div>
        ) : null}
        {packages.length === 0 ? (
          <div className="dsh-pu-empty">{t('empty')}</div>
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
