jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

import { translate } from '../src/i18n';
import {
  RESERVED_ROUTE_NAMES,
  type RootStackParamList,
} from '../src/navigation/types';
import { shouldPersistOnboardingCompletion } from '../src/screens/OnboardingScreen';
import { createOnboardingReplayHandlers } from '../src/screens/settings/onboardingReplay';
import {
  LOCAL_CLEAR_KINDS,
  SETTINGS_LINK_GROUPS,
  SETTINGS_THEME_OPTIONS,
  canClearLocalData,
  localClearActionKey,
  localClearConfirm,
  localClearSuccessKey,
  localDataSummaryLines,
  type LocalClearKind,
  type SettingsLinkEntry,
} from '../src/screens/settings/settingsModel';
import type { LocalDataSummary } from '../src/storage/localData';

const EMPTY_SUMMARY: LocalDataSummary = {
  drafts: 0,
  templates: 0,
  bookmarks: 0,
  taggedSessions: 0,
  tags: 0,
  uploadResumes: 0,
  outbox: 0,
};

function summary(overrides: Partial<LocalDataSummary> = {}): LocalDataSummary {
  return { ...EMPTY_SUMMARY, ...overrides };
}

describe('settings shell entries', () => {
  const entries: SettingsLinkEntry[] = SETTINGS_LINK_GROUPS.flatMap(
    group => group.entries,
  );

  test('groups cover every required settings section', () => {
    expect(SETTINGS_LINK_GROUPS.map(group => group.key)).toEqual([
      'notifications',
      'keepalive',
      'privacy',
      'feedback',
      'update',
      'onboarding',
      'features',
      'hostTools',
    ]);
    for (const group of SETTINGS_LINK_GROUPS) {
      expect(translate('zh-CN', group.titleKey)).not.toBe(group.titleKey);
      expect(translate('en', group.titleKey)).not.toBe(group.titleKey);
      expect(group.entries.length).toBeGreaterThan(0);
    }
  });

  test('entries route to Wave 2 screens and carry required params', () => {
    const byKey = new Map(entries.map(entry => [entry.key, entry]));
    expect(byKey.get('notifications')).toMatchObject({
      route: 'NotificationSettings',
      params: { section: 'notifications' },
    });
    expect(byKey.get('keepalive')).toMatchObject({
      route: 'NotificationSettings',
      params: { section: 'keepalive' },
    });
    expect(byKey.get('widget')).toMatchObject({
      route: 'NotificationSettings',
      params: { section: 'widget' },
    });
    expect(byKey.get('privacy')).toMatchObject({
      route: 'Privacy',
      params: { section: 'permissions' },
    });
    expect(byKey.get('feedback')?.route).toBe('Feedback');
    expect(byKey.get('announcements')?.route).toBe('Announcements');
    expect(byKey.get('update')?.route).toBe('Update');
    expect(byKey.get('onboardingReplay')?.route).toBe('OnboardingReplay');

    const routes = new Set(entries.map(entry => entry.route));
    for (const route of [
      'AgentPresets',
      'Stats',
      'Schedules',
      'Workspaces',
      'Inbox',
      'HostSettings',
      'DeviceProfile',
      'Channels',
      'ModelMeta',
      'Diagnostics',
    ]) {
      expect(routes.has(route as keyof RootStackParamList)).toBe(true);
    }
    for (const entry of entries) {
      expect(translate('zh-CN', entry.titleKey)).not.toBe(entry.titleKey);
      if (entry.hintKey) {
        expect(translate('zh-CN', entry.hintKey)).not.toBe(entry.hintKey);
      }
    }
  });

  test('theme options cover system/light/dark', () => {
    expect(SETTINGS_THEME_OPTIONS.map(option => option.mode)).toEqual([
      'system',
      'light',
      'dark',
    ]);
    for (const option of SETTINGS_THEME_OPTIONS) {
      expect(translate('zh-CN', option.labelKey)).not.toBe(option.labelKey);
      expect(translate('en', option.labelKey)).not.toBe(option.labelKey);
    }
  });
});

describe('reserved routes', () => {
  test('Wave 2 route names are declared', () => {
    expect([...RESERVED_ROUTE_NAMES]).toEqual([
      'FileViewer',
      'Browser',
      'GoalHistory',
      'Feedback',
      'Announcements',
      'NotificationSettings',
      'Privacy',
      'Update',
      'OnboardingReplay',
    ]);
  });
});

describe('settings local data model', () => {
  test('summary lines include upload resume count in both languages', () => {
    const value = summary({
      drafts: 2,
      templates: 1,
      bookmarks: 3,
      taggedSessions: 2,
      tags: 4,
      outbox: 5,
      uploadResumes: 1,
    });
    const zh = localDataSummaryLines(value, (key, params) =>
      translate('zh-CN', key, params),
    );
    expect(zh).toHaveLength(3);
    expect(zh[0]).toBe('会话草稿 2 条 · 提示词模板 1 个');
    expect(zh[2]).toBe('上传续传记录 1 条');

    const en = localDataSummaryLines(value, (key, params) =>
      translate('en', key, params),
    );
    expect(en[2]).toBe('Upload resume records 1');
  });

  test('clear-all is enabled when only an upload resume record exists', () => {
    const onlyResume = summary({ uploadResumes: 1 });
    expect(canClearLocalData('drafts', onlyResume)).toBe(false);
    expect(canClearLocalData('templates', onlyResume)).toBe(false);
    expect(canClearLocalData('bookmarks', onlyResume)).toBe(false);
    expect(canClearLocalData('all', onlyResume)).toBe(true);
    for (const kind of LOCAL_CLEAR_KINDS) {
      expect(canClearLocalData(kind, EMPTY_SUMMARY)).toBe(false);
    }
  });

  test('individual clear buttons follow their own counts', () => {
    expect(canClearLocalData('drafts', summary({ drafts: 1 }))).toBe(true);
    expect(canClearLocalData('templates', summary({ templates: 1 }))).toBe(
      true,
    );
    expect(
      canClearLocalData('bookmarks', summary({ taggedSessions: 1 })),
    ).toBe(true);
    expect(canClearLocalData('bookmarks', summary({ bookmarks: 1 }))).toBe(
      true,
    );
  });

  test('clear-all confirmation mentions upload resume count', () => {
    const value = summary({
      drafts: 2,
      templates: 1,
      bookmarks: 3,
      taggedSessions: 2,
      tags: 4,
      uploadResumes: 1,
    });
    const confirm = localClearConfirm('all', value);
    expect(confirm.titleKey).toBe('settings.localData.confirmAllTitle');
    expect(confirm.messageKey).toBe('settings.localData.confirmAll');
    expect(confirm.params.uploadResumes).toBe(1);
    const message = translate('zh-CN', confirm.messageKey, confirm.params);
    expect(message).toContain('1 条上传续传记录');
    expect(message).toContain('待发送消息会保留');
    const enMessage = translate('en', confirm.messageKey, confirm.params);
    expect(enMessage).toContain('1 upload resume record(s)');
  });

  test('clear labels and success keys map each kind', () => {
    const kinds: LocalClearKind[] = ['drafts', 'templates', 'bookmarks', 'all'];
    expect(kinds.map(localClearActionKey)).toEqual([
      'settings.localData.clearDrafts',
      'settings.localData.clearTemplates',
      'settings.localData.clearBookmarks',
      'settings.localData.clearAll',
    ]);
    expect(kinds.map(localClearSuccessKey)).toEqual([
      'settings.localData.clearedDrafts',
      'settings.localData.clearedTemplates',
      'settings.localData.clearedBookmarks',
      'settings.localData.clearedAll',
    ]);
  });
});

describe('onboarding replay', () => {
  test('finish and skip both return to the previous screen (Settings)', () => {
    const goBack = jest.fn();
    const handlers = createOnboardingReplayHandlers({ goBack });
    handlers.onFinished();
    expect(goBack).toHaveBeenCalledTimes(1);
    handlers.onSkip();
    expect(goBack).toHaveBeenCalledTimes(2);
  });

  test('replay mode does not persist the first-launch onboarding flag', () => {
    expect(shouldPersistOnboardingCompletion('replay')).toBe(false);
    expect(shouldPersistOnboardingCompletion('initial')).toBe(true);
    expect(shouldPersistOnboardingCompletion(undefined)).toBe(true);
  });
});
