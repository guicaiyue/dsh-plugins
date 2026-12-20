jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store[key] ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async (key: string) => {
        delete store[key];
      }),
    },
  };
});

import { applyApiLocale } from '../src/i18n/apiLocale';
import {
  readPreferences,
  setLocalePreference,
} from '../src/storage/preferences';
import {
  DEFAULT_LOCALE,
  dictionaries,
  en,
  translate,
  zhCN,
  type TranslationKey,
} from '../src/i18n';
import { SETTINGS_LANGUAGE_OPTIONS } from '../src/screens/settings/settingsModel';

describe('i18n dictionaries', () => {
  test('zh-CN and en expose identical key sets', () => {
    const zhKeys = Object.keys(zhCN).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(zhKeys);
    expect(dictionaries['zh-CN']).toBe(zhCN);
    expect(dictionaries.en).toBe(en);
    expect(DEFAULT_LOCALE).toBe('zh-CN');
    expect(zhKeys.length).toBeGreaterThan(100);
  });

  test('translate switches language and interpolates params', () => {
    expect(translate('zh-CN', 'settings.title')).toBe('设置');
    expect(translate('en', 'settings.title')).toBe('Settings');
    expect(
      translate('zh-CN', 'settings.localData.line3', { uploadResumes: 2 }),
    ).toBe('上传续传记录 2 条');
    expect(
      translate('en', 'settings.localData.line3', { uploadResumes: 2 }),
    ).toBe('Upload resume records 2');
    expect(
      translate('en', 'onboarding.step', { step: 1, total: 3 }),
    ).toBe('Step 1 of 3');
  });

  test('translate keeps placeholders without params and falls back to key', () => {
    expect(translate('zh-CN', 'settings.localData.line3')).toContain(
      '{uploadResumes}',
    );
    expect(translate('zh-CN', 'missing.key' as TranslationKey)).toBe(
      'missing.key',
    );
  });

  test('settings language options cover zh-CN and en', () => {
    expect(SETTINGS_LANGUAGE_OPTIONS.map(option => option.locale)).toEqual([
      'zh-CN',
      'en',
    ]);
    for (const option of SETTINGS_LANGUAGE_OPTIONS) {
      expect(translate('zh-CN', option.labelKey)).not.toBe(option.labelKey);
      expect(translate('en', option.labelKey)).not.toBe(option.labelKey);
    }
  });

  test('setLocalePreference persists language and translate follows it', async () => {
    await setLocalePreference('en');
    const enPrefs = await readPreferences();
    expect(enPrefs.locale).toBe('en');
    expect(translate(enPrefs.locale, 'settings.title')).toBe('Settings');

    await setLocalePreference('zh-CN');
    const zhPrefs = await readPreferences();
    expect(zhPrefs.locale).toBe('zh-CN');
    expect(translate(zhPrefs.locale, 'settings.title')).toBe('设置');
    expect(zhPrefs.themeMode).toBe('system');
  });
});

describe('applyApiLocale runtime guard', () => {
  test('calls setApiLocale when present', () => {
    const setApiLocale = jest.fn();
    expect(applyApiLocale('en', { setApiLocale })).toBe(true);
    expect(setApiLocale).toHaveBeenCalledWith('en');
  });

  test('returns false without throwing when method is missing', () => {
    expect(applyApiLocale('en', {})).toBe(false);
    expect(applyApiLocale('en', null)).toBe(false);
    expect(applyApiLocale('en', { setApiLocale: 'nope' })).toBe(false);
  });

  test('returns false when the client method throws', () => {
    expect(
      applyApiLocale('zh-CN', {
        setApiLocale: () => {
          throw new Error('boom');
        },
      }),
    ).toBe(false);
  });
});
