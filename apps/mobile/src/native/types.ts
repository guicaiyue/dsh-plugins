/**
 * 原生系统桥（DshSystem）公共类型。
 *
 * JS 侧统一通过 `src/native/system.ts` 的 `systemNative` 访问；无原生模块（iOS 降级、
 * Jest、Web 预览）时同一份类型由 mock/降级实现满足。
 */

export type Unsubscribe = () => void;

export interface NativeEventModule {
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
  [method: string]: unknown;
}

// ---------------------------------------------------------------------------
// 通知
// ---------------------------------------------------------------------------

export type NotificationPermissionStatus =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'unavailable';

export type NotificationImportance = 'low' | 'default' | 'high';

export interface NotificationChannelOptions {
  id: string;
  name: string;
  description?: string;
  importance?: NotificationImportance;
  vibrate?: boolean;
  sound?: boolean;
}

export type NotificationDataValue = string | number | boolean;

export interface ShowNotificationOptions {
  id?: number;
  channelId?: string;
  title: string;
  body?: string;
  ongoing?: boolean;
  autoCancel?: boolean;
  silent?: boolean;
  data?: Record<string, NotificationDataValue>;
}

export interface NotificationClickPayload {
  id: number;
  data?: Record<string, unknown>;
}

export interface NotificationModule {
  createChannel(options: NotificationChannelOptions): Promise<void>;
  getPermissionStatus(): Promise<NotificationPermissionStatus>;
  requestPermission(): Promise<NotificationPermissionStatus>;
  show(options: ShowNotificationOptions): Promise<number>;
  cancel(id: number): Promise<void>;
  cancelAll(): Promise<void>;
  getPendingClick(): Promise<NotificationClickPayload | null>;
  clearPendingClick(): Promise<void>;
  onNotificationClick(listener: (payload: NotificationClickPayload) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// 文件分享 / 接收分享
// ---------------------------------------------------------------------------

export interface ShareFileOptions {
  /** content:// 或 file:// URI（与 path 二选一）。 */
  uri?: string;
  /** 应用目录内或可访问的本地绝对路径（与 uri 二选一）。 */
  path?: string;
  mimeType?: string;
  title?: string;
}

export interface ShareFilesOptions {
  uris: string[];
  mimeType?: string;
  title?: string;
}

export interface ShareTextOptions {
  text: string;
  title?: string;
}

export interface ShareModule {
  shareFile(options: ShareFileOptions): Promise<void>;
  shareFiles(options: ShareFilesOptions): Promise<void>;
  shareText(options: ShareTextOptions): Promise<void>;
  /** 把本地文件路径转成 FileProvider content:// URI。 */
  getShareableUri(path: string): Promise<string>;
  readonly isAvailable: boolean;
}

export interface SharedFile {
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
  /** 原生复制到应用缓存后的真实路径（失败时为 null，可回退用 uri）。 */
  localPath?: string | null;
}

export type SharedPayloadKind = 'text' | 'file' | 'files' | 'mixed' | 'unknown';

export interface SharedPayload {
  id: string;
  kind: SharedPayloadKind;
  text?: string;
  subject?: string;
  mimeType?: string;
  files: SharedFile[];
  receivedAt: number;
  source: string;
}

export interface ReceivedShareModule {
  /** 取出并清空启动/前台期间收到的分享内容。 */
  drain(): Promise<SharedPayload[]>;
  /** 查看当前队列但不清空。 */
  peek(): Promise<SharedPayload[]>;
  clear(): Promise<void>;
  /** 收到新分享时回调；回调参数为 drain 的结果。 */
  onShared(listener: (payloads: SharedPayload[]) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// 下载器
// ---------------------------------------------------------------------------

export type DownloadPhase = 'start' | 'progress' | 'completed' | 'error' | 'cancelled';

export interface DownloadProgressEvent {
  id: string;
  phase: DownloadPhase;
  bytes?: number;
  total?: number;
  fileName?: string;
  uri?: string;
  path?: string;
  message?: string;
}

export interface DownloadResult {
  id: string;
  uri: string;
  path?: string | null;
  fileName: string;
  mimeType: string;
  bytes: number;
}

export interface SaveUriToDownloadsOptions {
  uri: string;
  fileName?: string;
  mimeType?: string;
}

export interface DownloadUrlOptions {
  url: string;
  fileName?: string;
  mimeType?: string;
  headers?: Record<string, string>;
}

export interface DownloaderModule {
  /** 把本地 content:// / file:// / 绝对路径文件保存到系统下载目录。 */
  saveUriToDownloads(options: SaveUriToDownloadsOptions): Promise<DownloadResult>;
  /** 原生 HTTP(S) 下载并保存到系统下载目录。 */
  downloadUrl(options: DownloadUrlOptions): Promise<DownloadResult>;
  cancel(id: string): Promise<boolean>;
  onProgress(listener: (event: DownloadProgressEvent) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// 保活
// ---------------------------------------------------------------------------

export interface KeepAliveOptions {
  title?: string;
  body?: string;
}

export interface KeepAliveModule {
  /** 启动前台服务（dataSync），默认关闭，需用户显式开启。 */
  start(options?: KeepAliveOptions): Promise<boolean>;
  stop(): Promise<void>;
  isRunning(): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// 桌面小组件
// ---------------------------------------------------------------------------

export interface WidgetData {
  host?: string;
  session?: string;
  status?: string;
  offline?: boolean;
  updatedAt?: number;
}

export interface WidgetModule {
  update(data: WidgetData): Promise<boolean>;
  getData(): Promise<WidgetData | null>;
  refresh(): Promise<void>;
  readonly isSupported: boolean;
}

// ---------------------------------------------------------------------------
// OTA
// ---------------------------------------------------------------------------

export type OtaProgressPhase = 'start' | 'progress' | 'completed' | 'error';

export interface OtaProgressEvent {
  taskId: string;
  phase: OtaProgressPhase;
  bytes?: number;
  total?: number;
  message?: string;
}

export interface ApkDownloadOptions {
  url: string;
  fileName?: string;
  expectedSha256?: string;
}

export interface ApkDownloadResult {
  taskId: string;
  path: string;
  fileName: string;
  size: number;
  sha256: string;
  verified: boolean;
}

export interface ApkVerifyOptions {
  path: string;
  expectedSha256?: string;
  expectedCertSha256?: string;
}

export interface ApkVerifyResult {
  path: string;
  sha256: string;
  size: number;
  packageName: string | null;
  versionCode: number | null;
  versionName: string | null;
  signerSha256: string[];
  hashMatches: boolean | null;
  certificateMatches: boolean | null;
}

export interface InstallerStatus {
  canInstall: boolean;
  unknownSourcesAllowed: boolean;
  packageName: string;
  versionCode: number;
  versionName: string;
}

export interface ApkInstallResult {
  started: boolean;
  packageName: string;
}

export interface OtaModule {
  getInstallerStatus(): Promise<InstallerStatus>;
  openUnknownSourcesSettings(): Promise<void>;
  downloadApk(options: ApkDownloadOptions): Promise<ApkDownloadResult>;
  cancelDownload(taskId: string): Promise<boolean>;
  verifyApk(options: ApkVerifyOptions): Promise<ApkVerifyResult>;
  installApk(options: ApkVerifyOptions): Promise<ApkInstallResult>;
  onProgress(listener: (event: OtaProgressEvent) => void): Unsubscribe;
}

// ---------------------------------------------------------------------------
// 权限
// ---------------------------------------------------------------------------

export type SystemPermissionType =
  | 'notifications'
  | 'storage'
  | 'installPackages'
  | 'batteryOptimization';

export type SystemPermissionState = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface PermissionsModule {
  getState(type: SystemPermissionType): Promise<SystemPermissionState>;
  request(type: SystemPermissionType): Promise<SystemPermissionState>;
}

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------

export interface SystemNative {
  readonly available: boolean;
  readonly notifications: NotificationModule;
  readonly share: ShareModule;
  readonly receivedShares: ReceivedShareModule;
  readonly downloader: DownloaderModule;
  readonly keepAlive: KeepAliveModule;
  readonly widget: WidgetModule;
  readonly ota: OtaModule;
  readonly permissions: PermissionsModule;
}
