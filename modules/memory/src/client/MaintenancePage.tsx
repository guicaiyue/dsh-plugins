import { createElement as h, useId, useState } from 'react'
import type { ReactElement } from 'react'
import { StatusAlert, Tabs, Text } from '@dsh-harness/ui-react'
import type { HoronKit, OutboundState, WorkspaceRuntime } from './kit/types.ts'
import { useMaintenanceModel } from './maintenance/model.ts'
import { CircuitSection, EdgesSection } from './maintenance/sections-edges.tsx'
import { DeleteSection, EditSection } from './maintenance/sections-edit.tsx'
import { HistorySection } from './maintenance/sections-history.tsx'
import { ManualSection, RunSection } from './maintenance/sections-manual.tsx'
import { NodeSection } from './maintenance/sections-nodes.tsx'
import { TagsSection } from './maintenance/sections-tags.tsx'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 维护」页。 */
export function MaintenancePage({ runtime }: { runtime?: WorkspaceRuntime } = {}): ReactElement {
  const [group, setGroup] = useState('browse')
  const id = useId()
  const m = useMaintenanceModel(kit(), group === 'manual', runtime)
  const { t, LocalStatus, local, ready } = m
  const outbound = m.status?.outbound
  const outboundLabel = (state: OutboundState | undefined): string =>
    state?.mode === 'remote' ? t('outboundOn') : t('outboundOff')
  const groups = [
    { value: 'browse', label: t('maintNodes'), sections: [NodeSection] },
    { value: 'edit', label: t('maintManageNodes'), sections: [EditSection, DeleteSection] },
    { value: 'tags', label: t('maintTags'), sections: [TagsSection] },
    { value: 'circuit', label: t('maintManageCircuit'), sections: [EdgesSection, CircuitSection] },
    { value: 'commands', label: t('maintRun'), sections: [RunSection] },
    { value: 'history', label: t('maintHistory'), sections: [HistorySection] },
    { value: 'manual', label: t('maintManual'), sections: [ManualSection] },
  ]
  const panelId = (value: string) => `${id}-${value}`
  return h(
    'div',
    {
      className: 'dshhw-page dsh-ds',
      'data-harness-page': 'memory:horon-maintenance',
    },
    h('h3', null, t('maintTitle')),
    outbound === undefined
      ? null
      : h(
          Text,
          { as: 'div', variant: 'caption', muted: true },
          t('maintOutbound', {
            embedding: outboundLabel(outbound.embedding),
            namer: outboundLabel(outbound.namer),
            jev: outboundLabel(outbound.jev),
          }),
        ),
    runtime && ready ? null : h(LocalStatus, { local, t }),
    local !== undefined && !ready
      ? h(StatusAlert, { tone: 'warn' }, t('maintNotReady'))
      : null,
    h(Tabs, {
      items: groups,
      value: group,
      onChange: setGroup,
      label: t('maintTitle'),
      panelId,
      className: 'dshhw-maint-nav',
    }),
    groups.map(({ value, label, sections }) =>
      h(
        'div',
        {
          key: value,
          id: panelId(value),
          role: 'tabpanel',
          'aria-label': label,
          hidden: value !== group,
          tabIndex: value === group ? 0 : undefined,
        },
        value === group
          ? h(
              'div',
              { className: sections.length > 1 ? 'dshhw-maint-grid' : 'dshhw-maint-flow' },
              sections.map((Section, index) => h(Section, { key: index, m })),
            )
          : null,
      ),
    ),
  )
}
