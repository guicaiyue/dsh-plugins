/**
 * 「连接设置」对话框（旧包 `client/client.js` 的 `renderSettingsDialog`）。
 *
 * 页面内对话框，不是 DSH Settings 的一节（旧包就是这个口径，测试会查 `settings.section` 没被注册）。
 * 内容：状态、服务器、账号、上次同步、refs/records 计数、旧 `.credentials.yaml`、最近错误；
 * 下面是只读开关（`role="switch"`）与说明；底边是「刷新 / 重连」与「关闭」。
 *
 * CR2 加的一行：**当前后端**（`backend`）。默认是 `local`，这时不显示「未配置」那种像出错的
 * 样子，而是直接说「Vaultwarden 后端未启用」+ 怎么开（`backendOffHint`）。
 */
import { Modal } from './Modal.tsx'
import { errorText, formatTime, isBackendOff, isBackendUnavailable, stateClass, stateLabel } from './view.ts'
import type { ReactNode } from 'react'
import type { Translate } from './translate.ts'
import type { VaultController } from './useVault.ts'

export interface SettingsDialogProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function SettingsDialog({ t, vault }: SettingsDialogProps) {
  const dialog = vault.dialog
  if (dialog === null || dialog.type !== 'settings') return null

  const value = vault.stateValue
  const legacy = value !== null && value.legacy && typeof value.legacy === 'object' ? value.legacy : {}
  const counts = value !== null && value.counts && typeof value.counts === 'object' ? value.counts : {}
  const currentState = value !== null && typeof value.state === 'string' ? value.state : vault.stateName
  const currentReadOnly = value !== null && value.readOnly === true
  const legacyText = `${legacy.available === true ? t('legacyAvailable') : t('legacyUnavailable')} · ${
    legacy.imported === true ? t('legacyImported') : t('legacyNotImported')
  }`
  const serverUrl =
    value !== null && typeof value.serverUrl === 'string' && value.serverUrl.length > 0 ? value.serverUrl : t('unknown')
  const account =
    value !== null && typeof value.account === 'string' && value.account.length > 0 ? value.account : t('unknown')
  const lastSync = value !== null ? formatTime(value.lastSyncAt, t, 'never') : t('unknown')
  const refs = String(value !== null && typeof counts.refs === 'number' ? counts.refs : 0)
  const records = String(value !== null && typeof counts.records === 'number' ? counts.records : 0)
  const backendOff = isBackendOff(value)
  const backendUnavailable = isBackendUnavailable(value)
  // 三条边界分开写（L2）：local / vaultwarden / 没有可用后端（`backend: null`）/ 状态还没读到（value === null）。
  const backendText =
    value === null
      ? t('unknown')
      : backendOff
        ? t('backendLocal')
        : backendUnavailable
          ? t('backendUnavailableTitle')
          : t('backendVaultwarden')

  const row = (key: string, label: string, content: ReactNode, extraClass?: string) => (
    <div key={key} className="dsh-cv-row">
      <div className="dsh-cv-label">{label}</div>
      <div className={`dsh-cv-value${extraClass === undefined ? '' : ` ${extraClass}`}`}>{content}</div>
    </div>
  )

  const lastError =
    value !== null &&
    value.lastError &&
    typeof value.lastError === 'object' &&
    typeof value.lastError.code === 'string' ? (
      row('lastError', t('error'), value.lastError.code, 'dsh-cv-mono')
    ) : null

  return (
    <Modal
      title={t('connectionSettings')}
      labelledBy="dsh-cv-dialog-title"
      t={t}
      onClose={vault.closeDialog}
      footer={[
        <button
          key="refresh"
          type="button"
          className="ds-btn"
          disabled={vault.refreshing}
          onClick={() => void vault.refreshAll()}
        >
          {vault.refreshing ? t('refreshing') : t('refresh')}
        </button>,
        <button key="close" type="button" className="ds-btn" onClick={vault.closeDialog}>
          {t('close')}
        </button>,
      ]}
    >
      {vault.notice === null ? null : (
        <p className="dsh-cv-error" role="alert">
          {errorText(vault.notice.code, t)}
        </p>
      )}
      <div className="ds-card dsh-cv-stack">
        {row(
          'status',
          t('status'),
          <span className={`dsh-cv-state dsh-cv-state-${stateClass(currentState)}`}>{stateLabel(currentState, t)}</span>,
        )}
        {row('backend', t('backendLabel'), backendText, 'dsh-cv-mono')}
        {row('server', t('server'), serverUrl, 'dsh-cv-mono')}
        {row('account', t('account'), account, 'dsh-cv-mono')}
        {row('lastSync', t('lastSync'), lastSync)}
        {row('refs', t('refs'), refs)}
        {row('records', t('records'), records)}
        {row('legacy', t('legacy'), legacyText)}
        {lastError}
        {backendOff ? <p className="dsh-cv-hint">{t('backendOffHint')}</p> : null}
        {backendUnavailable ? <p className="dsh-cv-hint">{t('errVaultwardenUnavailable')}</p> : null}
      </div>
      <div className="ds-card dsh-cv-stack">
        <button
          type="button"
          role="switch"
          aria-checked={currentReadOnly ? 'true' : 'false'}
          className="dsh-cv-switch"
          disabled={vault.settingsBusy !== null}
          onClick={() => void vault.toggleReadOnly()}
        >
          <span className="dsh-cv-track">
            <span className="dsh-cv-knob" />
          </span>
          <span>{t('readOnly')}</span>
        </button>
        <p className="dsh-cv-hint">{t('readOnlyHint')}</p>
      </div>
    </Modal>
  )
}
