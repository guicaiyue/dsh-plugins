/**
 * 维护页「节点浏览」段（逐字搬自旧包 `client.js` 维护页 JSX 的 Nodes 节）：
 * 按 Tag 列出节点（`list_concepts [--tag]`）与按名称 / ID 读详情（`read_concept <names...>`）。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import type { MaintenanceModel } from './model.ts'

/** 节点浏览段。 */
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
  return h(
    'div',
    { className: 'dshhw-section' },
    h('h4', null, t('maintNodes')),
    h('div', { className: 'dshhw-note' }, t('maintNodesNote')),
    h(TextField, {
      label: t('maintNodeTag'),
      value: nodeTag,
      hint: t('maintNodeTagHint'),
      onChange: setNodeTag,
    }),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: nodeListBusy || !ready,
          onClick: () => {
            void listNodes()
          },
        },
        nodeListBusy ? t('maintRunning') : t('maintListNodes'),
      ),
    ),
    nodeListError === undefined
      ? null
      : h('div', { className: 'dshhw-error' }, t('error', { message: nodeListError })),
    h(MaintenanceResult, { result: nodeListResult, t }),
    h(TextField, {
      label: t('maintNodeDetail'),
      value: nodeNames,
      hint: t('maintNodeDetailHint'),
      onChange: setNodeNames,
    }),
    h(
      'div',
      { className: 'dshhw-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: nodeDetailBusy || !ready || tokensOf(nodeNames).length === 0,
          onClick: () => {
            void readNode()
          },
        },
        nodeDetailBusy ? t('maintRunning') : t('maintReadNode'),
      ),
    ),
    nodeDetailError === undefined
      ? null
      : h('div', { className: 'dshhw-error' }, t('error', { message: nodeDetailError })),
    h(MaintenanceResult, { result: nodeDetailResult, t }),
  )
}
