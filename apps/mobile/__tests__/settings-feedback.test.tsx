jest.mock('react-native/Libraries/Pressability/PressabilityDebug', () => ({
  isEnabled: () => false,
  setEnabled: () => undefined,
  useIsEnabled: () => false,
  PressabilityDebugView: () => null,
}));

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

const mockUseApp = jest.fn(() => ({ client: null as unknown }));
let mockRouteParams: Record<string, unknown> = {};
jest.mock('../src/state/AppContext', () => ({
  useApp: () => mockUseApp(),
}));
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useRoute: () => ({ params: mockRouteParams }),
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { translate } from '../src/i18n';
import { ThemeProvider } from '../src/theme';
import { AnnouncementsScreen } from '../src/screens/AnnouncementsScreen';
import { FeedbackScreen } from '../src/screens/FeedbackScreen';
import {
  announcementLevelTone,
  filterAnnouncements,
  isHttpUrl,
} from '../src/screens/settings/announcementsModel';
import {
  FEEDBACK_THREADS_KEY,
  clearFeedbackThreads,
  feedbackErrorInfo,
  loadFeedbackThreads,
  parseFeedbackThreads,
  previewFeedbackContent,
  rememberFeedbackThread,
  removeFeedbackThread,
  submitFeedbackWithLocalRecord,
  validateFeedbackInput,
} from '../src/screens/settings/feedbackModel';
import {
  hostSecretErrorInfo,
  hostSecretRefs,
  isEnvSecretSource,
  isSecretEditable,
  secretConfiguredLabelKey,
  secretSourceInfo,
  validateSecretDraft,
} from '../src/screens/settings/hostSecretModel';

const fs = require('fs') as {
  readFileSync(file: string, encoding: string): string;
  existsSync(file: string): boolean;
};
const nodePath = require('path') as {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
};
const APP_ROOT = fs.existsSync(nodePath.resolve('src', 'screens'))
  ? nodePath.resolve('.')
  : nodePath.resolve('apps', 'mobile');

function readSource(relative: string): string {
  return fs.readFileSync(nodePath.join(APP_ROOT, relative), 'utf8');
}

describe('host secret model and UI invariants', () => {
  test('collects single credentialRef and multi credentialRefs without duplicates', () => {
    expect(
      hostSecretRefs({
        ns: 'web-search-deepseek',
        credentialRef: 'DEEPSEEK_API_KEY',
      }),
    ).toEqual([{ ref: 'DEEPSEEK_API_KEY' }]);
    expect(
      hostSecretRefs({
        ns: 'web-deepseek-api',
        credentialRefs: [
          { field: 'searchApiKeyEnv', ref: 'SEARCH_KEY' },
          { field: 'fetchApiKeyEnv', ref: 'FETCH_KEY' },
          { field: 'duplicate', ref: 'SEARCH_KEY' },
          'STRING_KEY',
        ],
      }),
    ).toEqual([
      { ref: 'SEARCH_KEY', field: 'searchApiKeyEnv' },
      { ref: 'FETCH_KEY', field: 'fetchApiKeyEnv' },
      { ref: 'STRING_KEY' },
    ]);
    expect(hostSecretRefs({ ns: 'empty' })).toEqual([]);
  });

  test('env sources and non-writable slots are not editable', () => {
    const base = { ok: true as const, ns: 'n', ref: 'r', configured: true };
    expect(isEnvSecretSource('env')).toBe(true);
    expect(isEnvSecretSource('project-env')).toBe(true);
    expect(isEnvSecretSource('user-env')).toBe(true);
    expect(isEnvSecretSource('file')).toBe(false);
    expect(isSecretEditable({ ...base, source: 'file', writable: true })).toBe(
      true,
    );
    expect(isSecretEditable({ ...base, source: 'env', writable: true })).toBe(
      false,
    );
    expect(
      isSecretEditable({ ...base, source: 'project-env', writable: true }),
    ).toBe(false);
    expect(isSecretEditable({ ...base, source: 'file', writable: false })).toBe(
      false,
    );
    expect(isSecretEditable(null)).toBe(false);
  });

  test('status/source labels and draft validation', () => {
    expect(secretConfiguredLabelKey(true)).toBe(
      'hostSettings.secret.status.configured',
    );
    expect(secretConfiguredLabelKey(false)).toBe(
      'hostSettings.secret.status.unconfigured',
    );
    expect(secretSourceInfo('file')).toEqual({
      key: 'hostSettings.secret.source.file',
    });
    expect(secretSourceInfo('env')).toEqual({
      key: 'hostSettings.secret.source.env',
      params: { source: 'env' },
    });
    expect(secretSourceInfo('custom')).toEqual({
      key: 'hostSettings.secret.source.other',
      params: { source: 'custom' },
    });
    expect(secretSourceInfo(undefined)).toBeNull();
    expect(validateSecretDraft('')).toBe('hostSettings.secret.error.empty');
    expect(validateSecretDraft('   ')).toBe('hostSettings.secret.error.empty');
    expect(validateSecretDraft('sk-123')).toBeNull();
    for (const key of [
      'hostSettings.secret.status.configured',
      'hostSettings.secret.status.unconfigured',
      'hostSettings.secret.source.file',
      'hostSettings.secret.source.env',
      'hostSettings.secret.error.empty',
    ] as const) {
      expect(translate('zh-CN', key)).not.toBe(key);
      expect(translate('en', key)).not.toBe(key);
    }
  });

  test('maps host secret errors to localized keys without echoing values', () => {
    expect(
      hostSecretErrorInfo({
        code: 'credential-source-env',
        status: 409,
        body: { error: { code: 'credential-source-env', source: 'env' } },
      }),
    ).toEqual({
      key: 'hostSettings.secret.error.sourceEnv',
      params: { source: 'env' },
    });
    expect(
      hostSecretErrorInfo({ code: 'credential-not-writable', status: 403 }),
    ).toEqual({ key: 'hostSettings.secret.error.notWritable' });
    expect(
      hostSecretErrorInfo({ code: 'credentials-unavailable', status: 503 }),
    ).toEqual({ key: 'hostSettings.secret.error.unavailable' });
    expect(
      hostSecretErrorInfo({ code: 'secret-ref-not-declared', status: 400 }),
    ).toEqual({ key: 'hostSettings.secret.error.notDeclared' });
    expect(hostSecretErrorInfo({ code: 'network', status: 0 })).toEqual({
      key: 'hostSettings.secret.error.network',
    });
    expect(hostSecretErrorInfo(new Error('secret-value-leak'))).toEqual({
      key: 'hostSettings.secret.error.failed',
    });
  });

  test('secret input is password-masked and never logged', () => {
    const panel = readSource('src/screens/settings/HostSecretPanel.tsx');
    expect(panel).toContain('secureTextEntry');
    expect(panel).toContain('setHostSecret');
    expect(panel).toContain('clearHostSecret');
    expect(panel).toContain('describeHostSecret');
    expect(panel).not.toMatch(/console\.(log|debug|info|warn|error)/);
    expect(panel).not.toContain('masked');
    const hostSettings = readSource('src/screens/HostSettingsScreen.tsx');
    expect(hostSettings).toContain('HostSecretPanel');
  });
});

describe('feedback model, storage and screen', () => {
  beforeEach(async () => {
    await clearFeedbackThreads();
    jest.clearAllMocks();
  });

  test('validates content and optional thread key', () => {
    expect(validateFeedbackInput('')).toEqual({
      ok: false,
      key: 'feedback.error.empty',
    });
    expect(validateFeedbackInput('   ')).toEqual({
      ok: false,
      key: 'feedback.error.empty',
    });
    expect(validateFeedbackInput('x'.repeat(4001))).toEqual({
      ok: false,
      key: 'feedback.error.tooLong',
    });
    expect(validateFeedbackInput('x'.repeat(4000))).toEqual({
      ok: true,
      content: 'x'.repeat(4000),
    });
    expect(validateFeedbackInput(' hello ', ' th-1 ')).toEqual({
      ok: true,
      content: 'hello',
      threadKey: 'th-1',
    });
    expect(validateFeedbackInput('hello', 'k'.repeat(201))).toEqual({
      ok: false,
      key: 'feedback.error.threadKeyTooLong',
    });
  });

  test('maps feedback errors including rate limit retryAfterMs', () => {
    expect(
      feedbackErrorInfo({
        code: 'feedback-rate-limited',
        status: 429,
        body: { error: { code: 'feedback-rate-limited', retryAfterMs: 3200 } },
      }),
    ).toEqual({
      key: 'feedback.error.rateLimitedSeconds',
      params: { seconds: 4 },
    });
    expect(feedbackErrorInfo({ code: 'feedback-rate-limited', status: 429 })).toEqual(
      { key: 'feedback.error.rateLimited' },
    );
    expect(feedbackErrorInfo({ code: 'feedback-self-test', status: 400 })).toEqual(
      { key: 'feedback.error.selfTest' },
    );
    expect(
      feedbackErrorInfo({ code: 'feedback-status-only', status: 400 }),
    ).toEqual({ key: 'feedback.error.statusOnly' });
    expect(
      feedbackErrorInfo({ code: 'feedback-thread-not-found', status: 404 }),
    ).toEqual({ key: 'feedback.error.threadNotFound' });
    expect(feedbackErrorInfo({ code: 'feedback-timeout', status: 504 })).toEqual(
      { key: 'feedback.error.timeout' },
    );
    expect(feedbackErrorInfo({ code: 'feedback-failed', status: 502 })).toEqual(
      { key: 'feedback.error.failed' },
    );
    expect(feedbackErrorInfo({ code: 'network', status: 0 })).toEqual({
      key: 'feedback.error.network',
    });
    expect(feedbackErrorInfo(new Error('x'))).toEqual({
      key: 'feedback.error.failed',
    });
  });

  test('parses local thread records tolerantly and dedupes', () => {
    expect(parseFeedbackThreads(null)).toEqual([]);
    expect(parseFeedbackThreads('{bad')).toEqual([]);
    expect(parseFeedbackThreads('{"a":1}')).toEqual([]);
    const parsed = parseFeedbackThreads(
      JSON.stringify([
        { threadKey: 'a', lastUsedAt: 10, preview: 'first' },
        { threadKey: 'b', lastUsedAt: 20 },
        { threadKey: 'a', lastUsedAt: 30 },
        { threadKey: '' },
        'junk',
      ]),
    );
    expect(parsed.map(item => item.threadKey)).toEqual(['a', 'b']);
    expect(parsed[0].lastUsedAt).toBe(30);
    expect(parsed[0].preview).toBe('first');
  });

  test('remembers, updates, removes and clears local thread records', async () => {
    const list = await rememberFeedbackThread('th-1', 'preview one', 100);
    expect(list).toEqual([
      { threadKey: 'th-1', lastUsedAt: 100, preview: 'preview one' },
    ]);
    const raw = await AsyncStorage.getItem(FEEDBACK_THREADS_KEY);
    expect(raw).toContain('th-1');
    const second = await rememberFeedbackThread('th-2', 'preview two', 200);
    expect(second.map(item => item.threadKey)).toEqual(['th-2', 'th-1']);
    const updated = await rememberFeedbackThread('th-1', 'preview one b', 300);
    expect(updated[0]).toMatchObject({
      threadKey: 'th-1',
      lastUsedAt: 300,
      preview: 'preview one b',
    });
    await removeFeedbackThread('th-2');
    expect((await loadFeedbackThreads()).map(item => item.threadKey)).toEqual([
      'th-1',
    ]);
    await clearFeedbackThreads();
    expect(await loadFeedbackThreads()).toEqual([]);
    expect(await AsyncStorage.getItem(FEEDBACK_THREADS_KEY)).toBeNull();
  });

  test('submitFeedbackWithLocalRecord submits and persists thread key', async () => {
    const client = {
      feedbackSubmit: jest.fn(async () => ({
        ok: true as const,
        threadKey: 'th-new',
        message: 'thanks',
      })),
    };
    const outcome = await submitFeedbackWithLocalRecord(
      client,
      '  hello feedback  ',
      undefined,
      1000,
    );
    expect(client.feedbackSubmit).toHaveBeenCalledWith({
      content: 'hello feedback',
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.result.threadKey).toBe('th-new');
      expect(outcome.result.message).toBe('thanks');
      expect(outcome.result.threads[0]).toMatchObject({
        threadKey: 'th-new',
        lastUsedAt: 1000,
        preview: 'hello feedback',
      });
      expect(outcome.result.storageError).toBeUndefined();
    }
    const stored = JSON.parse(
      (await AsyncStorage.getItem(FEEDBACK_THREADS_KEY)) || '[]',
    );
    expect(stored[0].threadKey).toBe('th-new');

    const followUp = await submitFeedbackWithLocalRecord(
      client,
      'more details',
      'th-new',
      2000,
    );
    expect(client.feedbackSubmit).toHaveBeenLastCalledWith({
      content: 'more details',
      threadKey: 'th-new',
    });
    expect(followUp.ok).toBe(true);
  });

  test('submitFeedbackWithLocalRecord reports validation and API errors', async () => {
    const client = { feedbackSubmit: jest.fn() };
    const invalid = await submitFeedbackWithLocalRecord(client, '   ');
    expect(invalid).toEqual({
      ok: false,
      info: { key: 'feedback.error.empty' },
    });
    expect(client.feedbackSubmit).not.toHaveBeenCalled();

    const failing = {
      feedbackSubmit: jest.fn(async () => {
        throw {
          code: 'feedback-rate-limited',
          status: 429,
          body: { error: { code: 'feedback-rate-limited', retryAfterMs: 1500 } },
        };
      }),
    };
    const failed = await submitFeedbackWithLocalRecord(failing, 'hello');
    expect(failed).toEqual({
      ok: false,
      info: {
        key: 'feedback.error.rateLimitedSeconds',
        params: { seconds: 2 },
      },
    });
  });

  test('submitFeedbackWithLocalRecord keeps success when local save fails', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk full'),
    );
    const client = {
      feedbackSubmit: jest.fn(async () => ({
        ok: true as const,
        threadKey: 'th-x',
      })),
    };
    const outcome = await submitFeedbackWithLocalRecord(client, 'hello');
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.result.threadKey).toBe('th-x');
      expect(outcome.result.storageError).toBeInstanceOf(Error);
      expect(outcome.result.threads).toEqual([]);
    }
  });

  test('preview truncates long content', () => {
    const preview = previewFeedbackContent('a'.repeat(100));
    expect(preview.length).toBe(61);
    expect(preview.endsWith('…')).toBe(true);
  });

  test('FeedbackScreen renders form, local threads and route thread key', () => {
    mockRouteParams = { threadKey: 'th-route' };
    mockUseApp.mockReturnValue({
      client: {
        feedbackSubmit: jest.fn(),
        feedbackThread: jest.fn(),
      },
    });
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <FeedbackScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('Feedback');
    expect(html).toContain('Submit feedback');
    expect(html).toContain('Thread key: th-route');
    expect(html).toContain('Local thread records');
    expect(html).toContain('Thread history');
    mockRouteParams = {};
  });
});

describe('announcements model and screen', () => {
  test('filters expired/invalid items, sorts by publishedAt and drops bad urls', () => {
    const items = filterAnnouncements(
      [
        { id: 'old', title: 'Old', body: 'b', publishedAt: 100, expiresAt: 2000 },
        {
          id: 'new',
          title: 'New',
          body: 'b',
          publishedAt: 300,
          url: 'https://example.test/a',
          level: 'warning',
        },
        { id: 'expired', title: 'Expired', body: 'b', publishedAt: 400, expiresAt: 1000 },
        { id: 'bad-url', title: 'Bad', body: 'b', publishedAt: 250, url: 'javascript:alert(1)' },
        { id: '', title: 'No id', body: 'b', publishedAt: 500 },
        null,
      ],
      1000,
    );
    expect(items.map(item => item.id)).toEqual(['new', 'bad-url', 'old']);
    expect(items[0].url).toBe('https://example.test/a');
    expect(items[1].url).toBeUndefined();
    expect(items[2].expiresAt).toBe(2000);
    expect(isHttpUrl('https://example.test')).toBe(true);
    expect(isHttpUrl('http://100.64.0.1:48945/x')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('ftp://example.test')).toBe(false);
  });

  test('level tone mapping and i18n labels', () => {
    expect(announcementLevelTone('critical')).toBe('danger');
    expect(announcementLevelTone('warning')).toBe('warning');
    expect(announcementLevelTone('info')).toBe('accent');
    expect(announcementLevelTone(undefined)).toBe('neutral');
    for (const key of [
      'announcements.title',
      'announcements.empty.title',
      'announcements.error.loadFailed',
      'announcements.level.critical',
    ] as const) {
      expect(translate('zh-CN', key)).not.toBe(key);
      expect(translate('en', key)).not.toBe(key);
    }
  });

  test('AnnouncementsScreen renders loading state with title', () => {
    mockUseApp.mockReturnValue({
      client: { announcements: jest.fn(async () => ({ ok: true, items: [] })) },
    });
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <AnnouncementsScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('Announcements');
    expect(html).toContain('Loading announcements');
  });
});
