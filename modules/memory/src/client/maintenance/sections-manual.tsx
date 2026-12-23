/**
 * 维护页「说明书」与「只读维护命令」两段（逐字搬自旧包 `client.js` 维护页 JSX 的前两节）。
 *
 * `MAINTENANCE_MANUALS` 三个按钮切说明书（`GET /maintenance/manual?name=` 由 hook 里的 effect
 * 触发）；只读命令区是 `command` 下拉 + `commandFields` + 命令预览 + 「执行」按钮。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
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
    h('h4', null, t('maintManual')),
    h('div', { className: 'dshhw-note' }, t('maintManualHint')),
    h(
      'div',
      { className: 'dshhw-tabs' },
      MAINTENANCE_MANUALS.map((name) =>
        h(
          'button',
          {
            key: name,
            type: 'button',
            className: name === manualName ? 'ds-btn ds-btn--primary' : 'ds-btn',
            onClick: () => setManualName(name),
          },
          name,
        ),
      ),
    ),
    manualLoading ? h('div', { className: 'dshhw-note' }, t('maintManualLoading')) : null,
    manualError === undefined
      ? null
      : h('div', { className: 'dshhw-error' }, t('maintManualFailed', { message: manualError })),
    manual === undefined
      ? null
      : h(
          'div',
          null,
          h('div', { className: 'dshhw-hint' }, manual.path ?? ''),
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
    h('h4', null, t('maintRun')),
    h('div', { className: 'dshhw-note' }, t('maintRunNote')),
    h(
      Field,
      { label: t('maintCommand') },
      h(
        'select',
        {
          className: 'dshhw-input',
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
    h('div', { className: 'dshhw-hint' }, `${t('maintPreview')}: ${preview}`),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn ds-btn--primary',
          disabled: busy || !ready || args === null,
          onClick: () => {
            void run()
          },
        },
        busy ? t('maintRunning') : t('maintRunButton'),
      ),
    ),
    error === undefined ? null : h('div', { className: 'dshhw-error' }, t('error', { message: error })),
    h(MaintenanceResult, { result, t }),
  )
}
