/**
 * 驾驶舱「Horon 维护」页（`cockpit.page` key `horon-maintenance`，order 30，标签「Horon 维护」）。
 *
 * 搬自旧包 `packages/dsh-horon/client.js` 的 `MaintenancePage`（组件导出名同 `MaintenancePage`，
 * 对应块 `client.MaintenancePage.js`）。状态与行为在 `maintenance/model.ts`（hook），
 * 九段 JSX 拆在 `maintenance/sections-*.tsx`，表单片段在 `maintenance/fields.tsx`，
 * 参数校验在 `maintenance/writes.ts` —— 这里只做套件桥、调用 hook、按旧顺序拼九段。
 *
 * 行为逐条保留：只读命令（audit / compile / suggest_name / read_hook / list_concepts）、
 * 节点浏览、内容编辑、删除、Tag 管理、推荐边、电路属性、说明书与「最近维护操作」。
 * 写操作先显示将执行的完整命令并要求二次确认；写执行期间按钮禁用；所有命令经
 * `POST /dsh-horon/_dsh/maintenance/run`，参数数组直传不拼 shell。
 * K13 基线按 `.dshhw-page:has(h3:text-is("Horon 维护"))` 找它。
 */
import { createElement as h } from 'react'
import type { ReactElement } from 'react'
import type { HoronKit, OutboundState } from './kit/types.ts'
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
export function MaintenancePage(): ReactElement {
  const m = useMaintenanceModel(kit())
  const { t, LocalStatus, local, ready } = m
  const outbound = m.status?.outbound
  const outboundLabel = (state: OutboundState | undefined): string =>
    state?.mode === 'remote' ? t('outboundOn') : t('outboundOff')
  return h(
    'div',
    {
      className: 'dshhw-page dsh-ds',
      'data-harness-page': 'memory:horon-maintenance',
    },
    h('h3', null, t('maintTitle')),
    h('div', { className: 'dshhw-note' }, t('maintNote')),
    outbound === undefined
      ? null
      : h(
          'div',
          { className: 'dshhw-note' },
          t('maintOutbound', {
            embedding: outboundLabel(outbound.embedding),
            namer: outboundLabel(outbound.namer),
            jev: outboundLabel(outbound.jev),
          }),
        ),
    h(LocalStatus, { local, t }),
    local !== undefined && !ready
      ? h('div', { className: 'dshhw-warn' }, t('maintNotReady'))
      : null,
    h(ManualSection, { m }),
    h(RunSection, { m }),
    h(NodeSection, { m }),
    h(EditSection, { m }),
    h(DeleteSection, { m }),
    h(TagsSection, { m }),
    h(EdgesSection, { m }),
    h(CircuitSection, { m }),
    h(HistorySection, { m }),
  )
}
