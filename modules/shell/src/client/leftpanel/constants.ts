/**
 * 左侧面板浏览器半边的常量：对外契约（路由、存储键、DOM 属性）集中在这里。
 *
 * 冻结项（tools/contract-guard/identifiers.json）：`STATE_PATH`、`MIRROR_KEY`、
 * `COLLECTION_MIRROR_KEY`。其余 DOM 属性/类名是内部钩子（旧包允许变，这里保持
 * 原值以兼容旧页面测试与旧 CSS 约定）。
 */

/** 文案命名空间（`ctx.locale` 的 namespace；旧包同值）。 */
export const NS = 'leftPanel'

/** 宿主行注册的状态路由（冻结）。 */
export const STATE_PATH = '/api/left-panel/state'

/** 行列表的插槽名：它的条目就是侧栏面板行。 */
export const SLOT = 'sidebar.panellist'

/** 设置页 section 的插槽名与 id（旧包同值）。 */
export const SECTION_SLOT = 'settings.section'
export const SECTION_ID = 'left-panel'
export const SECTION_ORDER = 18

/** 隐藏集的首屏镜像键（冻结）。 */
export const MIRROR_KEY = 'dsh-leftpanel:hidden'

/** 集合设置的首屏镜像键（冻结）。 */
export const COLLECTION_MIRROR_KEY = 'dsh-leftpanel:collection'

/** 被隐藏的侧栏行上的标记。 */
export const HIDE_ATTR = 'data-dsh-leftpanel-hidden'
/** 注入的「集合」行上的标记。 */
export const COLLECTION_ATTR = 'data-dsh-leftpanel-collection'
/** 浮层卡片上的标记。 */
export const CARD_ATTR = 'data-dsh-leftpanel-card'
/** 浮层卡片的元素 id 与它隐藏标题的 id（`aria-controls` / `aria-labelledby` 关联用；同一文档只有一张卡片）。 */
export const CARD_ID = 'dsh-leftpanel-card'
export const CARD_TITLE_ID = 'dsh-leftpanel-card-title'
/** 外壳自己的「更多」启动器被折起时的标记。 */
export const MORE_HIDE_ATTR = 'data-dsh-leftpanel-more-hidden'
/** 行列表被钉在滚动区顶部的标记。 */
export const PIN_ATTR = 'data-dsh-leftpanel-pinned'
/** 读外壳「更多」菜单期间挂在 `<html>` 上让菜单透明的标记。 */
export const HARVEST_ATTR = 'data-dsh-leftpanel-harvest'
/** 注入的 `<style>` 上的插件标记（旧包同值）。 */
export const STYLE_PLUGIN_ATTR = 'data-plugin'
export const STYLE_PLUGIN_VALUE = 'dsh-leftpanel'

/** 卡片几何（对照真实侧栏量出来的，见旧包 docs/proto）。 */
export const CARD_WIDTH = 448
/** 指针离开行与卡片后卡片多留的毫秒数。 */
export const CARD_CLOSE_DELAY = 160
/** 侧栏右缘与卡片左缘的间距。 */
export const CARD_GAP = 8
/** 侧栏窄到这条线以下就是折叠轨（只留字形）。 */
export const RAIL_WIDTH = 120
