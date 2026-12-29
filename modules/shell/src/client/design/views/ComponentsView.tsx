/**
 * 「组件与规范」视图（顶层标签 id 仍是 `components`）。
 *
 * 三层结构：
 *   左侧紧凑目录（组件浏览 / 基础规范 / 页面检查）→ 右侧内容常驻、`hidden` 切换；
 *   「组件浏览」再分成「组件目录 + 当前组件详情」：目录带搜索 / 状态 / 分类 / 分页，
 *   详情顶部就是当前组件名与可操作的真实示例，契约字段与业务引用紧贴示例下面。
 *
 * 窄屏（≤860px）：左目录折成顶部横条；组件目录搬进共享 `Drawer`（点「切换组件」打开），
 *   详情列留在主区首屏 —— 这样 390/600 宽也能直接看到并点到示例。目录的搜索词 / 筛选 / 页码
 *   由本组件持有（不是 `ComponentCatalog`），Drawer 关掉再开不会丢；选中一项后自动关抽屉、
 *   详情滚回顶部。布局靠容器自身约束（不靠 `overflow:hidden` 裁切）。
 *
 * 「基础规范 / 页面检查」由 `SpecView` 提供两个实例（`section` + `active`），由本文件用
 * `hidden` 外壳切换；两个实例都常驻，切走再切回保留检索词与展开状态。
 *
 * 键盘：组件浏览的第一个可聚焦控件是「跳到示例」（`[data-skip-to-demo]`），Enter 后焦点进入
 * 示例画布（`[data-demo]`，`tabIndex=-1`），不用先穿过 10 行目录 + 分页。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Badge, Button, Dialog, Drawer, IconButton, SegmentedControl, Select } from '@dsh-harness/ui-react'
import { storeOf } from '../bridge.ts'
import type { ThemeBridge } from '../bridge.ts'
import {
  COMPONENT_SECTIONS,
  CONTRACT_PAGE_SIZE,
  CONTRACT_REF_PREVIEW,
  CONTRACT_TIER_SHORT_LABELS,
  DEFAULT_COMPONENT_SECTION,
  contractZhName,
  type ComponentSectionId,
} from '../constants.ts'
import type { ContractTierFilter } from '../constants.ts'
import { CONTRACTS, DESIGNS, KIT_GAPS, designName, type ContractItem } from '../tokens.ts'
import { ComponentCatalog, filterContracts, type CatalogStatus } from './ComponentCatalog.tsx'
import { ComponentDemos } from './ComponentDemos.tsx'
import type { DemoSize, DemoState } from './ComponentDemos.tsx'
import { SpecView } from './SpecView.tsx'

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

const DESIGN_OPTIONS = DESIGNS.map((design) => ({ value: design.id, label: design.name }))

/** 生成物恒有 51 项；兜底只为让索引访问在 noUncheckedIndexedAccess 下也有确定类型。 */
const FIRST_CONTRACT: ContractItem = CONTRACTS[0] ?? {
  name: 'button',
  class: 'ds-btn',
  tier: 'core',
  status: 'ready',
  export: 'Button',
  notes: '',
  desc: '',
  a11y: 'button',
  variants: [],
  sizes: [],
  states: [],
  refs: [],
  alternatives: [],
}

function tierLabel(tier: string): string {
  return CONTRACT_TIER_SHORT_LABELS[tier] ?? tier
}

/** `modules/archify/src/client/components.tsx:13` → `archify/components.tsx:13`（完整路径留在 title）。 */
function shortRef(ref: string): string {
  const match = /^modules\/([^/]+)\/(?:src\/client\/)?(.+)$/.exec(ref)
  if (match === null) return ref
  return `${match[1] ?? ''}/${match[2] ?? ''}`
}

/**
 * 只读媒体查询（不引入第三方 hook）：没有 `matchMedia` 的环境（node/jsdom 测试）返回兜底值，
 * 页面结构在测试里保持桌面形态，行为断言不受视口影响。
 */
function useMediaQuery(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return fallback
    return window.matchMedia(query).matches
  })
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const list = window.matchMedia(query)
    const onChange = (): void => setMatches(list.matches)
    setMatches(list.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export function ComponentsView({ bridge }: ComponentsViewProps) {
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  const narrow = useMediaQuery('(max-width: 860px)', false)
  const widePager = useMediaQuery('(min-width: 1101px)', true)

  const [section, setSection] = useState<ComponentSectionId>(DEFAULT_COMPONENT_SECTION)
  const [selectedName, setSelectedName] = useState<string>(FIRST_CONTRACT.name)
  const [size, setSize] = useState<DemoSize>('md')
  const [state, setState] = useState<DemoState>('default')
  const [refsOpen, setRefsOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [switchNote, setSwitchNote] = useState('')
  const [switchError, setSwitchError] = useState<string | null>(null)

  // 目录状态放在父级：窄屏 Drawer 卸载目录子树后仍保留搜索词、筛选与页码。
  const [query, setQuery] = useState('')
  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus>('all')
  const [catalogTier, setCatalogTier] = useState<ContractTierFilter>('all')
  const [page, setPage] = useState(1)

  const detailRef = useRef<HTMLDivElement>(null)
  const demoRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const filtered = useMemo(
    () => filterContracts(CONTRACTS, { query, status: catalogStatus, tier: catalogTier }),
    [query, catalogStatus, catalogTier],
  )
  const pageCount = Math.max(1, Math.ceil(filtered.length / CONTRACT_PAGE_SIZE))
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const pageRows = filtered.slice((currentPage - 1) * CONTRACT_PAGE_SIZE, currentPage * CONTRACT_PAGE_SIZE)

  const index = CONTRACTS.findIndex((contract) => contract.name === selectedName)
  const row: ContractItem = (index >= 0 ? CONTRACTS[index] : undefined) ?? FIRST_CONTRACT
  const zh = contractZhName(row.name)
  const kitGap = KIT_GAPS.find((gap) => gap.contract === row.name)
  const refs = row.refs
  const shownRefs = refs.slice(0, CONTRACT_REF_PREVIEW)
  const hasMoreRefs = refs.length > shownRefs.length
  const planned = row.status === 'planned'

  // 选中项变了：收起旧契约的引用弹窗，详情回到顶部（先看到组件名与示例）。
  useEffect(() => {
    setRefsOpen(false)
    if (detailRef.current !== null) detailRef.current.scrollTop = 0
  }, [selectedName])

  // 选中项（含详情里「上/下一个」与替代跳转）不在当前页时，目录自动翻到它所在的页。
  useEffect(() => {
    const at = filtered.findIndex((contract) => contract.name === selectedName)
    if (at >= 0) setPage(Math.floor(at / CONTRACT_PAGE_SIZE) + 1)
  }, [selectedName, filtered])

  function selectContract(name: string): void {
    setSelectedName(name)
    setSection('browse')
    if (catalogOpen) setCatalogOpen(false)
    if (narrow) {
      // 抽屉关掉后把焦点交给新组件的标题（同时把它带回视野顶部）；
      // 拿不到标题时退回滚动详情列；jsdom 没有 scrollIntoView 时跳过。
      requestAnimationFrame(() => {
        const title = titleRef.current
        if (title !== null) {
          title.focus()
          return
        }
        const target = detailRef.current
        if (target !== null && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'start' })
        }
      })
    }
  }

  function jumpToDemo(): void {
    const stage = demoRef.current
    if (stage !== null) stage.focus()
  }

  function changeQuery(value: string): void {
    setQuery(value)
    setPage(1)
  }

  function changeStatus(value: CatalogStatus): void {
    setCatalogStatus(value)
    setPage(1)
  }

  function changeTier(value: ContractTierFilter): void {
    setCatalogTier(value)
    setPage(1)
  }

  function resetCatalog(): void {
    setQuery('')
    setCatalogStatus('all')
    setCatalogTier('all')
    setPage(1)
  }

  function step(delta: number): void {
    const next = CONTRACTS[(index + delta + CONTRACTS.length) % CONTRACTS.length]
    if (next !== undefined) setSelectedName(next.name)
  }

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

  const catalog = (
    <ComponentCatalog
      rows={pageRows}
      total={filtered.length}
      query={query}
      status={catalogStatus}
      tier={catalogTier}
      page={currentPage}
      pageCount={pageCount}
      selectedName={row.name}
      pager={widePager ? 'full' : 'compact'}
      onQueryChange={changeQuery}
      onStatusChange={changeStatus}
      onTierChange={changeTier}
      onPageChange={setPage}
      onReset={resetCatalog}
      onSelect={selectContract}
      inDrawer={narrow}
    />
  )

  return (
    <div className="dsg-cv" data-view="components">
      <nav className="dsg-cv-nav" data-components-nav="" aria-label="组件与规范目录">
        <div className="dsg-cv-nav-list">
          {COMPONENT_SECTIONS.map((definition) => {
            const active = section === definition.id
            return (
              <Button
                key={definition.id}
                type="button"
                size="sm"
                variant={active ? 'neutral' : 'ghost'}
                className="dsg-cv-nav-item"
                data-components-nav-item={definition.id}
                aria-current={active ? 'page' : undefined}
                title={definition.hint}
                onClick={() => setSection(definition.id)}
              >
                {definition.label}
              </Button>
            )
          })}
        </div>
      </nav>

      <div className="dsg-cv-body">
        <section
          id="dsg-components-pane-browse"
          className="dsg-cb-browse"
          data-components-section="browse"
          role="region"
          aria-label="组件浏览"
          hidden={section !== 'browse'}
        >
          {narrow ? (
            <div className="dsg-cb-topline">
              <Button size="sm" variant="ghost" data-skip-to-demo="" onClick={jumpToDemo}>
                跳到示例
              </Button>
              <Button
                size="sm"
                variant="neutral"
                data-open-catalog=""
                aria-haspopup="dialog"
                onClick={() => setCatalogOpen(true)}
              >
                切换组件
              </Button>
            </div>
          ) : (
            /* 宽屏：跳到示例不占布局，只在键盘聚焦时浮出（Tab 仍能到达）。 */
            <span className="dsg-cb-skip">
              <Button size="sm" variant="neutral" data-skip-to-demo="" onClick={jumpToDemo}>
                跳到示例
              </Button>
            </span>
          )}

          <div className="dsg-cb-columns">
            {narrow ? null : catalog}

            <div className="dsg-cb-detail-scroll" ref={detailRef}>
            <div
              className="dsg-cb-detail-inner"
              data-contract-detail=""
              data-component-detail=""
              data-component-name={row.name}
            >
              <div className="dsg-cb-detail-top">
                <span className="dsg-cb-crumb">
                  {tierLabel(row.tier)} · 第 {index + 1} / {CONTRACTS.length} 项
                </span>
                <div className="dsg-cb-stepper">
                  <IconButton
                    label="上一个组件"
                    icon="‹"
                    size="sm"
                    variant="ghost"
                    onClick={() => step(-1)}
                  />
                  <IconButton
                    label="下一个组件"
                    icon="›"
                    size="sm"
                    variant="ghost"
                    onClick={() => step(1)}
                  />
                </div>
              </div>

              <header className="dsg-cb-head">
                <div className="dsg-cb-title-row">
                  <h2 className="dsg-cb-title" data-contract-field="name" ref={titleRef} tabIndex={-1}>
                    {zh}
                  </h2>
                  <span className="dsg-cb-export" data-contract-field="export">
                    {row.export === '' ? '—' : row.export}
                  </span>
                  <div className="dsg-cb-badges">
                    <Badge tone={planned ? 'neutral' : 'ok'} data-contract-field="status">
                      {planned ? '待实现' : '可直接使用'}
                    </Badge>
                    <Badge tone="neutral">.{row.class}</Badge>
                  </div>
                </div>
                <p className="dsg-cb-desc" data-contract-field="desc">
                  {row.desc}
                </p>
              </header>

              <div className="dsg-cb-toolbar" data-demo-controls="">
                <div className="dsg-cb-tool-group">
                  <span className="dsg-cb-tool-label">全局设计</span>
                  <Select
                    value={snapshot.design}
                    size="sm"
                    aria-label="切换全局设计"
                    options={DESIGN_OPTIONS}
                    onChange={(event) => chooseDesign(event.target.value)}
                  />
                </div>
                <div className="dsg-cb-tool-group">
                  <span className="dsg-cb-tool-label">尺寸</span>
                  <SegmentedControl
                    options={SIZE_OPTIONS}
                    value={size}
                    onChange={(value) => setSize(value as DemoSize)}
                    label="示例尺寸"
                    size="sm"
                  />
                </div>
                <div className="dsg-cb-tool-group">
                  <span className="dsg-cb-tool-label">状态</span>
                  <SegmentedControl
                    options={STATE_OPTIONS}
                    value={state}
                    onChange={(value) => setState(value as DemoState)}
                    label="示例状态"
                    size="sm"
                  />
                </div>
                {switchNote === '' ? null : (
                  <span className="dsg-cb-switch-msg" data-switch-note="ok">
                    {switchNote}
                  </span>
                )}
                {switchError === null ? null : (
                  <span className="dsg-cb-switch-msg" data-switch-note="error">
                    {switchError}
                  </span>
                )}
              </div>

              <div
                className="dsg-cb-stage"
                data-demo=""
                data-demo-size={size}
                data-demo-state={state}
                ref={demoRef}
                tabIndex={-1}
                role="group"
                aria-label="组件示例"
              >
                <div className="dsg-cb-stage-bar">
                  <span>{planned ? '待实现 · 先用等效组件试用' : '真实示例 · 可直接操作'}</span>
                </div>
                <div className="dsg-cb-canvas">
                  <ComponentDemos
                    name={row.name}
                    size={size}
                    state={state}
                    onSelectContract={selectContract}
                  />
                </div>
              </div>

              <section className="dsg-cb-spec" aria-labelledby="dsg-cb-spec-title">
                <div className="dsg-cb-spec-head">
                  <h3 className="dsg-cb-spec-title" id="dsg-cb-spec-title">
                    契约规格
                  </h3>
                </div>
                <div className="dsg-cb-specgrid">
                  <div className="dsg-cb-kvcell">
                    <span className="dsg-cb-key">kit 类</span>
                    <span className="dsg-cb-val dsg-mono" data-contract-field="class">
                      .{row.class}
                    </span>
                  </div>
                  <div className="dsg-cb-kvcell">
                    <span className="dsg-cb-key">无障碍角色</span>
                    <span className="dsg-cb-val dsg-mono" data-contract-field="a11y">
                      {row.a11y === '' ? '—' : row.a11y}
                    </span>
                  </div>
                  <div className="dsg-cb-kvcell">
                    <span className="dsg-cb-key">变体</span>
                    <div className="dsg-cb-chiplist" data-contract-field="variants">
                      {row.variants.length === 0
                        ? <span className="dsg-note">—</span>
                        : row.variants.map((value) => (
                          <Badge key={value} tone="neutral">
                            {value}
                          </Badge>
                        ))}
                    </div>
                  </div>
                  <div className="dsg-cb-kvcell">
                    <span className="dsg-cb-key">尺寸</span>
                    <div className="dsg-cb-chiplist" data-contract-field="sizes">
                      {row.sizes.length === 0
                        ? <span className="dsg-note">—</span>
                        : row.sizes.map((value) => (
                          <Badge key={value} tone="neutral">
                            {value}
                          </Badge>
                        ))}
                    </div>
                  </div>
                  <div className="dsg-cb-kvcell">
                    <span className="dsg-cb-key">状态</span>
                    <div className="dsg-cb-chiplist" data-contract-field="states">
                      {row.states.length === 0
                        ? <span className="dsg-note">—</span>
                        : row.states.map((value) => (
                          <Badge key={value} tone="neutral">
                            {value}
                          </Badge>
                        ))}
                    </div>
                  </div>
                  <div className="dsg-cb-kvcell dsg-cb-kvcell-wide" data-contract-field="refs">
                    <span className="dsg-cb-key">业务引用（{refs.length}）</span>
                    {refs.length === 0 ? (
                      <span className="dsg-note" data-contract-refs="none">
                        暂无业务引用
                      </span>
                    ) : (
                      <div className="dsg-cb-refs">
                        {shownRefs.map((ref) => (
                          <span className="dsg-ref dsg-mono" key={ref} data-contract-ref={row.name} title={ref}>
                            {shortRef(ref)}
                          </span>
                        ))}
                        {hasMoreRefs ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            data-refs-expand=""
                            aria-expanded={refsOpen}
                            aria-haspopup="dialog"
                            onClick={() => setRefsOpen(true)}
                          >
                            查看全部
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>
                  <div className="dsg-cb-kvcell dsg-cb-kvcell-wide" data-contract-field="alternatives">
                    <span className="dsg-cb-key">替代建议</span>
                    {row.alternatives.length === 0 ? (
                      <span className="dsg-note">—</span>
                    ) : (
                      <div className="dsg-cb-chiplist">
                        {row.alternatives.map((item) => (
                          <span className="dsg-note" key={item}>
                            {item}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {kitGap === undefined ? null : (
                    <div className="dsg-cb-kvcell dsg-cb-kvcell-wide">
                      <span className="dsg-cb-key">kit 缺类</span>
                      <span className="dsg-cb-val" data-kit-gap="">
                        {row.name} → .{row.class}：组件已实现但 kit 还没有对应类，补法见「基础规范」的维护流程。
                      </span>
                    </div>
                  )}
                </div>
                </section>
              </div>
            </div>
          </div>
        </section>

        <section
          id="dsg-components-pane-rules"
          className="dsg-cv-main"
          data-components-section="rules"
          role="region"
          aria-label="基础规范"
          hidden={section !== 'rules'}
        >
          <SpecView section="rules" active={section === 'rules'} />
        </section>

        <section
          id="dsg-components-pane-usage"
          className="dsg-cv-main"
          data-components-section="usage"
          role="region"
          aria-label="页面检查"
          hidden={section !== 'usage'}
        >
          <SpecView section="usage" active={section === 'usage'} />
        </section>
      </div>

      <Drawer
        open={narrow && catalogOpen}
        onClose={() => setCatalogOpen(false)}
        title="组件目录"
        description="搜索或翻页后点一项，直接切到它的示例与契约。"
        side="left"
        width="md"
      >
        {narrow ? catalog : null}
      </Drawer>

      <Dialog
        open={refsOpen}
        onClose={() => setRefsOpen(false)}
        title={`${zh} · 业务引用`}
        description="来自 modules/*/src/client 的 ui-react 导入扫描（文件:行）。"
        size="lg"
        footer={
          <Button variant="neutral" onClick={() => setRefsOpen(false)}>
            关闭
          </Button>
        }
      >
        <div data-refs-dialog="">
          <ul className="dsg-refs-list">
            {refs.map((ref) => (
              <li key={ref} className="dsg-refs-item">
                <span className="dsg-ref dsg-mono" title={ref}>
                  {shortRef(ref)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </div>
  )
}
