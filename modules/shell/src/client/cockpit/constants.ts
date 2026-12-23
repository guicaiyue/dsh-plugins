/**
 * 驾驶舱（cockpit）的对外标识与协议常量。
 *
 * 搬自旧包 `packages/dsh-cockpit/client.js` 的顶部常量。下面两项是对外契约
 * （`tools/contract-guard/identifiers.json` 冻结），改名会让用户的已选标签 / 侧栏收纳失效：
 *   - `sidebar.panel.cockpit = 'cockpit'`：左侧栏入口 id（也是 `main` 面板 key）；
 *   - `storage.cockpit.active = 'dsh-cockpit:active'`：当前标签页的浏览器持久化键。
 *
 * 页面 key **不在这里**写死：它来自模块清单（`modules/<id>/module.json` 的 `pages`），
 * 浏览器端从根行的匿名注册表路由读（见 `registry.ts`）。
 */

/** 侧栏入口 id 与 `main` 面板 key（与旧包一致）。 */
export const PANEL_ID = 'cockpit'

/** 驾驶舱页面的 keyed 子插槽名（各模块的页面登记到这里）。 */
export const PAGE_SLOT = 'cockpit.page'

/** 当前标签页的浏览器持久化键（`storage.cockpit.active`，冻结）。 */
export const ACTIVE_KEY = 'dsh-cockpit:active'

/** 侧栏入口排序位（与旧包一致：排在左侧面板之后、其它插件面板之前）。 */
export const PANEL_ORDER = 10

/** 驾驶舱自己的 locale 命名空间（与旧包的 `dsh-cockpit` 分开，避免两处同时装着时撞名）。 */
export const LOCALE_NAMESPACE = 'dsh-harness:cockpit'

/**
 * 页面标签的 locale 命名空间（SH4）：页面标题文案（`page.<页面 key>.title`）由驾驶舱按
 * 内核共享文案表 `KERNEL_MESSAGES` 注册；入口登记页面时的 `label` thunk 也从这里取当前语言
 * （`dsh-harness` 入口里抄了同一个字符串，`packages/dsh-harness/test/entry.test.mjs` 校验一致）。
 */
export const PAGE_TITLES_NAMESPACE = 'dsh-harness:pages'

/**
 * 根行注册的匿名只读注册表路由。
 * 单一真源是 `packages/dsh-harness/src/generated/modules.ts` 的 `REGISTRY_PATH`；
 * 模块不许 import 装配包（type:app 不是共享件），所以这里抄一份，并由
 * `modules/shell/test/shell.cockpit.test.mjs` 校验两处一致。
 */
export const REGISTRY_PATH = '/api/harness/registry'
