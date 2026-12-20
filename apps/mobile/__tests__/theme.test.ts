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

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  PREFERENCES_KEY,
  parsePreferences,
  readPreferences,
  setThemeModePreference,
  updatePreferences,
  writePreferences,
} from '../src/storage/preferences';
import {
  createTheme,
  darkColors,
  darkTheme,
  lightColors,
  lightTheme,
  resolveThemeMode,
} from '../src/theme';

describe('theme', () => {
  test('resolveThemeMode handles system/light/dark preferences', () => {
    expect(resolveThemeMode('system', 'light')).toBe('light');
    expect(resolveThemeMode('system', 'dark')).toBe('dark');
    expect(resolveThemeMode('system', null)).toBe('dark');
    expect(resolveThemeMode('light', 'dark')).toBe('light');
    expect(resolveThemeMode('dark', 'light')).toBe('dark');
  });

  test('createTheme returns matching palette, status bar and navigation theme', () => {
    const dark = createTheme('dark');
    expect(dark.mode).toBe('dark');
    expect(dark.colors).toBe(darkColors);
    expect(dark.statusBarStyle).toBe('light-content');
    expect(dark.navigation.dark).toBe(true);
    expect(dark.navigation.colors.background).toBe(darkColors.bg);
    expect(dark.navigation.colors.primary).toBe(darkColors.accent);
    expect(darkTheme.colors).toBe(darkColors);

    const light = createTheme('light');
    expect(light.mode).toBe('light');
    expect(light.colors).toBe(lightColors);
    expect(light.statusBarStyle).toBe('dark-content');
    expect(light.navigation.dark).toBe(false);
    expect(light.navigation.colors.background).toBe(lightColors.bg);
    expect(lightTheme.colors).toBe(lightColors);
  });

  test('light and dark palettes expose the same keys with distinct backgrounds', () => {
    expect(Object.keys(lightColors).sort()).toEqual(
      Object.keys(darkColors).sort(),
    );
    expect(lightColors.bg).not.toBe(darkColors.bg);
    expect(lightColors.text).not.toBe(darkColors.text);
    expect(lightColors.surface).not.toBe(darkColors.surface);
  });
});

describe('preferences persistence', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem(PREFERENCES_KEY);
    jest.clearAllMocks();
  });

  test('parsePreferences tolerates missing, broken and invalid values', () => {
    expect(parsePreferences(null)).toEqual({
      version: 1,
      themeMode: 'system',
      locale: 'zh-CN',
    });
    expect(parsePreferences('{broken')).toEqual({
      version: 1,
      themeMode: 'system',
      locale: 'zh-CN',
    });
    expect(parsePreferences(JSON.stringify({ themeMode: 'light' }))).toEqual({
      version: 1,
      themeMode: 'light',
      locale: 'zh-CN',
    });
    expect(
      parsePreferences(
        JSON.stringify({ themeMode: 'neon', locale: 'fr-FR', version: 9 }),
      ),
    ).toEqual({ version: 1, themeMode: 'system', locale: 'zh-CN' });
    expect(
      parsePreferences(JSON.stringify({ themeMode: 'dark', locale: 'en' })),
    ).toEqual({ version: 1, themeMode: 'dark', locale: 'en' });
    expect(parsePreferences('[]')).toEqual({
      version: 1,
      themeMode: 'system',
      locale: 'zh-CN',
    });
  });

  test('writePreferences persists and readPreferences reads it back', async () => {
    await writePreferences({ version: 1, themeMode: 'light', locale: 'en' });
    await expect(readPreferences()).resolves.toEqual({
      version: 1,
      themeMode: 'light',
      locale: 'en',
    });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      PREFERENCES_KEY,
      JSON.stringify({ version: 1, themeMode: 'light', locale: 'en' }),
    );
  });

  test('readPreferences falls back to defaults when storage throws', async () => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('boom'));
    await expect(readPreferences()).resolves.toEqual({
      version: 1,
      themeMode: 'system',
      locale: 'zh-CN',
    });
  });

  test('updatePreferences merges patches and serializes concurrent writes', async () => {
    await Promise.all([
      updatePreferences({ themeMode: 'dark' }),
      updatePreferences({ locale: 'en' }),
    ]);
    await expect(readPreferences()).resolves.toEqual({
      version: 1,
      themeMode: 'dark',
      locale: 'en',
    });

    await updatePreferences({ themeMode: 'light' });
    await expect(readPreferences()).resolves.toEqual({
      version: 1,
      themeMode: 'light',
      locale: 'en',
    });
  });

  test('setThemeModePreference switches theme preference and persists it', async () => {
    await setThemeModePreference('dark');
    await expect(readPreferences()).resolves.toMatchObject({
      themeMode: 'dark',
    });
    await setThemeModePreference('light');
    await expect(readPreferences()).resolves.toMatchObject({
      themeMode: 'light',
    });
    await setThemeModePreference('system');
    await expect(readPreferences()).resolves.toMatchObject({
      themeMode: 'system',
    });
  });

  test('updatePreferences propagates write failures and keeps queue usable', async () => {
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk'));
    await expect(updatePreferences({ themeMode: 'dark' })).rejects.toThrow(
      'disk',
    );
    await expect(updatePreferences({ themeMode: 'light' })).resolves.toEqual({
      version: 1,
      themeMode: 'light',
      locale: 'zh-CN',
    });
  });
});
