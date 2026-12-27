/**
 * 设计资料库（DSG3）的对外常量与准入上限。
 *
 * 对外标识（新，待 lead 登记进 `tools/contract-guard/identifiers.json`）：
 *   - 路由前缀 `ROUTE_PREFIX`（整棵子树 `auth: 'required'`）
 *   - agent 工具名 `TOOL_NAME`（`design_library`）
 *   - 用户数据目录 `$DSH_HOME/design-library/`（`LIBRARY_DIR_NAME`）
 *   - 用户记录文件 `$DSH_HOME/design-library/records/<id>.json`（`RECORDS_DIR_NAME`）
 *   - 上游旧数据导入源 `$DSH_HOME/storages/ui-design-pro/`（只读、显式导入）
 *
 * 源码树里的包内只读库在 `modules/shell/design-library/`（`LIBRARY_ASSETS_DIRNAME`，模块资产清单的条目），
 * 随构建拷到 `packages/dsh-harness/lib/modules/shell/assets/design-library/`。
 */

/** 资料库路由前缀（`createGuardedRoutes` 的 prefix 路由；没有匿名子路径）。 */
export const ROUTE_PREFIX = '/api/harness/design-library'

/** agent 工具名（上游叫 `ui_design_pro`；本仓改用独立名字，避免与上游插件重名）。 */
export const TOOL_NAME = 'design_library'

/** 资产目录名（源码树 `modules/shell/design-library`；构建产物 `lib/modules/shell/assets/design-library`）。 */
export const LIBRARY_ASSETS_DIRNAME = 'design-library'

/** 用户数据目录名（`$DSH_HOME/design-library/`）。 */
export const LIBRARY_DIR_NAME = 'design-library'

/** 用户记录子目录名（`$DSH_HOME/design-library/records/`）。 */
export const RECORDS_DIR_NAME = 'records'

/** 上游旧插件数据目录（相对 `$DSH_HOME`）：`$DSH_HOME/storages/ui-design-pro/`。 */
export const LEGACY_STORE_SEGMENTS = ['storages', 'ui-design-pro'] as const

/** 用户记录文件格式版本（每份记录自带；不是这个版本的记录会被跳过并 warn）。 */
export const RECORD_VERSION = 1

/** 上游内置索引的格式版本（`data/index.json` 的 `version`）。 */
export const LIBRARY_INDEX_VERSION = 2

/** 上游固定来源（许可与 UPSTREAM-MAP.md 用）。 */
export const UPSTREAM_REPOSITORY = 'https://github.com/xuekele0717/dsh-ui-design-pro'
export const UPSTREAM_COMMIT = '3f86dcbacb64a381cac963ea01d7cd69b4ada8ad'

/** 包内资产里的文件名。 */
export const ASSET_INDEX_FILE = 'data/index.json'
export const ASSET_SYNONYMS_FILE = 'data/synonyms.json'
export const ASSET_DESIGNS_DIR = 'data/designs'
export const ASSET_GUIDE_FILE = 'design-guide.zh.md'
export const ASSET_LICENSE_FILE = 'LICENSE'
export const ASSET_PROVENANCE_FILE = 'PROVENANCE.json'

/** 请求体上限：2 MB（上游同值；单条 demoHtml 上限 400 KB）。 */
export const MAX_BODY_BYTES = 2 * 1024 * 1024

/** 列表分页：默认 24（上游页面 PAGE_SIZE），上限 200（上游 max）。绝不提供「一次全吐」。 */
export const DEFAULT_LIST_LIMIT = 24
export const MAX_LIST_LIMIT = 200

/** 检索 query / tag 过滤的长度上限。 */
export const MAX_QUERY_LENGTH = 200
export const MAX_TAG_FILTER_LENGTH = 40

/** 批量删除上限（上游同值 200）。 */
export const MAX_DELETE_BATCH = 200

/** 显式导入最多处理多少条（974 条内置 + 用户条目，留余量）。 */
export const MAX_IMPORT_ENTRIES = 2000

/** 字段准入上限（与上游 store.js 的归一化上限对齐，略放宽 usage/caution 等避免截断）。 */
export const FIELD_LIMITS = Object.freeze({
  idLength: 80,
  name: 60,
  tags: 8,
  tagLength: 20,
  aliases: 8,
  aliasLength: 40,
  summary: 300,
  usage: 240,
  caution: 240,
  hint: 120,
  inspiration: 300,
  related: 8,
  relatedLength: 60,
  promptBytes: 32 * 1024,
  demoHtmlBytes: 400 * 1024,
})

/**
 * 资料库 id 的合法形状：`[A-Za-z0-9][A-Za-z0-9._-]{0,79}`，且不允许 `.` / `..`。
 * 974 个内置 id 全部满足（最长 26）。
 */
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * 已审 demo 在沙箱 iframe 里跑的推荐 CSP（由波次 2 的 UI 注入）。
 * 宿主这里只把建议值随预览返回；真正强制执行在 UI 的 iframe/CSP。
 * 不允许外联、表单提交、嵌入与顶层导航；只放行内联脚本/样式与 data/blob 媒体。
 */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "navigate-to 'none'",
].join('; ')

/** 已审 demo 的 iframe sandbox 属性（只给脚本；不给 same-origin / forms / popups / top-navigation）。 */
export const PREVIEW_SANDBOX = 'allow-scripts'
