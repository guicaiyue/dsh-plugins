/**
 * 设计系统页（DSG5）的固定标识：视图清单、桥 key、样式节点属性、接口前缀与超时。
 *
 * 页面是按需块（`dist/client.DesignSystemPage.js`），不能 import 入口模块或
 * `@dsh-harness/ui/theme`：主题选择器与状态只能从 `globalThis[Symbol.for('dsh-harness.theme.bridge')]`
 * 取（key 的字面量在 `DesignSystemPage.tsx` 里保留一份，方便测试逐字核对）。
 */

export type ViewId = 'theme' | 'components' | 'library' | 'spec'

export interface ViewDefinition {
  readonly id: ViewId
  readonly label: string
  readonly hint: string
}

/** 四个视图（顺序 = 标签栏顺序；主题是默认视图）。非空元组，回退到 `[0]` 不需要断言。 */
const VIEW_LIST: readonly [ViewDefinition, ...ViewDefinition[]] = Object.freeze([
  { id: 'theme', label: '主题', hint: '当前生效设计、局部试色与设计 token' },
  { id: 'components', label: '组件', hint: '51 项契约与真实组件交互示例' },
  { id: 'library', label: '设计库', hint: '上游设计资料：画廊、详情弹窗、沙箱预览与个人条目' },
  { id: 'spec', label: '规范与检查', hint: '角色 / 刻度 / 规则 / 流程，页面使用情况与生成物检查' },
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
