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

const mockConnect = jest.fn(async () => undefined);
jest.mock('../src/state/AppContext', () => ({
  useApp: () => ({ connect: mockConnect, error: null, clearError: jest.fn() }),
}));

jest.mock('../src/components/ui', () => {
  const React = require('react');
  return {
    PrimaryButton: ({ label }: { label: string }) =>
      React.createElement('button', null, label),
  };
});

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({
      goBack: jest.fn(),
      reset: jest.fn(),
      getState: () => ({ routeNames: [] }),
    }),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/i18n', () => {
  const actual = jest.requireActual('../src/i18n');
  return {
    ...actual,
    useI18n: () => ({
      locale: 'en',
      t: (key: string, params?: Record<string, string | number>) =>
        actual.translate('en', key, params),
      setLocale: async () => undefined,
    }),
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ApiError } from '../src/api/client';
import { actionCardKindLabel, actionCardPhaseLabel, actionCardSuccessNotice } from '../src/components/ActionCardView';
import {
  changeLabelOf,
  goalPhaseLabel,
  jobStatusLabel,
  messageText,
  saveBodyErrorText,
  stepStateLabel,
} from '../src/screens/chat/chatModel';
import {
  badgesOf,
  readPositionText,
} from '../src/screens/components/sessionHelpers';
import { describeError, validateName } from '../src/screens/components/fileHelpers';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import { en, translate, zhCN, type TranslateFn } from '../src/i18n';
import { lightColors } from '../src/theme';
import { ThemeProvider } from '../src/theme';
import type { SessionRow } from '../src/types/api';

const enT: TranslateFn = (key, params) => translate('en', key, params);

function sessionRow(extra: Partial<SessionRow> = {}): SessionRow {
  return {
    sessionId: 's1',
    title: 'session',
    running: false,
    ...extra,
  };
}

describe('i18n migration', () => {
  test('zh-CN and en dictionaries stay in sync and English has real translations', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort());
    expect(Object.keys(zhCN).length).toBeGreaterThan(1400);
    for (const [key, value] of Object.entries(en)) {
      expect(value.length).toBeGreaterThan(0);
      if (key !== 'settings.language.zh-CN') {
        expect(value).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }
  });

  test('helper labels and errors follow the selected language', () => {
    const row = sessionRow({
      completed: true,
      pinned: true,
      lastTurn: { turn: 2, status: 'completed' },
    });
    const labels = badgesOf(row, false, true, lightColors, enT).map(
      badge => badge.label,
    );
    expect(labels).toEqual(['Bookmarked', 'Unread', 'Completed', 'Pinned']);
    expect(readPositionText(row, enT)).toBe('Round 2 · Completed');

    const zhLabels = badgesOf(row, false, true).map(badge => badge.label);
    expect(zhLabels).toEqual(['书签', '未读', '已完成', '置顶']);

    expect(
      describeError(new ApiError(409, 'file-exists', 'raw'), enT),
    ).toContain('The target file name already exists');
    expect(validateName('', enT)).toBe(
      'File name cannot be empty',
    );
    expect(validateName('')).toBe('文件名不能为空');

    expect(stepStateLabel('running', enT)).toBe('Running');
    expect(goalPhaseLabel('paused', enT)).toBe('Paused');
    expect(jobStatusLabel('completed', enT)).toBe('Completed');
    expect(
      saveBodyErrorText(new ApiError(409, 'file-exists', 'ignored'), enT),
    ).toContain('Overwrite existing files');
    expect(changeLabelOf({ path: 'a', newText: 'x' }, enT)).toBe('Added');
    expect(
      messageText({ id: 'm1', role: 'assistant', text: '', images: [{ mediaType: 'image/png' }] }, enT),
    ).toBe('[Image ×1]');
  });

  test('action card labels follow the selected language', () => {
    expect(actionCardPhaseLabel('enabled', enT)).toBe('Enabled');
    expect(actionCardSuccessNotice('enabled', enT)).toBe('Enabled');
    expect(actionCardKindLabel('enable_official_plugin', enT)).toBe(
      'Enable official plugin',
    );
    expect(actionCardPhaseLabel('enabled')).toBe('已启用');
  });

  test('ConnectScreen renders migrated English copy', () => {
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <ConnectScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('AI-HUB');
    expect(html).toContain('Connect your DeepSeek Harness with Tailscale');
    expect(html).toContain('Host Tailscale address');
    expect(html).toContain('Connect to Tailscale host');
  });

});
