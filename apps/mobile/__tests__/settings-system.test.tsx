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

const mockUseApp = jest.fn(() => ({
  active: null as unknown,
  client: null as unknown,
}));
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
import { Linking } from 'react-native';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  createPermissionService,
  storagePermissionPolicy,
} from '../src/core/permissions';
import { translate } from '../src/i18n';
import { NOTIFICATION_CHANNEL_IDS } from '../src/native/system';
import type { SystemNative } from '../src/native/types';
import { NotificationSettingsScreen } from '../src/screens/NotificationSettingsScreen';
import { PrivacyScreen } from '../src/screens/PrivacyScreen';
import { UpdateScreen } from '../src/screens/UpdateScreen';
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  OTA_MANIFEST_URL_KEY,
  evaluateUpdateManifest,
  formatBytes,
  loadUpdateManifestUrl,
  otaErrorInfo,
  parseUpdateManifest,
  progressPercent,
  safeApkFileName,
  saveUpdateManifestUrl,
  validateApkVerify,
} from '../src/screens/settings/otaModel';
import {
  createNativePermissionAdapter,
  mapNativePermissionState,
  nativePermissionType,
} from '../src/screens/settings/permissionAdapter';
import {
  NOTIFICATION_CHANNEL_DEFS,
  NOTIFICATION_PREFS_KEY,
  WIDGET_CONFIG_KEY,
  loadNotificationPrefs,
  loadWidgetConfig,
  normalizeNotificationPrefs,
  normalizeWidgetConfig,
  parseNotificationPrefs,
  parseWidgetConfig,
  permissionGuideKey,
  permissionStatusLabelKey,
  permissionTitleKey,
  saveNotificationPrefs,
  saveWidgetConfig,
  widgetDataFromConfig,
} from '../src/screens/settings/systemSettingsModel';
import { ThemeProvider } from '../src/theme';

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

function fakeNative(overrides: Partial<Record<string, unknown>> = {}): SystemNative {
  return {
    available: true,
    permissions: {
      getState: jest.fn(async (type: string) =>
        type === 'notifications' ? 'prompt' : 'denied',
      ),
      request: jest.fn(async () => 'granted'),
    },
    ota: {
      openUnknownSourcesSettings: jest.fn(async () => undefined),
    },
    notifications: {
      getPermissionStatus: jest.fn(async () => 'prompt'),
      show: jest.fn(async () => 1),
    },
    keepAlive: {
      start: jest.fn(async () => true),
      stop: jest.fn(async () => undefined),
      isRunning: jest.fn(async () => false),
    },
    widget: {
      isSupported: true,
      update: jest.fn(async () => true),
      getData: jest.fn(async () => null),
      refresh: jest.fn(async () => undefined),
    },
    ...overrides,
  } as unknown as SystemNative;
}

describe('permission adapter and service integration', () => {
  test('maps native permission ids and states without faking results', async () => {
    expect(nativePermissionType('notifications')).toBe('notifications');
    expect(nativePermissionType('storage')).toBe('storage');
    expect(nativePermissionType('installUnknownApps')).toBe('installPackages');
    expect(nativePermissionType('batteryOptimization')).toBe(
      'batteryOptimization',
    );
    expect(mapNativePermissionState('granted')).toBe('granted');
    expect(mapNativePermissionState('denied')).toBe('denied');
    expect(mapNativePermissionState('prompt')).toBe('denied');
    expect(mapNativePermissionState('unavailable')).toBe('unavailable');

    const native = fakeNative();
    const adapter = createNativePermissionAdapter(native);
    expect(adapter.isReady()).toBe(true);
    await expect(adapter.getStatus('notifications')).resolves.toBe('denied');
    await expect(adapter.request('batteryOptimization')).resolves.toBe(
      'granted',
    );
    expect(native.permissions.request).toHaveBeenCalledWith(
      'batteryOptimization',
    );
    await expect(adapter.openSettings!('installUnknownApps')).resolves.toBe(
      true,
    );
    expect(native.ota.openUnknownSourcesSettings).toHaveBeenCalledTimes(1);
  });

  test('openSettings uses system settings and degrades on failure', async () => {
    const native = fakeNative();
    const adapter = createNativePermissionAdapter(native);
    const original = (Linking as unknown as { openSettings?: unknown })
      .openSettings;
    const openSettings = jest.fn(async () => undefined);
    (Linking as unknown as { openSettings: unknown }).openSettings =
      openSettings;
    try {
      await expect(adapter.openSettings!('notifications')).resolves.toBe(true);
      expect(openSettings).toHaveBeenCalledTimes(1);
      await expect(adapter.openSettings!('batteryOptimization')).resolves.toBe(
        true,
      );
      expect(native.permissions.request).toHaveBeenCalledWith(
        'batteryOptimization',
      );
      openSettings.mockRejectedValueOnce(new Error('no settings'));
      await expect(adapter.openSettings!('notifications')).resolves.toBe(false);
    } finally {
      (Linking as unknown as { openSettings?: unknown }).openSettings = original;
    }
  });

  test('service applies storage API<=28 policy and degrades without bridge', async () => {
    expect(
      storagePermissionPolicy({ os: 'android', version: 28 }).required,
    ).toBe(true);
    expect(
      storagePermissionPolicy({ os: 'android', version: 29 }).required,
    ).toBe(false);

    const native = fakeNative();
    const adapter = createNativePermissionAdapter(native);
    const android34 = createPermissionService(adapter, {
      os: 'android',
      version: 34,
    });
    await expect(android34.getStatus('storage')).resolves.toMatchObject({
      status: 'not-required',
      reason: 'android-mediastore',
    });
    await expect(android34.request('notifications')).resolves.toMatchObject({
      status: 'granted',
      canRequest: false,
    });

    const android28 = createPermissionService(adapter, {
      os: 'android',
      version: 28,
    });
    await expect(android28.getStatus('storage')).resolves.toMatchObject({
      status: 'denied',
      degraded: false,
    });

    const ios = createPermissionService(adapter, { os: 'ios', version: 17 });
    await expect(ios.getStatus('installUnknownApps')).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'unsupported-platform',
    });

    const degradedAdapter = createNativePermissionAdapter(
      fakeNative({ available: false }),
    );
    const degraded = createPermissionService(degradedAdapter, {
      os: 'android',
      version: 28,
    });
    const all = await degraded.getAllStatuses();
    expect(all).toHaveLength(4);
    for (const result of all) {
      expect(result).toMatchObject({
        status: 'unavailable',
        degraded: true,
        canRequest: false,
      });
    }
  });

  test('permission labels and guides exist in both languages', () => {
    for (const status of [
      'granted',
      'denied',
      'not-required',
      'unavailable',
      'unknown',
    ] as const) {
      const key = permissionStatusLabelKey(status);
      expect(translate('zh-CN', key)).not.toBe(key);
      expect(translate('en', key)).not.toBe(key);
    }
    for (const id of [
      'notifications',
      'storage',
      'installUnknownApps',
      'batteryOptimization',
    ] as const) {
      for (const key of [permissionTitleKey(id), permissionGuideKey(id)]) {
        expect(translate('zh-CN', key)).not.toBe(key);
        expect(translate('en', key)).not.toBe(key);
      }
    }
  });
});

describe('notification preferences and widget config', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.removeItem(NOTIFICATION_PREFS_KEY);
    await AsyncStorage.removeItem(WIDGET_CONFIG_KEY);
  });

  test('notification prefs default, normalize, persist and tolerate errors', async () => {
    expect(parseNotificationPrefs(null)).toEqual({
      enabled: true,
      channels: { default: true, downloads: true, keepAlive: true },
    });
    expect(parseNotificationPrefs('{bad')).toEqual(
      normalizeNotificationPrefs(null),
    );
    expect(
      normalizeNotificationPrefs({
        enabled: false,
        channels: { downloads: false, default: 'nope' },
      }),
    ).toEqual({
      enabled: false,
      channels: { default: true, downloads: false, keepAlive: true },
    });
    await saveNotificationPrefs({
      enabled: false,
      channels: { default: false, downloads: true, keepAlive: false },
    });
    expect(await loadNotificationPrefs()).toEqual({
      enabled: false,
      channels: { default: false, downloads: true, keepAlive: false },
    });
    expect(NOTIFICATION_CHANNEL_DEFS.map(item => item.channelId)).toEqual([
      NOTIFICATION_CHANNEL_IDS.default,
      NOTIFICATION_CHANNEL_IDS.downloads,
      NOTIFICATION_CHANNEL_IDS.keepAlive,
    ]);
    for (const def of NOTIFICATION_CHANNEL_DEFS) {
      expect(translate('zh-CN', def.labelKey)).not.toBe(def.labelKey);
      expect(translate('en', def.hintKey)).not.toBe(def.hintKey);
    }
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk full'),
    );
    await expect(saveNotificationPrefs(normalizeNotificationPrefs(null))).rejects.toThrow(
      'disk full',
    );
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(
      new Error('read failed'),
    );
    expect(await loadNotificationPrefs()).toEqual(
      normalizeNotificationPrefs(null),
    );
  });

  test('widget config persists and builds widget data', async () => {
    expect(parseWidgetConfig(null)).toEqual({
      host: '',
      session: '',
      status: '',
      offline: false,
    });
    expect(parseWidgetConfig('not json')).toEqual({
      host: '',
      session: '',
      status: '',
      offline: false,
    });
    expect(
      normalizeWidgetConfig({ host: 'h', session: 's', offline: true }),
    ).toEqual({ host: 'h', session: 's', status: '', offline: true });
    await saveWidgetConfig({
      host: ' 100.64.0.1 ',
      session: ' sess ',
      status: ' idle ',
      offline: true,
    });
    expect(await loadWidgetConfig()).toEqual({
      host: ' 100.64.0.1 ',
      session: ' sess ',
      status: ' idle ',
      offline: true,
    });
    const data = widgetDataFromConfig({
      host: ' 100.64.0.1 ',
      session: ' sess ',
      status: ' idle ',
      offline: true,
    });
    expect(data).toMatchObject({
      host: '100.64.0.1',
      session: 'sess',
      status: 'idle',
      offline: true,
    });
    expect(typeof data.updatedAt).toBe('number');
  });

  test('screens call the T3 native bridge APIs', () => {
    const notify = readSource('src/screens/NotificationSettingsScreen.tsx');
    expect(notify).toContain('systemNative.permissions.getState');
    expect(notify).toContain('systemNative.permissions.request');
    expect(notify).toContain('systemNative.notifications.getPermissionStatus');
    expect(notify).toContain('systemNative.notifications.show');
    expect(notify).toContain('systemNative.keepAlive.isRunning');
    expect(notify).toContain('systemNative.keepAlive.start');
    expect(notify).toContain('systemNative.keepAlive.stop');
    expect(notify).toContain('systemNative.widget.isSupported');
    expect(notify).toContain('systemNative.widget.update');
    expect(notify).toContain('systemNative.widget.refresh');
    const privacy = readSource('src/screens/PrivacyScreen.tsx');
    expect(privacy).toContain('createNativePermissionAdapter');
    expect(privacy).toContain('setPermissionAdapter');
    expect(privacy).toContain('getPermissionService');
    const update = readSource('src/screens/UpdateScreen.tsx');
    expect(update).toContain('systemNative.ota.onProgress');
    expect(update).toContain('systemNative.ota.downloadApk');
    expect(update).toContain('systemNative.ota.cancelDownload');
    expect(update).toContain('systemNative.ota.verifyApk');
    expect(update).toContain('systemNative.ota.getInstallerStatus');
    expect(update).toContain('systemNative.ota.openUnknownSourcesSettings');
    expect(update).toContain('systemNative.ota.installApk');
  });
});

describe('OTA manifest, verification and error model', () => {
  const sha = 'a'.repeat(64);
  const cert = 'b'.repeat(64);
  const validManifest = {
    versionCode: 600,
    versionName: '0.5.179',
    apkUrl: 'https://example.test/app.apk',
    sha256: sha.toUpperCase(),
    size: 2 * 1024 * 1024,
    channel: 'stable',
    minVersionCode: 590,
    certSha256: cert,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.removeItem(OTA_MANIFEST_URL_KEY);
  });

  test('parses manifest and validates fields', () => {
    const parsed = parseUpdateManifest(validManifest);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.manifest.sha256).toBe(sha);
      expect(parsed.manifest.certSha256).toBe(cert);
      expect(parsed.manifest.size).toBe(2 * 1024 * 1024);
    }
    expect(parseUpdateManifest(null)).toEqual({
      ok: false,
      key: 'ota.error.invalidManifest',
    });
    expect(parseUpdateManifest([])).toEqual({
      ok: false,
      key: 'ota.error.invalidManifest',
    });
    expect(
      parseUpdateManifest({ ...validManifest, versionCode: 0 }),
    ).toEqual({ ok: false, key: 'ota.error.invalidVersion' });
    expect(
      parseUpdateManifest({ ...validManifest, versionName: ' ' }),
    ).toEqual({ ok: false, key: 'ota.error.invalidVersion' });
    expect(
      parseUpdateManifest({ ...validManifest, apkUrl: 'file:///tmp/a.apk' }),
    ).toEqual({ ok: false, key: 'ota.error.invalidUrl' });
    expect(
      parseUpdateManifest({ ...validManifest, sha256: 'xyz' }),
    ).toEqual({ ok: false, key: 'ota.error.invalidHash' });
    expect(
      parseUpdateManifest({ ...validManifest, size: -1 }),
    ).toEqual({ ok: false, key: 'ota.error.invalidSize' });
    expect(
      parseUpdateManifest({ ...validManifest, certSha256: 'bad' }),
    ).toEqual({ ok: false, key: 'ota.error.invalidCert' });
    expect(
      parseUpdateManifest({ ...validManifest, minVersionCode: -2 }),
    ).toEqual({ ok: false, key: 'ota.error.invalidVersion' });
  });

  test('enforces monotonic versionCode and minVersionCode', () => {
    const manifest = {
      versionCode: 600,
      versionName: '0.5.179',
      apkUrl: 'https://example.test/app.apk',
      sha256: sha,
      minVersionCode: 590,
    };
    expect(evaluateUpdateManifest(manifest, 600)).toEqual({
      kind: 'up-to-date',
    });
    expect(evaluateUpdateManifest(manifest, 601)).toEqual({
      kind: 'up-to-date',
    });
    expect(evaluateUpdateManifest(manifest, 599)).toEqual({ kind: 'update' });
    expect(evaluateUpdateManifest(manifest, 580)).toEqual({
      kind: 'incompatible',
      minVersionCode: 590,
    });
  });

  test('validates APK package, version, hash and certificate', () => {
    const manifest = {
      versionCode: 600,
      versionName: '0.5.179',
      apkUrl: 'https://example.test/app.apk',
      sha256: sha,
      certSha256: cert,
    };
    const ok = {
      path: '/tmp/a.apk',
      sha256: sha,
      size: 100,
      packageName: 'com.dsh.mobile',
      versionCode: 600,
      versionName: '0.5.179',
      signerSha256: [cert],
      hashMatches: true,
      certificateMatches: true,
    };
    expect(validateApkVerify(ok, manifest)).toEqual({ ok: true });
    expect(
      validateApkVerify({ ...ok, packageName: 'com.other' }, manifest),
    ).toEqual({ ok: false, key: 'ota.error.packageMismatch' });
    expect(
      validateApkVerify({ ...ok, versionCode: 601 }, manifest),
    ).toEqual({ ok: false, key: 'ota.error.versionMismatch' });
    expect(
      validateApkVerify({ ...ok, hashMatches: false }, manifest),
    ).toEqual({ ok: false, key: 'ota.error.hashMismatch' });
    expect(
      validateApkVerify(
        { ...ok, sha256: 'c'.repeat(64), hashMatches: null },
        manifest,
      ),
    ).toEqual({ ok: false, key: 'ota.error.hashMismatch' });
    expect(
      validateApkVerify({ ...ok, certificateMatches: false }, manifest),
    ).toEqual({ ok: false, key: 'ota.error.certMismatch' });
    expect(
      validateApkVerify(
        { ...ok, signerSha256: ['c'.repeat(64)], certificateMatches: null },
        manifest,
      ),
    ).toEqual({ ok: false, key: 'ota.error.certMismatch' });
    const withoutCert = { ...manifest };
    delete (withoutCert as { certSha256?: string }).certSha256;
    expect(
      validateApkVerify(
        { ...ok, certificateMatches: null, signerSha256: [cert] },
        withoutCert,
      ),
    ).toEqual({ ok: true });
    expect(
      validateApkVerify(
        { ...ok, certificateMatches: null, signerSha256: [] },
        withoutCert,
      ),
    ).toEqual({ ok: false, key: 'ota.error.certMismatch' });
  });

  test('maps OTA error codes and offline/network failures', () => {
    expect(otaErrorInfo({ code: 'E_UNSUPPORTED' })).toEqual({
      key: 'ota.error.unsupported',
    });
    expect(otaErrorInfo({ code: 'E_UNKNOWN_SOURCES' })).toEqual({
      key: 'ota.error.unknownSources',
    });
    expect(otaErrorInfo({ code: 'E_HASH_MISMATCH' })).toEqual({
      key: 'ota.error.hashMismatch',
    });
    expect(otaErrorInfo({ code: 'E_CERT_MISMATCH' })).toEqual({
      key: 'ota.error.certMismatch',
    });
    expect(otaErrorInfo({ code: 'E_PACKAGE_MISMATCH' })).toEqual({
      key: 'ota.error.packageMismatch',
    });
    expect(otaErrorInfo({ code: 'E_INVALID_HASH' })).toEqual({
      key: 'ota.error.invalidHash',
    });
    expect(otaErrorInfo({ code: 'E_INVALID_CERT' })).toEqual({
      key: 'ota.error.invalidCert',
    });
    expect(otaErrorInfo({ code: 'E_CANCELLED' })).toEqual({
      key: 'ota.download.cancelled',
      cancelled: true,
    });
    expect(otaErrorInfo({ code: 'E_HTTP' })).toEqual({
      key: 'ota.error.http',
    });
    expect(otaErrorInfo({ code: 'E_DOWNLOAD' })).toEqual({
      key: 'ota.error.download',
    });
    expect(otaErrorInfo(new TypeError('Network request failed'))).toEqual({
      key: 'ota.error.offline',
      offline: true,
    });
    expect(otaErrorInfo(new Error('something else'))).toEqual({
      key: 'ota.error.failed',
    });
  });

  test('formats progress, bytes and file names', () => {
    expect(progressPercent(50, 100)).toBe(50);
    expect(progressPercent(200, 100)).toBe(100);
    expect(progressPercent(undefined, 100)).toBeNull();
    expect(progressPercent(1, 0)).toBeNull();
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(safeApkFileName('0.5.179 beta/1')).toBe(
      'aihub-0.5.179_beta_1.apk',
    );
  });

  test('persists valid manifest URL only', async () => {
    expect(await loadUpdateManifestUrl()).toBe(DEFAULT_UPDATE_MANIFEST_URL);
    await saveUpdateManifestUrl('https://mirror.example.test/release.json');
    expect(await loadUpdateManifestUrl()).toBe(
      'https://mirror.example.test/release.json',
    );
    await saveUpdateManifestUrl('ftp://bad.example.test/x');
    expect(await loadUpdateManifestUrl()).toBe(
      'https://mirror.example.test/release.json',
    );
    await AsyncStorage.setItem(OTA_MANIFEST_URL_KEY, 'not a url');
    expect(await loadUpdateManifestUrl()).toBe(DEFAULT_UPDATE_MANIFEST_URL);
  });
});

describe('system settings screens render with theme and i18n', () => {
  test('NotificationSettingsScreen renders each section', () => {
    mockUseApp.mockReturnValue({ active: null, client: null });
    mockRouteParams = { section: 'notifications' };
    const notifications = renderToStaticMarkup(
      <ThemeProvider>
        <NotificationSettingsScreen />
      </ThemeProvider>,
    );
    expect(notifications).toContain('Notification settings');
    expect(notifications).toContain('Notification permission');

    mockRouteParams = { section: 'keepalive' };
    const keepalive = renderToStaticMarkup(
      <ThemeProvider>
        <NotificationSettingsScreen />
      </ThemeProvider>,
    );
    expect(keepalive).toContain('Background keep-alive');
    expect(keepalive).toContain('Off by default');

    mockRouteParams = { section: 'widget' };
    const widget = renderToStaticMarkup(
      <ThemeProvider>
        <NotificationSettingsScreen />
      </ThemeProvider>,
    );
    expect(widget).toContain('Home screen widget');
    expect(widget).toContain('Unsupported');
    mockRouteParams = {};
  });

  test('PrivacyScreen renders permissions, local data, threads and statement', () => {
    mockRouteParams = { section: 'permissions' };
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <PrivacyScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('Permissions &amp; privacy');
    expect(html).toContain('System permissions');
    expect(html).toContain('Local data');
    expect(html).toContain('Feedback thread records');
    expect(html).toContain('Privacy statement');
    expect(html).toContain('0 feedback thread record(s) on this device');
    mockRouteParams = {};
  });

  test('UpdateScreen renders current version and manifest URL card', () => {
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <UpdateScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('Check for updates');
    expect(html).toContain('Current version');
    expect(html).toContain('Version 0.5.178 (build 597)');
    expect(html).toContain('Update URL');
    expect(html).toContain('No update check yet.');
  });
});
