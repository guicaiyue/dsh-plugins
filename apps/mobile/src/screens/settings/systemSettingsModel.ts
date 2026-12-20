/**
 * 系统设置（通知偏好 / 小组件配置 / 权限）的本地模型。
 * 通知偏好与小组件配置持久化在 AsyncStorage，容错读取、写失败向上抛。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { TranslationKey } from '../../i18n';
import { NOTIFICATION_CHANNEL_IDS } from '../../native/system';
import type { WidgetData } from '../../native/types';
import type { PermissionId, PermissionStatus } from '../../core/permissions';

export const NOTIFICATION_PREFS_KEY = 'dsh.mobile.notificationPrefs.v1';
export const WIDGET_CONFIG_KEY = 'dsh.mobile.widgetConfig.v1';

export type NotificationChannelKey = 'default' | 'downloads' | 'keepAlive';

export interface NotificationPrefs {
  enabled: boolean;
  channels: Record<NotificationChannelKey, boolean>;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  enabled: true,
  channels: {
    default: true,
    downloads: true,
    keepAlive: true,
  },
};

export interface NotificationChannelDef {
  key: NotificationChannelKey;
  channelId: string;
  labelKey: TranslationKey;
  hintKey: TranslationKey;
}

export const NOTIFICATION_CHANNEL_DEFS: NotificationChannelDef[] = [
  {
    key: 'default',
    channelId: NOTIFICATION_CHANNEL_IDS.default,
    labelKey: 'notifySettings.channel.default',
    hintKey: 'notifySettings.channel.defaultHint',
  },
  {
    key: 'downloads',
    channelId: NOTIFICATION_CHANNEL_IDS.downloads,
    labelKey: 'notifySettings.channel.downloads',
    hintKey: 'notifySettings.channel.downloadsHint',
  },
  {
    key: 'keepAlive',
    channelId: NOTIFICATION_CHANNEL_IDS.keepAlive,
    labelKey: 'notifySettings.channel.keepAlive',
    hintKey: 'notifySettings.channel.keepAliveHint',
  },
];

export function normalizeNotificationPrefs(raw: unknown): NotificationPrefs {
  const source =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const channels =
    source.channels && typeof source.channels === 'object'
      ? (source.channels as Record<string, unknown>)
      : {};
  const bool = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;
  return {
    enabled: bool(source.enabled, DEFAULT_NOTIFICATION_PREFS.enabled),
    channels: {
      default: bool(
        channels.default,
        DEFAULT_NOTIFICATION_PREFS.channels.default,
      ),
      downloads: bool(
        channels.downloads,
        DEFAULT_NOTIFICATION_PREFS.channels.downloads,
      ),
      keepAlive: bool(
        channels.keepAlive,
        DEFAULT_NOTIFICATION_PREFS.channels.keepAlive,
      ),
    },
  };
}

export function parseNotificationPrefs(raw: string | null): NotificationPrefs {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return normalizeNotificationPrefs(null);
  }
  try {
    return normalizeNotificationPrefs(JSON.parse(raw));
  } catch {
    return normalizeNotificationPrefs(null);
  }
}

export async function loadNotificationPrefs(): Promise<NotificationPrefs> {
  try {
    return parseNotificationPrefs(
      await AsyncStorage.getItem(NOTIFICATION_PREFS_KEY),
    );
  } catch {
    return normalizeNotificationPrefs(null);
  }
}

export async function saveNotificationPrefs(
  prefs: NotificationPrefs,
): Promise<void> {
  await AsyncStorage.setItem(
    NOTIFICATION_PREFS_KEY,
    JSON.stringify(normalizeNotificationPrefs(prefs)),
  );
}

export interface WidgetConfig {
  host: string;
  session: string;
  status: string;
  offline: boolean;
}

export const DEFAULT_WIDGET_CONFIG: WidgetConfig = {
  host: '',
  session: '',
  status: '',
  offline: false,
};

export function normalizeWidgetConfig(raw: unknown): WidgetConfig {
  const source =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    host: text(source.host),
    session: text(source.session),
    status: text(source.status),
    offline: source.offline === true,
  };
}

export function parseWidgetConfig(raw: string | null): WidgetConfig {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ...DEFAULT_WIDGET_CONFIG };
  }
  try {
    return normalizeWidgetConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WIDGET_CONFIG };
  }
}

export async function loadWidgetConfig(): Promise<WidgetConfig> {
  try {
    return parseWidgetConfig(await AsyncStorage.getItem(WIDGET_CONFIG_KEY));
  } catch {
    return { ...DEFAULT_WIDGET_CONFIG };
  }
}

export async function saveWidgetConfig(config: WidgetConfig): Promise<void> {
  await AsyncStorage.setItem(
    WIDGET_CONFIG_KEY,
    JSON.stringify(normalizeWidgetConfig(config)),
  );
}

export function widgetDataFromConfig(config: WidgetConfig): WidgetData {
  return {
    host: config.host.trim(),
    session: config.session.trim(),
    status: config.status.trim(),
    offline: config.offline,
    updatedAt: Date.now(),
  };
}

export function permissionStatusLabelKey(status: PermissionStatus): TranslationKey {
  switch (status) {
    case 'granted':
      return 'permissions.status.granted';
    case 'denied':
      return 'permissions.status.denied';
    case 'not-required':
      return 'permissions.status.notRequired';
    case 'unavailable':
      return 'permissions.status.unavailable';
    default:
      return 'permissions.status.unknown';
  }
}

export function permissionTitleKey(id: PermissionId): TranslationKey {
  switch (id) {
    case 'notifications':
      return 'permissions.notifications';
    case 'storage':
      return 'permissions.storage';
    case 'installUnknownApps':
      return 'permissions.installUnknownApps';
    case 'batteryOptimization':
      return 'permissions.batteryOptimization';
  }
}

export function permissionGuideKey(id: PermissionId): TranslationKey {
  switch (id) {
    case 'notifications':
      return 'privacy.guide.notifications';
    case 'storage':
      return 'privacy.guide.storage';
    case 'installUnknownApps':
      return 'privacy.guide.installUnknownApps';
    case 'batteryOptimization':
      return 'privacy.guide.batteryOptimization';
  }
}
