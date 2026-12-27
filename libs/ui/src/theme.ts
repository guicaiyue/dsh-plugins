/**
 * `@dsh-harness/ui/theme` —— 轻量主题入口（零运行时依赖）。
 *
 * 给浏览器根入口与设置项 / 设计页的选择器用：设计元数据、宿主 token 映射、常驻基础样式
 * （作用域 token + 限定作用域的 kit + 外观主题选择行样式）与当前设计 id 的读写。
 *
 * 不导出 `GALLERY_HTML` / `PAGE_CSS`：陈列 HTML 只属于设计系统页的按需块（`./gallery`）。
 * 浏览器入口不要 import `@dsh-harness/ui`（根入口），否则陈列数据会进首屏。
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

export {
  DESIGN_ACTIVE,
  DESIGN_CSS,
  DESIGN_META,
  HOST_TOKENS,
  THEME_ROW_CSS,
} from './generated/design-theme.ts'

export {
  DESIGN_STORAGE_KEY,
  adoptDesign,
  applyDesignAttribute,
  designIds,
  getDesignId,
  initDesign,
  isKnownDesign,
  probeStoredDesign,
  readStoredDesign,
  resetDesignState,
  setDesignId,
  subscribeDesign,
} from './store.ts'
export type { StoredDesignProbe } from './store.ts'
