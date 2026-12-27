/**
 * 维护命令的结果块（旧包 `packages/dsh-horon/client.js` 的 `MaintenanceResult`）。
 *
 * 维护页用它显示每条命令的退出码 / stdout / stderr；图谱页「读取正文」也用它。
 * 迁移后用 ui-react `StatusAlert` 表达成功/未执行/超时/失败语气，`<pre>` 仍是模块特有的
 * 命令输出阅读器（保留 `.dshhw-pre`）。本文件由页面块 import（入口块不 import ui-react）。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import { StatusAlert, Text } from '@dsh-harness/ui-react'
import type { MaintenanceResultProps } from './types.ts'

/** 维护结果：成功/失败/超时的行内提示 + stdout / stderr 两块 `<pre>`。 */
export function MaintenanceResult({ result, t }: MaintenanceResultProps): ReactElement | null {
  if (result === undefined) return null
  const code = result.code === null || result.code === undefined ? '?' : String(result.code)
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
    h(StatusAlert, { tone: result.ok ? 'ok' : 'warn' }, label),
    h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintStdout')),
    h('pre', { className: 'dshhw-pre' }, output),
    result.stderr
      ? h(
          'div',
          null,
          h(Text, { as: 'div', variant: 'caption', muted: true }, t('maintStderr')),
          h('pre', { className: 'dshhw-pre' }, result.stderr),
        )
      : null,
  )
}
