/**
 * 本机 DSH 引擎原生桥（DshRuntime）稳定 JS API。
 *
 * - Android 由 `DshRuntimeModule`（Kotlin）实现：校验 APK 内 rootfs、解包到
 *   `files/runtime/<target-id>/rootfs`、用 PRoot 起 `dsh web --host 127.0.0.1 --port 0`，
 *   并以前台服务 + 常驻通知保活；
 * - iOS / Web / Jest / 缺原生模块明确降级：`available=false`，安装与启动抛
 *   `E_UNSUPPORTED`，`status()` 返回未运行的稳定空状态（不假装支持）。
 *
 * 安全约定：
 * - `start()` 返回的 `url` 带 token，只应留在内存里交给 WebView；`status().url` 已脱敏；
 * - `logs()` 与 `log` 事件同样脱敏，可以直接渲染或上报。
 */

import { NativeModules, Platform } from 'react-native';

import { createNativeEventBus } from '../events';
import type {
  DshRuntimeError,
  RuntimeEvent,
  RuntimeLogEvent,
  RuntimeNative,
  RuntimeNativeModule,
  RuntimePhase,
  RuntimePreparePhase,
  RuntimePrepareResult,
  RuntimeProgressEvent,
  RuntimeStartResult,
  RuntimeStatusInfo,
  RuntimeSupport,
  RuntimeUnsupportedReason,
} from './types';

export type * from './types';

export interface CreateRuntimeNativeOptions {
  nativeModule?: RuntimeNativeModule | null;
  platform?: string;
}

const EVENT_NAME = 'DshRuntimeEvent';

const PHASES: RuntimePhase[] = [
  'missing',
  'ready',
  'installing',
  'starting',
  'running',
  'stopped',
  'error',
];

const PREPARE_PHASES: RuntimePreparePhase[] = [
  'manifest',
  'verify',
  'copy',
  'extract',
  'start',
  'complete',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asPhase(value: unknown): RuntimePhase {
  const candidate = asString(value);
  return PHASES.includes(candidate as RuntimePhase)
    ? (candidate as RuntimePhase)
    : 'error';
}

function asPreparePhase(value: unknown): RuntimePreparePhase {
  const candidate = asString(value);
  return PREPARE_PHASES.includes(candidate as RuntimePreparePhase)
    ? (candidate as RuntimePreparePhase)
    : 'manifest';
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function runtimeError(code: string, message: string): DshRuntimeError {
  const error = new Error(message) as DshRuntimeError;
  error.code = code;
  return error;
}

function unsupportedMessage(operation: string, support: RuntimeSupport): string {
  if (support.reason === 'ios-native-runtime-unimplemented') {
    return `iOS 版暂未提供本机 DSH 引擎（${operation} 需要 PRoot + Linux rootfs），本机运行当前仅支持 Android。`;
  }
  if (support.reason === 'missing-native-module') {
    return `当前环境缺少 DshRuntime 原生模块，无法${operation}。`;
  }
  return `当前平台（${support.platform || 'unknown'}）不支持本机 DSH 引擎：${operation}`;
}

function unsupportedError(
  operation: string,
  support: RuntimeSupport,
): DshRuntimeError {
  const error = runtimeError('E_UNSUPPORTED', unsupportedMessage(operation, support));
  error.platform = support.platform;
  error.reason = support.reason;
  return error;
}

// ---------------------------------------------------------------------------
// 返回值归一化
// ---------------------------------------------------------------------------

function normalizePrepare(raw: unknown): RuntimePrepareResult {
  const record = isRecord(raw) ? raw : {};
  const result: RuntimePrepareResult = {
    version: asString(record.version, ''),
    status: asPhase(record.status),
    progress: clamp01(asFiniteNumber(record.progress) ?? 0),
  };
  const targetId = asString(record.targetId);
  if (targetId) result.targetId = targetId;
  if (!result.version) {
    throw runtimeError('E_RUNTIME_INSTALL', '原生运行时没有返回引擎版本');
  }
  return result;
}

function normalizeStart(raw: unknown): RuntimeStartResult {
  const record = isRecord(raw) ? raw : {};
  const url = asString(record.url);
  const port = asFiniteNumber(record.port) ?? 0;
  const token = asString(record.token);
  const pid = asFiniteNumber(record.pid) ?? 0;
  if (!/^https?:\/\//i.test(url)) {
    throw runtimeError('E_RUNTIME_START', '本机引擎没有返回可用的回环地址');
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw runtimeError('E_RUNTIME_START', '本机引擎返回了无效的监听端口');
  }
  return { url, port, token, pid };
}

function normalizeStatus(raw: unknown): RuntimeStatusInfo {
  const record = isRecord(raw) ? raw : {};
  const version = asString(record.version);
  const url = asString(record.url);
  const pid = asFiniteNumber(record.pid) ?? 0;
  const startedAt = asFiniteNumber(record.startedAt) ?? 0;
  return {
    running: record.running === true,
    version: version || null,
    url: url || null,
    pid: Number.isInteger(pid) && pid > 0 ? pid : null,
    startedAt: startedAt > 0 ? startedAt : null,
  };
}

function normalizeLogs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((line): line is string => typeof line === 'string');
}

function normalizeEvent(raw: unknown): RuntimeEvent | null {
  if (!isRecord(raw)) return null;
  switch (asString(raw.type)) {
    case 'progress': {
      const event: RuntimeProgressEvent = {
        type: 'progress',
        phase: asPreparePhase(raw.phase),
        progress: clamp01(asFiniteNumber(raw.progress) ?? 0),
      };
      const message = asString(raw.message);
      if (message) event.message = message;
      return event;
    }
    case 'log': {
      const event: RuntimeLogEvent = {
        type: 'log',
        stream: asString(raw.stream) === 'stderr' ? 'stderr' : 'stdout',
        line: asString(raw.line),
        at: asFiniteNumber(raw.at) ?? 0,
      };
      return event;
    }
    case 'exit':
      return {
        type: 'exit',
        code: asFiniteNumber(raw.code) ?? null,
        signal: asFiniteNumber(raw.signal) ?? null,
        at: asFiniteNumber(raw.at) ?? 0,
      };
    case 'error':
      return {
        type: 'error',
        code: asString(raw.code, 'E_RUNTIME'),
        message: asString(raw.message),
      };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// 降级实现
// ---------------------------------------------------------------------------

function createUnsupportedRuntimeNative(support: RuntimeSupport): RuntimeNative {
  return {
    available: false,
    support,
    async prepare() {
      throw unsupportedError('prepare', support);
    },
    async start() {
      throw unsupportedError('start', support);
    },
    // 没有原生运行时可停/可清：幂等成功，避免调用方在降级路径上多一层错误处理。
    async stop() {
      // no-op
    },
    async status() {
      return {
        running: false,
        version: null,
        url: null,
        pid: null,
        startedAt: null,
      };
    },
    async logs() {
      return [];
    },
    async wipe() {
      // no-op
    },
    onEvent() {
      return () => {};
    },
  };
}

// ---------------------------------------------------------------------------
// 工厂
// ---------------------------------------------------------------------------

/**
 * 计算当前平台是否具备可用的本机运行时，以及不具备时的明确原因。
 *
 * `nativeModule` 省略时读取运行时 `NativeModules.DshRuntime`；显式传 `null`
 * 表示没有原生模块（测试可确定性地覆盖）。
 */
export function resolveRuntimeSupport(
  options: CreateRuntimeNativeOptions = {},
): RuntimeSupport {
  const platform = options.platform ?? Platform.OS;
  const nativeModule =
    options.nativeModule === undefined
      ? resolveNativeModule()
      : options.nativeModule;

  // iOS 没有 PRoot/rootfs 实现：即使误挂同名模块也不启用。
  if (platform === 'ios') {
    return {
      supported: false,
      platform,
      reason: 'ios-native-runtime-unimplemented',
    };
  }
  if (platform !== 'android') {
    return { supported: false, platform, reason: 'unsupported-platform' };
  }
  if (!nativeModule) {
    return { supported: false, platform, reason: 'missing-native-module' };
  }
  return { supported: true, platform, reason: null };
}

export function createRuntimeNative(
  options: CreateRuntimeNativeOptions = {},
): RuntimeNative {
  const nativeModule = options.nativeModule ?? null;
  const platform = options.platform ?? Platform.OS;
  const support = resolveRuntimeSupport({ nativeModule, platform });

  if (!support.supported || !nativeModule) {
    return createUnsupportedRuntimeNative(support);
  }

  const bus = createNativeEventBus(nativeModule as object);
  const call = <T>(method: string): Promise<T> => {
    const fn = nativeModule[method];
    if (typeof fn !== 'function') {
      return Promise.reject(unsupportedError(method, support));
    }
    try {
      const result = (fn as () => unknown).call(nativeModule);
      return Promise.resolve(result as T | Promise<T>);
    } catch (error) {
      return Promise.reject(error);
    }
  };

  return {
    available: true,
    support,
    prepare: () => call<unknown>('prepare').then(normalizePrepare),
    start: () => call<unknown>('start').then(normalizeStart),
    stop: () => call<unknown>('stop').then(() => undefined),
    status: () => call<unknown>('status').then(normalizeStatus),
    logs: () => call<unknown>('logs').then(normalizeLogs),
    wipe: () => call<unknown>('wipe').then(() => undefined),
    onEvent(listener) {
      return bus.on<unknown>(EVENT_NAME, raw => {
        const event = normalizeEvent(raw);
        if (event) listener(event);
      });
    },
  };
}

function resolveNativeModule(): RuntimeNativeModule | null {
  try {
    const modules = NativeModules as unknown as
      | { DshRuntime?: unknown }
      | undefined;
    const candidate = modules?.DshRuntime;
    return isRecord(candidate) ? (candidate as RuntimeNativeModule) : null;
  } catch {
    return null;
  }
}

const resolvedNativeModule = resolveNativeModule();

/** 运行环境的支持情况（iOS/Web 为不可用 + 明确原因）。 */
export const runtimeSupport: RuntimeSupport = resolveRuntimeSupport({
  nativeModule: resolvedNativeModule,
});

export const runtimeNative: RuntimeNative = createRuntimeNative({
  nativeModule: resolvedNativeModule,
});

export const isRuntimeSupported: boolean = runtimeNative.available;

/** 便于 UI/测试判断某个错误是否来自本机运行时。 */
export function isRuntimeError(error: unknown): error is DshRuntimeError {
  return (
    error instanceof Error &&
    typeof (error as DshRuntimeError).code === 'string'
  );
}
