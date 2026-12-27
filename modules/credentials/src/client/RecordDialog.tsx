/**
 * 「私有状态详情」对话框（旧包 `client/client.js` 的 `renderRecordDialog`）。
 *
 * 只显示非秘密摘要（`hasKey` / `hasEnv` / `envNames`），并明确写着只读；加载中与读取失败各有一态，
 * 失败给「重试」，不给假的空内容。
 *
 * 阶段 2 试点（DSG4）：对话框/加载/错误/按钮改用共享组件（Dialog / Loading / StatusAlert / Button）。
 */
import { Button, Dialog, Loading, StatusAlert } from '@dsh-harness/ui-react'
import type { ReactNode } from 'react'
import { dialogErrorText, formatTime } from './view.ts'
import type { Translate } from './translate.ts'
import type { VaultController } from './useVault.ts'

export interface RecordDialogProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function RecordDialog({ t, vault }: RecordDialogProps) {
  const dialog = vault.dialog
  if (dialog === null || dialog.type !== 'record') return null

  let content: ReactNode
  if (dialog.loading === true) {
    content = <Loading>{t('detailLoading')}</Loading>
  } else if (dialog.error !== null && dialog.error !== undefined) {
    content = (
      <StatusAlert
        tone="danger"
        action={<Button onClick={() => void vault.openRecord(dialog.key)}>{t('retry')}</Button>}
      >
        {t('detailLoadFailed', { message: dialogErrorText(dialog.error, t) })}
      </StatusAlert>
    )
  } else {
    const detail = dialog.detail && typeof dialog.detail === 'object' ? dialog.detail : {}
    const summary = detail.summary && typeof detail.summary === 'object' ? detail.summary : {}
    const envNames = Array.isArray(summary.envNames)
      ? summary.envNames.filter((name): name is string => typeof name === 'string')
      : []
    content = (
      <div className="dsh-cv-detail">
        <span className="dsh-cv-detail-label">{t('colKey')}</span>
        <span className="dsh-cv-key">{typeof detail.key === 'string' ? detail.key : dialog.key}</span>
        <span className="dsh-cv-detail-label">{t('colKind')}</span>
        <span className="dsh-cv-mono">{typeof detail.kind === 'string' ? detail.kind : t('unknown')}</span>
        <span className="dsh-cv-detail-label">{t('colUpdated')}</span>
        <span>{formatTime(detail.updatedAt, t, 'unknown')}</span>
        <span className="dsh-cv-detail-label">{t('summaryTitle')}</span>
        <div className="dsh-cv-detail">
          <span className="dsh-cv-detail-label">{t('summaryHasKey')}</span>
          <span>{summary.hasKey === true ? t('yes') : t('no')}</span>
          <span className="dsh-cv-detail-label">{t('summaryHasEnv')}</span>
          <span>{summary.hasEnv === true ? t('yes') : t('no')}</span>
          <span className="dsh-cv-detail-label">{t('summaryEnvNames')}</span>
          <span className="dsh-cv-mono">{envNames.length > 0 ? envNames.join(', ') : t('summaryNone')}</span>
        </div>
      </div>
    )
  }

  return (
    <Dialog
      open
      title={t('recordTitle')}
      closeLabel={t('close')}
      onClose={vault.closeDialog}
      footer={(
        <Button onClick={vault.closeDialog}>{t('close')}</Button>
      )}
    >
      <div className="dsh-cv-stack">
        {content}
        <p className="dsh-cv-hint">{t('recordReadonly')}</p>
      </div>
    </Dialog>
  )
}
