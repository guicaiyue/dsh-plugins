/**
 * 「插件私有状态」标签面板（旧包 `client/client.js` 的 `renderRecordRow` / `renderRecordsPanel`）。
 *
 * 只读：列表只有 `key`/`kind`/`updatedAt`，详情对话框只拿非秘密摘要（`hasKey`/`hasEnv`/`envNames`）；
 * 不提供写路由与按钮（本版本就这口径，旧包一致）。
 *
 * 阶段 2 试点（DSG4）：表格/按钮/加载/空态/提示改用共享组件（Table / Button / Loading /
 * EmptyState / StatusAlert）。
 */
import { Button, EmptyState, Loading, StatusAlert, Table } from '@dsh-harness/ui-react'
import type { TableColumn } from '@dsh-harness/ui-react'
import type { ReactNode } from 'react'
import { errorText, formatTime } from './view.ts'
import type { Translate } from './translate.ts'
import type { RecordItem } from './types.ts'
import type { VaultController } from './useVault.ts'

export interface RecordsPanelProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function RecordsPanel({ t, vault }: RecordsPanelProps) {
  const { records, recordsPhase, recordsError, refreshing } = vault

  const columns: TableColumn<RecordItem>[] = [
    {
      key: 'key',
      header: t('colKey'),
      render: (item) => <span className="dsh-cv-key">{String(item.key)}</span>,
    },
    {
      key: 'kind',
      header: t('colKind'),
      render: (item) => (
        <span className="dsh-cv-mono">{typeof item.kind === 'string' ? item.kind : t('unknown')}</span>
      ),
    },
    {
      key: 'updated',
      header: t('colUpdated'),
      render: (item) => <span className="dsh-cv-muted">{formatTime(item.updatedAt, t, 'unknown')}</span>,
    },
    {
      key: 'actions',
      header: t('colActions'),
      render: (item) => {
        const key = String(item.key)
        return (
          <div className="dsh-cv-row-actions">
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('recordViewLabel', { key })}
              onClick={() => void vault.openRecord(key)}
            >
              {t('viewRecord')}
            </Button>
          </div>
        )
      },
    },
  ]

  let body: ReactNode
  if (records === null && (recordsPhase === 'loading' || recordsPhase === 'idle')) {
    body = <Loading>{t('loading')}</Loading>
  } else if (records === null) {
    body = (
      <StatusAlert
        tone="danger"
        action={<Button onClick={() => void vault.refreshRecords()}>{t('retry')}</Button>}
      >
        {t('recordsLoadFailed', { message: errorText(recordsError, t) })}
      </StatusAlert>
    )
  } else if (records.length === 0) {
    body = <EmptyState title={t('privateEmptyTitle')} description={t('privateEmptyHint')} />
  } else {
    body = <Table columns={columns} rows={records} rowKey={(item) => String(item.key)} label={t('tabPrivate')} />
  }

  return (
    <div
      className="dsh-cv-panel"
      role="tabpanel"
      id="dsh-cv-panel-private"
      aria-label={t('tabPrivate')}
      tabIndex={0}
    >
      <StatusAlert tone="info">{t('privateIntro')}</StatusAlert>
      {recordsError !== null && records !== null ? (
        <StatusAlert
          tone="danger"
          action={<Button onClick={() => void vault.refreshRecords()}>{t('retry')}</Button>}
        >
          {t('recordsLoadFailed', { message: errorText(recordsError, t) })}
        </StatusAlert>
      ) : null}
      <div className="dsh-cv-toolbar">
        <Button
          loading={refreshing || recordsPhase === 'loading'}
          onClick={() => void vault.refreshRecords()}
        >
          {t('refreshList')}
        </Button>
      </div>
      {body}
    </div>
  )
}
