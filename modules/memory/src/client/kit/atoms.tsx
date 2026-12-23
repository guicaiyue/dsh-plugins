/**
 * 共享原子组件（逐字搬自旧包 `packages/dsh-horon/client.js` 的 `Field` / `TextField` /
 * `TextArea` / `SelectField` / `LocalStatus`）。
 *
 * 为什么放在入口块而不是各页面块里：四页共用同一份实现，跨块 import 会拆出不含 React 的
 * 公共块（`tools/harness-manifest/test/bundle.test.mjs` 要求每个产物块都从宿主模块表取
 * React）。入口块 `install(ctx)` 把它们放进发布套件，页面块运行时取。
 *
 * 类名 `.dshhw-field` / `.dshhw-input` / `.dshhw-hint` / `.dshhw-note` / `.dshhw-ok` /
 * `.dshhw-warn` / `.dshhw-error` 与旧包逐字一致（K13 选择器与样式都靠它）。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import type {
  FieldProps,
  LocalStatusProps,
  SelectFieldProps,
  TextAreaProps,
  TextFieldProps,
} from './types.ts'

/** 标签 + 提示 + 控件的字段壳（旧包 `Field`）。 */
export function Field({ label, hint, children }: FieldProps): ReactElement {
  return h(
    'div',
    { className: 'dshhw-field' },
    label === undefined ? null : h('label', null, label),
    children,
    hint === undefined ? null : h('div', { className: 'dshhw-hint' }, hint),
  )
}

/** 单行输入（旧包 `TextField`）。 */
export function TextField({ label, value, placeholder, hint, onChange }: TextFieldProps): ReactElement {
  return h(
    Field,
    { label, hint },
    h('input', {
      className: 'dshhw-input',
      value: value ?? '',
      placeholder: placeholder ?? '',
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  )
}

/** 多行输入（旧包 `TextArea`）。 */
export function TextArea({ label, value, rows, hint, onChange }: TextAreaProps): ReactElement {
  return h(
    Field,
    { label, hint },
    h('textarea', {
      className: 'dshhw-input dshhw-textarea',
      value: value ?? '',
      rows: rows ?? 3,
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  )
}

/** 下拉（旧包 `SelectField`：options 可以是字符串或 `{value,label}`）。 */
export function SelectField({
  label,
  value,
  options,
  hint,
  onChange,
}: SelectFieldProps): ReactElement {
  return h(
    Field,
    { label, hint },
    h(
      'select',
      {
        className: 'dshhw-input',
        value: value ?? '',
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      },
      options.map((option) => {
        const item = typeof option === 'string' ? { value: option, label: option } : option
        return h('option', { key: item.value, value: item.value }, item.label)
      }),
    ),
  )
}

/** 本地运行时状态条（旧包 `LocalStatus`；四页页头都用它）。 */
export function LocalStatus({ local, t }: LocalStatusProps): ReactElement {
  if (local === undefined) return h('div', { className: 'dshhw-note' }, t('starting'))
  if (local.available === false) return h('div', { className: 'dshhw-warn' }, t('localMissing'))
  if (local.ready === true)
    return h('div', { className: 'dshhw-ok' }, t('localReady', { python: local.python ?? '' }))
  if (local.state === 'failed')
    return h('div', { className: 'dshhw-error' }, t('localFailed', { error: local.error ?? '' }))
  return h(
    'div',
    { className: 'dshhw-warn' },
    t('localPreparing', { step: local.step || 1, label: local.label || '' }),
  )
}
