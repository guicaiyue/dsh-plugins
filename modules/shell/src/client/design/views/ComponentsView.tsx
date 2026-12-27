/**
 * 组件视图：交互示例 + 51 项契约目录。
 *
 * - 顶部工具条：当前全局设计（经桥 `select` 切换）、示例尺寸（sm/md）与状态
 *   （default/hover/press/focus/disabled/busy/error）。hover/press/focus 用 kit 的状态类做
 *   静态对照，disabled/busy/error 走真实 props（loading/disabled/invalid）；
 * - 交互示例在 `ComponentDemos`（真实 ui-react 组件，对话框/菜单/抽屉能真实打开与键盘关闭）；
 * - 契约目录来自生成物 `generated/catalog.ts`（`libs/ui-react/src/contracts.json` + ui-spec），
 *   含 tier / 状态 / 导出 / 说明 / 无障碍 / 变体·尺寸·状态 / 业务引用 file:line / planned 替代建议。
 *   切换顶部设计只重渲染（不卸载示例），所以已打开的对话框不会被主题切换关掉。
 */
import { useState, useSyncExternalStore } from 'react'
import { Badge, SegmentedControl, Select, StatusAlert, Table } from '@dsh-harness/ui-react'
import type { ThemeBridge } from '../bridge.ts'
import { storeOf } from '../bridge.ts'
import {
  CONTRACTS,
  CONTRACT_TOTALS,
  DESIGNS,
  designName,
  type ContractItem,
} from '../tokens.ts'
import { ComponentDemos } from './ComponentDemos.tsx'
import type { DemoSize, DemoState } from './ComponentDemos.tsx'

export interface ComponentsViewProps {
  readonly bridge: ThemeBridge | null
}

const SIZE_OPTIONS: readonly { value: DemoSize; label: string }[] = [
  { value: 'sm', label: 'sm' },
  { value: 'md', label: 'md' },
]

const STATE_OPTIONS: readonly { value: DemoState; label: string }[] = [
  { value: 'default', label: '默认' },
  { value: 'hover', label: '悬停' },
  { value: 'press', label: '按下' },
  { value: 'focus', label: '聚焦' },
  { value: 'disabled', label: '禁用' },
  { value: 'busy', label: '忙碌' },
  { value: 'error', label: '错误' },
]

type ContractFilter = 'all' | 'ready' | 'planned'

const FILTER_OPTIONS: readonly { value: ContractFilter; label: string }[] = [
  { value: 'all', label: `全部 ${String(CONTRACT_TOTALS.total)}` },
  { value: 'ready', label: `可直接使用 ${String(CONTRACT_TOTALS.ready)}` },
  { value: 'planned', label: `待实现 ${String(CONTRACT_TOTALS.planned)}` },
]

const DESIGN_OPTIONS = DESIGNS.map((design) => ({ value: design.id, label: design.name }))

function demoStateLabel(state: DemoState): string {
  return STATE_OPTIONS.find((option) => option.value === state)?.label ?? state
}

export function ComponentsView({ bridge }: ComponentsViewProps) {
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [size, setSize] = useState<DemoSize>('md')
  const [state, setState] = useState<DemoState>('default')
  const [filter, setFilter] = useState<ContractFilter>('all')
  const [switchNote, setSwitchNote] = useState('')
  const [switchError, setSwitchError] = useState<string | null>(null)

  const rows = CONTRACTS.filter((contract) => {
    if (filter === 'ready') return contract.status === 'ready'
    if (filter === 'planned') return contract.status === 'planned'
    return true
  })

  function chooseDesign(id: string): void {
    const select = bridge?.select
    if (typeof select !== 'function') {
      setSwitchError('主题桥未安装或未提供切换函数：本次切换没有生效。')
      return
    }
    let applied = false
    try {
      applied = select(id) === true
    } catch (error) {
      setSwitchError(`切换失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (!applied) {
      setSwitchError('切换失败：主题服务当前不可用（全局仍保持原设计）。')
      return
    }
    setSwitchError(null)
    setSwitchNote(`已切换全局设计：${designName(id)}`)
  }

  return (
    <div className="dsg-view-body" data-view="components">
      <section className="dsg-panel" aria-labelledby="dsg-components-tools-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-components-tools-title">
              交互示例与状态对照
            </h2>
            <p className="dsg-panel-desc">
              控件全部来自 @dsh-harness/ui-react；切换设计会重渲染整个示例区，但已打开的对话框/抽屉/菜单保持打开。
            </p>
          </div>
          <Badge tone="accent">{CONTRACT_TOTALS.total} 项契约</Badge>
        </div>
        <div className="dsg-panel-body">
          <div className="dsg-row" data-demo-controls="">
            <span className="dsg-note">当前全局设计</span>
            <Select
              value={snapshot.design}
              size="sm"
              aria-label="切换全局设计"
              options={DESIGN_OPTIONS}
              onChange={(event) => chooseDesign(event.target.value)}
            />
            <span className="dsg-note">示例尺寸</span>
            <SegmentedControl
              options={SIZE_OPTIONS}
              value={size}
              onChange={(value) => setSize(value as DemoSize)}
              label="示例尺寸"
              size="sm"
            />
          </div>
          <div className="dsg-row" data-demo-controls="state">
            <span className="dsg-note">示例状态</span>
            <SegmentedControl
              options={STATE_OPTIONS}
              value={state}
              onChange={(value) => setState(value as DemoState)}
              label="示例状态"
              size="sm"
            />
            <span className="dsg-note">
              size={size} · state={demoStateLabel(state)}（悬停/按下/聚焦为静态状态类，其余走真实 props）
            </span>
          </div>
          {switchNote === '' ? null : (
            <StatusAlert tone="ok" title="已切换">
              {switchNote}
            </StatusAlert>
          )}
          {switchError === null ? null : (
            <StatusAlert tone="danger" title="未切换">
              {switchError}
            </StatusAlert>
          )}
        </div>
      </section>

      <section aria-label="组件交互示例" data-demo-state={state} data-demo-size={size}>
        <ComponentDemos size={size} state={state} />
      </section>

      <section className="dsg-panel" aria-labelledby="dsg-components-catalog-title">
        <div className="dsg-panel-head">
          <div>
            <h2 className="dsg-panel-title" id="dsg-components-catalog-title">
              组件契约目录（{CONTRACT_TOTALS.total} 项）
            </h2>
            <p className="dsg-panel-desc">
              真源是 libs/ui/design/ui-spec.json，契约映射在 libs/ui-react/src/contracts.json；业务引用从
              modules/*/src/client 下的 ui-react 导入扫描得到（当前文件:行）。
            </p>
          </div>
          <SegmentedControl
            options={FILTER_OPTIONS}
            value={filter}
            onChange={(value) => setFilter(value as ContractFilter)}
            label="契约状态筛选"
            size="sm"
          />
        </div>
        <div className="dsg-panel-body">
          <div className="dsg-row">
            <Badge tone="ok">可直接使用 {CONTRACT_TOTALS.ready}</Badge>
            <Badge tone="neutral">待实现 {CONTRACT_TOTALS.planned}</Badge>
            <Badge tone="neutral">已废弃 0</Badge>
            <span className="dsg-note">待实现项给出替代建议；「暂无业务引用」是当前快照的真实扫描结果。</span>
          </div>
          <Table<ContractItem>
            label="组件契约目录"
            rows={rows}
            rowKey={(row) => row.name}
            columns={[
              {
                key: 'contract',
                header: '契约 / kit 类',
                render: (row) => (
                  <div className="dsg-catalog-meta">
                    <span className="dsg-strong">{row.name}</span>
                    <span className="dsg-mono">.{row.class}</span>
                    <span className="dsg-note">{row.tier}</span>
                  </div>
                ),
              },
              {
                key: 'status',
                header: '状态 / 导出',
                render: (row) => (
                  <div className="dsg-catalog-meta">
                    <Badge tone={row.status === 'ready' ? 'ok' : 'neutral'}>
                      {row.status === 'ready' ? '可直接使用' : '待实现'}
                    </Badge>
                    <span className="dsg-mono">{row.export === '' ? '—' : row.export}</span>
                  </div>
                ),
              },
              {
                key: 'desc',
                header: '说明 / 备注',
                render: (row) => (
                  <div className="dsg-catalog-meta">
                    <span className="dsg-demo-desc">{row.desc}</span>
                    {row.notes === '' ? null : <span className="dsg-note">{row.notes}</span>}
                  </div>
                ),
              },
              {
                key: 'a11y',
                header: '无障碍',
                render: (row) => (
                  <div className="dsg-catalog-meta">
                    <span className="dsg-mono">{row.a11y === '' ? '—' : row.a11y}</span>
                    <span className="dsg-note">变体：{row.variants.length === 0 ? '—' : row.variants.join(' / ')}</span>
                    <span className="dsg-note">尺寸：{row.sizes.length === 0 ? '—' : row.sizes.join(' / ')}</span>
                    <span className="dsg-note">状态：{row.states.length === 0 ? '—' : row.states.join(' / ')}</span>
                  </div>
                ),
              },
              {
                key: 'refs',
                header: '业务引用（file:line）',
                render: (row) =>
                  row.refs.length === 0 ? (
                    <span className="dsg-note" data-contract-refs="none">
                      暂无业务引用
                    </span>
                  ) : (
                    <div className="dsg-catalog-refs">
                      {row.refs.map((ref) => (
                        <span className="dsg-ref" key={ref} data-contract-ref={row.name}>
                          {ref}
                        </span>
                      ))}
                    </div>
                  ),
              },
              {
                key: 'alternatives',
                header: '替代建议',
                render: (row) => (
                  <span className="dsg-note">
                    {row.alternatives.length === 0 ? '—' : row.alternatives.join('；')}
                  </span>
                ),
              },
            ]}
          />
        </div>
      </section>
    </div>
  )
}
