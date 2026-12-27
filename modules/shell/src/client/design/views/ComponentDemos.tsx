/**
 * 组件视图里的真实交互示例（约 18 个）。
 *
 * 所有控件都来自 `@dsh-harness/ui-react`（根入口），页面不手写 `<button>` / `<input>` /
 * `role="dialog"` 之类；这里既验证组件能真实交互（打开/关闭、键盘、焦点、受控状态），
 * 也给「状态对照」提供入口：size/state 由父视图的分段控件传入。
 *
 * 对话框/抽屉/菜单的行为由 ui-react 复用宿主 `useModalLayer` / `useDismissOnOutsidePointer`
 * 实现（生产浏览器里是宿主真实实现；node/jsdom 测试用行为等价的替身，见 test 的说明）。
 */
import { useState } from 'react'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  ConfirmDialog,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Filter,
  IconButton,
  Input,
  List,
  ListDetail,
  ListRow,
  Loading,
  Menu,
  Pagination,
  Select,
  SettingsGroup,
  SettingsRow,
  StatusAlert,
  Switch,
  Table,
  Tabs,
  Textarea,
  Tooltip,
} from '@dsh-harness/ui-react'

export type DemoState = 'default' | 'hover' | 'press' | 'focus' | 'disabled' | 'busy' | 'error'
export type DemoSize = 'sm' | 'md'

export interface ComponentDemosProps {
  readonly size: DemoSize
  readonly state: DemoState
}

/** 悬停/按下/聚焦是瞬时状态：用 kit 的状态类做静态对照；disabled/busy/error 走真实 props。 */
function stateClass(state: DemoState): string | undefined {
  if (state === 'hover') return 'is-hover'
  if (state === 'press') return 'is-press'
  if (state === 'focus') return 'is-focus'
  return undefined
}

interface DemoRow {
  readonly name: string
  readonly kind: string
  readonly note: string
}

const TABLE_ROWS: readonly DemoRow[] = [
  { name: '纸本', kind: '设计', note: '暖纸色、大圆角' },
  { name: '暖石墨', kind: '设计', note: '暖中性、磨砂' },
  { name: '冷雾', kind: '设计', note: '冷灰蓝、直角利落' },
]

export function ComponentDemos({ size, state }: ComponentDemosProps) {
  const disabled = state === 'disabled'
  const busy = state === 'busy'
  const invalid = state === 'error'
  const forced = stateClass(state)

  const [name, setName] = useState('设计系统')
  const [selectValue, setSelectValue] = useState('overview')
  const [checked, setChecked] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogNote, setDialogNote] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmResult, setConfirmResult] = useState('')
  const [tabValue, setTabValue] = useState('overview')
  const [menuResult, setMenuResult] = useState('')
  const [filterText, setFilterText] = useState('')
  const [page, setPage] = useState(2)
  const [settingsOn, setSettingsOn] = useState(true)
  const [listSelected, setListSelected] = useState('paper')
  const [chipSelected, setChipSelected] = useState(true)
  const [textareaValue, setTextareaValue] = useState('说明文字跟着设计变。')

  return (
    <div className="dsg-demo-grid" data-demo-grid="">
      <section className="dsg-demo" data-demo="button">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Button</h3>
          <Badge tone="neutral">4 variant</Badge>
        </div>
        <p className="dsg-demo-desc">主/次/幽灵/危险；sm 与 md 两档，loading 时禁用并 aria-busy。</p>
        <div className="dsg-demo-body">
          <div className="dsg-demo-actions">
            <Button
              variant="primary"
              size={size}
              className={forced}
              disabled={disabled}
              loading={busy}
              data-demo-action="primary"
              onClick={() => setDialogNote('primary 被点击')}
            >
              主要动作
            </Button>
            <Button variant="neutral" size={size} className={forced} disabled={disabled}>
              次要动作
            </Button>
            <Button variant="ghost" size={size} className={forced} disabled={disabled}>
              幽灵按钮
            </Button>
            <Button variant="danger" size={size} className={forced} disabled={disabled}>
              危险动作
            </Button>
          </div>
          <p className="dsg-demo-note" data-demo-note="button">
            {dialogNote === '' ? `size=${size} · state=${state}` : dialogNote}
          </p>
        </div>
      </section>

      <section className="dsg-demo" data-demo="icon-button">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">IconButton + Tooltip</h3>
        </div>
        <p className="dsg-demo-desc">只有图标的按钮必须有 label；Tooltip 复用同一个文案。</p>
        <div className="dsg-demo-actions">
          <Tooltip label="刷新列表">
            <IconButton
              label="刷新列表"
              icon="↻"
              size={size}
              className={forced}
              disabled={disabled}
              loading={busy}
            />
          </Tooltip>
          <IconButton label="设置" icon="⚙" size={size} variant="neutral" disabled={disabled} />
        </div>
      </section>

      <section className="dsg-demo" data-demo="field">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Field + Input</h3>
        </div>
        <p className="dsg-demo-desc">标签、说明与错误文案由 Field 关联；error 时 aria-invalid 且描述只指向错误。</p>
        <div className="dsg-demo-body">
          <Field
            label="项目名称"
            hint="用于展示和检索"
            error={invalid ? '名称不能为空' : undefined}
            required
          >
            <Input
              value={name}
              size={size}
              className={forced}
              invalid={invalid}
              disabled={disabled}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="补充说明" hint="多行文本">
            <Textarea
              rows={2}
              value={textareaValue}
              disabled={disabled}
              onChange={(event) => setTextareaValue(event.target.value)}
            />
          </Field>
        </div>
      </section>

      <section className="dsg-demo" data-demo="select">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Select</h3>
        </div>
        <p className="dsg-demo-desc">原生下拉，保留系统键盘与移动端选择器；选项 ≤ 7 时优先用分段控件。</p>
        <Field label="视图模式" hint={`当前选择：${selectValue}`}>
          <Select
            value={selectValue}
            size={size}
            className={forced}
            invalid={invalid}
            disabled={disabled}
            onChange={(event) => setSelectValue(event.target.value)}
            options={[
              { value: 'overview', label: '概览' },
              { value: 'config', label: '配置' },
              { value: 'logs', label: '日志' },
            ]}
          />
        </Field>
      </section>

      <section className="dsg-demo" data-demo="switch">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Switch</h3>
        </div>
        <p className="dsg-demo-desc">即时生效的开关（role=switch）；busy 时禁用并 aria-busy。</p>
        <div className="dsg-demo-actions">
          <Switch
            checked={checked}
            onChange={setChecked}
            label="自动同步"
            size={size}
            className={forced}
            disabled={disabled}
            busy={busy}
          />
          <Switch checked={!checked} onChange={() => setChecked((value) => !value)} label="互补开关" size={size} />
          <Checkbox
            checked={checked}
            onChange={setChecked}
            label="提交才生效用 Checkbox"
            disabled={disabled}
          />
        </div>
        <p className="dsg-demo-note" data-demo-note="switch">
          当前：{checked ? '开' : '关'}
        </p>
      </section>

      <section className="dsg-demo" data-demo="dialog">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Dialog</h3>
        </div>
        <p className="dsg-demo-desc">
          模态层复用宿主 useModalLayer：初始焦点、Tab 循环、Esc 关闭、关闭后还焦点；切主题不会关掉已打开的对话框。
        </p>
        <div className="dsg-demo-actions">
          <Button variant="primary" size={size} data-demo-action="open-dialog" onClick={() => setDialogOpen(true)}>
            打开对话框
          </Button>
        </div>
        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="编辑设计说明"
          description="关闭方式：Esc、右上角关闭按钮或底部按钮。"
          size="md"
          footer={
            <div className="dsg-demo-actions">
              <Button variant="ghost" onClick={() => setDialogOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                data-demo-action="save-dialog"
                onClick={() => {
                  setDialogOpen(false)
                  setDialogNote('对话框已保存')
                }}
              >
                保存
              </Button>
            </div>
          }
        >
          <div className="dsg-demo-body" data-demo="dialog-body">
            <Field label="说明" hint="保存后写入示例状态（不落盘）">
              <Input value={name} onChange={(event) => setName(event.target.value)} modalAutofocus />
            </Field>
            <p className="dsg-demo-note">焦点会落在上面的输入框；关闭后回到「打开对话框」按钮。</p>
          </div>
        </Dialog>
      </section>

      <section className="dsg-demo" data-demo="drawer">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Drawer</h3>
        </div>
        <p className="dsg-demo-desc">侧边抽屉，行为与 Dialog 相同（同一套 useModalLayer）。</p>
        <div className="dsg-demo-actions">
          <Button size={size} data-demo-action="open-drawer" onClick={() => setDrawerOpen(true)}>
            打开抽屉
          </Button>
        </div>
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title="筛选条件"
          description="抽屉里的表单只在提交时生效。"
          width="sm"
          footer={
            <Button variant="primary" onClick={() => setDrawerOpen(false)}>
              应用筛选
            </Button>
          }
        >
          <div className="dsg-demo-body">
            <Field label="关键字">
              <Input value={filterText} onChange={(event) => setFilterText(event.target.value)} modalAutofocus />
            </Field>
            <Checkbox checked={settingsOn} onChange={setSettingsOn} label="只看已审示例" />
          </div>
        </Drawer>
      </section>

      <section className="dsg-demo" data-demo="confirm">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">ConfirmDialog</h3>
        </div>
        <p className="dsg-demo-desc">破坏性动作二次确认；acknowledgeLabel 时先勾选才能确认。</p>
        <div className="dsg-demo-actions">
          <Button variant="danger" size={size} data-demo-action="open-confirm" onClick={() => setConfirmOpen(true)}>
            删除条目
          </Button>
          {confirmResult === '' ? null : <Badge tone="danger">{confirmResult}</Badge>}
        </div>
        <ConfirmDialog
          open={confirmOpen}
          title="删除这条设计？"
          description="删除后内置条目会变墓碑（可在资料库视图里用同 id 新建恢复）。"
          confirmLabel="删除"
          acknowledgeLabel="我确认删除"
          tone="danger"
          onCancel={() => {
            setConfirmOpen(false)
            setConfirmResult('已取消')
          }}
          onConfirm={() => {
            setConfirmOpen(false)
            setConfirmResult('已确认删除')
          }}
        />
      </section>

      <section className="dsg-demo" data-demo="tabs">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Tabs</h3>
        </div>
        <p className="dsg-demo-desc">同一区域的平级内容切换；方向键移动并自动激活。</p>
        <Tabs
          items={[
            { value: 'overview', label: '概览' },
            { value: 'config', label: '配置' },
            { value: 'logs', label: '日志' },
          ]}
          value={tabValue}
          onChange={setTabValue}
          label="示例标签"
          panelId={(value) => `dsg-demo-tabpanel-${value}`}
        />
        {['overview', 'config', 'logs'].map((value) => (
          <div
            key={value}
            id={`dsg-demo-tabpanel-${value}`}
            role="tabpanel"
            hidden={tabValue !== value}
            data-demo-tab-panel={value}
            className="dsg-demo-note"
          >
            {value === 'overview' ? '概览面板' : value === 'config' ? '配置面板' : '日志面板'}
          </div>
        ))}
      </section>

      <section className="dsg-demo" data-demo="menu">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Menu</h3>
        </div>
        <p className="dsg-demo-desc">触发器展开的动作菜单；上下键/Home/End 漫游，Esc 关闭并还焦点。</p>
        <div className="dsg-demo-actions">
          <Menu
            label="更多操作"
            trigger="更多操作"
            size={size}
            disabled={disabled}
            items={[
              { value: 'rename', label: '重命名' },
              { value: 'copy', label: '复制副本' },
              { value: 'delete', label: '删除条目', danger: true },
            ]}
            onSelect={(value) => setMenuResult(value)}
          />
          {menuResult === '' ? null : (
            <span className="dsg-demo-note" data-demo-note="menu">
              选中：{menuResult}
            </span>
          )}
        </div>
      </section>

      <section className="dsg-demo" data-demo="filter">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Filter</h3>
        </div>
        <p className="dsg-demo-desc">搜索/筛选组合件（role=search）；输入 + 动作按钮。</p>
        <Filter
          label="示例搜索"
          actions={
            <Button size={size} variant="primary" disabled={disabled}>
              搜索
            </Button>
          }
        >
          <Input
            value={filterText}
            size={size}
            disabled={disabled}
            placeholder="输入关键字"
            aria-label="示例关键字"
            onChange={(event) => setFilterText(event.target.value)}
          />
        </Filter>
        <p className="dsg-demo-note">当前输入：{filterText === '' ? '（空）' : filterText}</p>
      </section>

      <section className="dsg-demo" data-demo="table">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Table</h3>
        </div>
        <p className="dsg-demo-desc">原生 table 语义，窄屏横向滚动由 .ds-table-wrap 负责。</p>
        <Table<DemoRow>
          label="示例表格"
          rows={TABLE_ROWS}
          rowKey={(row) => row.name}
          columns={[
            { key: 'name', header: '名称', render: (row) => <span className="dsg-strong">{row.name}</span> },
            { key: 'kind', header: '类型', render: (row) => row.kind },
            { key: 'note', header: '说明', render: (row) => row.note },
          ]}
        />
      </section>

      <section className="dsg-demo" data-demo="pagination">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Pagination</h3>
        </div>
        <p className="dsg-demo-desc">页码折叠与边界禁用；当前页带 aria-current。</p>
        <Pagination page={page} pageCount={5} onChange={setPage} label="示例分页" />
        <p className="dsg-demo-note" data-demo-note="pagination">
          当前第 {page} 页
        </p>
      </section>

      <section className="dsg-demo" data-demo="settings">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">SettingsGroup / SettingsRow</h3>
        </div>
        <p className="dsg-demo-desc">设置页的分组与行（补充导出，不属于 51 项契约）。</p>
        <SettingsGroup title="同步" description="分组标题与说明">
          <SettingsRow label="自动同步" hint="即时生效，写入本地状态">
            <Switch checked={settingsOn} onChange={setSettingsOn} label="自动同步" size={size} />
          </SettingsRow>
          <SettingsRow label="只读项" hint="没有控件时用于展示">
            <Badge tone="neutral">已启用</Badge>
          </SettingsRow>
        </SettingsGroup>
      </section>

      <section className="dsg-demo" data-demo="list-detail">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">ListDetail</h3>
        </div>
        <p className="dsg-demo-desc">列表-详情组合件（.ds-split）；窄屏默认收成单列。</p>
        <ListDetail
          sidebarLabel="示例列表"
          sidebar={
            <List label="示例条目" selectable>
              <ListRow
                label="纸本"
                description="暖纸色、大圆角"
                selected={listSelected === 'paper'}
                onSelect={() => setListSelected('paper')}
              />
              <ListRow
                label="暖石墨"
                description="暖中性、磨砂"
                selected={listSelected === 'stone'}
                onSelect={() => setListSelected('stone')}
              />
            </List>
          }
        >
          <div className="dsg-demo-body" data-demo-note="list-detail">
            <p className="dsg-demo-desc">
              {listSelected === 'paper' ? '纸本：暖纸色、大圆角，适合阅读与长时间工作。' : '暖石墨：暖中性、磨砂，适合专注工作。'}
            </p>
          </div>
        </ListDetail>
      </section>

      <section className="dsg-demo" data-demo="status">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">StatusAlert / Loading / EmptyState</h3>
        </div>
        <p className="dsg-demo-desc">页内常驻提示用 StatusAlert；加载与空态各有语义角色。</p>
        <div className="dsg-demo-body">
          <StatusAlert tone="info" title="信息">
            角色 token 由当前设计决定。
          </StatusAlert>
          <StatusAlert tone="ok" title="成功">
            已应用到 DSH。
          </StatusAlert>
          <StatusAlert tone="warn" title="注意">
            生成物可能过期，先跑 --check。
          </StatusAlert>
          <StatusAlert tone="danger" title="错误">
            资料库服务暂时不可用，可以重试。
          </StatusAlert>
          <Loading>正在读取设计资料…</Loading>
          <EmptyState
            title="还没有个人条目"
            description="在「设计库」视图里新建一条，或从上游 974 条里挑一个。"
            action={<Button size={size}>新建条目</Button>}
          />
        </div>
      </section>

      <section className="dsg-demo" data-demo="badge-chip-card">
        <div className="dsg-demo-head">
          <h3 className="dsg-demo-title">Badge / Chip / Card</h3>
        </div>
        <p className="dsg-demo-desc">Badge 只读；Chip 可选可移除；Card 承载内容。</p>
        <div className="dsg-demo-body">
          <div className="dsg-demo-actions">
            <Badge tone="neutral">中性</Badge>
            <Badge tone="accent">强调</Badge>
            <Badge tone="ok">正常</Badge>
            <Badge tone="warn">注意</Badge>
            <Badge tone="danger">危险</Badge>
          </div>
          <div className="dsg-demo-actions">
            <Chip
              label="暖纸色"
              selected={chipSelected}
              size={size}
              disabled={disabled}
              onClick={() => setChipSelected((value) => !value)}
            />
            <Chip label="可移除" onRemove={() => setChipSelected(false)} removeLabel="移除暖纸色" />
          </div>
          <Card title="卡片标题" footer={<Button size={size}>卡片动作</Button>}>
            正文说明，用来观察底色、边框与层级。
          </Card>
        </div>
      </section>
    </div>
  )
}
