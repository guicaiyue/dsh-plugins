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
 *
 * 阶段 2 试点（DSG4）：搜索框/按钮/表格/空态/加载态/错误提示改用共享组件
 * （Input / Button / Table / EmptyState / Loading / StatusAlert）；行仍是原生表格语义
 * （`Table` 渲染 `<table>`，行是 `<tr>`、单元格是 `<td>`），行内操作仍是按钮。
 */
import { Button, EmptyState, Input, Loading, StatusAlert, Table } from '@dsh-harness/ui-react'
import type { TableColumn } from '@dsh-harness/ui-react'
import type { ReactNode } from 'react'
import { errorText, formatTime, isBackendOff, isBackendUnavailable } from './view.ts'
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

  const descriptionCell = (item: CredentialItem): ReactNode =>
    typeof item.description === 'string' && item.description.length > 0 ? (
      <span className="dsh-cv-desc" title={item.description}>
        {item.description}
      </span>
    ) : (
      <span className="dsh-cv-muted">{t('noDescription')}</span>
    )

  const valueCell = (item: CredentialItem): ReactNode => {
    const key = String(item.key)
    const secret = Object.prototype.hasOwnProperty.call(revealed, key) ? revealed[key] : undefined
    const showing = secret !== undefined
    const rowBusy = busy !== null
    return (
      <div className="dsh-cv-cell-stack">
        <span className={showing ? 'dsh-cv-secret-value' : 'dsh-cv-muted'}>
          {showing ? secret : t('valueMasked')}
        </span>
        <div className="dsh-cv-row-actions">
          <Button
            variant="ghost"
            size="sm"
            aria-label={showing ? t('hideValueLabel', { key }) : t('showValueLabel', { key })}
            disabled={rowBusy}
            onClick={() => void vault.toggleReveal(key)}
          >
            {showing ? t('hide') : t('show')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('copyKeyLabel', { key })}
            disabled={rowBusy}
            onClick={() => void vault.copyKey(key)}
          >
            {t('copyKey')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('copyValueLabel', { key })}
            disabled={rowBusy}
            onClick={() => void vault.copyValue(key)}
          >
            {t('copyValue')}
          </Button>
        </div>
      </div>
    )
  }

  const actionsCell = (item: CredentialItem): ReactNode => {
    const key = String(item.key)
    return (
      <div className="dsh-cv-row-actions">
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('viewLabel', { key })}
          onClick={() => vault.openView(item)}
        >
          {t('view')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('editLabel', { key })}
          disabled={!writable}
          title={writeReason ?? undefined}
          onClick={() => vault.openEdit(item)}
        >
          {t('edit')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="dsh-cv-link-danger"
          aria-label={t('deleteLabel', { key })}
          disabled={!writable}
          title={writeReason ?? undefined}
          onClick={() => vault.openDelete(item)}
        >
          {t('delete')}
        </Button>
      </div>
    )
  }

  const columns: TableColumn<CredentialItem>[] = [
    {
      key: 'key',
      header: t('colKey'),
      render: (item) => <span className="dsh-cv-key">{String(item.key)}</span>,
    },
    { key: 'description', header: t('colDescription'), render: descriptionCell },
    { key: 'value', header: t('colValue'), render: valueCell },
    {
      key: 'updated',
      header: t('colUpdated'),
      render: (item) => <span className="dsh-cv-muted">{formatTime(item.updatedAt, t, 'unknown')}</span>,
    },
    { key: 'actions', header: t('colActions'), render: actionsCell },
  ]

  const renderBody = () => {
    if (creds === null && (credsPhase === 'loading' || credsPhase === 'idle')) {
      return <Loading>{t('loadingCredentials')}</Loading>
    }
    if (backendOff) {
      return (
        <div className="dsh-cv-empty" data-cv-backend="local">
          <EmptyState title={t('backendOffTitle')} description={t('backendOffHint')} />
        </div>
      )
    }
    if (backendUnavailable) {
      // 没有任何可用后端（backend: vaultwarden 但建不起来）：不拿空列表冒充「还没有凭证」（L2）。
      return (
        <div className="dsh-cv-empty" data-cv-backend="none">
          <StatusAlert
            tone="danger"
            title={t('backendUnavailableTitle')}
            action={<Button onClick={() => void vault.refreshAll()}>{t('retry')}</Button>}
          >
            {t('errVaultwardenUnavailable')}
          </StatusAlert>
        </div>
      )
    }
    if (creds === null) {
      return (
        <StatusAlert
          tone="danger"
          action={<Button onClick={() => void vault.refreshCredentials()}>{t('retry')}</Button>}
        >
          {t('credentialsLoadFailed', { message: errorText(credsError, t) })}
        </StatusAlert>
      )
    }
    if (credItems.length === 0) {
      return (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyHint')}
          action={(
            <Button
              variant="primary"
              disabled={!writable}
              title={writeReason ?? undefined}
              onClick={vault.openCreate}
            >
              {t('addCredential')}
            </Button>
          )}
        />
      )
    }
    if (filteredCreds.length === 0) {
      return (
        <EmptyState
          title={t('noMatchTitle')}
          description={t('noMatchHint')}
          action={<Button onClick={vault.clearSearch}>{t('clearSearch')}</Button>}
        />
      )
    }
    return (
      <Table
        columns={columns}
        rows={filteredCreds}
        rowKey={(item) => String(item.key)}
        label={t('tabCredentials')}
      />
    )
  }

  return (
    <div
      className="dsh-cv-panel"
      role="tabpanel"
      id="dsh-cv-panel-credentials"
      aria-label={t('tabCredentials')}
      tabIndex={0}
    >
      {credsError !== null && creds !== null ? (
        <StatusAlert
          tone="danger"
          action={<Button onClick={() => void vault.refreshCredentials()}>{t('retry')}</Button>}
        >
          {t('credentialsLoadFailed', { message: errorText(credsError, t) })}
        </StatusAlert>
      ) : null}
      <div className="dsh-cv-toolbar">
        <div className="dsh-cv-search">
          <Input
            type="search"
            value={search}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchLabel')}
            onChange={(event) => vault.onSearchChange(event.target.value)}
          />
        </div>
        <Button
          loading={refreshing || credsPhase === 'loading'}
          onClick={() => void vault.refreshCredentials()}
        >
          {t('refreshList')}
        </Button>
        <Button
          variant="primary"
          disabled={!writable}
          title={writeReason ?? undefined}
          aria-label={t('addLabel')}
          onClick={vault.openCreate}
        >
          {t('addCredential')}
        </Button>
      </div>
      {stateValue !== null && !writable && writeReason !== null ? <p className="dsh-cv-muted">{writeReason}</p> : null}
      {creds !== null ? (
        <div className="dsh-cv-muted">{t('filterCount', { shown: filteredCreds.length, total: credItems.length })}</div>
      ) : null}
      {renderBody()}
    </div>
  )
}
