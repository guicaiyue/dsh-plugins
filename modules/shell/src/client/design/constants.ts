/**
 * 设计系统页（DSG5）的固定标识：视图清单、桥 key、样式节点属性、接口前缀与超时。
 *
 * 页面是按需块（`dist/client.DesignSystemPage.js`），不能 import 入口模块或
 * `@dsh-harness/ui/theme`：主题选择器与状态只能从 `globalThis[Symbol.for('dsh-harness.theme.bridge')]`
 * 取（key 的字面量在 `DesignSystemPage.tsx` 里保留一份，方便测试逐字核对）。
 */

export type ViewId = 'theme' | 'components' | 'library'

export interface ViewDefinition {
  readonly id: ViewId
  readonly label: string
  readonly hint: string
}

/** 顶层视图（顺序 = 标签栏顺序；主题是默认视图）。原「规范与检查」并入「组件与规范」。 */
const VIEW_LIST: readonly [ViewDefinition, ...ViewDefinition[]] = Object.freeze([
  { id: 'theme', label: '主题', hint: '当前生效设计、局部试色与设计 token' },
  { id: 'components', label: '组件与规范', hint: '51 项组件契约、实时交互示例、基础规范与页面检查' },
  { id: 'library', label: '设计库', hint: '上游设计资料：画廊、详情弹窗、沙箱预览与个人条目' },
])

export const VIEWS: readonly ViewDefinition[] = VIEW_LIST

export const DEFAULT_VIEW: ViewId = 'theme'

export function viewById(id: string): ViewDefinition {
  return VIEW_LIST.find((view) => view.id === id) ?? VIEW_LIST[0]
}

/** 设计页外壳样式节点属性（入口基础样式是 `data-dsh-design-base`，不同名）。 */
export const PAGE_STYLE_ATTR = 'data-dsh-design-system-page'

/** 页面根标记属性（K13 页面基线 `.dsg-root[data-dsh-design-system]` 按它找根）。 */
export const PAGE_ROOT_ATTR = 'data-dsh-design-system'

/** 页面根标记值（`data-harness-page`）。 */
export const PAGE_MARKER = 'shell:design-system'

/** 资料库宿主路由前缀（`auth: 'required'`）。 */
export const LIBRARY_PREFIX = '/api/harness/design-library'

/** 资料库列表每页条数（宿主默认 24，上限 200）。 */
export const LIBRARY_PAGE_SIZE = 24

/** 单次资料库请求超时（毫秒）；超时按 `timeout` 错误展示重试，不无限转圈。 */
export const LIBRARY_TIMEOUT_MS = 10000

/** 生成物「可能过期」阈值（毫秒）：超过 7 天显示提示；`--check` 用 digest 判过期。 */
export const USAGE_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** 预览 iframe 唯一允许的 sandbox 能力（绝不 allow-same-origin）。 */
export const PREVIEW_SANDBOX_ALLOW = 'allow-scripts'

/** 预览 iframe 的可访问名称。 */
export const PREVIEW_IFRAME_TITLE = '设计示例预览（沙箱 iframe）'

/** 缩略图与详情弹窗共用的固定设计视口（按它渲染再 transform: scale 到容器；480×360 让常见
 *  360 宽卡片完整可见，等比缩放到左栏 / 卡片宽度时 scale 可以 > 1）。 */
export const PREVIEW_DESIGN_WIDTH = 480
export const PREVIEW_DESIGN_HEIGHT = 360

/** 同时进行的 `/preview` 请求上限（懒加载队列的并发闸）。 */
export const PREVIEW_CONCURRENCY = 4

/** 「组件与规范」内的二级目录项（常驻挂载、hidden 切换以保留内部状态）。 */
export type ComponentSectionId = 'browse' | 'rules' | 'usage'

export interface ComponentSectionDefinition {
  readonly id: ComponentSectionId
  readonly label: string
  readonly hint: string
}

export const COMPONENT_SECTIONS: readonly [ComponentSectionDefinition, ...ComponentSectionDefinition[]] =
  Object.freeze([
    { id: 'browse', label: '组件浏览', hint: '目录 + 当前组件的真实示例与契约' },
    { id: 'rules', label: '基础规范', hint: '角色 / 刻度 / 规则 / 模式 / 维护流程' },
    { id: 'usage', label: '页面检查', hint: '各页面使用情况与生成物检查' },
  ])

export const DEFAULT_COMPONENT_SECTION: ComponentSectionId = 'browse'

/** 组件契约目录每页条数（分页保持左栏紧凑，首屏直接露出右侧真实预览）。 */
export const CONTRACT_PAGE_SIZE = 10

/** 契约详情里折叠状态下先展示的业务引用条数，其余由「查看全部」弹窗按需渲染。 */
export const CONTRACT_REF_PREVIEW = 5

/** 51 项契约的中文名（目录优先中文；英文名与导出名保留用于查找）。 */
export const CONTRACT_ZH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  button: '按钮',
  'icon-button': '图标按钮',
  'toggle-group': '切换按钮组',
  link: '链接',
  'text-field': '输入框',
  textarea: '多行文本框',
  select: '下拉选择',
  checkbox: '复选框',
  radio: '单选框',
  switch: '开关',
  slider: '滑块',
  'segmented-control': '分段选择器',
  'form-field': '表单项',
  badge: '徽标',
  chip: '标签片',
  card: '卡片',
  list: '列表',
  'sortable-list': '可排序列表',
  divider: '分割线',
  tooltip: '文字提示',
  toast: '轻提示',
  progress: '进度条',
  skeleton: '骨架屏',
  popover: '气泡卡片',
  'dropdown-menu': '下拉菜单',
  dialog: '对话框',
  tabs: '标签页',
  collapsible: '折叠面板',
  text: '排版文本',
  combobox: '组合搜索框',
  'file-upload': '文件上传',
  'date-picker': '日期选择器',
  avatar: '头像',
  table: '表格',
  kbd: '键帽',
  alert: '状态提示',
  spinner: '加载指示',
  'empty-state': '空状态',
  'context-menu': '右键菜单',
  drawer: '抽屉',
  'hover-card': '悬停卡片',
  breadcrumb: '面包屑',
  pagination: '分页器',
  'command-palette': '命令面板',
  stack: '纵向堆叠',
  row: '横向排列',
  grid: '自适应网格',
  split: '双栏分栏',
  surface: '底面容器',
  'scroll-area': '滚动区域',
  spacer: '弹性留白',
})

export function contractZhName(name: string): string {
  return CONTRACT_ZH_NAMES[name] ?? name
}

/** 契约 tier → 中文分类标签。 */
export const CONTRACT_TIER_LABELS: Readonly<Record<string, string>> = Object.freeze({
  core: '核心组件',
  optional: '扩展组件',
  layout: '布局组件',
})

export const CONTRACT_TIER_SHORT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  core: '核心',
  optional: '扩展',
  layout: '布局',
})

export type ContractTierFilter = 'all' | 'core' | 'optional' | 'layout'

export const CONTRACT_TIER_OPTIONS: readonly { readonly value: ContractTierFilter; readonly label: string }[] =
  Object.freeze([
    { value: 'all', label: '全部分类' },
    { value: 'core', label: '核心组件' },
    { value: 'optional', label: '扩展组件' },
    { value: 'layout', label: '布局组件' },
  ])

/** 8 项待实现契约的建议替代（点击可跳到已就绪契约试用）。 */
export const PLANNED_ALTERNATIVE_TARGETS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  slider: ['segmented-control', 'text-field'],
  'sortable-list': ['list'],
  combobox: ['select', 'text-field'],
  'file-upload': ['button'],
  'date-picker': ['text-field'],
  'context-menu': ['dropdown-menu'],
  'hover-card': ['popover', 'tooltip'],
  'command-palette': ['dropdown-menu', 'segmented-control'],
})
