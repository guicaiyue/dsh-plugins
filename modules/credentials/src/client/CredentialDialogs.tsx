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
 *
 * 阶段 2 试点（DSG4）：对话框/确认框、表单字段、输入框、按钮、错误与放弃确认提示改用共享组件
 * （Dialog / ConfirmDialog / Field / Input / Textarea / Button / StatusAlert）。客户端校验错误
 * 落在对应字段（`aria-invalid` + `aria-describedby` 指向错误文案，由 `Field` 注入）；服务端错误
 * 用 `StatusAlert`（danger，role=alert）。提交中 `Dialog busy` 拦住 Escape/遮罩/关闭按钮。
 */
import { Button, ConfirmDialog, Dialog, Field, Input, StatusAlert, Textarea } from '@dsh-harness/ui-react'
import { dialogErrorText } from './view.ts'
import type { Translate } from './translate.ts'
import type { VaultController } from './useVault.ts'
import type { DialogError } from './types.ts'

export interface CredentialDialogsProps {
  readonly t: Translate
  readonly vault: VaultController
}

type FieldKey = 'key' | 'value' | 'description'

/** 本地校验错误 → 落在哪个字段（key/value/description）；非校验错返回 null。 */
export function clientErrorField(error: DialogError | null | undefined): FieldKey | null {
  if (error === null || error === undefined || error.kind !== 'client') return null
  if (error.textKey === 'clientKeyError') return 'key'
  if (error.textKey === 'clientValueError' || error.textKey === 'clientValueTooLarge') return 'value'
  if (error.textKey === 'clientDescriptionError') return 'description'
  return null
}

export function CredentialDialogs({ t, vault }: CredentialDialogsProps) {
  const dialog = vault.dialog
  if (dialog === null || dialog.type === 'record' || dialog.type === 'settings') return null

  const fieldError = clientErrorField(dialog.error)
  const topError = dialog.error !== undefined && dialog.error !== null && fieldError === null ? dialog.error : null
  const errorTextFor = (field: FieldKey): string | undefined => {
    if (fieldError !== field || dialog.error === null || dialog.error === undefined) return undefined
    return dialogErrorText(dialog.error, t)
  }

  const discardPrompt = () => {
    if (dialog.confirmDiscard !== true) return null
    return (
      <StatusAlert
        tone="warn"
        role="alert"
        title={t('discardTitle')}
        action={(
          <>
            <Button onClick={vault.dismissDiscard}>{t('keepEditing')}</Button>
            <Button variant="danger" onClick={vault.closeDialog}>{t('discardConfirm')}</Button>
          </>
        )}
      >
        {t('discardHint')}
      </StatusAlert>
    )
  }

  /** 服务端错误：共享 Alert（danger，role=alert）；冲突时给「刷新列表」。 */
  const dialogError = (error: DialogError | null | undefined) => {
    if (error === null || error === undefined) return null
    const conflict = error.kind === 'api' && error.code === 'vaultwarden-conflict'
    return (
      <StatusAlert
        tone="danger"
        action={conflict ? <Button onClick={() => void vault.loadCredentials()}>{t('refreshList')}</Button> : undefined}
      >
        {dialogErrorText(error, t)}
      </StatusAlert>
    )
  }

  if (dialog.type === 'create') {
    return (
      <Dialog
        open
        title={t('createTitle')}
        closeLabel={t('close')}
        busy={dialog.busy === true}
        onClose={vault.requestClose}
        footer={(
          <>
            <Button disabled={dialog.busy === true} onClick={vault.requestClose}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={dialog.busy === true}
              onClick={() => void vault.submitCreate()}
            >
              {dialog.busy === true ? t('creating') : t('save')}
            </Button>
          </>
        )}
      >
        <div className="dsh-cv-stack">
          {discardPrompt()}
          {dialogError(topError)}
          <Field id="dsh-cv-create-key" label={t('fieldKey')} hint={t('keyHint')} error={errorTextFor('key')}>
            <Input
              id="dsh-cv-create-key"
              type="text"
              className="dsh-cv-mono"
              value={dialog.key}
              autoComplete="off"
              spellCheck={false}
              modalAutofocus
              onChange={(event) => vault.patchDialog({ key: event.target.value })}
            />
          </Field>
          <Field id="dsh-cv-create-value" label={t('fieldValue')} hint={t('valueHint')} error={errorTextFor('value')}>
            <Textarea
              id="dsh-cv-create-value"
              value={dialog.value}
              onChange={(event) => vault.patchDialog({ value: event.target.value })}
            />
          </Field>
          <Field
            id="dsh-cv-create-desc"
            label={t('fieldDescription')}
            hint={t('descriptionHint')}
            error={errorTextFor('description')}
          >
            <Input
              id="dsh-cv-create-desc"
              type="text"
              value={dialog.description}
              onChange={(event) => vault.patchDialog({ description: event.target.value })}
            />
          </Field>
        </div>
      </Dialog>
    )
  }

  if (dialog.type === 'edit') {
    return (
      <Dialog
        open
        title={t('editTitle')}
        closeLabel={t('close')}
        busy={dialog.busy === true}
        onClose={vault.requestClose}
        footer={(
          <>
            <Button disabled={dialog.busy === true} onClick={vault.requestClose}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={dialog.busy === true}
              onClick={() => void vault.submitEdit()}
            >
              {dialog.busy === true ? t('saving') : t('save')}
            </Button>
          </>
        )}
      >
        <div className="dsh-cv-stack">
          {discardPrompt()}
          {dialogError(topError)}
          <div className="dsh-cv-cell-stack">
            <span className="dsh-cv-muted">{t('fieldKey')}</span>
            <span className="dsh-cv-key">{dialog.key}</span>
            <span className="dsh-cv-hint">{t('keyHint')}</span>
          </div>
          <Field id="dsh-cv-edit-value" label={t('fieldValue')} hint={t('valueHint')} error={errorTextFor('value')}>
            <Textarea
              id="dsh-cv-edit-value"
              value={dialog.value}
              placeholder={t('valueKeepHint')}
              onChange={(event) => vault.patchDialog({ value: event.target.value })}
            />
          </Field>
          <div className="dsh-cv-inline">
            <Button onClick={() => void vault.toggleDialogReveal()}>
              {dialog.revealed !== undefined ? t('hide') : t('show')}
            </Button>
            {dialog.revealed !== undefined ? (
              <span className="dsh-cv-secret-value">{dialog.revealed}</span>
            ) : (
              <span className="dsh-cv-muted">{t('valueMasked')}</span>
            )}
          </div>
          <Field
            id="dsh-cv-edit-desc"
            label={t('fieldDescription')}
            hint={t('descriptionHint')}
            error={errorTextFor('description')}
          >
            <Input
              id="dsh-cv-edit-desc"
              type="text"
              value={dialog.description}
              onChange={(event) => vault.patchDialog({ description: event.target.value })}
            />
          </Field>
        </div>
      </Dialog>
    )
  }

  if (dialog.type === 'view') {
    return (
      <Dialog
        open
        title={t('viewTitle')}
        closeLabel={t('close')}
        busy={dialog.busy === true}
        onClose={vault.requestClose}
        footer={(
          <Button onClick={vault.closeDialog}>{t('close')}</Button>
        )}
      >
        <div className="dsh-cv-stack">
          {dialogError(topError)}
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
                <Button variant="ghost" size="sm" onClick={() => void vault.toggleDialogReveal()}>
                  {dialog.revealed !== undefined ? t('hide') : t('show')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={vault.busy !== null}
                  onClick={() => void vault.copyDialogValue()}
                >
                  {t('copyValue')}
                </Button>
              </div>
            </div>
          </div>
          <p className="dsh-cv-hint">{t('revealHint')}</p>
        </div>
      </Dialog>
    )
  }

  // 只剩 delete（record / settings 在页面层分流了，guard 也排除了）。
  const deleteDescription = (
    <>
      <span className="dsh-cv-block">{t('deleteConfirm', { key: dialog.key })}</span>
      <span className="dsh-cv-block">{t('deleteSoftNote')}</span>
      {topError === null ? null : (
        <span className="dsh-cv-block" role="alert">
          {dialogErrorText(topError, t)}
          {topError.kind === 'api' && topError.code === 'vaultwarden-conflict' ? (
            <Button size="sm" onClick={() => void vault.loadCredentials()}>{t('refreshList')}</Button>
          ) : null}
        </span>
      )}
    </>
  )
  return (
    <ConfirmDialog
      open
      title={t('deleteTitle')}
      description={deleteDescription}
      confirmLabel={dialog.busy === true ? t('deleting') : t('delete')}
      cancelLabel={t('cancel')}
      tone="danger"
      busy={dialog.busy === true}
      onConfirm={() => void vault.submitDelete()}
      onCancel={vault.requestClose}
    />
  )
}
