import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';

import {
  readPreferences,
  setThemeModePreference,
  type ThemeMode,
} from '../storage/preferences';
import { darkColors, lightColors, radius, type ThemeColors } from './palettes';
import {
  createTheme,
  resolveThemeMode,
  type AppTheme,
} from './theme';

export interface ThemeContextValue {
  /** 当前解析后的主题（含 colors / radius / navigation / statusBarStyle）。 */
  theme: AppTheme;
  /** 当前主题调色板的快捷引用（等同于 theme.colors）。 */
  colors: ThemeColors;
  /** 用户偏好：system / light / dark。 */
  preference: ThemeMode;
  /** 系统当前深浅色（可能为 null）。 */
  systemScheme: 'light' | 'dark' | null;
  /** 更新并持久化主题偏好；写入失败时抛出异常且不改变当前偏好。 */
  setPreference: (mode: ThemeMode) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const rawScheme = useColorScheme();
  const systemScheme: 'light' | 'dark' | null =
    rawScheme === 'light' || rawScheme === 'dark' ? rawScheme : null;
  const [preference, setPreferenceState] = useState<ThemeMode>('system');

  useEffect(() => {
    let alive = true;
    void readPreferences().then(prefs => {
      if (alive) {
        setPreferenceState(prefs.themeMode);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const setPreference = useCallback(async (mode: ThemeMode) => {
    await setThemeModePreference(mode);
    setPreferenceState(mode);
  }, []);

  const resolved = resolveThemeMode(preference, systemScheme);
  const theme = useMemo(() => createTheme(resolved), [resolved]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      colors: theme.colors,
      preference,
      systemScheme,
      setPreference,
    }),
    [preference, setPreference, systemScheme, theme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error('useTheme 必须在 ThemeProvider 内使用');
  }
  return value;
}

/**
 * 按当前主题生成样式表并在主题切换时重建：
 * `const styles = useThemedStyles(createStyles);`
 * 其中 `createStyles(theme)` 应定义在模块顶层以保持引用稳定。
 */
export function useThemedStyles<T>(factory: (theme: AppTheme) => T): T {
  const { theme } = useTheme();
  return useMemo(() => factory(theme), [factory, theme]);
}

export { darkColors, lightColors, radius };
export type { AppTheme, ThemeColors };
