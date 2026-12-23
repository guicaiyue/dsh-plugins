/**
 * 左侧面板的中英文案（旧包 `client/client.js` 的 zh/en 两表）。
 *
 * 表用 kernel 的 `MessageCatalog` 形状（一条一个 `{zh, en}`），再由
 * `createTranslator`（`@dsh-harness/kernel/browser`）合成一个兜底译者：
 *   - 设置页的 `t` 正常由插槽的 locale 座位给（我们通过 `ctx.locale.register` 把
 *     下面这两份表注册进 DSH 的 `leftPanel` 命名空间）；
 *   - `ctx.locale` 不可用、或某条 key 在 DSH 表里查不到时，用兜底译者，
 *     页面不会因为缺一条文案白屏。
 *
 * 旧表里 `lang` / `collectionTitle` / `collectionEmpty` 三条没人用，搬的时候去掉了
 * （见 docs/plan/worklog/sh3a/RESULT.md；浏览器侧由 SH3b 接手）。
 */
import { KERNEL_MESSAGES, createTranslator, mergeCatalogs, type MessageCatalog } from '@dsh-harness/kernel/browser'
import type { Translate } from './types.ts'

export const LEFTPANEL_MESSAGES: MessageCatalog = Object.freeze({
  nav: { zh: '左栏菜单', en: 'Left menu' },
  title: { zh: '左栏菜单', en: 'Left menu' },
  lede: {
    zh: '列出所有可以出现在左侧菜单里的功能，并逐个隐藏或显示。隐藏只影响左侧入口，功能本身照常可用。',
    en: 'Every item that can appear in the left sidebar, each with its own hide/show switch. Hiding affects the entry only — the feature itself keeps working.',
  },
  reset: { zh: '全部显示', en: 'Show all' },
  panelsTitle: { zh: '面板入口', en: 'Panel entries' },
  panelsHint: {
    zh: '插件注册到左侧菜单的面板入口，可逐项开关。',
    en: 'Panel entries plugins register into the left menu; each one can be toggled.',
  },
  fixedTitle: { zh: '固定控件', en: 'Fixed controls' },
  fixedHint: {
    zh: '侧边栏外壳自己的控件，不属于面板入口，因此只列出、不提供开关。',
    en: 'These belong to the sidebar shell rather than to panel registration, so they are listed without a switch.',
  },
  hiddenTag: { zh: '已隐藏', en: 'Hidden' },
  shownTag: { zh: '显示中', en: 'Shown' },
  empty: { zh: '当前没有任何插件向左侧菜单注册面板入口。', en: 'No plugin currently registers a panel entry into the left menu.' },
  errorLoad: { zh: '读取隐藏状态失败，改动只保存在本标签页。', en: 'Could not read the hidden set; changes stay in this tab only.' },
  errorSave: { zh: '保存失败，改动只保存在本标签页。', en: 'Could not save; changes stay in this tab only.' },
  staleTitle: { zh: '失效记录', en: 'Stale records' },
  staleHint: { zh: '这些 id 曾被隐藏，但现在没有对应的面板。', en: 'These ids were hidden once but no longer match a panel.' },
  staleClear: { zh: '清除记录', en: 'Clear records' },
  count: { zh: '共 {n} 项，已隐藏 {m} 项', en: '{n} items, {m} hidden' },
  fixedNewSession: { zh: '新建会话', en: 'New session' },
  fixedWorkspaces: { zh: '工作区与会话列表', en: 'Workspaces and session list' },
  fixedSettings: { zh: '设置', en: 'Settings' },
  fixedFooter: { zh: '底部附加控件', en: 'Footer actions' },
  fixedBrand: { zh: '品牌标记', en: 'Brand mark' },
  collectionHint: {
    zh: '把面板入口收进一行；悬浮展开双列卡片，点击直达所选页面。默认开启。',
    en: 'Fold the panel entries into one row; hovering opens a two-column card, clicking goes straight to the selected panel. On by default.',
  },
  collectionName: { zh: '集合模式', en: 'Collection mode' },
  collectionSub: {
    zh: '左栏只留一行「集合」，面板入口收进右侧双列卡片',
    en: 'Keep one "Collection" row in the sidebar and move every panel entry into the card beside it',
  },
  collectionOn: { zh: '已开启', en: 'On' },
  collectionOff: { zh: '已关闭', en: 'Off' },
  collectionNav: { zh: '集合', en: 'Collection' },
  collectionKeysMove: { zh: '↑↓ 选择 · ←→ 换列', en: '↑↓ select · ←→ column' },
  collectionKeysOpen: { zh: 'Enter 打开 · Esc 关闭', en: 'Enter open · Esc close' },
  helpTitle: { zh: '说明', en: 'How it works' },
  helpBody: {
    zh: '本插件只改变左侧菜单的可见性：被隐藏的功能仍然注册在布局里，通过命令或其他入口照常可用。设置保存在本机 profile 中，重启后保留。',
    en: 'This plugin only changes left-menu visibility: a hidden feature stays registered in the layout and remains reachable by command or other entry points. The set lives in this machine\'s profile and survives a restart.',
  },
})

/** `ctx.locale.register` 要的两份字典（键集相同，都是非空字符串）。 */
export function dictionaries(): { zh: Record<string, string>; en: Record<string, string> } {
  const zh: Record<string, string> = {}
  const en: Record<string, string> = {}
  for (const [key, entry] of Object.entries(LEFTPANEL_MESSAGES)) {
    zh[key] = entry.zh
    en[key] = entry.en
  }
  return { zh, en }
}

/** 兜底译者（kernel 的 createTranslator）：未知 key 返回 key 本身，不抛。 */
export function createFallbackTranslator(locale: string | undefined): Translate {
  // 兜底时把 kernel 的共享文案（common.* 等）也并进来：模块自己没有的 key 仍能翻。
  const translator = createTranslator({ catalog: mergeCatalogs(KERNEL_MESSAGES, LEFTPANEL_MESSAGES), locale: locale ?? 'zh' })
  return (key: string, params?: Record<string, string | number>) =>
    translator.t(key, params === undefined ? undefined : { params })
}
