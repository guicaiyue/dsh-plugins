/**
 * 左侧面板浏览器半边（旧包 `@xirizhi/dsh-leftpanel` 的 `client/client.js`，1660 行单文件）。
 *
 * 拆成按职责分开的文件（都在本目录，单个文件 ≤ 400 行）：
 *   - `constants`  对外契约（路由、两个存储键、DOM 属性、几何）；
 *   - `messages`   中英文案（kernel 的 MessageCatalog + createTranslator 兜底）；
 *   - `types`      跨文件共享的结构；
 *   - `state`      纯逻辑（投影 / 归一化）与共享状态模型；
 *   - `mirror`     首屏镜像（`localStorage` 两个键）；
 *   - `dom`        侧栏行列表的读取与隐藏标记；
 *   - `collection` 集合模式的挂载/拆卸/重画，配 `collection-row` / `collection-card` /
 *                  `overflow`（外壳「更多」菜单）三件；
 *   - `settings`   设置页 section 组件；
 *   - `host-bridge` 与宿主半边的往返；
 *   - `services`   挂载时的环境解析（服务、localStorage、locale、React）；
 *   - `mount`      装配：把上面这些接起来，返回可清理的句柄。
 *
 * 可重入（M0 V1）：顶层没有副作用；`mountLeftpanel()` 每次调用自己建状态、自己注入
 * 样式、自己订阅，`dispose()` 把它们全部摘掉（外壳根行关掉再打开能重建）。
 *
 * 谁调用它：`packages/dsh-harness` 唯一的浏览器入口（`src/client/entry.tsx`，SH4 收口）。
 * 那个入口只允许「注册」，所以这里不读 `window.__ModuleLoader__`、不自己注册模块身份。
 */
export {
  LEFTPANEL_CLIENT_ID,
  LEFTPANEL_CLIENT_INJECT,
  mountLeftpanel,
  type LeftpanelMount,
  type LeftpanelMountOptions,
} from './mount.ts'

export { LEFTPANEL_MESSAGES, createFallbackTranslator, dictionaries } from './messages.ts'
export { LEFTPANEL_CSS } from './styles.ts'
export { createSettingsSection, type ReactLike } from './settings.ts'
export { createHostBridge } from './host-bridge.ts'
export { applyRowMarks, findMoreLauncher, findRowList, readRowModel, rowEntries } from './dom.ts'
export { createModel, normalizeCollection as normalizeCollectionState, normalizeIds, projectPanels } from './state.ts'
export {
  COLLECTION_MIRROR_KEY,
  HIDE_ATTR,
  MIRROR_KEY,
  SECTION_ID,
  SLOT,
  STATE_PATH,
} from './constants.ts'
export type {
  CollectionSetting,
  ErrorKind,
  LeftpanelActions,
  LeftpanelClientCtx,
  LeftpanelController,
  LeftpanelSnapshot,
  LeftpanelView,
  PanelEntry,
  Translate,
} from './types.ts'
