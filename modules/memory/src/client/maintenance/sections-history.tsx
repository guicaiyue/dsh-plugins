/**
 * 维护页「最近维护操作」段（逐字搬自旧包 `client.js` 维护页 JSX 的 History 节）。
 *
 * 只保存在当前页面状态（hook 的 `history`，最多 10 条、可手动清空、刷新或切换标签页清空，
 * 不持久化）；每条显示时间、成功/超时/失败、退出码与命令摘要，错误文本保留在行内。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import type { MaintenanceModel } from './model.ts'

/** 最近维护操作段。 */
export function HistorySection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const { t, history, setHistory } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintHistory')),
    h('div', { className: 'dshhw-note' }, t('maintHistoryNote')),
    history.length === 0
      ? null
      : h(
          'div',
          { className: 'dshhw-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'ds-btn',
              onClick: () => setHistory([]),
            },
            t('maintHistoryClear'),
          ),
        ),
    history.length === 0
      ? h('div', { className: 'dshhw-hint' }, t('maintHistoryEmpty'))
      : h(
          'div',
          { className: 'dshhw-history' },
          history.map((entry) =>
            h(
              'div',
              { key: entry.id, className: 'dshhw-history-item' },
              h('span', { className: 'dshhw-history-time' }, entry.at),
              h(
                'span',
                { className: entry.ok ? 'dshhw-ok' : 'dshhw-warn' },
                entry.timedOut
                  ? t('maintHistoryTimeout')
                  : entry.ok
                    ? t('maintHistoryOk')
                    : t('maintHistoryFailed'),
              ),
              h('span', { className: 'dshhw-history-exit' }, t('maintHistoryExit', { code: entry.code })),
              h('span', { className: 'dshhw-history-cmd' }, entry.summary),
              entry.error === undefined ? null : h('div', { className: 'dshhw-error' }, entry.error),
            ),
          ),
        ),
  )
}
