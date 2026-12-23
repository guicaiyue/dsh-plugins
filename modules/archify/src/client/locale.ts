/**
 * 页面文案。中英双语，键集合必须完全一致（`tests/contract/locale.test.ts` 守着）。
 *
 * 不放在 `locale/*.json` 里：那两个文件是**包级元数据**（宿主用来显示插件名与描述），
 * 页面内的即时文案走 `ctx.locale.register(ns, DICT)`。
 *
 * 两张表分在 `messages-zh.ts` / `messages-en.ts`（单文件别太长），这里只做汇合与导出；
 * `LOCALE_NS`、`DICT`、`MessageKey` 的名字与形状照旧包，冻结不改。
 */

import { zhMessages } from './messages-zh.ts'
import { enMessages } from './messages-en.ts'

export const LOCALE_NS = 'dsh-archify-projects'

/** 注册给 `ctx.locale.register` 的字典。 */
export const DICT: Record<'zh' | 'en', Record<string, string>> = { zh: zhMessages, en: enMessages }

/** 文案键（供类型与测试使用）。 */
export type MessageKey = keyof typeof zhMessages
