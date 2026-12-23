/**
 * 浏览器端入口：`@dsh-harness/dsh-api/browser`。
 *
 * 只再导出类型，不含运行时代码。浏览器侧 DSH 模块由宿主壳的
 * `window.__ModuleLoader__` 提供（见各包 `dsh.client.inject`），所以这些包
 * 只在 `devDependencies` 里钉版本、用来取类型。
 *
 * 注意：`SlotMap` / `SlotFactoryMap` / `LocaleNamespaceMap` 这些表是**声明合并**
 * 的目标，扩展时仍然 `declare module '@deepseek-ai/dsh-client-ui-slots'`
 * （或对应的 `@deepseek-ai/dsh-client-locale`）——声明合并只在声明它的那个模块
 * 里生效，在本文件的再导出上做合并不会合并回原表。
 */

/** Cordis 上下文（浏览器侧的插件面）。 */
export type { Context } from '@deepseek-ai/cordis'

/** 插槽契约（`@deepseek-ai/dsh-client-ui-slots`）：`ctx.slots` 的类型面。 */
export type {
  LocaleNamespaceMap,
  PropsRuntime,
  SlotComponent,
  SlotCore,
  SlotEntryDef,
  SlotFactoryMap,
  SlotKind,
  SlotLabel,
  SlotMap,
  SlotScope,
  SlotSpec,
  Translate,
} from '@deepseek-ai/dsh-client-ui-slots'

/** 文案目录（`@deepseek-ai/dsh-client-locale`）。 */
export type { BuiltInLocaleId, LocaleId, LocaleSettings } from '@deepseek-ai/dsh-client-locale'

/** 主题偏好（`@deepseek-ai/dsh-client-ui-theme`）。 */
export type { ThemePreference, ThemeSettings } from '@deepseek-ai/dsh-client-ui-theme'

/** 插槽 store（`@deepseek-ai/dsh-client-store`）：`StoreDecl` 与它的读写面。 */
export type {
  BoundActions,
  HandleOf,
  PropsStore,
  SnapshotSelectorHook,
  StoreDecl,
  StoreHandle,
  StoreInstance,
} from '@deepseek-ai/dsh-client-store'
