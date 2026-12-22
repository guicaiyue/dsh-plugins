/**
 * 本机 DSH 引擎（DshRuntime）JS 侧类型。
 *
 * 原生模块 `DshRuntime` 在 Android 上用 PRoot 起 rootfs 里的 `dsh web`，只监听
 * 127.0.0.1；JS 只通过 `src/native/runtime/index.ts` 的 `runtimeNative` 访问。
 *
 * 约定：
 * - token 只出现在 `start()` 的返回值里（内存），事件 / `logs()` / `status().url`
 *   都由原生侧脱敏（`token=***`）；
 * - 没有原生模块（iOS、Web、Jest）时 `available=false`，安装/启动类操作抛
 *   `E_UNSUPPORTED`，`status()` 返回未运行的空状态。
 */

export type Unsubscribe = () => void;

/** 运行时整体状态（prepare 返回值里的 `status`）。 */
export type RuntimePhase =
  | 'missing'
  | 'ready'
  | 'installing'
  | 'starting'
  | 'running'
  | 'stopped'
  | 'error';

/** 进度事件里的子阶段。 */
export type RuntimePreparePhase =
  | 'manifest'
  | 'verify'
  | 'copy'
  | 'extract'
  | 'start'
  | 'complete';

export interface RuntimePrepareResult {
  /** 引擎版本（APK 内 runtime.json 的 engine.version）。 */
  version: string;
  status: RuntimePhase;
  /** 0..1，安装/启动的整体进度。 */
  progress: number;
  /** 命中的 runtime target（如 `android-arm64`）。 */
  targetId?: string;
}

export interface RuntimeStartResult {
  /** 本机回环地址，**带** token（只在这里出现一次，注意不要落盘/打日志）。 */
  url: string;
  port: number;
  token: string;
  pid: number;
}

export interface RuntimeStatusInfo {
  running: boolean;
  version: string | null;
  /** 已脱敏的地址（`token=***`）。 */
  url: string | null;
  pid: number | null;
  startedAt: number | null;
}

export interface RuntimeProgressEvent {
  type: 'progress';
  phase: RuntimePreparePhase;
  progress: number;
  message?: string;
}

export interface RuntimeLogEvent {
  type: 'log';
  stream: 'stdout' | 'stderr';
  line: string;
  at: number;
}

export interface RuntimeExitEvent {
  type: 'exit';
  code: number | null;
  signal: number | null;
  at: number;
}

export interface RuntimeErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

/** 原生事件 `DshRuntimeEvent` 的稳定形状。 */
export type RuntimeEvent =
  | RuntimeProgressEvent
  | RuntimeLogEvent
  | RuntimeExitEvent
  | RuntimeErrorEvent;

/** 本机运行时不可用的明确原因（不静默假装支持）。 */
export type RuntimeUnsupportedReason =
  | 'ios-native-runtime-unimplemented'
  | 'missing-native-module'
  | 'unsupported-platform';

export interface RuntimeSupport {
  supported: boolean;
  platform: string;
  reason: RuntimeUnsupportedReason | null;
}

export interface RuntimeNative {
  /** 当前平台是否存在可用的 `DshRuntime` 原生模块（Android 为 true）。 */
  readonly available: boolean;
  /** 平台与降级原因，供 UI 给出明确提示。 */
  readonly support: RuntimeSupport;
  prepare(): Promise<RuntimePrepareResult>;
  start(): Promise<RuntimeStartResult>;
  stop(): Promise<void>;
  status(): Promise<RuntimeStatusInfo>;
  logs(): Promise<string[]>;
  wipe(): Promise<void>;
  onEvent(listener: (event: RuntimeEvent) => void): Unsubscribe;
}

/** 原生模块上实际暴露的方法（供测试注入假模块）。 */
export interface RuntimeNativeModule {
  prepare?: () => Promise<unknown> | unknown;
  start?: () => Promise<unknown> | unknown;
  stop?: () => Promise<unknown> | unknown;
  status?: () => Promise<unknown> | unknown;
  logs?: () => Promise<unknown> | unknown;
  wipe?: () => Promise<unknown> | unknown;
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
  [method: string]: unknown;
}

/** 带稳定 `code` 的错误（`E_UNSUPPORTED`、`E_RUNTIME_*`）。 */
export interface DshRuntimeError extends Error {
  code: string;
  platform?: string;
  reason?: RuntimeUnsupportedReason | null;
}
