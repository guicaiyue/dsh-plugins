/**
 * 分发模块的对外常量（宿主、浏览器与测试共用）。
 *
 * 冻结面（`tools/contract-guard/identifiers.json`）：
 * - 状态路由 `/api/plugin-updater/state`（`route.plugin-updater.state`）；
 * - 工具名 `plugin_updater`（`tool.plugin_updater`）；
 * - 页面 key `plugin-updater`（`cockpit.page.plugin-updater`，登记在 module.json）。
 * 值一个字符都不能改；搬家只改了实现所在文件。各条在 `modules/distribution/**` 的迁移后行号见
 * `docs/plan/worklog/ds1/BLOCKED.md`（契约清单的 `source.file:line` 仍指旧包，删旧包那轮由 DS2 改）。
 */

/** 模块版本（与旧包 `version.js` 对齐；Host 的 user-agent 沿用旧前缀）。 */
export const VERSION = '0.1.2'

/** 状态路由（冻结）：GET/POST，读更新状态；`?refresh=1` / `{refresh:true}` 强制刷新。 */
export const STATE_PATH = '/api/plugin-updater/state'

/** 更新路由（本轮新增）：POST，触发安装；body `{ name?, all?, refresh? }`。 */
export const UPDATE_PATH = '/api/plugin-updater/update'

/** Host 工具名（冻结）。 */
export const TOOL_NAME = 'plugin_updater'

/** 状态结构版本（`state.schemaVersion`）。 */
export const STATE_VERSION = 1

/** 默认 GitHub 仓库（旧包 config.js 的 DEFAULT_REPO）。 */
export const DEFAULT_REPO = 'guicaiyue/dsh-plugins'

/** 状态里安装来源的判定结果。 */
export type SourceKind = 'built-in' | 'local' | 'release' | 'git' | 'npm' | 'url' | 'unknown'
