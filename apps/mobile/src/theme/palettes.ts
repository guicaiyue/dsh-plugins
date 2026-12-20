/**
 * 主题调色板与基础尺寸。
 *
 * `colors`（深色）保持与旧版 `src/theme.ts` 逐字段一致，供存量屏幕在 T2b 迁移前继续静态使用；
 * 新代码通过 ThemeProvider / useTheme / useThemedStyles 读取当前主题。
 */

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  userBubble: string;
  assistantBubble: string;
  danger: string;
  dangerSoft: string;
  success: string;
  warning: string;
  white: string;
}

export type ThemeColorKey = keyof ThemeColors;

export const darkColors: ThemeColors = {
  bg: '#0A0D12',
  surface: '#141922',
  surfaceAlt: '#1C2330',
  border: '#2A3342',
  text: '#E8EEF5',
  muted: '#8B98AA',
  faint: '#5D6979',
  accent: '#3F8CFF',
  accentSoft: '#17335C',
  userBubble: '#1C3A63',
  assistantBubble: '#161D28',
  danger: '#F06161',
  dangerSoft: '#3A1C1E',
  success: '#42C08A',
  warning: '#E4A63E',
  white: '#FFFFFF',
};

export const lightColors: ThemeColors = {
  bg: '#F5F7FA',
  surface: '#FFFFFF',
  surfaceAlt: '#EEF2F7',
  border: '#D7DEE8',
  text: '#111827',
  muted: '#5B6778',
  faint: '#8A95A5',
  accent: '#2563EB',
  accentSoft: '#DBEAFE',
  userBubble: '#DCEBFF',
  assistantBubble: '#F1F4F9',
  danger: '#D14343',
  dangerSoft: '#FDE8E8',
  success: '#1F9D6B',
  warning: '#B7791F',
  white: '#FFFFFF',
};

/** 旧版静态导出：保持深色配色，供 T2b 迁移前的存量屏幕继续使用。 */
export const colors = darkColors;
