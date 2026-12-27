/**
 * 全局主题（DSG1）的对外标识与内部约定。
 *
 * - 宿主覆盖层 source 固定 `dsh-harness`（方案 §1 第 4 条）；同 source 后写覆盖先写，
 *   旧 disposer 变 no-op。
 * - 设置项沿用旧包的槽位 / id / order（`settings.general.item`、`dsh-design-theme`、9），
 *   让用户在设置 → 通用里仍能找到「外观主题」。
 * - 基础样式节点用 `data-dsh-design-base`，**不用**设计系统页根元素那个标记属性：入口产物
 *   不能出现页面标记字符串（`tools/harness-manifest/test/bundle.test.mjs` 会逐字检查）。
 */

/** 宿主 token 覆盖层的 source（固定）。 */
export const THEME_SOURCE = 'dsh-harness'

/** 设置 → 通用的列表插槽（由 `dsh-client-ui-settings-general` 声明）。 */
export const THEME_SETTINGS_SLOT = 'settings.general.item'

/** 设置项 id（与旧包一致，用户层补丁/文档可能引用）。 */
export const THEME_SETTINGS_ID = 'dsh-design-theme'

/** 设置项排序位（与旧包一致）。 */
export const THEME_SETTINGS_ORDER = 9

/** 外观主题的 locale 命名空间（与旧包同名，避免两处同时装着时撞名）。 */
export const THEME_LOCALE_NS = 'dsh-harness:theme'

/** 根入口常驻基础样式节点的属性（`<style data-dsh-design-base>`）。 */
export const THEME_BASE_STYLE_ATTR = 'data-dsh-design-base'

/**
 * 入口与设计系统页按需块之间的运行时桥（`globalThis[Symbol.for(...)]`）。
 *
 * 入口与页面块**不能共享模块**（冻结的 `packages/dsh-harness/test/entry.test.mjs` 要求
 * 入口只 require react；共享模块会让入口多一条同步 require）。所以入口把选择器组件与
 * 状态订阅放到这个桥；页面块用同一个 key 取，得到的是同一个组件函数与同一份状态实例。
 */
export const THEME_BRIDGE_KEY = Symbol.for('dsh-harness.theme.bridge')

/** 设置项 / 设计页共享的选择器变体。 */
export type ThemeSelectorVariant = 'settings' | 'page'
