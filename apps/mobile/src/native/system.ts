/**
 * 原生系统桥（DshSystem）稳定 JS API。
 *
 * 设计约定：
 * - 所有原生能力在 Android 上由 `DshSystemModule`（Kotlin）实现；iOS 最小实现/降级后仍暴露相同 API。
 * - 没有原生模块（Jest、Web、iOS 降级）时自动回退到 mock 实现，`available` 为 false，
 *   通知/分享/下载/保活/权限/小组件在内存中模拟，OTA 安装类操作抛出 `E_UNSUPPORTED`。
 * - 原生事件（通知点击、接收分享、下载进度、OTA 进度）统一由这里转换成稳定类型后再回调。
 */

import { NativeModules, Platform } from 'react-native';

import { createLocalEventBus, createNativeEventBus } from './events';
import { createMockSystemModules } from './mock';
import type {
  ApkDownloadOptions,
  ApkDownloadResult,
  ApkInstallResult,
  ApkVerifyOptions,
  ApkVerifyResult,
  DownloadProgressEvent,
  DownloadResult,
  InstallerStatus,
  NativeEventModule,
  NotificationClickPayload,
  NotificationPermissionStatus,
  NotificationModule,
  OtaModule,
  OtaProgressEvent,
  PermissionsModule,
  ReceivedShareModule,
  SharedFile,
  SharedPayload,
  SharedPayloadKind,
  ShareModule,
  SystemNative,
  SystemPermissionState,
  WidgetData,
  WidgetModule,
  DownloaderModule,
  KeepAliveModule,
} from './types';

export * from './types';
export { createMockSystemModules } from './mock';
export type { MockSystemOptions, SystemModules } from './mock';

/** 与 Android DshNotifications / KeepAliveService 中预置渠道 id 保持一致。 */
export const NOTIFICATION_CHANNEL_IDS = {
  default: 'dsh_default',
  downloads: 'dsh_downloads',
  keepAlive: 'dsh_keepalive',
} as const;

export interface CreateSystemNativeOptions {
  nativeModule?: NativeEventModule | null;
  platform?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseDataJson(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function unsupportedError(operation: string): Error & { code: string } {
  const error = new Error(`当前环境不支持原生方法：${operation}`) as Error & { code: string };
  error.code = 'E_UNSUPPORTED';
  return error;
}

const NOTIFICATION_STATUSES: NotificationPermissionStatus[] = [
  'granted',
  'denied',
  'prompt',
  'unavailable',
];

function normalizeNotificationPermission(value: unknown): NotificationPermissionStatus {
  return typeof value === 'string' &&
    (NOTIFICATION_STATUSES as string[]).includes(value)
    ? (value as NotificationPermissionStatus)
    : 'unavailable';
}

const PERMISSION_STATES: SystemPermissionState[] = [
  'granted',
  'denied',
  'prompt',
  'unavailable',
];

function normalizePermissionState(value: unknown): SystemPermissionState {
  return typeof value === 'string' && (PERMISSION_STATES as string[]).includes(value)
    ? (value as SystemPermissionState)
    : 'unavailable';
}

function normalizeNotificationClick(raw: unknown): NotificationClickPayload | null {
  if (!isRecord(raw)) return null;
  const id = asFiniteNumber(raw.id) ?? (typeof raw.id === 'string' ? Number(raw.id) : NaN);
  if (!Number.isFinite(id)) return null;
  let data: Record<string, unknown> | undefined;
  if (isRecord(raw.data)) {
    data = raw.data;
  } else {
    data = parseDataJson(raw.dataJson);
  }
  return data ? { id, data } : { id };
}

const SHARED_KINDS: SharedPayloadKind[] = ['text', 'file', 'files', 'mixed', 'unknown'];

function normalizeSharedFile(raw: unknown): SharedFile {
  if (!isRecord(raw)) {
    return { uri: '', name: '', mimeType: 'application/octet-stream' };
  }
  const file: SharedFile = {
    uri: asString(raw.uri),
    name: asString(raw.name),
    mimeType: asString(raw.mimeType, 'application/octet-stream'),
  };
  const size = asFiniteNumber(raw.size);
  if (size !== undefined) file.size = size;
  if (typeof raw.localPath === 'string') {
    file.localPath = raw.localPath;
  } else if (raw.localPath === null) {
    file.localPath = null;
  }
  return file;
}

function normalizeSharedPayload(raw: unknown): SharedPayload | null {
  if (!isRecord(raw)) return null;
  const kind =
    typeof raw.kind === 'string' && (SHARED_KINDS as string[]).includes(raw.kind)
      ? (raw.kind as SharedPayloadKind)
      : 'unknown';
  const payload: SharedPayload = {
    id: asString(raw.id),
    kind,
    files: Array.isArray(raw.files) ? raw.files.map(normalizeSharedFile) : [],
    receivedAt: asFiniteNumber(raw.receivedAt) ?? Date.now(),
    source: asString(raw.source, 'intent'),
  };
  if (typeof raw.text === 'string') payload.text = raw.text;
  if (typeof raw.subject === 'string') payload.subject = raw.subject;
  if (typeof raw.mimeType === 'string') payload.mimeType = raw.mimeType;
  return payload;
}

function normalizeSharedPayloads(raw: unknown): SharedPayload[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeSharedPayload)
    .filter((payload): payload is SharedPayload => payload !== null);
}

function normalizeDownloadResult(raw: unknown): DownloadResult {
  const record = isRecord(raw) ? raw : {};
  const result: DownloadResult = {
    id: asString(record.id),
    uri: asString(record.uri),
    fileName: asString(record.fileName),
    mimeType: asString(record.mimeType, 'application/octet-stream'),
    bytes: asFiniteNumber(record.bytes) ?? 0,
  };
  if (typeof record.path === 'string') {
    result.path = record.path;
  } else if (record.path === null) {
    result.path = null;
  }
  return result;
}

const DOWNLOAD_PHASES: DownloadProgressEvent['phase'][] = [
  'start',
  'progress',
  'completed',
  'error',
  'cancelled',
];

function normalizeDownloadEvent(raw: unknown): DownloadProgressEvent | null {
  if (!isRecord(raw)) return null;
  const phase = asString(raw.phase) as DownloadProgressEvent['phase'];
  if (!DOWNLOAD_PHASES.includes(phase)) return null;
  const id = asString(raw.id);
  if (!id) return null;
  const event: DownloadProgressEvent = { id, phase };
  const bytes = asFiniteNumber(raw.bytes);
  const total = asFiniteNumber(raw.total);
  if (bytes !== undefined) event.bytes = bytes;
  if (total !== undefined) event.total = total;
  if (typeof raw.fileName === 'string') event.fileName = raw.fileName;
  if (typeof raw.uri === 'string') event.uri = raw.uri;
  if (typeof raw.path === 'string') event.path = raw.path;
  if (typeof raw.message === 'string') event.message = raw.message;
  return event;
}

const OTA_PHASES: OtaProgressEvent['phase'][] = ['start', 'progress', 'completed', 'error'];

function normalizeOtaProgress(raw: unknown): OtaProgressEvent | null {
  if (!isRecord(raw)) return null;
  const phase = asString(raw.phase) as OtaProgressEvent['phase'];
  if (!OTA_PHASES.includes(phase)) return null;
  const taskId = asString(raw.taskId);
  if (!taskId) return null;
  const event: OtaProgressEvent = { taskId, phase };
  const bytes = asFiniteNumber(raw.bytes);
  const total = asFiniteNumber(raw.total);
  if (bytes !== undefined) event.bytes = bytes;
  if (total !== undefined) event.total = total;
  if (typeof raw.message === 'string') event.message = raw.message;
  return event;
}

function normalizeApkDownloadResult(raw: unknown): ApkDownloadResult {
  const record = isRecord(raw) ? raw : {};
  return {
    taskId: asString(record.taskId),
    path: asString(record.path),
    fileName: asString(record.fileName),
    size: asFiniteNumber(record.size) ?? 0,
    sha256: asString(record.sha256),
    verified: record.verified === true,
  };
}

function normalizeApkVerifyResult(raw: unknown): ApkVerifyResult {
  const record = isRecord(raw) ? raw : {};
  const signerSha256 = Array.isArray(record.signerSha256)
    ? record.signerSha256.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    path: asString(record.path),
    sha256: asString(record.sha256),
    size: asFiniteNumber(record.size) ?? 0,
    packageName: typeof record.packageName === 'string' ? record.packageName : null,
    versionCode: asFiniteNumber(record.versionCode) ?? null,
    versionName: typeof record.versionName === 'string' ? record.versionName : null,
    signerSha256,
    hashMatches: typeof record.hashMatches === 'boolean' ? record.hashMatches : null,
    certificateMatches:
      typeof record.certificateMatches === 'boolean' ? record.certificateMatches : null,
  };
}

function normalizeInstallerStatus(raw: unknown): InstallerStatus {
  const record = isRecord(raw) ? raw : {};
  return {
    canInstall: record.canInstall === true,
    unknownSourcesAllowed: record.unknownSourcesAllowed === true,
    packageName: asString(record.packageName),
    versionCode: asFiniteNumber(record.versionCode) ?? 0,
    versionName: asString(record.versionName),
  };
}

function normalizeWidgetData(raw: unknown): WidgetData | null {
  if (!isRecord(raw)) return null;
  const data: WidgetData = {};
  if (typeof raw.host === 'string') data.host = raw.host;
  if (typeof raw.session === 'string') data.session = raw.session;
  if (typeof raw.status === 'string') data.status = raw.status;
  if (typeof raw.offline === 'boolean') data.offline = raw.offline;
  const updatedAt = asFiniteNumber(raw.updatedAt);
  if (updatedAt !== undefined) data.updatedAt = updatedAt;
  return data;
}

export function createSystemNative(options: CreateSystemNativeOptions = {}): SystemNative {
  const nativeModule = options.nativeModule ?? null;
  const platform = options.platform ?? Platform.OS;

  if (!nativeModule) {
    const bus = createLocalEventBus();
    return {
      available: false,
      ...createMockSystemModules({ bus }),
    };
  }

  const bus = createNativeEventBus(nativeModule);
  const call = <T>(method: string, ...args: unknown[]): Promise<T> => {
    const fn = nativeModule[method];
    if (typeof fn !== 'function') {
      return Promise.reject(unsupportedError(method));
    }
    try {
      const result = (fn as (...callArgs: unknown[]) => unknown).apply(nativeModule, args);
      return Promise.resolve(result as T | Promise<T>);
    } catch (error) {
      return Promise.reject(error);
    }
  };

  const notifications: NotificationModule = {
    createChannel: channelOptions => call<void>('createChannel', channelOptions),
    getPermissionStatus: () =>
      call<unknown>('getNotificationPermissionStatus').then(normalizeNotificationPermission),
    requestPermission: () =>
      call<unknown>('requestNotificationPermission').then(normalizeNotificationPermission),
    show: showOptions =>
      call<unknown>('showNotification', showOptions).then(value => {
        const id = asFiniteNumber(value);
        if (id === undefined) {
          throw unsupportedError('showNotification');
        }
        return id;
      }),
    cancel: id => call<void>('cancelNotification', id),
    cancelAll: () => call<void>('cancelAllNotifications'),
    getPendingClick: () =>
      call<unknown>('getPendingNotificationClick').then(normalizeNotificationClick),
    clearPendingClick: () => call<void>('clearPendingNotificationClick'),
    onNotificationClick(listener) {
      return bus.on<unknown>('DshNotificationOpened', raw => {
        const click = normalizeNotificationClick(raw);
        if (click) listener(click);
      });
    },
  };

  const share: ShareModule = {
    isAvailable: true,
    shareFile: shareOptions => call<void>('shareFile', shareOptions),
    shareFiles: shareOptions => call<void>('shareFiles', shareOptions),
    shareText: shareOptions => call<void>('shareText', shareOptions),
    getShareableUri: path => call<string>('getShareableUri', path),
  };

  const sharedListeners = new Set<(payloads: SharedPayload[]) => void>();
  let sharedSubscriptionReady = false;
  const ensureSharedSubscription = () => {
    if (sharedSubscriptionReady) return;
    sharedSubscriptionReady = true;
    bus.on<unknown>('DshShareReceived', () => {
      call<unknown>('getSharedContent')
        .then(raw => {
          const payloads = normalizeSharedPayloads(raw);
          if (payloads.length === 0) return;
          for (const listener of Array.from(sharedListeners)) {
            listener(payloads);
          }
        })
        .catch(() => {
          // 拉取失败时保留队列，等待下次启动/前台再取。
        });
    });
  };

  const receivedShares: ReceivedShareModule = {
    drain: () => call<unknown>('getSharedContent').then(normalizeSharedPayloads),
    peek: () => call<unknown>('peekSharedContent').then(normalizeSharedPayloads),
    clear: () => call<void>('clearSharedContent'),
    onShared(listener) {
      sharedListeners.add(listener);
      ensureSharedSubscription();
      return () => {
        sharedListeners.delete(listener);
      };
    },
  };

  const downloader: DownloaderModule = {
    saveUriToDownloads: saveOptions =>
      call<unknown>('saveUriToDownloads', saveOptions).then(normalizeDownloadResult),
    downloadUrl: downloadOptions =>
      call<unknown>('downloadUrl', downloadOptions).then(normalizeDownloadResult),
    cancel: id => call<boolean>('cancelDownload', id).then(Boolean),
    onProgress(listener) {
      return bus.on<unknown>('DshDownloadProgress', raw => {
        const event = normalizeDownloadEvent(raw);
        if (event) listener(event);
      });
    },
  };

  const keepAlive: KeepAliveModule = {
    start: keepAliveOptions =>
      call<boolean>('startKeepAlive', keepAliveOptions ?? {}).then(Boolean),
    stop: () => call<void>('stopKeepAlive'),
    isRunning: () => call<boolean>('isKeepAliveRunning').then(Boolean),
  };

  const widget: WidgetModule = {
    isSupported: platform === 'android',
    update: data => call<boolean>('updateWidget', data).then(Boolean),
    getData: () => call<unknown>('getWidgetData').then(normalizeWidgetData),
    refresh: () => call<void>('refreshWidget'),
  };

  const ota: OtaModule = {
    getInstallerStatus: () => call<unknown>('getInstallerStatus').then(normalizeInstallerStatus),
    openUnknownSourcesSettings: () => call<void>('openUnknownSourcesSettings'),
    downloadApk: (downloadOptions: ApkDownloadOptions) =>
      call<unknown>('downloadApk', downloadOptions).then(normalizeApkDownloadResult),
    cancelDownload: taskId => call<boolean>('cancelApkDownload', taskId).then(Boolean),
    verifyApk: (verifyOptions: ApkVerifyOptions) =>
      call<unknown>('verifyApk', verifyOptions).then(normalizeApkVerifyResult),
    installApk: (installOptions: ApkVerifyOptions) =>
      call<unknown>('installApk', installOptions).then(raw => {
        const record = isRecord(raw) ? raw : {};
        const result: ApkInstallResult = {
          started: record.started === true,
          packageName: asString(record.packageName),
        };
        return result;
      }),
    onProgress(listener) {
      return bus.on<unknown>('DshOtaProgress', raw => {
        const event = normalizeOtaProgress(raw);
        if (event) listener(event);
      });
    },
  };

  const permissions: PermissionsModule = {
    getState: type => call<unknown>('getPermissionState', type).then(normalizePermissionState),
    request: type => call<unknown>('requestPermission', type).then(normalizePermissionState),
  };

  return {
    available: true,
    notifications,
    share,
    receivedShares,
    downloader,
    keepAlive,
    widget,
    ota,
    permissions,
  };
}

function resolveNativeModule(): NativeEventModule | null {
  try {
    const modules = NativeModules as unknown as { DshSystem?: unknown } | undefined;
    const candidate = modules?.DshSystem;
    return isRecord(candidate) ? (candidate as unknown as NativeEventModule) : null;
  } catch {
    return null;
  }
}

export const systemNative: SystemNative = createSystemNative({
  nativeModule: resolveNativeModule(),
});

export const isNativeAvailable: boolean = systemNative.available;
