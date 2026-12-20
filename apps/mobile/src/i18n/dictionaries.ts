import type { Locale } from '../storage/preferences';
import { en } from './locales/en';
import { zhCN, type TranslationKey } from './locales/zh-CN';

export type { TranslationKey };
export { en, zhCN };

export const dictionaries: Record<Locale, Record<TranslationKey, string>> = {
  'zh-CN': zhCN,
  en,
};

export const DEFAULT_LOCALE: Locale = 'zh-CN';

export type TranslationParams = Record<string, string | number>;

/** 非 React 辅助函数在未显式传入 t 时使用的中文默认翻译。 */

/**
 * 纯函数翻译：按 key 取值并做 `{name}` 插值。
 * 当前语言缺失该 key 时回退 zh-CN，再回退 key 本身。
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const table = dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE];
  const template = table[key] ?? dictionaries[DEFAULT_LOCALE][key] ?? key;
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      return match;
    }
    return String(params[name]);
  });
}

export const defaultTranslate = (
  key: TranslationKey,
  params?: TranslationParams,
): string => translate(DEFAULT_LOCALE, key, params);
