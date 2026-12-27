/**
 * 「连接设置」对话框（旧包 `client/client.js` 的 `renderSettingsDialog`）。
 *
 * 页面内对话框，不是 DSH Settings 的一节（旧包就是这个口径，测试会查 `settings.section` 没被注册）。
 * 内容：状态、服务器、账号、上次同步、refs/records 计数、旧 `.credentials.yaml`、最近错误；
 * 下面是只读开关（`role="switch"`）与说明；底边是「刷新 / 重连」与「关闭」。
 *
 * CR2 加的一行：**当前后端**（`backend`）。默认是 `local`，这时不显示「未配置」那种像出错的
 * 样子，而是直接说「Vaultwarden 后端未启用」+ 怎么开（`backendOffHint`）。
 *
 * 阶段 2 试点（DSG4）：对话框/设置分组与设置行/徽标/开关/按钮/提示改用共享组件
 * （Dialog / SettingsGroup / SettingsRow / Badge / Switch / Button / StatusAlert）。
 */
import { Badge, Button, Dialog, SettingsGroup, SettingsRow, StatusAlert, Switch } from '@dsh-harness/ui-react'
import type { ReactNode } from 'react'
import { badgeTone, errorText, formatTime, isBackendOff, isBackendUnavailable, stateLabel } from './view.ts'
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
  const backendHint = backendOff ? t('backendOffHint') : backendUnavailable ? t('errVaultwardenUnavailable') : undefined

  const row = (key: string, label: string, content: ReactNode, extraClass?: string) => (
    <SettingsRow key={key} label={label}>
      <span className={extraClass === undefined ? 'dsh-cv-value' : `dsh-cv-value ${extraClass}`}>{content}</span>
    </SettingsRow>
  )

  const lastError =
    value !== null &&
    value.lastError &&
    typeof value.lastError === 'object' &&
    typeof value.lastError.code === 'string' ? (
      row('lastError', t('error'), value.lastError.code, 'dsh-cv-mono')
    ) : null

  const noticeNode =
    vault.notice === null ? null : (
      <StatusAlert tone={vault.notice.kind === 'ok' ? 'ok' : 'danger'}>
        {errorText(vault.notice.code, t)}
      </StatusAlert>
    )

  return (
    <Dialog
      open
      title={t('connectionSettings')}
      closeLabel={t('close')}
      onClose={vault.closeDialog}
      footer={(
        <>
          <Button disabled={vault.refreshing} onClick={() => void vault.refreshAll()}>
            {vault.refreshing ? t('refreshing') : t('refresh')}
          </Button>
          <Button onClick={vault.closeDialog}>{t('close')}</Button>
        </>
      )}
    >
      <div className="dsh-cv-stack">
        {noticeNode}
        <SettingsGroup>
          {row('status', t('status'), <Badge tone={badgeTone(currentState)}>{stateLabel(currentState, t)}</Badge>)}
          {row('backend', t('backendLabel'), backendText, 'dsh-cv-mono')}
          {row('server', t('server'), serverUrl, 'dsh-cv-mono')}
          {row('account', t('account'), account, 'dsh-cv-mono')}
          {row('lastSync', t('lastSync'), lastSync)}
          {row('refs', t('refs'), refs)}
          {row('records', t('records'), records)}
          {row('legacy', t('legacy'), legacyText)}
          {lastError}
          {backendHint !== undefined ? <p className="dsh-cv-hint">{backendHint}</p> : null}
        </SettingsGroup>
        <SettingsGroup>
          <SettingsRow label={t('readOnly')} hint={t('readOnlyHint')}>
            <Switch
              checked={currentReadOnly}
              onChange={() => void vault.toggleReadOnly()}
              label={t('readOnly')}
              disabled={vault.settingsBusy !== null}
              busy={vault.settingsBusy !== null}
            />
          </SettingsRow>
        </SettingsGroup>
      </div>
    </Dialog>
  )
}
