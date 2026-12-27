import { createElement as h } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { Button, Card, StatusAlert } from '@dsh-harness/ui-react'
import type { MaintenanceModel } from './model.ts'

export function NodeSection({ m }: { readonly m: MaintenanceModel }): ReactElement {
  const {
    t,
    TextField,
    nodeTag,
    setNodeTag,
    listNodes,
    nodeListBusy,
    ready,
    nodeListError,
    nodeListResult,
    nodeNames,
    setNodeNames,
    readNode,
    nodeDetailBusy,
    nodeDetailError,
    nodeDetailResult,
    tokensOf,
    MaintenanceResult,
  } = m
  const canList = ready && !nodeListBusy
  const canRead = ready && !nodeDetailBusy && tokensOf(nodeNames).length > 0
  return h(
    'div',
    { className: 'dshhw-maint-grid' },
    h(
      Card,
      null,
      h(
        'form',
        {
          className: 'dshhw-maint-node',
          onSubmit: (event: FormEvent) => {
            event.preventDefault()
            if (canList) void listNodes()
          },
        },
        h(TextField, {
          label: t('maintNodeTag'),
          value: nodeTag,
          hint: t('maintNodeTagHint'),
          onChange: setNodeTag,
        }),
        h(
          'div',
          { className: 'dshhw-actions' },
          h(Button, { type: 'submit', variant: 'primary', loading: nodeListBusy, disabled: !canList },
            nodeListBusy ? t('maintRunning') : t('maintListNodes')),
        ),
        nodeListError === undefined
          ? null
          : h(StatusAlert, { tone: 'danger' }, t('error', { message: nodeListError })),
        h(MaintenanceResult, { result: nodeListResult, t }),
      ),
    ),
    h(
      Card,
      null,
      h(
        'form',
        {
          className: 'dshhw-maint-node',
          onSubmit: (event: FormEvent) => {
            event.preventDefault()
            if (canRead) void readNode()
          },
        },
        h(TextField, {
          label: t('maintNodeDetail'),
          value: nodeNames,
          hint: t('maintNodeDetailHint'),
          onChange: setNodeNames,
        }),
        h(
          'div',
          { className: 'dshhw-actions' },
          h(Button, { type: 'submit', loading: nodeDetailBusy, disabled: !canRead },
            nodeDetailBusy ? t('maintRunning') : t('maintReadNode')),
        ),
        nodeDetailError === undefined
          ? null
          : h(StatusAlert, { tone: 'danger' }, t('error', { message: nodeDetailError })),
        h(MaintenanceResult, { result: nodeDetailResult, t }),
      ),
    ),
  )
}
