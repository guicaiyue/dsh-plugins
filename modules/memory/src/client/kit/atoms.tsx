/**
 * 页面侧共享的表单原子（`Field` / `TextField` / `TextArea` / `SelectField` / `LocalStatus`）。
 *
 * 旧包 `packages/dsh-horon/client.js` 的这几个原子原先住在入口块套件里；迁移后改用
 * `@dsh-harness/ui-react` 的 `Field` / `Input` / `Textarea` / `Select` / `StatusAlert`：
 * 入口块 `dist/client.js` 的 `require` 只许 `react` / `react/jsx-runtime`
 *（`packages/dsh-harness/test/entry.test.mjs`），所以这些 UI 文件只能由页面块 import。
 * 它们在多个页面块之间共享，构建器会并入带 React 的共享块（不会造出 React-less 公共块）。
 *
 * 类名 `.dshhw-field` / `.dshhw-input` / `.dshhw-hint` / `.dshhw-ok` / `.dshhw-warn` /
 * `.dshhw-error` 等自造皮肤随迁移删掉；`Field` 由 ui-react 渲染 `.ds-field`（label +
 * `aria-invalid` / `aria-describedby` 关联）、输入渲染 `.ds-input` / `.ds-select`、
 * 状态条渲染 `.ds-alert`。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import {
  Field as DsField,
  Input,
  Select,
  StatusAlert,
  Text,
  Textarea,
} from '@dsh-harness/ui-react'
import type {
  FieldProps,
  LocalStatusProps,
  SelectFieldProps,
  TextAreaProps,
  TextFieldProps,
} from './types.ts'

/** 标签 + 提示 + 控件的字段壳（交给 ui-react `Field` 做 label / aria 关联）。 */
export function Field({ label, hint, children }: FieldProps): ReactElement {
  return h(DsField, { label, hint, children })
}

/** 单行输入。 */
export function TextField({ label, value, placeholder, hint, onChange }: TextFieldProps): ReactElement {
  return h(Field, {
    label,
    hint,
    children: h(Input, {
      value: value ?? '',
      placeholder: placeholder ?? '',
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  })
}

/** 多行输入。 */
export function TextArea({ label, value, rows, hint, onChange }: TextAreaProps): ReactElement {
  return h(Field, {
    label,
    hint,
    children: h(Textarea, {
      value: value ?? '',
      rows: rows ?? 3,
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  })
}

/** 下拉（options 可以是字符串或 `{value,label}`）。 */
export function SelectField({
  label,
  value,
  options,
  hint,
  onChange,
}: SelectFieldProps): ReactElement {
  return h(Field, {
    label,
    hint,
    children: h(Select, {
      value: value ?? '',
      options: options.map((option) =>
        typeof option === 'string' ? { value: option, label: option } : option,
      ),
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
  })
}

/** 本地运行时状态条（页头共用；就绪/准备中/失败/找不到源码走 `StatusAlert` 语气）。 */
export function LocalStatus({ local, t }: LocalStatusProps): ReactElement {
  if (local === undefined) {
    return h(Text, { as: 'div', variant: 'caption', muted: true }, t('starting'))
  }
  if (local.available === false) return h(StatusAlert, { tone: 'warn' }, t('localMissing'))
  if (local.ready === true)
    return h(StatusAlert, { tone: 'ok' }, t('localReady', { python: local.python ?? '' }))
  if (local.state === 'failed')
    return h(StatusAlert, { tone: 'danger' }, t('localFailed', { error: local.error ?? '' }))
  return h(
    StatusAlert,
    { tone: 'warn' },
    t('localPreparing', { step: local.step || 1, label: local.label || '' }),
  )
}
