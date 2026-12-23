/**
 * 凭证的四个对话框（create / edit / view / delete）与两个共用片段
 * （未保存修改的放弃确认、对话框错误条）—— 旧包 `client/client.js` 的
 * `renderDiscardPrompt` / `renderDialogError` / `field` / `renderCreateDialog` /
 * `renderEditDialog` / `renderViewDialog` / `renderDeleteDialog`。
 *
 * 行为契约（测试会查）：
 *   - 创建：key 去首尾空格后校验；value 必填；description 单行 ≤500；成功关对话框、刷列表、提示 `created`；
 *   - 编辑：key 不可改；value 留空表示保持不变；`revealed` 只在对话框内显示明文；
 *   - 查看：明文默认掩码；「显示」发 `POST reveal`，「复制值」也先 reveal 再写剪贴板；
 *   - 删除：确认文案带 key，并**必须**说明是 Vaultwarden 软删除、不改旧 `.credentials.yaml`；
 *   - 有未保存修改时关对话框先问（`discardTitle`，`keepEditing` / `discardConfirm`）。
 */
import type { ReactNode } from 'react'
import { Modal } from './Modal.tsx'
import { dialogErrorText } from './view.ts'
import type { Translate } from './translate.ts'
import type { VaultController } from './useVault.ts'
import type { DialogError } from './types.ts'

export interface CredentialDialogsProps {
  readonly t: Translate
  readonly vault: VaultController
}

export function CredentialDialogs({ t, vault }: CredentialDialogsProps) {
  const dialog = vault.dialog
  if (dialog === null || dialog.type === 'record' || dialog.type === 'settings') return null

  const discardPrompt = () => {
    if (dialog.confirmDiscard !== true) return null
    return (
      <div className="dsh-cv-banner dsh-cv-banner-warn" role="alert">
        <div className="dsh-cv-banner-text">
          <p className="dsh-cv-value">{t('discardTitle')}</p>
          <p className="dsh-cv-hint">{t('discardHint')}</p>
          <div className="dsh-cv-inline">
            <button type="button" className="ds-btn" onClick={vault.dismissDiscard}>
              {t('keepEditing')}
            </button>
            <button type="button" className="ds-btn ds-btn--danger" onClick={vault.closeDialog}>
              {t('discardConfirm')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const dialogError = (error: DialogError | null | undefined) => {
    if (error === null || error === undefined) return null
    const conflict = error.kind === 'api' && error.code === 'vaultwarden-conflict'
    return (
      <div className="dsh-cv-inline">
        <p className="dsh-cv-field-error" role="alert">
          {dialogErrorText(error, t)}
        </p>
        {conflict ? (
          <button type="button" className="ds-btn" onClick={() => void vault.loadCredentials()}>
            {t('refreshList')}
          </button>
        ) : null}
      </div>
    )
  }

  const field = (id: string, labelKey: string, control: ReactNode, hintKey?: string, hintId?: string) => (
    <div className="dsh-cv-field">
      <label className="dsh-cv-field-label" htmlFor={id}>
        {t(labelKey)}
      </label>
      {control}
      {hintKey === undefined ? null : (
        <p className="dsh-cv-field-hint" id={hintId}>
          {t(hintKey)}
        </p>
      )}
    </div>
  )

  if (dialog.type === 'create') {
    return (
      <Modal
        title={t('createTitle')}
        labelledBy="dsh-cv-dialog-title"
        t={t}
        onClose={vault.requestClose}
        footer={[
          <button key="cancel" type="button" className="ds-btn" onClick={vault.requestClose}>
            {t('cancel')}
          </button>,
          <button
            key="save"
            type="button"
            className="ds-btn ds-btn--primary"
            disabled={dialog.busy === true}
            onClick={() => void vault.submitCreate()}
          >
            {dialog.busy === true ? t('creating') : t('save')}
          </button>,
        ]}
      >
        {discardPrompt()}
        {dialogError(dialog.error)}
        {field(
          'dsh-cv-create-key',
          'fieldKey',
          <input
            id="dsh-cv-create-key"
            type="text"
            className="dsh-cv-input dsh-cv-mono"
            value={dialog.key}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="dsh-cv-key-hint"
            data-autofocus=""
            onChange={(event) => vault.patchDialog({ key: event.target.value })}
          />,
          'keyHint',
          'dsh-cv-key-hint',
        )}
        {field(
          'dsh-cv-create-value',
          'fieldValue',
          <textarea
            id="dsh-cv-create-value"
            className="dsh-cv-input dsh-cv-textarea"
            value={dialog.value}
            aria-describedby="dsh-cv-value-hint"
            onChange={(event) => vault.patchDialog({ value: event.target.value })}
          />,
          'valueHint',
          'dsh-cv-value-hint',
        )}
        {field(
          'dsh-cv-create-desc',
          'fieldDescription',
          <input
            id="dsh-cv-create-desc"
            type="text"
            className="dsh-cv-input"
            value={dialog.description}
            aria-describedby="dsh-cv-desc-hint"
            onChange={(event) => vault.patchDialog({ description: event.target.value })}
          />,
          'descriptionHint',
          'dsh-cv-desc-hint',
        )}
      </Modal>
    )
  }

  if (dialog.type === 'edit') {
    return (
      <Modal
        title={t('editTitle')}
        labelledBy="dsh-cv-dialog-title"
        t={t}
        onClose={vault.requestClose}
        footer={[
          <button key="cancel" type="button" className="ds-btn" onClick={vault.requestClose}>
            {t('cancel')}
          </button>,
          <button
            key="save"
            type="button"
            className="ds-btn ds-btn--primary"
            disabled={dialog.busy === true}
            onClick={() => void vault.submitEdit()}
          >
            {dialog.busy === true ? t('saving') : t('save')}
          </button>,
        ]}
      >
        {discardPrompt()}
        {dialogError(dialog.error)}
        <div className="dsh-cv-field">
          <span className="dsh-cv-field-label">{t('fieldKey')}</span>
          <span className="dsh-cv-key">{dialog.key}</span>
          <p className="dsh-cv-field-hint">{t('keyHint')}</p>
        </div>
        {field(
          'dsh-cv-edit-value',
          'fieldValue',
          <textarea
            id="dsh-cv-edit-value"
            className="dsh-cv-input dsh-cv-textarea"
            value={dialog.value}
            placeholder={t('valueKeepHint')}
            aria-describedby="dsh-cv-value-hint"
            onChange={(event) => vault.patchDialog({ value: event.target.value })}
          />,
          'valueHint',
          'dsh-cv-value-hint',
        )}
        <div className="dsh-cv-inline">
          <button type="button" className="ds-btn" onClick={() => void vault.toggleDialogReveal()}>
            {dialog.revealed !== undefined ? t('hide') : t('show')}
          </button>
          {dialog.revealed !== undefined ? (
            <span className="dsh-cv-secret-value">{dialog.revealed}</span>
          ) : (
            <span className="dsh-cv-muted">{t('valueMasked')}</span>
          )}
        </div>
        {field(
          'dsh-cv-edit-desc',
          'fieldDescription',
          <input
            id="dsh-cv-edit-desc"
            type="text"
            className="dsh-cv-input"
            value={dialog.description}
            aria-describedby="dsh-cv-desc-hint"
            onChange={(event) => vault.patchDialog({ description: event.target.value })}
          />,
          'descriptionHint',
          'dsh-cv-desc-hint',
        )}
      </Modal>
    )
  }

  if (dialog.type === 'view') {
    return (
      <Modal
        title={t('viewTitle')}
        labelledBy="dsh-cv-dialog-title"
        t={t}
        onClose={vault.requestClose}
        footer={[
          <button key="close" type="button" className="ds-btn" onClick={vault.closeDialog}>
            {t('close')}
          </button>,
        ]}
      >
        {dialogError(dialog.error)}
        <div className="dsh-cv-detail">
          <span className="dsh-cv-detail-label">{t('fieldKey')}</span>
          <span className="dsh-cv-key">{dialog.key}</span>
          <span className="dsh-cv-detail-label">{t('fieldDescription')}</span>
          <span className="dsh-cv-desc">
            {dialog.description.length > 0 ? dialog.description : t('noDescription')}
          </span>
          <span className="dsh-cv-detail-label">{t('fieldValue')}</span>
          <div className="dsh-cv-secret">
            <span className={dialog.revealed !== undefined ? 'dsh-cv-secret-value' : 'dsh-cv-muted'}>
              {dialog.revealed !== undefined ? dialog.revealed : t('valueMasked')}
            </span>
            <div className="dsh-cv-inline">
              <button type="button" className="dsh-cv-link" onClick={() => void vault.toggleDialogReveal()}>
                {dialog.revealed !== undefined ? t('hide') : t('show')}
              </button>
              <button
                type="button"
                className="dsh-cv-link"
                disabled={vault.busy !== null}
                onClick={() => void vault.copyDialogValue()}
              >
                {t('copyValue')}
              </button>
            </div>
          </div>
        </div>
        <p className="dsh-cv-field-hint">{t('revealHint')}</p>
      </Modal>
    )
  }

  // 只剩 delete（record / settings 在页面层分流了，guard 也排除了）。
  return (
    <Modal
      title={t('deleteTitle')}
      labelledBy="dsh-cv-dialog-title"
      t={t}
      onClose={vault.requestClose}
      footer={[
        <button key="cancel" type="button" className="ds-btn" onClick={vault.requestClose}>
          {t('cancel')}
        </button>,
        <button
          key="delete"
          type="button"
          className="ds-btn ds-btn--danger"
          disabled={dialog.busy === true}
          onClick={() => void vault.submitDelete()}
        >
          {dialog.busy === true ? t('deleting') : t('delete')}
        </button>,
      ]}
    >
      {dialogError(dialog.error)}
      <p className="dsh-cv-value">{t('deleteConfirm', { key: dialog.key })}</p>
      <p className="dsh-cv-hint">{t('deleteSoftNote')}</p>
    </Modal>
  )
}
