/**
 * 「凭证」标签面板（旧包 `client/client.js` 的 `renderCredentialRow` / `renderCredentialTable` /
 * `renderCredentialBody` / `renderCredentialsPanel`）。
 *
 * 行为契约：
 *   - 首屏先显示加载占位（`loadingCredentials`），**不**先显示空状态；
 *   - 列表项永远只有元数据值：值列默认是掩码（`valueMasked`），只有用户点「显示」才发
 *     `POST .../reveal` 并把明文留在 `vault.revealed` 里；
 *   - 搜索只匹配 key/描述（`filterCredentials`），值搜不到（列表不带值）；
 *   - 只读/后端未就绪时新增、编辑、删除都禁用并带 `title` 说明；显示/复制不受影响；
 *   - 列表读取失败显示错误 + 重试，**不**伪装成空状态。
 *
 * CR2 增加的那个分支：门面默认后端是 `local` 时（`state.backend === 'local'`），列表按定义是空的，
 * 这时显示「Vaultwarden 后端未启用 + 怎么打开」，而不是「还没有凭证」。
 */
import { errorText, formatTime, isBackendOff, isBackendUnavailable } from './view.ts'
import type { ReactNode } from 'react'
import type { Translate } from './translate.ts'
import type { CredentialItem } from './types.ts'
import type { VaultController } from './useVault.ts'

export interface CredentialsPanelProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function CredentialsPanel({ t, vault }: CredentialsPanelProps) {
  const { creds, credsPhase, credsError, credItems, filteredCreds, search, revealed, busy, refreshing } = vault
  const { writable, writeReason, stateValue } = vault
  const backendOff = isBackendOff(stateValue)
  const backendUnavailable = isBackendUnavailable(stateValue)

  const cell = (labelKey: string, content: ReactNode, extraClass?: string) => (
    <div className={`dsh-cv-cell${extraClass === undefined ? '' : ` ${extraClass}`}`} role="cell">
      <span className="dsh-cv-cell-label">{t(labelKey)}</span>
      {content}
    </div>
  )

  const renderRow = (item: CredentialItem) => {
    const key = String(item.key)
    const secret = Object.prototype.hasOwnProperty.call(revealed, key) ? revealed[key] : undefined
    const showing = secret !== undefined
    const rowBusy = busy !== null
    const description =
      typeof item.description === 'string' && item.description.length > 0 ? (
        <span className="dsh-cv-desc" title={item.description}>
          {item.description}
        </span>
      ) : (
        <span className="dsh-cv-muted">{t('noDescription')}</span>
      )
    return (
      <div key={key} className="dsh-cv-trow" role="row">
        {cell('colKey', <span className="dsh-cv-key">{key}</span>)}
        {cell('colDescription', description)}
        {cell(
          'colValue',
          <div className="dsh-cv-secret">
            <span className={showing ? 'dsh-cv-secret-value' : 'dsh-cv-muted'}>
              {showing ? secret : t('valueMasked')}
            </span>
            <div className="dsh-cv-actions-cell">
              <button
                type="button"
                className="dsh-cv-link"
                aria-label={showing ? t('hideValueLabel', { key }) : t('showValueLabel', { key })}
                disabled={rowBusy}
                onClick={() => void vault.toggleReveal(key)}
              >
                {showing ? t('hide') : t('show')}
              </button>
              <button
                type="button"
                className="dsh-cv-link"
                aria-label={t('copyKeyLabel', { key })}
                disabled={rowBusy}
                onClick={() => void vault.copyKey(key)}
              >
                {t('copyKey')}
              </button>
              <button
                type="button"
                className="dsh-cv-link"
                aria-label={t('copyValueLabel', { key })}
                disabled={rowBusy}
                onClick={() => void vault.copyValue(key)}
              >
                {t('copyValue')}
              </button>
            </div>
          </div>,
        )}
        {cell('colUpdated', <span className="dsh-cv-muted">{formatTime(item.updatedAt, t, 'unknown')}</span>)}
        <div className="dsh-cv-cell dsh-cv-actions-cell" role="cell">
          <span className="dsh-cv-cell-label">{t('colActions')}</span>
          <button
            type="button"
            className="dsh-cv-link"
            aria-label={t('viewLabel', { key })}
            onClick={() => vault.openView(item)}
          >
            {t('view')}
          </button>
          <button
            type="button"
            className="dsh-cv-link"
            aria-label={t('editLabel', { key })}
            disabled={!writable}
            title={writeReason ?? undefined}
            onClick={() => vault.openEdit(item)}
          >
            {t('edit')}
          </button>
          <button
            type="button"
            className="dsh-cv-link dsh-cv-link-danger"
            aria-label={t('deleteLabel', { key })}
            disabled={!writable}
            title={writeReason ?? undefined}
            onClick={() => vault.openDelete(item)}
          >
            {t('delete')}
          </button>
        </div>
      </div>
    )
  }

  const renderTable = () => (
    <div className="dsh-cv-table" role="table" aria-label={t('tabCredentials')}>
      <div className="dsh-cv-thead" role="row">
        <div className="dsh-cv-cell" role="columnheader">
          {t('colKey')}
        </div>
        <div className="dsh-cv-cell" role="columnheader">
          {t('colDescription')}
        </div>
        <div className="dsh-cv-cell" role="columnheader">
          {t('colValue')}
        </div>
        <div className="dsh-cv-cell" role="columnheader">
          {t('colUpdated')}
        </div>
        <div className="dsh-cv-cell dsh-cv-actions-cell" role="columnheader">
          {t('colActions')}
        </div>
      </div>
      {filteredCreds.map(renderRow)}
    </div>
  )

  const renderBody = () => {
    if (creds === null && (credsPhase === 'loading' || credsPhase === 'idle')) {
      return (
        <div className="dsh-cv-empty" aria-busy="true">
          <p className="dsh-cv-empty-hint">{t('loadingCredentials')}</p>
        </div>
      )
    }
    if (backendOff) {
      return (
        <div className="dsh-cv-empty" data-cv-backend="local">
          <p className="dsh-cv-empty-title">{t('backendOffTitle')}</p>
          <p className="dsh-cv-empty-hint">{t('backendOffHint')}</p>
        </div>
      )
    }
    if (backendUnavailable) {
      // 没有任何可用后端（backend: vaultwarden 但建不起来）：不拿空列表冒充「还没有凭证」（L2）。
      return (
        <div className="dsh-cv-empty" data-cv-backend="none" role="alert">
          <p className="dsh-cv-empty-title">{t('backendUnavailableTitle')}</p>
          <p className="dsh-cv-empty-hint">{t('errVaultwardenUnavailable')}</p>
          <button type="button" className="ds-btn" onClick={() => void vault.refreshAll()}>
            {t('retry')}
          </button>
        </div>
      )
    }
    if (creds === null) {
      return (
        <div className="dsh-cv-empty" role="alert">
          <p className="dsh-cv-field-error">
            {t('credentialsLoadFailed', { message: errorText(credsError, t) })}
          </p>
          <button type="button" className="ds-btn" onClick={() => void vault.refreshCredentials()}>
            {t('retry')}
          </button>
        </div>
      )
    }
    if (credItems.length === 0) {
      return (
        <div className="dsh-cv-empty">
          <p className="dsh-cv-empty-title">{t('emptyTitle')}</p>
          <p className="dsh-cv-empty-hint">{t('emptyHint')}</p>
          <button
            type="button"
            className="ds-btn ds-btn--primary"
            disabled={!writable}
            title={writeReason ?? undefined}
            onClick={vault.openCreate}
          >
            {t('addCredential')}
          </button>
        </div>
      )
    }
    if (filteredCreds.length === 0) {
      return (
        <div className="dsh-cv-empty">
          <p className="dsh-cv-empty-title">{t('noMatchTitle')}</p>
          <p className="dsh-cv-empty-hint">{t('noMatchHint')}</p>
          <button type="button" className="ds-btn" onClick={vault.clearSearch}>
            {t('clearSearch')}
          </button>
        </div>
      )
    }
    return renderTable()
  }

  return (
    <div
      className="dsh-cv-panel"
      role="tabpanel"
      id="dsh-cv-panel-credentials"
      aria-labelledby="dsh-cv-tab-credentials"
      tabIndex={0}
    >
      {credsError !== null && creds !== null ? (
        <div className="dsh-cv-banner dsh-cv-banner-error" role="alert">
          <span className="dsh-cv-banner-text">
            {t('credentialsLoadFailed', { message: errorText(credsError, t) })}
          </span>
          <button type="button" className="ds-btn" onClick={() => void vault.refreshCredentials()}>
            {t('retry')}
          </button>
        </div>
      ) : null}
      <div className="dsh-cv-toolbar">
        <div className="dsh-cv-search">
          <input
            type="search"
            className="dsh-cv-input"
            value={search}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchLabel')}
            onChange={(event) => vault.onSearchChange(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="ds-btn"
          disabled={refreshing || credsPhase === 'loading'}
          onClick={() => void vault.refreshCredentials()}
        >
          {t('refreshList')}
        </button>
        <button
          type="button"
          className="ds-btn ds-btn--primary"
          disabled={!writable}
          title={writeReason ?? undefined}
          aria-label={t('addLabel')}
          onClick={vault.openCreate}
        >
          {t('addCredential')}
        </button>
      </div>
      {stateValue !== null && !writable && writeReason !== null ? <p className="dsh-cv-muted">{writeReason}</p> : null}
      {creds !== null ? (
        <div className="dsh-cv-muted">{t('filterCount', { shown: filteredCreds.length, total: credItems.length })}</div>
      ) : null}
      {renderBody()}
    </div>
  )
}
