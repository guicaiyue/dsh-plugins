/**
 * 「组件浏览」里的真实交互示例：按**当前选中的契约**渲染一块示例画布。
 *
 * 为什么按契约渲染一个而不是铺一整墙：组件页要「目录 + 当前组件 + 能上手」同屏，
 * 51 项铺开只会变成一条超长页面。示例与契约字段挨着放，切一个组件就能立刻点。
 *
 * 示例状态（输入值、开关、标签页、分页、菜单选择、对话框/抽屉是否打开）都留在本组件里：
 *   - 切换全局设计只触发重渲染，不卸载示例，所以已打开的 Dialog 不会被主题切换关掉；
 *   - 切到别的契约时先把占着模态层的示例关掉，避免 hidden 面板里残留 body 上的 portal 弹层。
 * 所有控件来自 `@dsh-harness/ui-react`（行为复用宿主 `useModalLayer` 等）；本文件不写原生控件、
 * 不覆盖共享外观，只给示例画布加布局类。
 */
import { useEffect, useState } from 'react'
import {
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  Chip,
  Collapsible,
  ConfirmDialog,
  Dialog,
  Divider,
  Drawer,
  EmptyState,
  Field,
  Grid,
  IconButton,
  Input,
  Kbd,
  List,
  ListRow,
  Link,
  Loading,
  Menu,
  Pagination,
  Popover,
  Progress,
  Radio,
  Row,
  ScrollArea,
  SegmentedControl,
  Select,
  Skeleton,
  Spacer,
  Spinner,
  Split,
  Stack,
  StatusAlert,
  Surface,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  Toast,
  ToggleGroup,
  Tooltip,
} from '@dsh-harness/ui-react'
import { PLANNED_ALTERNATIVE_TARGETS, contractZhName } from '../constants.ts'

export type DemoState = 'default' | 'hover' | 'press' | 'focus' | 'disabled' | 'busy' | 'error'
export type DemoSize = 'sm' | 'md'

export interface ComponentDemosProps {
  /** 当前选中的契约名（`catalog.ts` 的 `contracts[].name`）。 */
  readonly name: string
  readonly size: DemoSize
  readonly state: DemoState
  /** 待实现项的「建议替代」跳转。 */
  readonly onSelectContract: (name: string) => void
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

const TABS = [
  { value: 'overview', label: '概览' },
  { value: 'config', label: '配置' },
  { value: 'logs', label: '日志' },
] as const

export function ComponentDemos({ name, size, state, onSelectContract }: ComponentDemosProps) {
  const disabled = state === 'disabled'
  const busy = state === 'busy'
  const invalid = state === 'error'
  const forced = stateClass(state)

  const [text, setText] = useState('设计系统')
  const [selectValue, setSelectValue] = useState('overview')
  const [checked, setChecked] = useState(true)
  const [radioValue, setRadioValue] = useState('compact')
  const [segmentValue, setSegmentValue] = useState('stone')
  const [toggleValue, setToggleValue] = useState('a')
  const [tabValue, setTabValue] = useState('overview')
  const [menuResult, setMenuResult] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(2)
  const [listSelected, setListSelected] = useState('paper')
  const [chipSelected, setChipSelected] = useState(true)
  const [settingsOn, setSettingsOn] = useState(true)
  const [collapsibleOpen, setCollapsibleOpen] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogNote, setDialogNote] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmResult, setConfirmResult] = useState('')

  // 换组件时关掉占模态层的示例（否则 hidden 面板里会留着 body 上的 Dialog/Drawer）。
  useEffect(() => {
    setDialogOpen(false)
    setDrawerOpen(false)
    setConfirmOpen(false)
  }, [name])

  const plannedTargets = PLANNED_ALTERNATIVE_TARGETS[name]
  if (plannedTargets !== undefined) {
    return (
      <div className="dsg-cb-planned" data-demo-unavailable="">
        <p className="dsg-cb-desc">
          {contractZhName(name)} 还在 ui-spec 的 planned 清单里，暂时没有可用的真实组件。建议先用已就绪的替代项：
        </p>
        <div className="dsg-cb-demo-row">
          {plannedTargets.map((target) => (
            <Button
              key={target}
              size={size}
              variant="neutral"
              data-demo-alternative={target}
              onClick={() => onSelectContract(target)}
            >
              试用 {contractZhName(target)}
            </Button>
          ))}
        </div>
      </div>
    )
  }

  switch (name) {
    case 'button':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Button
              variant="primary"
              size={size}
              className={forced}
              disabled={disabled}
              loading={busy}
              data-demo-action="primary"
              onClick={() => setDialogNote('主要动作已触发')}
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
          <p className="dsg-cb-caption" data-demo-note="button">
            {dialogNote === '' ? '一个视图最多一个 primary；loading 时自动禁用并 aria-busy。' : dialogNote}
          </p>
        </div>
      )

    case 'icon-button':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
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
          <p className="dsg-cb-caption">只有图标的按钮必须有 aria-label；悬停出现同文案提示。</p>
        </div>
      )

    case 'link':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Text>
              说明文字里放一个{' '}
              <Link href="#design-system-components" onClick={(event) => event.preventDefault()}>
                行内链接
              </Link>
              ，外面再放一个{' '}
              <Link
                variant="subtle"
                href="#design-system-components"
                onClick={(event) => event.preventDefault()}
              >
                次要链接
              </Link>
              。
            </Text>
          </div>
          <p className="dsg-cb-caption">正文链接用 inline，元信息里的轻链接用 subtle；外部链接自动带 rel。</p>
        </div>
      )

    case 'text-field':
    case 'form-field':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-form">
            <Field
              label="项目名称"
              hint="用于展示和检索"
              error={invalid ? '名称不能为空' : undefined}
              required
            >
              <Input
                value={text}
                size={size}
                className={forced}
                invalid={invalid}
                disabled={disabled}
                onChange={(event) => setText(event.target.value)}
              />
            </Field>
            <Field label="只读项" hint="没有输入控件时用 Text 展示">
              <Text muted>暖石墨 · 磨砂</Text>
            </Field>
          </div>
          <p className="dsg-cb-caption">标签、说明与错误文案由 Field 关联；错误时 aria-describedby 只指向错误。</p>
        </div>
      )

    case 'textarea':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-form">
            <Field label="补充说明" hint="多行文本，rows 控制最小高度">
              <Textarea
                rows={3}
                value={text}
                invalid={invalid}
                disabled={disabled}
                onChange={(event) => setText(event.target.value)}
              />
            </Field>
          </div>
          <p className="dsg-cb-caption">多行输入永远配 Field；错误态与单行输入一致。</p>
        </div>
      )

    case 'select':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-form">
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
          </div>
          <p className="dsg-cb-caption">原生下拉保留系统键盘与移动端选择器；选项 ≤ 7 时优先分段控件。</p>
        </div>
      )

    case 'checkbox':
      return (
        <div className="dsg-cb-demo">
          <Stack>
            <Checkbox
              checked={checked}
              onChange={setChecked}
              label="提交后才生效（表单里用 checkbox）"
              disabled={disabled}
            />
            <Checkbox checked={false} onChange={() => undefined} label="未勾选" disabled={disabled} />
            <Checkbox checked disabled onChange={() => undefined} label="只读已勾选" />
          </Stack>
          <p className="dsg-cb-caption" data-demo-note="checkbox">
            当前：{checked ? '已勾选' : '未勾选'}
          </p>
        </div>
      )

    case 'radio':
      return (
        <div className="dsg-cb-demo">
          <Stack>
            {[
              { value: 'compact', label: '紧凑' },
              { value: 'cozy', label: '舒适' },
              { value: 'roomy', label: '宽松' },
            ].map((option) => (
              <Radio
                key={option.value}
                name="dsg-demo-radio"
                value={option.value}
                checked={radioValue === option.value}
                onChange={setRadioValue}
                label={option.label}
                disabled={disabled}
              />
            ))}
          </Stack>
          <p className="dsg-cb-caption" data-demo-note="radio">
            单选组用同名 name；当前选择：{radioValue}
          </p>
        </div>
      )

    case 'switch':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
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
          </div>
          <p className="dsg-cb-caption" data-demo-note="switch">
            即时生效用 switch（role=switch）；当前：{checked ? '开' : '关'}
          </p>
        </div>
      )

    case 'segmented-control':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
            <SegmentedControl
              label="示例分段"
              size={size}
              value={segmentValue}
              onChange={setSegmentValue}
              options={[
                { value: 'stone', label: '暖石墨' },
                { value: 'mist', label: '冷雾' },
                { value: 'paper', label: '纸本' },
              ]}
            />
          </div>
          <p className="dsg-cb-caption" data-demo-note="segment">
            role=tablist，方向键漫游；当前：{segmentValue}
          </p>
        </div>
      )

    case 'toggle-group':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
            <ToggleGroup
              label="示例切换组"
              size={size}
              value={toggleValue}
              onChange={setToggleValue}
              options={[
                { value: 'a', label: '左对齐' },
                { value: 'b', label: '居中' },
                { value: 'c', label: '右对齐' },
              ]}
            />
          </div>
          <p className="dsg-cb-caption" data-demo-note="toggle">
            可多选时传 multiple + 数组；当前：{toggleValue}
          </p>
        </div>
      )

    case 'badge':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Badge tone="neutral">中性</Badge>
            <Badge tone="accent">强调</Badge>
            <Badge tone="ok">正常</Badge>
            <Badge tone="warn">注意</Badge>
            <Badge tone="danger">危险</Badge>
          </div>
          <p className="dsg-cb-caption">Badge 只读、不承载点击；要可选可移除用 Chip。</p>
        </div>
      )

    case 'chip':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Chip
              label="暖纸色"
              selected={chipSelected}
              size={size}
              disabled={disabled}
              onClick={() => setChipSelected((value) => !value)}
            />
            <Chip label="可移除" onRemove={() => setChipSelected(false)} removeLabel="移除暖纸色" />
          </div>
          <p className="dsg-cb-caption" data-demo-note="chip">
            当前：{chipSelected ? '已选中' : '未选中'}
          </p>
        </div>
      )

    case 'card':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Card title="卡片标题" footer={<Button size={size}>卡片动作</Button>}>
            正文说明，用来观察底色、边框与层级；一个卡片只放一个主操作。
          </Card>
        </div>
      )

    case 'list':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <List label="示例列表" selectable>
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
            <ListRow
              label="冷雾"
              description="冷灰蓝、直角利落"
              selected={listSelected === 'mist'}
              onSelect={() => setListSelected('mist')}
            />
          </List>
          <p className="dsg-cb-caption" data-demo-note="list">
            listbox 语义，上下键漫游；当前：{listSelected}
          </p>
        </div>
      )

    case 'divider':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Text>上方内容</Text>
          <Divider />
          <Text muted>分割线只做分组，不承担间距；纵向分割用 orientation=vertical。</Text>
        </div>
      )

    case 'tooltip':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
            <Tooltip label="保存当前筛选">
              <Button size={size} variant="neutral" disabled={disabled}>
                悬停看提示
              </Button>
            </Tooltip>
          </div>
          <p className="dsg-cb-caption">提示文案与控件可访问名要一致；不要把必要信息只放在提示里。</p>
        </div>
      )

    case 'toast':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Toast tone="ok" action={{ label: '撤销', onClick: () => setDialogNote('已撤销') }}>
            设计已应用到 DSH
          </Toast>
          <Toast tone="warn">生成物可能过期，先跑 --check</Toast>
          {dialogNote === '' ? null : <Text muted>{dialogNote}</Text>}
        </div>
      )

    case 'progress':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Progress value={42} label="上传进度" />
          <Progress indeterminate label="准备中" />
          <p className="dsg-cb-caption">确定进度给 value；不确定用 indeterminate，避免假数字。</p>
        </div>
      )

    case 'skeleton':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Skeleton variant="block" />
          <Skeleton variant="line" />
          <Skeleton variant="line" />
          <p className="dsg-cb-caption">骨架屏用于首屏占位；数据到齐后整体替换，不做逐块淡出。</p>
        </div>
      )

    case 'popover':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
            <Popover
              label="查看说明"
              trigger="查看说明"
              size={size}
              disabled={disabled}
              variant="neutral"
            >
              <div className="dsg-cb-demo-stack">
                <Text variant="caption" muted>
                  气泡卡片
                </Text>
                <Text>放补充说明或轻量操作；打开后焦点进入面板，Esc 关闭并还给触发按钮。</Text>
                <Button size="sm" variant="ghost" onClick={() => setDialogNote('气泡里的动作已触发')}>
                  轻量动作
                </Button>
              </div>
            </Popover>
          </div>
          <p className="dsg-cb-caption">需要复杂表单时用 Dialog，不要塞进 Popover。</p>
        </div>
      )

    case 'dropdown-menu':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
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
          </div>
          <p className="dsg-cb-caption" data-demo-note="menu">
            {menuResult === '' ? '上下键漫游、Esc 关闭并还焦点。' : `已选择：${menuResult}`}
          </p>
        </div>
      )

    case 'dialog':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Button
              variant="primary"
              size={size}
              data-demo-action="open-dialog"
              disabled={disabled}
              onClick={() => setDialogOpen(true)}
            >
              打开对话框
            </Button>
            <Button
              variant="danger"
              size={size}
              data-demo-action="open-confirm"
              disabled={disabled}
              onClick={() => setConfirmOpen(true)}
            >
              删除条目
            </Button>
            {confirmResult === '' ? null : <Badge tone="danger">{confirmResult}</Badge>}
          </div>
          <p className="dsg-cb-caption" data-demo-note="dialog">
            {dialogNote === '' ? '模态层复用宿主 useModalLayer：初始焦点、Tab 循环、Esc 关闭、关闭后还焦点。' : dialogNote}
          </p>
          <Dialog
            open={dialogOpen}
            onClose={() => setDialogOpen(false)}
            title="编辑设计说明"
            description="关闭方式：Esc、右上角关闭按钮或底部按钮。"
            size="md"
            footer={
              <div className="dsg-cb-demo-row">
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
            <div className="dsg-cb-demo-stack" data-dialog-body="">
              <Field label="说明" hint="保存后写入示例状态（不落盘）">
                <Input value={text} onChange={(event) => setText(event.target.value)} modalAutofocus />
              </Field>
              <Text variant="caption" muted>
                焦点会落在上面的输入框；关闭后回到「打开对话框」按钮。
              </Text>
            </div>
          </Dialog>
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
        </div>
      )

    case 'tabs':
      return (
        <div className="dsg-cb-demo">
          <Tabs
            items={TABS.map((item) => ({ value: item.value, label: item.label }))}
            value={tabValue}
            onChange={setTabValue}
            label="示例标签"
            panelId={(value) => `dsg-demo-tabpanel-${value}`}
          />
          {TABS.map((item) => (
            <div
              key={item.value}
              id={`dsg-demo-tabpanel-${item.value}`}
              role="tabpanel"
              hidden={tabValue !== item.value}
              data-demo-tab-panel={item.value}
            >
              <Text muted>{item.label}面板：同一区域的平级内容，方向键移动并自动激活。</Text>
            </div>
          ))}
        </div>
      )

    case 'collapsible':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Collapsible title="高级选项" open={collapsibleOpen} onToggle={setCollapsibleOpen}>
            <Text muted>折叠内容：默认收起次要信息，展开后不要改变页面主操作的位置。</Text>
          </Collapsible>
          <p className="dsg-cb-caption" data-demo-note="collapsible">
            当前：{collapsibleOpen ? '展开' : '收起'}
          </p>
        </div>
      )

    case 'text':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Text variant="heading">标题层级用 heading</Text>
          <Text variant="title">小节标题 title</Text>
          <Text>正文 body：一行不超过 76 个字符，行高交给 kit。</Text>
          <Text variant="caption" muted>
            说明 caption + muted
          </Text>
        </div>
      )

    case 'avatar':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Avatar name="纸本" size="sm" />
            <Avatar name="暖石墨" />
            <Avatar name="冷雾" size="lg" />
          </div>
          <p className="dsg-cb-caption">无图时显示首字母（role=img + aria-label=name）。</p>
        </div>
      )

    case 'table':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Table<DemoRow>
            label="示例表格"
            rows={TABLE_ROWS}
            rowKey={(row) => row.name}
            columns={[
              { key: 'name', header: '名称', render: (row) => <strong>{row.name}</strong> },
              { key: 'kind', header: '类型', render: (row) => row.kind },
              { key: 'note', header: '说明', render: (row) => row.note },
            ]}
          />
          <p className="dsg-cb-caption">原生 table 语义；窄屏横向滚动由 .ds-table-wrap 负责。</p>
        </div>
      )

    case 'kbd':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Text muted>打开命令面板：</Text>
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
            <Text muted>关闭：</Text>
            <Kbd>Esc</Kbd>
          </div>
          <p className="dsg-cb-caption">键帽只标注真实存在的快捷键。</p>
        </div>
      )

    case 'alert':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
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
        </div>
      )

    case 'spinner':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <div className="dsg-cb-demo-row">
            <Spinner size="sm" />
            <Spinner />
            <Loading>正在读取设计资料…</Loading>
          </div>
          <p className="dsg-cb-caption">局部加载用 Spinner，整块内容等待用 Loading（带 role=status）。</p>
        </div>
      )

    case 'empty-state':
      return (
        <div className="dsg-cb-demo">
          <EmptyState
            title="还没有个人条目"
            description="在「设计库」里新建一条，或从上游 974 条里挑一个。"
            action={<Button size={size}>新建条目</Button>}
          />
        </div>
      )

    case 'drawer':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-row">
            <Button size={size} data-demo-action="open-drawer" disabled={disabled} onClick={() => setDrawerOpen(true)}>
              打开抽屉
            </Button>
          </div>
          <p className="dsg-cb-caption">侧边抽屉，行为与 Dialog 相同（同一套 useModalLayer）。</p>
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
            <div className="dsg-cb-demo-stack">
              <Field label="关键字">
                <Input value={keyword} onChange={(event) => setKeyword(event.target.value)} modalAutofocus />
              </Field>
              <Checkbox checked={settingsOn} onChange={setSettingsOn} label="只看已审示例" />
            </div>
          </Drawer>
        </div>
      )

    case 'breadcrumb':
      return (
        <div className="dsg-cb-demo">
          <Breadcrumb
            items={[
              { label: '设计系统', onClick: () => setDialogNote('回到设计系统') },
              { label: '组件与规范', onClick: () => setDialogNote('回到组件浏览') },
              { label: '对话框', current: true },
            ]}
          />
          <p className="dsg-cb-caption">层级最多两层可见；当前项不带点击。</p>
        </div>
      )

    case 'pagination':
      return (
        <div className="dsg-cb-demo">
          <div className="dsg-cb-demo-center">
            <Pagination page={page} pageCount={6} onChange={setPage} label="示例分页" />
          </div>
          <p className="dsg-cb-caption" data-demo-note="pagination">
            当前第 {page} 页；边界页的上一页/下一页自动禁用，当前页带 aria-current。
          </p>
        </div>
      )

    case 'stack':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Stack>
            <Surface>
              <Text>Stack 第一块</Text>
            </Surface>
            <Surface variant="raised">
              <Text>Stack 第二块</Text>
            </Surface>
            <Surface>
              <Text>Stack 第三块</Text>
            </Surface>
          </Stack>
          <p className="dsg-cb-caption">纵向堆叠，间距走 kit 的 --sp-3，不手写 margin。</p>
        </div>
      )

    case 'row':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Row align="center" justify="between">
            <Text>左侧标题</Text>
            <Row align="center">
              <Badge tone="neutral">默认换行</Badge>
              <Badge tone="ok">窄屏折叠</Badge>
            </Row>
          </Row>
          <p className="dsg-cb-caption">横向排列默认换行；collapse 时窄屏折成纵向。</p>
        </div>
      )

    case 'grid':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Grid>
            {['一', '二', '三', '四'].map((label) => (
              <Surface key={label}>
                <Text>单元格 {label}</Text>
              </Surface>
            ))}
          </Grid>
          <p className="dsg-cb-caption">auto-fill minmax：容器变窄自动减列，不写死列数。</p>
        </div>
      )

    case 'split':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Split
            sidebarLabel="示例侧栏"
            sidebar={
              <List label="示例侧栏列表" selectable>
                <ListRow label="概览" selected={listSelected === 'overview'} onSelect={() => setListSelected('overview')} />
                <ListRow label="配置" selected={listSelected === 'config'} onSelect={() => setListSelected('config')} />
              </List>
            }
          >
            <Text muted>主内容区：{listSelected === 'overview' ? '概览' : '配置'}。</Text>
          </Split>
          <p className="dsg-cb-caption">通用双栏；列表-详情场景优先 ListDetail（窄屏收起侧栏）。</p>
        </div>
      )

    case 'surface':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Row>
            <Surface>
              <Text>default</Text>
            </Surface>
            <Surface variant="raised">
              <Text>raised</Text>
            </Surface>
            <Surface variant="glass">
              <Text>glass</Text>
            </Surface>
          </Row>
          <p className="dsg-cb-caption">底面容器只表达层级，不表达可点击；可点击用 Card 或 List。</p>
        </div>
      )

    case 'scroll-area':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <ScrollArea height="sm" label="示例滚动区">
            {['一', '二', '三', '四', '五', '六'].map((label) => (
              <Text key={label}>第 {label} 行内容，超出高度后在区域内滚动。</Text>
            ))}
          </ScrollArea>
          <p className="dsg-cb-caption">滚动区域要能键盘聚焦（focusable）并带可访问名称。</p>
        </div>
      )

    case 'spacer':
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Row align="center">
            <Text>左侧</Text>
            <Spacer />
            <Text muted>右侧靠 Spacer 推开</Text>
          </Row>
          <p className="dsg-cb-caption">弹性留白只在 Row 里用，别拿它当 margin 用。</p>
        </div>
      )

    default:
      return (
        <div className="dsg-cb-demo dsg-cb-demo-stack">
          <Text muted>
            {contractZhName(name)} 暂无交互示例；契约字段与业务引用见下方「契约规格」，控件用法以
            libs/ui-react 的导出为准。
          </Text>
        </div>
      )
  }
}
