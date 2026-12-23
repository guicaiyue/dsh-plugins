/**
 * `@dsh-harness/ui` —— 合包后的设计系统共享件（`type:shared`）。
 *
 * 搬自旧包 `packages/dsh-design-system` 的**非 DSH 依赖部分**：设计规范与三套设计的数据、
 * `.ds-*` 组件样式（kit）、作用域 token 与陈列页 HTML 的生成脚本，以及当前设计 id 的读写。
 * 旧包在 SH5 删除前保持原样（它自己的 client 走 `ctx.theme.overrideTokens`，那部分依赖宿主
 * 主题服务，不属于本包；合包后的浏览器入口目前只登记页面，见 modules/shell 的 README）。
 *
 * 生成物 `src/generated/design-data.ts` 由 `scripts/build.mjs` 从 `design/` 与 `spec/` 产出，
 * 新鲜度由 `pnpm -s nx run ui:styles:check` 守（`--check`）。
 */
export type {
  ColorRole,
  ComponentMeta,
  DesignCatalog,
  DesignMeta,
  DesignSwatch,
  HostTokenMap,
  HostTokenPair,
  ScaleMeta,
} from './types.ts'

export { DESIGN_ACTIVE, DESIGN_CSS, DESIGN_META, GALLERY_HTML, HOST_TOKENS, PAGE_CSS } from './generated/design-data.ts'

export {
  DESIGN_STORAGE_KEY,
  applyDesignAttribute,
  designIds,
  getDesignId,
  initDesign,
  isKnownDesign,
  readStoredDesign,
  resetDesignState,
  setDesignId,
  subscribeDesign,
} from './store.ts'
