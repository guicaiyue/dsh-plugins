/**
 * 维护页「推荐边」与「电路属性」两段（逐字搬自旧包 `client.js` 维护页 JSX 的 Edges / Circuit 节）。
 *
 * 推荐边：`place <suggested> --in <owner> --at <rank>`（rank 1..1000000）与
 * `cut ... --from <owner> [--both]`；电路属性：`set <target> <prop> <value>` + 按属性出现的
 * 附加参数（`--lifespan` / `--activation-rule` / `--match-pattern` / `--tool` / `--adapter` /
 * `--jev` / `--jev-threshold` / `--args-pattern`）。参数校验与拼装都在 `writes.ts`。
 */
import { createElement as h, Fragment } from 'react'
import type { ReactElement } from 'react'
import type { MaintenanceModel } from './model.ts'

/** 推荐边（place / cut）段。 */
export function EdgesSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    placeSuggested,
    setPlaceSuggested,
    placeOwner,
    setPlaceOwner,
    placeRank,
    setPlaceRank,
    cutSuggested,
    setCutSuggested,
    cutOwner,
    setCutOwner,
    cutBoth,
    setCutBoth,
    tokensOf,
    ready,
    writeBusy,
    askPlace,
    askCut,
    confirmPanel,
    writeFeedback,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintEdges')),
    h('div', { className: 'dshhw-note' }, t('maintEdgesNote')),
    h(TextField, {
      label: t('maintPlaceSuggested'),
      value: placeSuggested,
      hint: t('maintPlaceSuggestedHint'),
      onChange: setPlaceSuggested,
    }),
    h(TextField, {
      label: t('maintPlaceOwner'),
      value: placeOwner,
      hint: t('maintPlaceOwnerHint'),
      onChange: setPlaceOwner,
    }),
    h(TextField, {
      label: t('maintPlaceRank'),
      value: placeRank,
      hint: t('maintPlaceRankHint'),
      onChange: setPlaceRank,
    }),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled:
            !ready ||
            writeBusy ||
            placeSuggested.trim() === '' ||
            placeOwner.trim() === '' ||
            placeRank.trim() === '',
          onClick: askPlace,
        },
        t('maintPlaceButton'),
      ),
    ),
    h(TextField, {
      label: t('maintCutSuggested'),
      value: cutSuggested,
      hint: t('maintCutSuggestedHint'),
      onChange: setCutSuggested,
    }),
    h(TextField, {
      label: t('maintCutOwner'),
      value: cutOwner,
      hint: t('maintCutOwnerHint'),
      onChange: setCutOwner,
    }),
    h(
      'label',
      { className: 'dshhw-check' },
      h('input', {
        type: 'checkbox',
        checked: cutBoth,
        onChange: (event: { target: { checked: boolean } }) => setCutBoth(event.target.checked),
      }),
      t('maintCutBoth'),
    ),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: !ready || writeBusy || tokensOf(cutSuggested).length === 0 || cutOwner.trim() === '',
          onClick: askCut,
        },
        t('maintCutButton'),
      ),
    ),
    confirmPanel('edges'),
    writeFeedback('edges'),
  )
}

/** 电路属性（set）段。 */
export function CircuitSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    SelectField,
    TextArea,
    setProps,
    setTarget,
    setSetTarget,
    setProp,
    setSetProp,
    setValue,
    setSetValue,
    setValueField,
    setLifespan,
    setSetLifespan,
    setActivationRule,
    setSetActivationRule,
    setMatchPattern,
    setSetMatchPattern,
    setTool,
    setSetTool,
    setAdapter,
    setSetAdapter,
    setArgsPattern,
    setSetArgsPattern,
    setJev,
    setSetJev,
    setJevThreshold,
    setSetJevThreshold,
    adapterOptions,
    ready,
    writeBusy,
    askSet,
    confirmPanel,
    writeFeedback,
  } = m
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintCircuit')),
    h('div', { className: 'dshhw-note' }, t('maintCircuitNote')),
    h(TextField, {
      label: t('maintSetTarget'),
      value: setTarget,
      onChange: setSetTarget,
    }),
    h(SelectField, {
      label: t('maintSetProp'),
      value: setProp,
      options: setProps,
      onChange: (value: string) => {
        setSetProp(value)
        setSetValue(
          value === 'role'
            ? 'plain'
            : value === 'lifespan'
              ? 'session'
              : value === 'active'
                ? '1'
                : '',
        )
      },
    }),
    setValueField,
    setProp === 'role' && setValue === 'sensor'
      ? h(SelectField, {
          label: t('maintSetLifespan'),
          value: setLifespan,
          options: [{ value: '', label: '—' }, 'turn', 'session', 'permanent'],
          onChange: setSetLifespan,
        })
      : null,
    setProp === 'role' && (setValue === 'logic' || setValue === 'guard')
      ? h(TextField, {
          label: t('maintSetActivationRule'),
          value: setActivationRule,
          onChange: setSetActivationRule,
        })
      : null,
    setProp === 'sensor_hook'
      ? h(
          Fragment,
          null,
          h(TextField, {
            key: 'matchPattern',
            label: t('maintSetMatchPattern'),
            value: setMatchPattern,
            onChange: setSetMatchPattern,
          }),
          h(TextField, {
            key: 'tool',
            label: t('maintSetTool'),
            value: setTool,
            onChange: setSetTool,
          }),
          h(SelectField, {
            key: 'adapter',
            label: t('maintSetAdapter'),
            value: setAdapter,
            options: adapterOptions,
            onChange: setSetAdapter,
          }),
          h(TextArea, {
            key: 'jev',
            label: t('maintSetJev'),
            value: setJev,
            onChange: setSetJev,
          }),
          h(TextField, {
            key: 'jevThreshold',
            label: t('maintSetJevThreshold'),
            value: setJevThreshold,
            onChange: setSetJevThreshold,
          }),
        )
      : null,
    setProp === 'tool_guard'
      ? h(
          Fragment,
          null,
          h(TextField, {
            key: 'argsPattern',
            label: t('maintSetArgsPattern'),
            value: setArgsPattern,
            onChange: setSetArgsPattern,
          }),
          h(SelectField, {
            key: 'adapter',
            label: t('maintSetAdapter'),
            value: setAdapter,
            options: adapterOptions,
            onChange: setSetAdapter,
          }),
        )
      : null,
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: !ready || writeBusy || setTarget.trim() === '' || setValue.trim() === '',
          onClick: askSet,
        },
        t('maintSetButton'),
      ),
    ),
    confirmPanel('circuit'),
    writeFeedback('circuit'),
  )
}
