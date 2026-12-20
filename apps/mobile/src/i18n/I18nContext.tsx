import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {
  DEFAULT_LOCALE,
  translate,
  type TranslationKey,
  type TranslationParams,
} from './dictionaries';
import { applyApiLocale } from './apiLocale';
import {
  readPreferences,
  setLocalePreference,
  type Locale,
} from '../storage/preferences';

export type TranslateFn = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

export interface I18nContextValue {
  locale: Locale;
  /** 当前语言对应的翻译函数（缺失 key 回退 zh-CN）。 */
  t: TranslateFn;
  /** 切换并持久化界面语言；写入失败时抛出异常且不改变当前语言。 */
  setLocale: (next: Locale) => Promise<void>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    let alive = true;
    void readPreferences().then(prefs => {
      if (!alive) {
        return;
      }
      setLocaleState(prefs.locale);
      // 运行时同步 Accept-Language；client 尚未提供 setApiLocale 时静默跳过。
      applyApiLocale(prefs.locale);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setLocale = useCallback(async (next: Locale) => {
    await setLocalePreference(next);
    setLocaleState(next);
    applyApiLocale(next);
  }, []);

  const t = useCallback<TranslateFn>(
    (key, params) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, t, setLocale }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (!value) {
    throw new Error('useI18n 必须在 I18nProvider 内使用');
  }
  return value;
}
