import type { EventBus } from './events';
import type {
  ApkDownloadOptions,
  ApkInstallResult,
  ApkVerifyOptions,
  ApkVerifyResult,
  DownloadProgressEvent,
  DownloadUrlOptions,
  InstallerStatus,
  NotificationClickPayload,
  NotificationModule,
  NotificationPermissionStatus,
  OtaModule,
  OtaProgressEvent,
  PermissionsModule,
  ReceivedShareModule,
  SharedPayload,
  ShareModule,
  SystemNative,
  SystemPermissionState,
  SystemPermissionType,
  WidgetData,
  WidgetModule,
  DownloaderModule,
  KeepAliveModule,
} from './types';

export interface MockSystemOptions {
  bus: EventBus;
}

export type SystemModules = Omit<SystemNative, 'available'>;

function unsupportedError(operation: string): Error & { code: string } {
  const error = new Error(`当前环境不支持${operation}`) as Error & { code: string };
  error.code = 'E_UNSUPPORTED';
  return error;
}

/**
 * 无原生模块时的 mock/降级实现：保持与原生实现相同的 API 形状，
 * 通知/分享/下载/保活/权限/小组件在内存中模拟，OTA 安装类操作明确报 E_UNSUPPORTED。
 */
export function createMockSystemModules(options: MockSystemOptions): SystemModules {
  const { bus } = options;

  const notificationStore = new Map<number, unknown>();
  let nextNotificationId = 1;
  let notificationPermission: NotificationPermissionStatus = 'prompt';
  let pendingClick: NotificationClickPayload | null = null;

  const notifications: NotificationModule = {
    async createChannel() {
      // mock 无渠道概念。
    },
    async getPermissionStatus() {
      return notificationPermission;
    },
    async requestPermission() {
      notificationPermission = 'granted';
      return notificationPermission;
    },
    async show(showOptions) {
      const id = showOptions.id ?? nextNotificationId++;
      notificationStore.set(id, showOptions);
      return id;
    },
    async cancel(id) {
      notificationStore.delete(id);
    },
    async cancelAll() {
      notificationStore.clear();
    },
    async getPendingClick() {
      return pendingClick;
    },
    async clearPendingClick() {
      pendingClick = null;
    },
    onNotificationClick() {
      return () => {};
    },
  };

  const share: ShareModule = {
    isAvailable: false,
    async shareFile() {
      // mock 中直接视为已打开分享面板。
    },
    async shareFiles() {},
    async shareText() {},
    async getShareableUri(path) {
      return `file://${path}`;
    },
  };

  const sharedQueue: SharedPayload[] = [];
  const receivedShares: ReceivedShareModule = {
    async drain() {
      return sharedQueue.splice(0, sharedQueue.length);
    },
    async peek() {
      return sharedQueue.slice();
    },
    async clear() {
      sharedQueue.length = 0;
    },
    onShared() {
      return () => {};
    },
  };

  let downloadCounter = 0;
  const downloader: DownloaderModule = {
    async saveUriToDownloads(saveOptions) {
      const id = `mock-download-${++downloadCounter}`;
      const fileName = saveOptions.fileName ?? 'download.bin';
      const mimeType = saveOptions.mimeType ?? 'application/octet-stream';
      const baseEvent = { id, fileName };
      bus.emit<DownloadProgressEvent>('DshDownloadProgress', {
        ...baseEvent,
        phase: 'start',
      });
      bus.emit<DownloadProgressEvent>('DshDownloadProgress', {
        ...baseEvent,
        phase: 'progress',
        bytes: 0,
        total: 0,
      });
      bus.emit<DownloadProgressEvent>('DshDownloadProgress', {
        ...baseEvent,
        phase: 'completed',
        bytes: 0,
        total: 0,
        uri: `file:///mock/Download/${fileName}`,
        path: `/mock/Download/${fileName}`,
      });
      return {
        id,
        uri: `file:///mock/Download/${fileName}`,
        path: `/mock/Download/${fileName}`,
        fileName,
        mimeType,
        bytes: 0,
      };
    },
    async downloadUrl(downloadOptions: DownloadUrlOptions) {
      const fileName = downloadOptions.fileName ?? 'download.bin';
      return downloader.saveUriToDownloads({
        uri: downloadOptions.url,
        fileName,
        mimeType: downloadOptions.mimeType,
      });
    },
    async cancel() {
      return false;
    },
    onProgress(listener) {
      return bus.on<DownloadProgressEvent>('DshDownloadProgress', listener);
    },
  };

  let keepAliveRunning = false;
  const keepAlive: KeepAliveModule = {
    async start() {
      keepAliveRunning = true;
      return true;
    },
    async stop() {
      keepAliveRunning = false;
    },
    async isRunning() {
      return keepAliveRunning;
    },
  };

  let widgetData: WidgetData | null = null;
  const widget: WidgetModule = {
    isSupported: false,
    async update(data) {
      widgetData = { ...widgetData, ...data };
      return true;
    },
    async getData() {
      return widgetData ? { ...widgetData } : null;
    },
    async refresh() {
      // mock 无桌面小组件。
    },
  };

  const ota: OtaModule = {
    async getInstallerStatus(): Promise<InstallerStatus> {
      return {
        canInstall: false,
        unknownSourcesAllowed: false,
        packageName: 'com.dsh.mobile',
        versionCode: 0,
        versionName: '',
      };
    },
    async openUnknownSourcesSettings() {
      // mock 无系统设置页。
    },
    async downloadApk(_downloadOptions: ApkDownloadOptions) {
      throw unsupportedError('APK 下载');
    },
    async cancelDownload() {
      return false;
    },
    async verifyApk(_verifyOptions: ApkVerifyOptions): Promise<ApkVerifyResult> {
      throw unsupportedError('APK 校验');
    },
    async installApk(_installOptions: ApkVerifyOptions): Promise<ApkInstallResult> {
      throw unsupportedError('APK 安装');
    },
    onProgress(listener) {
      return bus.on<OtaProgressEvent>('DshOtaProgress', listener);
    },
  };

  const permissionStates: Record<SystemPermissionType, SystemPermissionState> = {
    notifications: 'prompt',
    storage: 'granted',
    installPackages: 'granted',
    batteryOptimization: 'denied',
  };
  const permissions: PermissionsModule = {
    async getState(type) {
      return permissionStates[type] ?? 'unavailable';
    },
    async request(type) {
      if (!(type in permissionStates)) {
        return 'unavailable';
      }
      permissionStates[type] = 'granted';
      return permissionStates[type];
    },
  };

  return {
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
