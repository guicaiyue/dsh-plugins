/**
 * 维护页的「说明书」与「只读维护命令」。
 *
 * `MAINTENANCE_MANUALS` 三个按钮切说明书（`GET /maintenance/manual?name=` 由 hook 里的 effect
 * 触发）；只读命令区是 `command` 下拉 + `commandFields` + 命令预览 + 「执行」按钮。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import { Button, Select, StatusAlert, Text } from '@dsh-harness/ui-react'
import { MAINTENANCE_COMMANDS, MAINTENANCE_MANUALS } from './constants.ts'
import type { MaintenanceModel } from './model.ts'

/** 说明书段。 */
export function ManualSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    manualName,
    setManualName,
    manualLoading,
    manualError,
    manual,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h(
      'div',
      { className: 'dshhw-tabs' },
      MAINTENANCE_MANUALS.map((name) =>
        h(
          Button,
          {
            key: name,
            'aria-pressed': name === manualName,
            variant: name === manualName ? 'neutral' : 'ghost',
            onClick: () => setManualName(name),
          },
          name,
        ),
      ),
    ),
    manualLoading ? h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintManualLoading')) : null,
    manualError === undefined
      ? null
      : h(StatusAlert, { tone: 'danger' }, t('maintManualFailed', { message: manualError })),
    manual === undefined
      ? null
      : h(
          'div',
          null,
          h(Text, { as: 'div', variant: 'caption', muted: true }, manual.path ?? ''),
          h('pre', { className: 'dshhw-pre' }, manual.content ?? ''),
        ),
  )
}

/** 只读维护命令段。 */
export function RunSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    Field,
    setCommand,
    setResult,
    setError,
    command,
    commandFields,
    preview,
    args,
    busy,
    ready,
    run,
    error,
    result,
    MaintenanceResult,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintRunNote')),
    h(
      Field,
      { label: t('maintCommand') },
      h(
        Select,
        {
          value: command,
          onChange: (event: { target: { value: string } }) => {
            setCommand(event.target.value)
            setResult(undefined)
            setError(undefined)
          },
        },
        MAINTENANCE_COMMANDS.map((name) => h('option', { key: name, value: name }, name)),
      ),
    ),
    commandFields,
    h(Text, { as: 'div', variant: 'caption', muted: true }, `${t('maintPreview')}: ${preview}`),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        Button,
        {
          variant: 'primary',
          loading: busy,
          disabled: busy || !ready || args === null,
          onClick: () => {
            void run()
          },
        },
        busy ? t('maintRunning') : t('maintRunButton'),
      ),
    ),
    error === undefined ? null : h(StatusAlert, { tone: 'danger' }, t('error', { message: error })),
    h(MaintenanceResult, { result, t }),
  )
}
