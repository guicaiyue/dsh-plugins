/**
 * 维护页的两块共享反馈 UI（逐字搬自旧包 `client.js` 的 `confirmPanel` / `writeFeedback`）。
 *
 * 确认面板：显示将执行的完整命令（`commandPreview`）+ 危险提示 + 「确认执行 / 取消」；
 * 写反馈：错误条 + `MaintenanceResult`。抽成纯构造器，`model.ts` 只做薄包装，文件 ≤ 400 行。
 */
import { createElement as h } from 'react'
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from 'react'
import type { MaintenanceOutcome, MaintenanceResultProps, Translate } from '../kit/types.ts'
import type { PendingWrite, WriteSection } from './constants.ts'

/** 确认面板参数（来自页面状态）。 */
export interface ConfirmPanelArgs {
  readonly t: Translate
  readonly ready: boolean
  readonly pendingWrite: PendingWrite | undefined
  readonly writeBusy: boolean
  readonly setPendingWrite: Dispatch<SetStateAction<PendingWrite | undefined>>
  readonly confirmWrite: () => Promise<void>
  readonly commandPreview: (command: string, args: readonly string[]) => string
}

/** 写操作确认面板（`section` 不匹配 / 没有待确认操作时返回 null）。 */
export function buildConfirmPanel(section: WriteSection, args: ConfirmPanelArgs): ReactNode {
  const { t, ready, pendingWrite, writeBusy, setPendingWrite, confirmWrite, commandPreview } = args
    if (pendingWrite === undefined || pendingWrite.section !== section) return null
    return h(
      'div',
      null,
      h('h4', null, t('maintConfirmTitle')),
      h('div', { className: 'dshhw-note' }, t('maintConfirmNote')),
      h('div', { className: 'dshhw-preview' }, commandPreview(pendingWrite.command, pendingWrite.args)),
      pendingWrite.danger ? h('div', { className: 'dshhw-warn' }, t('maintConfirmDanger')) : null,
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn ds-btn--primary',
            disabled: writeBusy || !ready,
            onClick: () => {
              void confirmWrite()
            },
          },
          writeBusy ? t('maintRunning') : t('maintConfirmButton'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn',
            disabled: writeBusy,
            onClick: () => setPendingWrite(undefined),
          },
          t('maintCancel'),
        ),
      ),
    )
}

/** 写反馈参数（错误条 + 结果块）。 */
export interface WriteFeedbackArgs {
  readonly t: Translate
  readonly writeSection: WriteSection | undefined
  readonly writeError: string | undefined
  readonly writeResult: MaintenanceOutcome | undefined
  readonly MaintenanceResult: ComponentType<MaintenanceResultProps>
}

/** 某个分区最近一次写操作的反馈（分区不匹配时返回 null）。 */
export function buildWriteFeedback(section: WriteSection, args: WriteFeedbackArgs): ReactNode {
  const { t, writeSection, writeError, writeResult, MaintenanceResult } = args
    if (writeSection !== section) return null
    return h(
      'div',
      null,
      writeError === undefined
        ? null
        : h('div', { className: 'dshhw-error' }, t('error', { message: writeError })),
      h(MaintenanceResult, { result: writeResult, t }),
    )
}
