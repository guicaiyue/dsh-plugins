export { I18nProvider, useI18n } from './I18nContext';
export type { I18nContextValue, TranslateFn } from './I18nContext';
export {
  DEFAULT_LOCALE,
  defaultTranslate,
  dictionaries,
  en,
  translate,
  zhCN,
} from './dictionaries';
export type { TranslationKey, TranslationParams } from './dictionaries';
export { applyApiLocale } from './apiLocale';
export type { SetApiLocaleFn } from './apiLocale';
