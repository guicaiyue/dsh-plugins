/**
 * 设置壳的纯数据模型（可单测）：
 * - 设置入口分组与路由/params；
 * - 外观与语言选项；
 * - 本地数据展示文案、清理按钮禁用条件与确认文案。
 *
 * 屏幕只负责渲染与调用这些纯函数，避免把入口/禁用逻辑写死在 JSX 里。
 */

import type { TranslationKey, TranslationParams, TranslateFn } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import type { LocalDataSummary } from '../../storage/localData';
import type { Locale, ThemeMode } from '../../storage/preferences';

export type SettingsRouteName = keyof RootStackParamList;

export interface SettingsLinkEntry {
  key: string;
  titleKey: TranslationKey;
  hintKey?: TranslationKey;
  route: SettingsRouteName;
  params?: object;
}

export interface SettingsLinkGroup {
  key: string;
  titleKey: TranslationKey;
  entries: SettingsLinkEntry[];
}

/** 设置页分组入口：覆盖 T2a 设置壳与原有功能入口。 */
export const SETTINGS_LINK_GROUPS: SettingsLinkGroup[] = [
  {
    key: 'notifications',
    titleKey: 'settings.section.notifications',
    entries: [
      {
        key: 'notifications',
        titleKey: 'settings.entry.notifications.title',
        hintKey: 'settings.entry.notifications.hint',
        route: 'NotificationSettings',
        params: { section: 'notifications' },
      },
    ],
  },
  {
    key: 'keepalive',
    titleKey: 'settings.section.keepalive',
    entries: [
      {
        key: 'keepalive',
        titleKey: 'settings.entry.keepalive.title',
        hintKey: 'settings.entry.keepalive.hint',
        route: 'NotificationSettings',
        params: { section: 'keepalive' },
      },
      {
        key: 'widget',
        titleKey: 'settings.entry.widget.title',
        hintKey: 'settings.entry.widget.hint',
        route: 'NotificationSettings',
        params: { section: 'widget' },
      },
    ],
  },
  {
    key: 'privacy',
    titleKey: 'settings.section.privacy',
    entries: [
      {
        key: 'privacy',
        titleKey: 'settings.entry.privacy.title',
        hintKey: 'settings.entry.privacy.hint',
        route: 'Privacy',
        params: { section: 'permissions' },
      },
    ],
  },
  {
    key: 'feedback',
    titleKey: 'settings.section.feedback',
    entries: [
      {
        key: 'feedback',
        titleKey: 'settings.entry.feedback.title',
        hintKey: 'settings.entry.feedback.hint',
        route: 'Feedback',
      },
      {
        key: 'announcements',
        titleKey: 'settings.entry.announcements.title',
        hintKey: 'settings.entry.announcements.hint',
        route: 'Announcements',
      },
    ],
  },
  {
    key: 'update',
    titleKey: 'settings.section.update',
    entries: [
      {
        key: 'update',
        titleKey: 'settings.entry.update.title',
        hintKey: 'settings.entry.update.hint',
        route: 'Update',
      },
    ],
  },
  {
    key: 'onboarding',
    titleKey: 'settings.section.onboarding',
    entries: [
      {
        key: 'onboardingReplay',
        titleKey: 'settings.entry.onboardingReplay.title',
        hintKey: 'settings.entry.onboardingReplay.hint',
        route: 'OnboardingReplay',
      },
    ],
  },
  {
    key: 'features',
    titleKey: 'settings.section.features',
    entries: [
      {
        key: 'agentPresets',
        titleKey: 'settings.entry.agentPresets.title',
        hintKey: 'settings.entry.agentPresets.hint',
        route: 'AgentPresets',
      },
      {
        key: 'stats',
        titleKey: 'settings.entry.stats.title',
        hintKey: 'settings.entry.stats.hint',
        route: 'Stats',
      },
      {
        key: 'schedules',
        titleKey: 'settings.entry.schedules.title',
        hintKey: 'settings.entry.schedules.hint',
        route: 'Schedules',
      },
      {
        key: 'workspaces',
        titleKey: 'settings.entry.workspaces.title',
        hintKey: 'settings.entry.workspaces.hint',
        route: 'Workspaces',
      },
      {
        key: 'inbox',
        titleKey: 'settings.entry.inbox.title',
        hintKey: 'settings.entry.inbox.hint',
        route: 'Inbox',
      },
    ],
  },
  {
    key: 'hostTools',
    titleKey: 'settings.section.hostTools',
    entries: [
      {
        key: 'hostSettings',
        titleKey: 'settings.entry.hostSettings.title',
        hintKey: 'settings.entry.hostSettings.hint',
        route: 'HostSettings',
      },
      {
        key: 'deviceProfile',
        titleKey: 'settings.entry.deviceProfile.title',
        hintKey: 'settings.entry.deviceProfile.hint',
        route: 'DeviceProfile',
      },
      {
        key: 'channels',
        titleKey: 'settings.entry.channels.title',
        hintKey: 'settings.entry.channels.hint',
        route: 'Channels',
      },
      {
        key: 'modelMeta',
        titleKey: 'settings.entry.modelMeta.title',
        hintKey: 'settings.entry.modelMeta.hint',
        route: 'ModelMeta',
      },
      {
        key: 'diagnostics',
        titleKey: 'settings.entry.diagnostics.title',
        hintKey: 'settings.entry.diagnostics.hint',
        route: 'Diagnostics',
      },
    ],
  },
];

export const SETTINGS_THEME_OPTIONS: ReadonlyArray<{
  mode: ThemeMode;
  labelKey: TranslationKey;
}> = [
  { mode: 'system', labelKey: 'settings.appearance.system' },
  { mode: 'light', labelKey: 'settings.appearance.light' },
  { mode: 'dark', labelKey: 'settings.appearance.dark' },
];

export const SETTINGS_LANGUAGE_OPTIONS: ReadonlyArray<{
  locale: Locale;
  labelKey: TranslationKey;
}> = [
  { locale: 'zh-CN', labelKey: 'settings.language.zh-CN' },
  { locale: 'en', labelKey: 'settings.language.en' },
];

export type LocalClearKind = 'drafts' | 'templates' | 'bookmarks' | 'all';

export const LOCAL_CLEAR_KINDS: readonly LocalClearKind[] = [
  'drafts',
  'templates',
  'bookmarks',
  'all',
];

/** 本地数据卡片的三行统计文案（含上传续传记录）。 */
export function localDataSummaryLines(
  summary: LocalDataSummary,
  t: TranslateFn,
): string[] {
  const params: TranslationParams = {
    drafts: summary.drafts,
    templates: summary.templates,
    bookmarks: summary.bookmarks,
    tags: summary.tags,
    taggedSessions: summary.taggedSessions,
    outbox: summary.outbox,
    uploadResumes: summary.uploadResumes,
  };
  return [
    t('settings.localData.line1', params),
    t('settings.localData.line2', params),
    t('settings.localData.line3', params),
  ];
}

/**
 * 清理按钮是否可用（不含 busy/未加载条件）：
 * 对应计数为 0 时禁用；「清理全部本地数据」把上传续传记录也计入。
 */
export function canClearLocalData(
  kind: LocalClearKind,
  summary: LocalDataSummary,
): boolean {
  if (kind === 'drafts') {
    return summary.drafts > 0;
  }
  if (kind === 'templates') {
    return summary.templates > 0;
  }
  if (kind === 'bookmarks') {
    return summary.bookmarks > 0 || summary.taggedSessions > 0;
  }
  return (
    summary.drafts +
      summary.templates +
      summary.bookmarks +
      summary.taggedSessions +
      summary.uploadResumes >
    0
  );
}

export function localClearActionKey(kind: LocalClearKind): TranslationKey {
  if (kind === 'drafts') {
    return 'settings.localData.clearDrafts';
  }
  if (kind === 'templates') {
    return 'settings.localData.clearTemplates';
  }
  if (kind === 'bookmarks') {
    return 'settings.localData.clearBookmarks';
  }
  return 'settings.localData.clearAll';
}

export function localClearSuccessKey(kind: LocalClearKind): TranslationKey {
  if (kind === 'drafts') {
    return 'settings.localData.clearedDrafts';
  }
  if (kind === 'templates') {
    return 'settings.localData.clearedTemplates';
  }
  if (kind === 'bookmarks') {
    return 'settings.localData.clearedBookmarks';
  }
  return 'settings.localData.clearedAll';
}

export interface LocalClearConfirm {
  titleKey: TranslationKey;
  messageKey: TranslationKey;
  params: TranslationParams;
}

/** 清理确认弹窗的标题/正文 key 与参数（含上传续传记录数量）。 */
export function localClearConfirm(
  kind: LocalClearKind,
  summary: LocalDataSummary,
): LocalClearConfirm {
  const params: TranslationParams = {
    drafts: summary.drafts,
    templates: summary.templates,
    bookmarks: summary.bookmarks,
    tags: summary.tags,
    taggedSessions: summary.taggedSessions,
    uploadResumes: summary.uploadResumes,
  };
  if (kind === 'drafts') {
    return {
      titleKey: 'settings.localData.confirmDraftsTitle',
      messageKey: 'settings.localData.confirmDrafts',
      params,
    };
  }
  if (kind === 'templates') {
    return {
      titleKey: 'settings.localData.confirmTemplatesTitle',
      messageKey: 'settings.localData.confirmTemplates',
      params,
    };
  }
  if (kind === 'bookmarks') {
    return {
      titleKey: 'settings.localData.confirmBookmarksTitle',
      messageKey: 'settings.localData.confirmBookmarks',
      params,
    };
  }
  return {
    titleKey: 'settings.localData.confirmAllTitle',
    messageKey: 'settings.localData.confirmAll',
    params,
  };
}
