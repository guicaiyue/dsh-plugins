/**
 * 驾驶舱自己的文案（中英）。
 *
 * 文案表用共享内核 `@dsh-harness/kernel/browser` 的 `MessageCatalog` 形状（与
 * `KERNEL_MESSAGES` 同构），这样同一份表可以：
 *   1. 注册到 DSH 的 locale 服务（`ctx.locale.register(ns, { zh, en })`），由宿主按当前语言取；
 *   2. 在没有 locale 服务时（单测 / 降级）用内核的 `createTranslator` 做兜底。
 *
 * 文案值搬自旧包 `packages/dsh-cockpit/client.js`，一个字符都没改。
 */
import type { MessageCatalog } from '@dsh-harness/kernel/browser'

export const COCKPIT_MESSAGES: MessageCatalog = Object.freeze({
  nav: { zh: '驾驶舱', en: 'Cockpit' },
  title: { zh: '驾驶舱', en: 'Cockpit' },
  eyebrow: { zh: '工作台', en: 'Workspace' },
  subtitle: {
    zh: '各插件的页面集中在这里；点标签切换，页面保持独立。',
    en: 'Plugin pages collected in one place; switch tabs without leaving the cockpit.',
  },
  tabsLabel: { zh: '驾驶舱页面', en: 'Cockpit pages' },
  emptyTitle: { zh: '还没有可显示的页面', en: 'No pages to show yet' },
  emptyHint: {
    zh: '安装带页面的插件后会自动出现在这里，例如 Horon 记忆、架构建模、凭证库、插件更新。',
    en: 'Pages appear here automatically when a plugin registers one, such as Horon memory, Archify projects, the credential vault, or plugin updates.',
  },
  pageCount: { zh: '{count} 个页面', en: '{count} pages' },
  loading: { zh: '正在读取页面清单…', en: 'Reading the page manifest…' },
  loadFailed: { zh: '读不到页面清单', en: 'Could not read the page manifest' },
  loadFailedHint: {
    zh: '根行的匿名注册表路由没有响应；页面清单来自模块清单，读不到时不显示任何页面。',
    en: 'The root row anonymous registry route did not answer; the page list comes from the module manifest, so nothing is shown until it can be read.',
  },
  pageMissing: { zh: '页面 {key} 尚未挂载', en: 'Page {key} is not mounted yet' },
})

/** 驾驶舱文案的扁平字典（DSH `ctx.locale.register(ns, { zh, en })` 的形状）。 */
export interface FlatDictionaries {
  readonly zh: Record<string, string>
  readonly en: Record<string, string>
}

/** 文案表 → DSH locale 服务要的扁平字典。 */
export function flatDictionaries(catalog: MessageCatalog): FlatDictionaries {
  const zh: Record<string, string> = {}
  const en: Record<string, string> = {}
  for (const [key, entry] of Object.entries(catalog)) {
    zh[key] = entry.zh
    en[key] = entry.en
  }
  return { zh, en }
}
