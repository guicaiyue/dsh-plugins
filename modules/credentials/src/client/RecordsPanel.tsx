/**
 * 「插件私有状态」标签面板（旧包 `client/client.js` 的 `renderRecordRow` / `renderRecordsPanel`）。
 *
 * 只读：列表只有 `key`/`kind`/`updatedAt`，详情对话框只拿非秘密摘要（`hasKey`/`hasEnv`/`envNames`）；
 * 不提供写路由与按钮（本版本就这口径，旧包一致）。
 */
import { errorText, formatTime } from './view.ts'
import type { ReactNode } from 'react'
import type { Translate } from './translate.ts'
import type { RecordItem } from './types.ts'
import type { VaultController } from './useVault.ts'

export interface RecordsPanelProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function RecordsPanel({ t, vault }: RecordsPanelProps) {
  const { records, recordsPhase, recordsError, refreshing } = vault

  const cell = (labelKey: string, content: ReactNode, extraClass?: string) => (
    <div className={`dsh-cv-cell${extraClass === undefined ? '' : ` ${extraClass}`}`} role="cell">
      <span className="dsh-cv-cell-label">{t(labelKey)}</span>
      {content}
    </div>
  )

  const renderRow = (item: RecordItem) => {
    const key = String(item.key)
    return (
      <div key={key} className="dsh-cv-trow" role="row">
        {cell('colKey', <span className="dsh-cv-key">{key}</span>)}
        {cell('colKind', <span className="dsh-cv-mono">{typeof item.kind === 'string' ? item.kind : t('unknown')}</span>)}
        {cell('colUpdated', <span className="dsh-cv-muted">{formatTime(item.updatedAt, t, 'unknown')}</span>)}
        <div className="dsh-cv-cell dsh-cv-actions-cell" role="cell">
          <span className="dsh-cv-cell-label">{t('colActions')}</span>
          <button
            type="button"
            className="dsh-cv-link"
            aria-label={t('recordViewLabel', { key })}
            onClick={() => void vault.openRecord(key)}
          >
            {t('viewRecord')}
          </button>
        </div>
      </div>
    )
  }

  let body: ReactNode
  if (records === null && (recordsPhase === 'loading' || recordsPhase === 'idle')) {
    body = (
      <div className="dsh-cv-empty" aria-busy="true">
        <p className="dsh-cv-empty-hint">{t('loading')}</p>
      </div>
    )
  } else if (records === null) {
    body = (
      <div className="dsh-cv-empty" role="alert">
        <p className="dsh-cv-field-error">{t('recordsLoadFailed', { message: errorText(recordsError, t) })}</p>
        <button type="button" className="ds-btn" onClick={() => void vault.refreshRecords()}>
          {t('retry')}
        </button>
      </div>
    )
  } else if (records.length === 0) {
    body = (
      <div className="dsh-cv-empty">
        <p className="dsh-cv-empty-title">{t('privateEmptyTitle')}</p>
        <p className="dsh-cv-empty-hint">{t('privateEmptyHint')}</p>
      </div>
    )
  } else {
    body = (
      <div className="dsh-cv-table dsh-cv-table-records" role="table" aria-label={t('tabPrivate')}>
        <div className="dsh-cv-thead" role="row">
          <div className="dsh-cv-cell" role="columnheader">
            {t('colKey')}
          </div>
          <div className="dsh-cv-cell" role="columnheader">
            {t('colKind')}
          </div>
          <div className="dsh-cv-cell" role="columnheader">
            {t('colUpdated')}
          </div>
          <div className="dsh-cv-cell dsh-cv-actions-cell" role="columnheader">
            {t('colActions')}
          </div>
        </div>
        {records.map(renderRow)}
      </div>
    )
  }

  return (
    <div
      className="dsh-cv-panel"
      role="tabpanel"
      id="dsh-cv-panel-private"
      aria-labelledby="dsh-cv-tab-private"
      tabIndex={0}
    >
      <div className="dsh-cv-banner dsh-cv-banner-info">
        <span className="dsh-cv-banner-text">{t('privateIntro')}</span>
      </div>
      {recordsError !== null && records !== null ? (
        <div className="dsh-cv-banner dsh-cv-banner-error" role="alert">
          <span className="dsh-cv-banner-text">{t('recordsLoadFailed', { message: errorText(recordsError, t) })}</span>
          <button type="button" className="ds-btn" onClick={() => void vault.refreshRecords()}>
            {t('retry')}
          </button>
        </div>
      ) : null}
      <div className="dsh-cv-toolbar">
        <button
          type="button"
          className="ds-btn"
          disabled={refreshing || recordsPhase === 'loading'}
          onClick={() => void vault.refreshRecords()}
        >
          {t('refreshList')}
        </button>
      </div>
      {body}
    </div>
  )
}
