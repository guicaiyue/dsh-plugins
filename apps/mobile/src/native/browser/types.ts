/**
 * 内置浏览器本地回环桥的 JS 侧类型（T6a Android；T6b iOS 明确降级）。
 *
 * 原生模块 `DshBrowser` 在 127.0.0.1 临时端口监听，每条本地 TCP 连接对应一条到宿主
 * `/api/mobile/v1/preview` 的 WebSocket；本地 HTTP/WS 字节与宿主二进制帧双向搬运。
 *
 * iOS 暂未实现 WKWebView 的本地回环代理：JS 层把 `available` 设为 false、
 * `startBridge` 抛出 `E_UNSUPPORTED`，并把原因放到 `support.reason`，由 BrowserScreen
 * 给出平台提示；不假装可用、也不提供会绕过证书校验的替代路径。
 */

import type { Unsubscribe } from '../types';

export type BrowserBridgeScheme = 'http' | 'https';
export type BrowserBridgeMode = 'webapp';

export interface BrowserBridgeTarget {
  host: string;
  port: number;
  scheme: BrowserBridgeScheme;
  /** 仅宿主网页版那一档带 `webapp`。 */
  mode?: BrowserBridgeMode;
}

export interface BrowserBridgeOptions {
  /** 宿主预览 WebSocket 地址（ws:// 或 wss://）。 */
  url: string;
  /** 握手时附带的请求头（Tailscale 通道设备信息等，由 client.previewConnection 生成）。 */
  headers: Record<string, string>;
  target: BrowserBridgeTarget;
  connectTimeoutMs?: number;
}

export interface BrowserBridgeStartResult {
  /** 本地回环监听端口（127.0.0.1）。 */
  port: number;
  sessionId: string;
}

export interface BrowserBridgeStatus {
  running: boolean;
  port: number | null;
  sessionId?: string;
  activeConnections: number;
  totalConnections: number;
  targetHost?: string;
  targetPort?: number;
  targetScheme?: BrowserBridgeScheme;
  mode?: BrowserBridgeMode;
}

export type BrowserBridgeEventType =
  | 'connection-opened'
  | 'connection-closed'
  | 'upgrade-failed'
  | 'error';

export interface BrowserBridgeEvent {
  sessionId: string;
  type: BrowserBridgeEventType;
  /** upgrade-failed 时的 HTTP 状态码（401 触发 host-web 令牌刷新）。 */
  status?: number;
  message?: string;
  connectionId?: string;
  activeConnections?: number;
}

/** 本机回环桥不可用的原因（iOS 明确降级，不静默假装支持）。 */
export type BrowserBridgeUnsupportedReason =
  | 'ios-native-bridge-unimplemented'
  | 'missing-native-module'
  | 'unsupported-platform';

export interface BrowserBridgeSupport {
  supported: boolean;
  platform: string;
  reason: BrowserBridgeUnsupportedReason | null;
}

export interface BrowserNative {
  /** 当前平台是否存在可用的 `DshBrowser` 原生模块（Android 为 true；iOS 为 false）。 */
  readonly available: boolean;
  /** 当前运行环境的平台与降级原因，供 UI 给出明确提示。 */
  readonly support: BrowserBridgeSupport;
  startBridge(options: BrowserBridgeOptions): Promise<BrowserBridgeStartResult>;
  stopBridge(sessionId?: string): Promise<void>;
  getStatus(): Promise<BrowserBridgeStatus>;
  onEvent(listener: (event: BrowserBridgeEvent) => void): Unsubscribe;
}

/** 原生模块上实际暴露的方法（供测试注入假模块）。 */
export interface BrowserNativeModule {
  startBridge?: (options: BrowserBridgeOptions) => Promise<unknown> | unknown;
  stopBridge?: (sessionId?: string | null) => Promise<unknown> | unknown;
  getStatus?: () => Promise<unknown> | unknown;
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
  [method: string]: unknown;
}
