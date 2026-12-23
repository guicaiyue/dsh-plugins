/**
 * 维护页「节点内容编辑」与「删除」两段（逐字搬自旧包 `client.js` 维护页 JSX 的 Edit / Delete 节）。
 *
 * `update` 只有 `content --append <text>` 或 `content --old <old> --new <new>` 两种拼法
 * （参数校验在 `writes.ts` 的 `decideUpdate`）；`delete` 的 kind 下拉由
 * `MAINTENANCE_DELETE_KINDS` 生成，`name` / `tag` / `inhibition` 才带 value 输入框。
 */
import { createElement as h, Fragment } from 'react'
import type { ReactElement } from 'react'
import type { MaintenanceModel } from './model.ts'

/** 节点内容编辑段。 */
export function EditSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    SelectField,
    TextArea,
    updateTarget,
    setUpdateTarget,
    updateMode,
    setUpdateMode,
    updateAppend,
    setUpdateAppend,
    updateOld,
    setUpdateOld,
    updateNew,
    setUpdateNew,
    ready,
    writeBusy,
    askUpdate,
    confirmPanel,
    writeFeedback,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintEdit')),
    h('div', { className: 'dshhw-note' }, t('maintEditNote')),
    h(TextField, {
      label: t('maintEditTarget'),
      value: updateTarget,
      onChange: setUpdateTarget,
    }),
    h(SelectField, {
      label: t('maintEditMode'),
      value: updateMode,
      options: [
        { value: 'append', label: t('maintEditModeAppend') },
        { value: 'replace', label: t('maintEditModeReplace') },
      ],
      onChange: setUpdateMode,
    }),
    updateMode === 'append'
      ? h(TextArea, {
          label: t('maintEditAppend'),
          value: updateAppend,
          rows: 4,
          hint: t('maintEditAppendHint'),
          onChange: setUpdateAppend,
        })
      : h(
          Fragment,
          null,
          h(TextArea, {
            key: 'old',
            label: t('maintEditOld'),
            value: updateOld,
            rows: 3,
            hint: t('maintEditOldHint'),
            onChange: setUpdateOld,
          }),
          h(TextArea, {
            key: 'new',
            label: t('maintEditNew'),
            value: updateNew,
            rows: 3,
            hint: t('maintEditNewHint'),
            onChange: setUpdateNew,
          }),
        ),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled:
            !ready ||
            writeBusy ||
            updateTarget.trim() === '' ||
            (updateMode === 'append'
              ? updateAppend.trim() === ''
              : updateOld.trim() === '' || updateNew.trim() === ''),
          onClick: askUpdate,
        },
        t('maintEditButton'),
      ),
    ),
    confirmPanel('edit'),
    writeFeedback('edit'),
  )
}

/** 删除段。 */
export function DeleteSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    SelectField,
    deleteTarget,
    setDeleteTarget,
    deleteKind,
    setDeleteKind,
    deleteKindOptions,
    deleteValue,
    setDeleteValue,
    deleteValueKinds,
    ready,
    writeBusy,
    askDelete,
    confirmPanel,
    writeFeedback,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintDelete')),
    h('div', { className: 'dshhw-note' }, t('maintDeleteNote')),
    h(TextField, {
      label: t('maintDeleteTarget'),
      value: deleteTarget,
      onChange: setDeleteTarget,
    }),
    h(SelectField, {
      label: t('maintDeleteKind'),
      value: deleteKind,
      options: deleteKindOptions,
      onChange: setDeleteKind,
    }),
    deleteKind !== '' && deleteValueKinds.has(deleteKind)
      ? h(TextField, {
          label: t('maintDeleteValue'),
          value: deleteValue,
          hint: t('maintDeleteValueHint'),
          onChange: setDeleteValue,
        })
      : null,
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled:
            !ready ||
            writeBusy ||
            deleteTarget.trim() === '' ||
            (deleteValueKinds.has(deleteKind) && deleteValue.trim() === ''),
          onClick: askDelete,
        },
        t('maintDeleteButton'),
      ),
    ),
    confirmPanel('delete'),
    writeFeedback('delete'),
  )
}
