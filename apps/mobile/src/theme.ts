/**
 * 主题入口（兼容旧导入）。
 *
 * - 存量屏幕继续 `import { colors, radius } from '../theme'`（深色静态值），
 *   由 T2b 逐步迁移到 `useTheme` / `useThemedStyles`。
 * - 新代码可直接从 `../theme` 或 `../theme/ThemeContext` 导入
 *   ThemeProvider / useTheme / useThemedStyles / createTheme 等。
 */

export { colors, darkColors, lightColors, radius } from './theme/palettes';
export type { ThemeColors, ThemeColorKey } from './theme/palettes';
export {
  ThemeProvider,
  useTheme,
  useThemedStyles,
} from './theme/ThemeContext';
export type { ThemeContextValue } from './theme/ThemeContext';
export {
  createNavigationTheme,
  createTheme,
  darkTheme,
  lightTheme,
  resolveThemeMode,
} from './theme/theme';
export type { AppTheme, ResolvedThemeMode } from './theme/theme';
