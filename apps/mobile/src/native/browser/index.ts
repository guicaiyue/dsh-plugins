/**
 * 内置浏览器回环桥原生桥接（DshBrowser）。
 *
 * - Android 由 `DshBrowserModule`（Kotlin）实现本地回环监听与 WS 搬运；
 * - iOS 明确降级（T6b）：没有 WKWebView 本地回环代理源码，`available=false`，
 *   `startBridge` 抛出带平台说明的 `E_UNSUPPORTED`，不假装支持；Jest / Web / 缺原生
 *   模块同样降级，原因记录在 `support.reason`（`resolveBrowserBridgeSupport` 可单独查询）。
 * - 原生事件名 `DshBrowserEvent` 统一转成 `BrowserBridgeEvent`。
 */

import { NativeModules, Platform } from 'react-native';

import { createNativeEventBus } from '../events';
import type {
  BrowserBridgeEvent,
  BrowserBridgeEventType,
  BrowserBridgeOptions,
  BrowserBridgeStartResult,
  BrowserBridgeStatus,
  BrowserBridgeSupport,
  BrowserBridgeUnsupportedReason,
  BrowserNative,
  BrowserNativeModule,
} from './types';

export type * from './types';

export interface CreateBrowserNativeOptions {
  nativeModule?: BrowserNativeModule | null;
  platform?: string;
}

const EVENT_NAME = 'DshBrowserEvent';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

type BrowserUnsupportedError = Error & {
  code: 'E_UNSUPPORTED';
  platform?: string;
  reason?: BrowserBridgeUnsupportedReason;
};

function unsupportedMessage(
  operation: string,
  support: BrowserBridgeSupport,
): string {
  if (support.reason === 'ios-native-bridge-unimplemented') {
    return `iOS 版暂未提供内置浏览器本机回环桥（${operation} 需要 WKWebView 本地回环代理），内置浏览器当前仅支持 Android。`;
  }
  if (support.reason === 'missing-native-module') {
    return `当前环境缺少 DshBrowser 原生模块，无法${operation}。`;
  }
  return `当前平台（${support.platform || 'unknown'}）不支持内置浏览器回环桥：${operation}`;
}

function unsupportedError(
  operation: string,
  support: BrowserBridgeSupport,
): BrowserUnsupportedError {
  const error = new Error(unsupportedMessage(operation, support)) as BrowserUnsupportedError;
  error.code = 'E_UNSUPPORTED';
  error.platform = support.platform;
  if (support.reason) error.reason = support.reason;
  return error;
}

function normalizeStartResult(raw: unknown): BrowserBridgeStartResult {
  const record = isRecord(raw) ? raw : {};
  const port = asFiniteNumber(record.port) ?? 0;
  const sessionId = asString(record.sessionId);
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || !sessionId) {
    const error = new Error('回环桥返回了无效的监听端口') as Error & { code: string };
    error.code = 'E_BROWSER_BRIDGE';
    throw error;
  }
  return { port, sessionId };
}

function normalizeStatus(raw: unknown): BrowserBridgeStatus {
  const record = isRecord(raw) ? raw : {};
  const port = asFiniteNumber(record.port);
  const targetPort = asFiniteNumber(record.targetPort);
  const scheme = record.targetScheme;
  const mode = record.mode;
  const status: BrowserBridgeStatus = {
    running: record.running === true,
    port: port !== undefined && Number.isInteger(port) && port > 0 ? port : null,
    activeConnections: Math.max(0, asFiniteNumber(record.activeConnections) ?? 0),
    totalConnections: Math.max(0, asFiniteNumber(record.totalConnections) ?? 0),
  };
  const sessionId = asString(record.sessionId);
  if (sessionId) status.sessionId = sessionId;
  const targetHost = asString(record.targetHost);
  if (targetHost) status.targetHost = targetHost;
  if (targetPort !== undefined && Number.isFinite(targetPort)) {
    status.targetPort = targetPort;
  }
  if (scheme === 'http' || scheme === 'https') status.targetScheme = scheme;
  if (mode === 'webapp') status.mode = mode;
  return status;
}

const EVENT_TYPES: BrowserBridgeEventType[] = [
  'connection-opened',
  'connection-closed',
  'upgrade-failed',
  'error',
];

function normalizeEvent(raw: unknown): BrowserBridgeEvent | null {
  if (!isRecord(raw)) return null;
  const sessionId = asString(raw.sessionId);
  const type = asString(raw.type) as BrowserBridgeEventType;
  if (!sessionId || !EVENT_TYPES.includes(type)) return null;
  const event: BrowserBridgeEvent = { sessionId, type };
  const status = asFiniteNumber(raw.status);
  if (status !== undefined) event.status = status;
  const message = asString(raw.message);
  if (message) event.message = message;
  const connectionId = asString(raw.connectionId);
  if (connectionId) event.connectionId = connectionId;
  const activeConnections = asFiniteNumber(raw.activeConnections);
  if (activeConnections !== undefined) event.activeConnections = activeConnections;
  return event;
}

function createUnsupportedBrowserNative(
  support: BrowserBridgeSupport,
): BrowserNative {
  return {
    available: false,
    support,
    async startBridge() {
      throw unsupportedError('startBridge', support);
    },
    // 无原生桥可停：幂等成功，避免调用方在降级路径上看到额外错误。
    async stopBridge() {
      // no-op
    },
    async getStatus() {
      return {
        running: false,
        port: null,
        activeConnections: 0,
        totalConnections: 0,
      };
    },
    onEvent() {
      return () => {};
    },
  };
}

/**
 * 计算当前平台是否具备可用的回环桥，以及不具备时的明确原因。
 *
 * `nativeModule` 省略时读取运行时 `NativeModules.DshBrowser`；显式传 `null` 表示
 * 没有原生模块（测试与 Jest/Web 环境可确定性地覆盖）。
 */
export function resolveBrowserBridgeSupport(
  options: CreateBrowserNativeOptions = {},
): BrowserBridgeSupport {
  const platform = options.platform ?? Platform.OS;
  const nativeModule =
    options.nativeModule === undefined
      ? resolveNativeModule()
      : options.nativeModule;

  // iOS 目前没有原生回环桥实现：即使误挂了同名模块也不启用，避免半成品桥静默接管。
  if (platform === 'ios') {
    return {
      supported: false,
      platform,
      reason: 'ios-native-bridge-unimplemented',
    };
  }
  if (platform !== 'android') {
    return {
      supported: false,
      platform,
      reason: 'unsupported-platform',
    };
  }
  if (!nativeModule) {
    return {
      supported: false,
      platform,
      reason: 'missing-native-module',
    };
  }
  return { supported: true, platform, reason: null };
}

export function createBrowserNative(
  options: CreateBrowserNativeOptions = {},
): BrowserNative {
  const nativeModule = options.nativeModule ?? null;
  const platform = options.platform ?? Platform.OS;
  const support = resolveBrowserBridgeSupport({ nativeModule, platform });

  // 只有 Android 实现了本地回环桥；iOS/Web/缺模块明确降级，不假装支持。
  if (!support.supported || !nativeModule) {
    return createUnsupportedBrowserNative(support);
  }

  const bus = createNativeEventBus(nativeModule as object);
  const call = <T>(method: string, ...args: unknown[]): Promise<T> => {
    const fn = nativeModule[method];
    if (typeof fn !== 'function') {
      return Promise.reject(unsupportedError(method, support));
    }
    try {
      const result = (fn as (...callArgs: unknown[]) => unknown).apply(
        nativeModule,
        args,
      );
      return Promise.resolve(result as T | Promise<T>);
    } catch (error) {
      return Promise.reject(error);
    }
  };

  return {
    available: true,
    support,
    startBridge: (bridgeOptions: BrowserBridgeOptions) =>
      call<unknown>('startBridge', bridgeOptions).then(normalizeStartResult),
    stopBridge: (sessionId?: string) =>
      call<void>('stopBridge', sessionId ?? null).then(() => undefined),
    getStatus: () => call<unknown>('getStatus').then(normalizeStatus),
    onEvent(listener) {
      return bus.on<unknown>(EVENT_NAME, raw => {
        const event = normalizeEvent(raw);
        if (event) listener(event);
      });
    },
  };
}

function resolveNativeModule(): BrowserNativeModule | null {
  try {
    const modules = NativeModules as unknown as
      | { DshBrowser?: unknown }
      | undefined;
    const candidate = modules?.DshBrowser;
    return isRecord(candidate) ? (candidate as BrowserNativeModule) : null;
  } catch {
    return null;
  }
}

const resolvedNativeModule = resolveNativeModule();

/** 运行环境的回环桥支持情况（iOS 为不可用 + 明确原因）。 */
export const browserBridgeSupport: BrowserBridgeSupport =
  resolveBrowserBridgeSupport({
    nativeModule: resolvedNativeModule,
  });

export const browserNative: BrowserNative = createBrowserNative({
  nativeModule: resolvedNativeModule,
});

export const isBrowserBridgeSupported: boolean = browserNative.available;
