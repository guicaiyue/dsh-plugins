/**
 * 维护命令的结果块（逐字搬自旧包 `packages/dsh-horon/client.js` 的 `MaintenanceResult`）。
 *
 * 维护页用它显示每条命令的退出码 / stdout / stderr；图谱页「读取正文」也用它
 * （`h(MaintenanceResult, { result: activeRead?.result, t })`），所以放在入口套件里共享。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import type { MaintenanceResultProps } from './types.ts'

/** 维护结果：成功/失败/超时的行内提示 + stdout / stderr 两块 `<pre>`。 */
export function MaintenanceResult({ result, t }: MaintenanceResultProps): ReactElement | null {
  if (result === undefined) return null
  const code = result.code === null || result.code === undefined ? '?' : String(result.code)
  const tone = result.ok ? 'dshhw-ok' : 'dshhw-warn'
  const label =
    result.skipped === true
      ? t('maintResultSkipped', { code })
      : result.timedOut
        ? t('maintResultTimeout', { code })
        : result.ok
          ? t('maintResultOk', { code })
          : t('maintResultFailed', { code })
  // 服务关闭时没有执行（不 spawn）：stdout 位置直接显示后端给的明确提示。
  const output = (result.skipped === true ? (result.notice ?? result.stdout) : result.stdout) || t('maintEmptyOutput')
  return h(
    'div',
    null,
    h('div', { className: tone }, label),
    h('div', { className: 'dshhw-hint' }, t('maintStdout')),
    h('pre', { className: 'dshhw-pre' }, output),
    result.stderr
      ? h(
          'div',
          null,
          h('div', { className: 'dshhw-hint' }, t('maintStderr')),
          h('pre', { className: 'dshhw-pre' }, result.stderr),
        )
      : null,
  )
}
