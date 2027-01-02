/**
 * 共享文案层：宿主侧与浏览器侧用同一份中英文案表（DSH 内置 locale id 是
 * `zh` / `en`，见 `@deepseek-ai/dsh-client-locale` 的 `LOCALE_IDS`）。
 *
 * 这一层只做最小的事：文案表 + locale 归一 + 占位符插值 + 合并扩展。覆盖
 * 现有驾驶舱页面的标题（10 个 `cockpit.page` key）与常用操作词；各模块私有
 * 的文案仍可注册自己的表，用 `mergeCatalogs` 合并进来。未知 key 返回 key
 * 本身，不抛错（页面不该因为缺一条文案白屏）。
 */

/** DSH 内置 locale id（`@deepseek-ai/dsh-client-locale` 的 `LOCALE_IDS`）。 */
export type KernelLocale = 'zh' | 'en'

export interface LocalizedText {
  readonly zh: string
  readonly en: string
}

export type MessageCatalog = Readonly<Record<string, LocalizedText>>

const text = (zh: string, en: string): LocalizedText => Object.freeze({ zh, en })

/**
 * 内核共享文案表。`common.*` 是跨页面操作词，`page.*.title` 是现有
 * `cockpit.page` 页面在标签页上显示的名字（中英与各包现有 locale / 页面 label
 * 对齐）。
 */
export const KERNEL_MESSAGES: MessageCatalog = Object.freeze({
  'common.ok': text('确定', 'OK'),
  'common.cancel': text('取消', 'Cancel'),
  'common.save': text('保存', 'Save'),
  'common.close': text('关闭', 'Close'),
  'common.delete': text('删除', 'Delete'),
  'common.edit': text('编辑', 'Edit'),
  'common.refresh': text('刷新', 'Refresh'),
  'common.retry': text('重试', 'Retry'),
  'common.loading': text('加载中…', 'Loading…'),
  'common.search': text('搜索', 'Search'),
  'common.error': text('错误', 'Error'),
  'common.empty': text('暂无内容', 'Nothing here yet'),
  'common.copy': text('复制', 'Copy'),
  'common.yes': text('是', 'Yes'),
  'common.no': text('否', 'No'),
  'common.count': text('共 {count} 项', '{count} items'),
  'page.archify-projects.title': text('架构建模', 'Archify'),
  'page.context-domains.title': text('全局技能与插件', 'Global skills and plugins'),
  'page.context-domains-agents.title': text('Preset', 'Presets'),
  'page.context-domains-presets.title': text('会话技能名单', 'Session skill lists'),
  'page.credentials-vaultwarden.title': text('凭证库', 'Credential vault'),
  'page.design-system.title': text('设计系统', 'Design system'),
  'page.dsh-horon.title': text('Horon 记忆', 'Horon Memory'),
  'page.gitnexus-watch.title': text('GitNexus 索引', 'GitNexus index'),
  'page.notification-center.title': text('通知中心', 'Notification center'),
  'page.horon-graph.title': text('Horon 图谱', 'Horon graph'),
  'page.horon-maintenance.title': text('Horon 维护', 'Horon maintenance'),
  'page.horon-settings.title': text('Horon 配置', 'Horon settings'),
  'page.horon-review.title': text('审核', 'Review'),
  'page.horon-dissection.title': text('解剖', 'Dissection'),
  'page.plugin-updater.title': text('插件更新', 'Plugin updates'),
})

/** 把任意 locale 标识归一成内置两语之一；无法识别时用 `fallback`。 */
export function normalizeLocale(input: string | undefined | null, fallback: KernelLocale = 'zh'): KernelLocale {
  if (typeof input !== 'string') return fallback
  const tag = input.trim().toLowerCase()
  if (tag.startsWith('zh')) return 'zh'
  if (tag.startsWith('en')) return 'en'
  return fallback
}

export interface TranslateOptions {
  /** 覆盖默认 locale（例如按页面当前设置）。 */
  readonly locale?: string | undefined
  /** 占位符值：`{name}` 替换为 `String(params.name)`；缺的占位符原样保留。 */
  readonly params?: Readonly<Record<string, string | number>> | undefined
}

export interface Translator {
  readonly locale: KernelLocale
  /** 取一条文案；未知 key 返回 key 本身。 */
  t(key: string, options?: TranslateOptions): string
  has(key: string): boolean
  keys(): readonly string[]
}

export interface TranslatorOptions {
  readonly catalog?: MessageCatalog | undefined
  /** 初始 locale（`zh-CN` / `en-US` 等也认）；无法识别时用 `fallbackLocale`。 */
  readonly locale?: string | undefined
  readonly fallbackLocale?: KernelLocale | undefined
}

function interpolate(template: string, params?: Readonly<Record<string, string | number>> | undefined): string {
  if (params === undefined) return template
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

function nonEmpty(value: string | undefined): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function createTranslator(options: TranslatorOptions = {}): Translator {
  const catalog: MessageCatalog = options.catalog ?? KERNEL_MESSAGES
  const locale = normalizeLocale(options.locale, options.fallbackLocale ?? 'zh')

  const t = (key: string, translateOptions?: TranslateOptions): string => {
    const entry = catalog[key]
    if (entry === undefined) return key
    const wanted = translateOptions?.locale === undefined ? locale : normalizeLocale(translateOptions.locale, locale)
    const other: KernelLocale = wanted === 'zh' ? 'en' : 'zh'
    const chosen = nonEmpty(entry[wanted]) ?? nonEmpty(entry[other])
    if (chosen === undefined) return key
    return interpolate(chosen, translateOptions?.params)
  }

  return {
    locale,
    t,
    has: (key: string) => catalog[key] !== undefined,
    keys: () => Object.freeze(Object.keys(catalog)),
  }
}

/**
 * 合并多份文案表（后者覆盖前者）并冻结；内核表与模块自己的表用这个合成。
 * 不改原表。
 */
export function mergeCatalogs(...catalogs: readonly MessageCatalog[]): MessageCatalog {
  const merged: Record<string, LocalizedText> = {}
  for (const catalog of catalogs) {
    for (const [key, entry] of Object.entries(catalog)) {
      merged[key] = Object.freeze({ zh: entry.zh, en: entry.en })
    }
  }
  return Object.freeze(merged)
}
