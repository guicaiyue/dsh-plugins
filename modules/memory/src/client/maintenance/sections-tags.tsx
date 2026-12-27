/**
 * 维护页「Tag 管理」段（逐字搬自旧包 `client.js` 维护页 JSX 的 Tags 节）：
 * 刷新 Tag 列表（`list_tags`）、新建（`create_tag`）、删除（`delete_tag`）。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import { Button, StatusAlert, Text } from '@dsh-harness/ui-react'
import type { MaintenanceModel } from './model.ts'

/** Tag 管理段。 */
export function TagsSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    tagsBusy,
    ready,
    loadTags,
    tagsError,
    tagsResult,
    MaintenanceResult,
    newTag,
    setNewTag,
    deleteTagName,
    setDeleteTagName,
    writeBusy,
    askCreateTag,
    askDeleteTag,
    confirmPanel,
    writeFeedback,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintTagsNote')),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        Button,
        {
          loading: tagsBusy,
          disabled: tagsBusy || !ready,
          onClick: () => {
            void loadTags()
          },
        },
        tagsBusy ? t('maintTagListLoading') : t('maintRefreshTags'),
      ),
    ),
    tagsError === undefined
      ? null
      : h(StatusAlert, { tone: 'danger' }, t('error', { message: tagsError })),
    h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintTagList')),
    h(MaintenanceResult, { result: tagsResult, t }),
    h(TextField, {
      label: t('maintCreateTag'),
      value: newTag,
      hint: t('maintCreateTagHint'),
      onChange: setNewTag,
    }),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        Button,
        {
          disabled: !ready || writeBusy || newTag.trim() === '',
          onClick: askCreateTag,
        },
        t('maintCreateTagButton'),
      ),
    ),
    h(TextField, {
      label: t('maintDeleteTag'),
      value: deleteTagName,
      hint: t('maintDeleteTagHint'),
      onChange: setDeleteTagName,
    }),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        Button,
        {
          disabled: !ready || writeBusy || deleteTagName.trim() === '',
          onClick: askDeleteTag,
        },
        t('maintDeleteTagButton'),
      ),
    ),
    confirmPanel('tag'),
    writeFeedback('tag'),
  )
}
