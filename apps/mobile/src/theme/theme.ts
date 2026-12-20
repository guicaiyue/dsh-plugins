import { DarkTheme, DefaultTheme, type Theme } from '@react-navigation/native';

import type { ThemeMode } from '../storage/preferences';
import { darkColors, lightColors, radius, type ThemeColors } from './palettes';

export type ResolvedThemeMode = 'light' | 'dark';

export interface AppTheme {
  mode: ResolvedThemeMode;
  colors: ThemeColors;
  radius: typeof radius;
  statusBarStyle: 'light-content' | 'dark-content';
  navigation: Theme;
}

/**
 * 把用户偏好（跟随系统 / 浅色 / 深色）与系统当前配色解析为最终模式。
 * 系统配色未知（null）时沿用深色，保持与历史外观一致。
 */
export function resolveThemeMode(
  preference: ThemeMode,
  systemScheme: string | null | undefined,
): ResolvedThemeMode {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  return systemScheme === 'light' ? 'light' : 'dark';
}

export function createNavigationTheme(
  mode: ResolvedThemeMode,
  palette: ThemeColors,
): Theme {
  const base = mode === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: mode === 'dark',
    colors: {
      ...base.colors,
      primary: palette.accent,
      background: palette.bg,
      card: palette.bg,
      text: palette.text,
      border: palette.border,
      notification: palette.danger,
    },
  };
}

export function createTheme(mode: ResolvedThemeMode): AppTheme {
  const palette = mode === 'dark' ? darkColors : lightColors;
  return {
    mode,
    colors: palette,
    radius,
    statusBarStyle: mode === 'dark' ? 'light-content' : 'dark-content',
    navigation: createNavigationTheme(mode, palette),
  };
}

export const darkTheme = createTheme('dark');
export const lightTheme = createTheme('light');
