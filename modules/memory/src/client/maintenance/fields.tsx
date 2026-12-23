/**
 * 维护页的表单片段（逐字搬自旧包 `client.js` 的 `commandFields` / `adapterOptions` /
 * `deleteKindOptions` / `setValueField`）。
 *
 * 纯拼装函数（不持状态）：`commandFieldsFor` 按只读命令给出对应输入框；
 * `adapterOptionsFor` / `deleteKindOptionsFor` 给下拉选项；`setValueFieldFor` 按
 * 当前 `set` 属性给值输入框（`role` / `lifespan` / `active` 是下拉，其余是文本框）。
 */
import { createElement as h } from 'react'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import type { SelectFieldProps, SelectOption, TextFieldProps, Translate } from '../kit/types.ts'
import type { MaintenanceInputs } from './constants.ts'
import { MAINTENANCE_ADAPTERS } from './constants.ts'

/** `commandFieldsFor` 的参数。 */
export interface CommandFieldArgs {
  readonly t: Translate
  readonly command: string
  readonly inputs: MaintenanceInputs
  readonly setInput: (key: keyof MaintenanceInputs, value: string) => void
  readonly TextField: ComponentType<TextFieldProps>
}

/** 只读维护命令的输入框（旧包 `commandFields`）。 */
export function commandFieldsFor(args: CommandFieldArgs): ReactNode {
  const { t, command, inputs, setInput, TextField } = args
  if (command === 'audit') {
    return [
      h(TextField, {
        key: 'auditTag',
        label: t('maintAuditTag'),
        value: inputs.auditTag,
        hint: t('maintAuditTagHint'),
        onChange: (value: string) => setInput('auditTag', value),
      }),
      h(TextField, {
        key: 'auditConcepts',
        label: t('maintAuditConcepts'),
        value: inputs.auditConcepts,
        hint: t('maintAuditConceptsHint'),
        onChange: (value: string) => setInput('auditConcepts', value),
      }),
    ]
  }
  if (command === 'compile') {
    return [
      h(TextField, {
        key: 'compileTarget',
        label: t('maintCompileTarget'),
        value: inputs.compileTarget,
        hint: t('maintCompileTargetHint'),
        onChange: (value: string) => setInput('compileTarget', value),
      }),
      h(TextField, {
        key: 'compileAssume',
        label: t('maintCompileAssume'),
        value: inputs.compileAssume,
        hint: t('maintCompileAssumeHint'),
        onChange: (value: string) => setInput('compileAssume', value),
      }),
    ]
  }
  if (command === 'suggest_name') {
    return h(TextField, {
      key: 'suggestConcept',
      label: t('maintSuggestConcept'),
      value: inputs.suggestConcept,
      hint: t('maintSuggestConceptHint'),
      onChange: (value: string) => setInput('suggestConcept', value),
    })
  }
  if (command === 'read_hook') {
    return h(TextField, {
      key: 'hookConcepts',
      label: t('maintHookConcepts'),
      value: inputs.hookConcepts,
      hint: t('maintHookConceptsHint'),
      onChange: (value: string) => setInput('hookConcepts', value),
    })
  }
  return h(TextField, {
    key: 'listTag',
    label: t('maintListTag'),
    value: inputs.listTag,
    hint: t('maintListTagHint'),
    onChange: (value: string) => setInput('listTag', value),
  })
}

/** 适配器下拉选项（旧包 `adapterOptions`）。 */
export function adapterOptionsFor(t: Translate): SelectOption[] {
  return [
    { value: '', label: t('maintAdapterNone') },
    ...MAINTENANCE_ADAPTERS.map((name) => ({ value: name, label: name })),
  ]
}

/** `delete` 的 kind 下拉选项（旧包 `deleteKindOptions`）。 */
export function deleteKindOptionsFor(t: Translate): SelectOption[] {
  return [
    { value: '', label: t('maintDeleteKindNone') },
    { value: 'name', label: t('maintDeleteKindName') },
    { value: 'activation-rule', label: t('maintDeleteKindActivationRule') },
    { value: 'tag', label: t('maintDeleteKindTag') },
    { value: 'when_to_read', label: t('maintDeleteKindWhenToRead') },
    { value: 'sensor_hook', label: t('maintDeleteKindSensorHook') },
    { value: 'tool_guard', label: t('maintDeleteKindToolGuard') },
    { value: 'inhibition', label: t('maintDeleteKindInhibition') },
  ]
}

/** `setValueFieldFor` 的参数。 */
export interface SetValueFieldArgs {
  readonly t: Translate
  readonly setProp: string
  readonly setValue: string
  readonly setSetValue: (value: string) => void
  readonly TextField: ComponentType<TextFieldProps>
  readonly SelectField: ComponentType<SelectFieldProps>
}

/** `set` 的值输入框（旧包 `setValueField`：按属性选下拉或文本框 + 对应 hint）。 */
export function setValueFieldFor(args: SetValueFieldArgs): ReactElement {
  const { t, setProp, setValue, setSetValue, TextField, SelectField } = args
  if (setProp === 'role') {
    return h(SelectField, {
      label: t('maintSetValue'),
      value: setValue,
      options: ['plain', 'sensor', 'logic', 'guard'],
      hint: t('maintSetValueHintRole'),
      onChange: setSetValue,
    })
  }
  if (setProp === 'lifespan') {
    return h(SelectField, {
      label: t('maintSetValue'),
      value: setValue,
      options: ['turn', 'session', 'permanent'],
      hint: t('maintSetValueHintLifespan'),
      onChange: setSetValue,
    })
  }
  if (setProp === 'active') {
    return h(SelectField, {
      label: t('maintSetValue'),
      value: setValue,
      options: ['0', '1'],
      hint: t('maintSetValueHintActive'),
      onChange: setSetValue,
    })
  }
  const hint =
    setProp === 'on_fire'
      ? t('maintSetValueHintOnFire')
      : setProp === 'sensor_hook'
        ? t('maintSetValueHintSensorHook')
        : t('maintSetValueHintToolGuard')
  return h(TextField, {
    label: t('maintSetValue'),
    value: setValue,
    hint,
    onChange: setSetValue,
  })
}
