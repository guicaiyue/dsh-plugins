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

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StyleSheet, useColorScheme } from 'react-native';

import { createChatStyles } from '../src/screens/chat/styles';
import { createTheme, darkColors, lightColors } from '../src/theme';
import { ThemeProvider, useTheme, useThemedStyles } from '../src/theme';

function Probe() {
  const { theme, colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);
  return (
    <output data-mode={theme.mode}>
      {JSON.stringify({
        mode: theme.mode,
        bg: colors.bg,
        stylesBg: (StyleSheet.flatten(styles.flex as never) as { backgroundColor?: string }).backgroundColor,
        textColor: (StyleSheet.flatten(styles.headerTitle as never) as { color?: string }).color,
      })}
    </output>
  );
}

const mockedUseColorScheme = useColorScheme as jest.Mock;

describe('theme migration', () => {
  test('chat styles follow light and dark palettes', () => {
    const light = createChatStyles(createTheme('light'));
    const dark = createChatStyles(createTheme('dark'));
    const flat = (value: unknown) =>
      StyleSheet.flatten(value as never) as {
        backgroundColor?: string;
        color?: string;
      };
    expect(flat(light.flex).backgroundColor).toBe(lightColors.bg);
    expect(flat(dark.flex).backgroundColor).toBe(darkColors.bg);
    expect(flat(light.headerTitle).color).toBe(lightColors.text);
    expect(flat(dark.headerTitle).color).toBe(darkColors.text);
    expect(flat(light.errorBar).backgroundColor).toBe(lightColors.dangerSoft);
    expect(flat(dark.errorBar).backgroundColor).toBe(darkColors.dangerSoft);
  });

  test('ThemeProvider + useThemedStyles resolve system scheme changes', () => {
    mockedUseColorScheme.mockReturnValue('light');
    const lightHtml = renderToStaticMarkup(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(lightHtml).toContain(lightColors.bg);
    expect(lightHtml).toContain('data-mode="light"');

    mockedUseColorScheme.mockReturnValue('dark');
    const darkHtml = renderToStaticMarkup(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(darkHtml).toContain(darkColors.bg);
    expect(darkHtml).toContain('data-mode="dark"');
    expect(darkHtml).not.toContain(lightColors.bg);
  });
});
