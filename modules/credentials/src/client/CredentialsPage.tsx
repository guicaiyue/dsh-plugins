/**
 * 驾驶舱「凭证库」页（`cockpit.page` key `credentials-vaultwarden`，order 30，标签「凭证库」）。
 *
 * 旧包 `packages/dsh-credentials-vaultwarden/client/client.js`（1764 行）的页面半边，CR2 拆进
 * `modules/credentials/src/client/`：
 *   - 页面容器与本文件：状态徽章、横幅、提示条、两个标签、样式注入；
 *   - 数据与动作：`useVault.ts`（列表/状态/标签/明文）+ `useVaultDialog.ts`（六种对话框）；
 *   - 视图：`CredentialsPanel.tsx`（凭证表）、`RecordsPanel.tsx`（私有状态只读表）；
 *   - 对话框：`CredentialDialogs.tsx`、`RecordDialog.tsx`、`SettingsDialog.tsx`、`Modal.tsx`；
 *   - 纯逻辑：`view.ts`（校验/错误码/时间/过滤）、`api.ts`（8 条 Host 路由）、`translate.ts`；
 *   - 文案：`../shared/messages.ts`、样式：`styles.ts`。
 *
 * 与旧客户端的两处结构差别（行为不变）：
 *   1. 文案不再来自 `ctx.locale`（新架构的页面组件拿不到 props），改由 `createCredentialsTranslate()`
 *      从 `<html lang>` / `navigator.language` 取语言；页面标签「凭证库」由 `module.json` 声明。
 *   2. 样式不再在插件 `apply` 里注入，改成页面挂载时的 `useEffect`，卸载时移除 —— 所以页面
 *      **必须**在根元素上，重进页面时样式重新注入（可重入）。
 *
 * 默认关（CR2）：门面行的默认后端是 `local`；此时状态 `backend === 'local'`，页面显示
 * `backendOffTitle`/`backendOffHint` 而不是空的凭证表（见 `CredentialsPanel`）。
 *
 * 可重入（M0 V1）：组件没有模块级副作用；样式、定时器都落在 effect 里并清理。
 */
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { CREDENTIALS_CSS, STYLE_ATTRIBUTE } from './styles.ts'
import { createCredentialsTranslate } from './translate.ts'
import { useVault } from './useVault.ts'
import { badgeClass, errorText, isVaultwardenBackend, stateLabel } from './view.ts'
import { CredentialsPanel } from './CredentialsPanel.tsx'
import { RecordsPanel } from './RecordsPanel.tsx'
import { CredentialDialogs } from './CredentialDialogs.tsx'
import { RecordDialog } from './RecordDialog.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'
import type { TabId } from './types.ts'

/** 注入样式：已注入过（同属性节点）就复用它，卸载时一起移除。 */
function ensureStyles(): { remove?: () => void } | null {
  if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return null
  if (typeof document.querySelector === 'function') {
    const existing = document.querySelector(`style[${STYLE_ATTRIBUTE}]`)
    if (existing) return existing
  }
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTRIBUTE, '')
  style.textContent = CREDENTIALS_CSS
  document.head.appendChild(style)
  return style
}

export function CredentialsPage() {
  const t = createCredentialsTranslate()
  const vault = useVault(t)
  const { stateValue, stateName, stateError, readOnly, refreshing, notice, tab, creds, records } = vault

  useEffect(() => {
    const style = ensureStyles()
    return () => {
      if (style && typeof style.remove === 'function') style.remove()
    }
  }, [])

  const tabButton = (value: TabId, labelKey: string, count: number | null, index: number) => (
    <button
      key={value}
      id={`dsh-cv-tab-${value}`}
      type="button"
      role="tab"
      className="dsh-cv-tab"
      aria-selected={tab === value ? 'true' : 'false'}
      aria-controls={`dsh-cv-panel-${value}`}
      tabIndex={tab === value ? 0 : -1}
      ref={(node) => vault.setTabRef(value, node)}
      onClick={() => vault.selectTab(value)}
      onKeyDown={(event) => vault.onTabKeyDown(event, index)}
    >
      <span>{t(labelKey)}</span>
      {typeof count === 'number' ? <span className="dsh-cv-tab-count">{String(count)}</span> : null}
    </button>
  )

  const banners: ReactNode[] = []
  if (stateError !== null) {
    banners.push(
      <div key="state-error" className="dsh-cv-banner dsh-cv-banner-error" role="alert">
        <span className="dsh-cv-banner-text">{errorText(stateError, t)}</span>
        <button type="button" className="ds-btn" onClick={() => void vault.loadState()}>
          {t('retry')}
        </button>
      </div>,
    )
  }
  // 「未配置」横幅只给 vaultwarden 后端（真的在等 serverUrl/account/password 时）。
  // 默认 local 后端下 `/state` 也是 `unconfigured`，但那时正确的口径是面板里的
  // `backendOffTitle`/`backendOffHint`（带 backend 条件）—— 不再同时显示旧的 `unconfiguredHint`（L1）。
  if (stateValue !== null && stateName === 'unconfigured' && isVaultwardenBackend(stateValue)) {
    banners.push(
      <div key="unconfigured" className="dsh-cv-banner dsh-cv-banner-warn" role="status">
        <span className="dsh-cv-banner-text">{t('unconfiguredHint')}</span>
      </div>,
    )
  }
  if (stateValue !== null && (stateName === 'degraded' || stateName === 'error')) {
    const detail =
      stateValue.lastError && typeof stateValue.lastError === 'object' && typeof stateValue.lastError.code === 'string'
        ? errorText(stateValue.lastError.code, t)
        : t('degradedHint')
    banners.push(
      <div key="degraded" className="dsh-cv-banner dsh-cv-banner-error" role="alert">
        <span className="dsh-cv-banner-text">{`${stateLabel(stateName, t)}：${detail}`}</span>
        <button type="button" className="ds-btn" onClick={() => void vault.refreshAll()}>
          {t('retry')}
        </button>
      </div>,
    )
  }
  if (stateValue !== null && stateName === 'connecting') {
    banners.push(
      <div key="connecting" className="dsh-cv-banner dsh-cv-banner-info" role="status">
        <span className="dsh-cv-banner-text">{t('stateConnecting')}</span>
      </div>,
    )
  }
  if (readOnly) {
    banners.push(
      <div key="readonly" className="dsh-cv-banner dsh-cv-banner-warn" role="status">
        <span className="dsh-cv-banner-text">{t('readOnlyBanner')}</span>
      </div>,
    )
  }

  const noticeNode =
    notice === null ? null : (
      <div
        className={`dsh-cv-notice ${notice.kind === 'ok' ? 'dsh-cv-notice-ok' : 'dsh-cv-notice-error'}`}
        role={notice.kind === 'ok' ? 'status' : 'alert'}
      >
        <span>{typeof notice.textKey === 'string' ? t(notice.textKey) : errorText(notice.code, t)}</span>
        <button
          type="button"
          className="ds-btn dsh-cv-compact"
          aria-label={t('close')}
          onClick={() => vault.setNotice(null)}
        >
          ×
        </button>
      </div>
    )

  let dialogNode: ReactNode = null
  if (vault.dialog !== null) {
    if (vault.dialog.type === 'record') dialogNode = <RecordDialog t={t} vault={vault} />
    else if (vault.dialog.type === 'settings') dialogNode = <SettingsDialog t={t} vault={vault} />
    else dialogNode = <CredentialDialogs t={t} vault={vault} />
  }

  return (
    <div className="dsh-cv-page dsh-ds" data-harness-page="credentials:credentials-vaultwarden">
      <div className="dsh-cv-inner">
        <div className="dsh-cv-head">
          <div className="dsh-cv-heading">
            <h1 className="dsh-cv-title">{t('pageTitle')}</h1>
            <p className="dsh-cv-intro">{t('pageIntro')}</p>
          </div>
          <div className="dsh-cv-head-actions">
            <span className={badgeClass(stateName)}>
              <span className="dsh-cv-dot" aria-hidden="true" />
              {stateLabel(stateName, t)}
            </span>
            <button type="button" className="ds-btn" onClick={vault.openSettings}>
              {t('connectionSettings')}
            </button>
            <button
              type="button"
              className="ds-btn"
              disabled={refreshing}
              aria-label={t('refreshLabel')}
              onClick={() => void vault.refreshAll()}
            >
              {refreshing ? t('refreshingList') : t('refreshList')}
            </button>
          </div>
        </div>
        {banners.length > 0 ? banners : null}
        {noticeNode}
        <div className="dsh-cv-tabs" role="tablist" aria-label={t('tabsLabel')}>
          {tabButton('credentials', 'tabCredentials', creds === null ? null : vault.credItems.length, 0)}
          {tabButton('private', 'tabPrivate', records === null ? null : records.length, 1)}
        </div>
        {tab === 'credentials' ? <CredentialsPanel t={t} vault={vault} /> : <RecordsPanel t={t} vault={vault} />}
      </div>
      {dialogNode}
    </div>
  )
}
