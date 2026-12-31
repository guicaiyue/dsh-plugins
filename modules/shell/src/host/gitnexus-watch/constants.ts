/**
 * GitNexus 文件监听页（cockpit）的宿主侧常量。
 *
 * 对外标识：
 *   - 路由 `/api/harness/gitnexus-watch`（exact，`auth: 'required'`，再经宿主 owner 闸）；
 *   - 状态文件 `$DSH_HOME/gitnexus-watch.json`（只存用户 opt-in 的仓库路径）；
 *   - 仓库白名单只来自 GitNexus 自己的 `$GITNEXUS_HOME/registry.json`（默认 `~/.gitnexus`）。
 */

/** 浏览器半边读写的那条路由（对外契约，见 tools/contract-guard/identifiers.json）。 */
export const ROUTE_PATH = '/api/harness/gitnexus-watch'

/** 路由 effect 标签（卸载/热更时按它撤销）。 */
export const ROUTE_EFFECT_LABEL = 'harness-shell: gitnexus-watch route'

/** 子进程生命周期 effect 标签（宿主行卸载时停掉自己拥有的 watcher）。 */
export const WATCHERS_EFFECT_LABEL = 'harness-shell: gitnexus-watch watchers'

/** 持久化文件名（`$DSH_HOME/gitnexus-watch.json`）。 */
export const STATE_FILE_NAME = 'gitnexus-watch.json'

/** 持久化文档版本号。 */
export const STATE_VERSION = 1

/** 请求体上限（字节）：这里只有 `{ path, enabled }`，上限只为不让人灌爆内存。 */
export const MAX_BODY_BYTES = 64 * 1024

/** 路径字符串上限（字节/字符；与 context-domains 的 cwd 上限一致）。 */
export const MAX_PATH_LENGTH = 4096

/** 单条 `detail` 的最大长度（响应里只放短说明，不放大段输出）。 */
export const MAX_DETAIL_LENGTH = 300

/** 停止自有子进程时 SIGTERM → SIGKILL 的等待时间。 */
export const DEFAULT_STOP_TIMEOUT_MS = 3000

/** 默认执行的 GitNexus 可执行文件（不走 shell，argv 直传）。 */
export const DEFAULT_GITNEXUS_BIN = 'gitnexus'
