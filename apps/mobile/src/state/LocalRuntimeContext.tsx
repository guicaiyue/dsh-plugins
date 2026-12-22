import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  defaultTranslate,
  useI18n,
  type TranslationKey,
  type TranslationParams,
} from '../i18n';
import {
  runtimeNative,
  type RuntimeEvent,
  type RuntimeNative,
  type RuntimePrepareResult,
  type RuntimeStartResult,
  type RuntimeStatusInfo,
} from '../native/runtime';

export type LocalRuntimePhase =
  | 'idle'
  | 'checking'
  | 'preparing'
  | 'starting'
  | 'running'
  | 'error';

export type LocalRuntimeOperation = 'prepare' | 'start' | 'stop' | 'status';

export type LocalRuntimeTranslate = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

export interface LocalRuntimeState {
  phase: LocalRuntimePhase;
  /** In-memory only; may include the one-time token and must never be rendered or persisted. */
  url: string | null;
  error: string | null;
  version: string | null;
  logs: string[];
}

export interface LocalRuntimeStartOutcome {
  ok: boolean;
  url: string | null;
  error: string | null;
}

export interface LocalRuntimeContextValue extends LocalRuntimeState {
  prepare: () => Promise<void>;
  start: () => Promise<LocalRuntimeStartOutcome>;
  stop: () => Promise<void>;
  refresh: () => Promise<void>;
}

export interface LocalRuntimeController {
  getState: () => LocalRuntimeState;
  subscribe: (listener: (state: LocalRuntimeState) => void) => () => void;
  prepare: () => Promise<void>;
  start: () => Promise<LocalRuntimeStartOutcome>;
  stop: () => Promise<void>;
  refresh: () => Promise<void>;
  handleEvent: (event: RuntimeEvent) => void;
  dispose: () => void;
}

export interface CreateLocalRuntimeControllerOptions {
  native: RuntimeNative;
  translate?: LocalRuntimeTranslate;
  onChange?: (state: LocalRuntimeState) => void;
}

export const INITIAL_LOCAL_RUNTIME_STATE: LocalRuntimeState = {
  phase: 'idle',
  url: null,
  error: null,
  version: null,
  logs: [],
};

const MAX_LOG_LINES = 200;

const LOOPBACK_HOSTS = new Set([
  '127.0.0.1',
  'localhost',
  '[::1]',
  '::1',
]);

export interface LocalEngineUrlInfo {
  protocol: string;
  host: string;
  port: string | null;
  origin: string;
}

/**
 * Parse a local engine URL and require a loopback host. Returns null for anything
 * that is not an http(s) URL served from 127.0.0.1 / localhost / ::1.
 */
export function parseLocalEngineUrl(raw: unknown): LocalEngineUrlInfo | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const match =
    /^(https?):\/\/(\[[^\]]+\]|[^/:?#\s]+)(?::(\d{1,5}))?(?:[/?#]|$)/i.exec(
      raw.trim(),
    );
  if (!match) {
    return null;
  }
  const protocol = match[1]!.toLowerCase();
  const host = match[2]!.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    return null;
  }
  const port = match[3] ?? null;
  if (port !== null) {
    const numeric = Number(port);
    if (!Number.isInteger(numeric) || numeric <= 0 || numeric > 65535) {
      return null;
    }
  }
  const origin = `${protocol}://${match[2]}${port ? `:${port}` : ''}`;
  return { protocol, host, port, origin };
}

export function isLocalEngineUrl(raw: unknown): boolean {
  return parseLocalEngineUrl(raw) !== null;
}

/** Origin-only display label; never includes the token or any query string. */
export function displayLocalEngineUrl(raw: unknown): string {
  const parsed = parseLocalEngineUrl(raw);
  return parsed ? parsed.origin : '';
}

/** Redact token values from logs and error strings before they reach state or UI. */
export function sanitizeRuntimeText(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/([?&]token=)[^&\s"'<>]+/gi, '$1***')
    .replace(
      /((?:x-dsh-[a-z0-9-]*token|token)\s*[:=]\s*)[^\s,;&"'<>]+/gi,
      '$1***',
    );
}

function nativeErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return '';
}

function nativeErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error;
  }
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  }
  if (typeof error === 'number' || typeof error === 'boolean') {
    return String(error);
  }
  return '';
}

const NATIVE_ERROR_KEYS: Record<string, TranslationKey> = {
  E_UNSUPPORTED: 'local.error.unavailable',
  E_RUNTIME_NOT_PACKAGED: 'local.error.notPackaged',
  E_RUNTIME_INSTALL: 'local.error.install',
  E_RUNTIME_EXTRACT: 'local.error.extract',
  E_RUNTIME_TIMEOUT: 'local.error.timeout',
  E_RUNTIME_HEALTH: 'local.error.health',
};

const OPERATION_ERROR_KEYS: Record<LocalRuntimeOperation, TranslationKey> = {
  prepare: 'local.error.prepareFailed',
  start: 'local.error.startFailed',
  stop: 'local.error.stopFailed',
  status: 'local.error.statusFailed',
};

export function describeLocalRuntimeError(
  error: unknown,
  operation: LocalRuntimeOperation,
  t: LocalRuntimeTranslate = defaultTranslate,
): string {
  const code = nativeErrorCode(error);
  const mapped = NATIVE_ERROR_KEYS[code];
  if (mapped) {
    return t(mapped);
  }
  const detail = sanitizeRuntimeText(nativeErrorMessage(error));
  return t(OPERATION_ERROR_KEYS[operation], {
    error: detail || t('local.error.unknown'),
  });
}

function appendLog(logs: string[], line: string): string[] {
  const next = [...logs, line];
  return next.length > MAX_LOG_LINES
    ? next.slice(next.length - MAX_LOG_LINES)
    : next;
}

function isNativeUnavailable(native: RuntimeNative): boolean {
  return !native || native.available === false;
}

/**
 * Pure-ish state machine behind LocalRuntimeProvider. Kept outside React so the
 * transition order (idle -> preparing -> starting -> running), failure paths and
 * stop behavior can be tested with a fake native module.
 */
export function createLocalRuntimeController(
  options: CreateLocalRuntimeControllerOptions,
): LocalRuntimeController {
  const { native, onChange } = options;
  const t = options.translate ?? defaultTranslate;
  const listeners = new Set<(state: LocalRuntimeState) => void>();
  let state: LocalRuntimeState = { ...INITIAL_LOCAL_RUNTIME_STATE, logs: [] };
  let disposed = false;
  let sequence = 0;
  let activeStart: Promise<LocalRuntimeStartOutcome> | null = null;

  const update = (patch: Partial<LocalRuntimeState>) => {
    if (disposed) {
      return;
    }
    state = { ...state, ...patch };
    onChange?.(state);
    for (const listener of listeners) {
      listener(state);
    }
  };

  const fail = (
    operation: LocalRuntimeOperation,
    error: unknown,
  ): string => {
    const message = describeLocalRuntimeError(error, operation, t);
    update({ phase: 'error', error: message });
    return message;
  };

  const collectLogs = async (): Promise<string[]> => {
    if (typeof native.logs !== 'function') {
      return state.logs;
    }
    try {
      const lines = await native.logs();
      if (!Array.isArray(lines)) {
        return state.logs;
      }
      return lines
        .slice(-MAX_LOG_LINES)
        .map(line => sanitizeRuntimeText(String(line)));
    } catch {
      return state.logs;
    }
  };

  const prepare = async (): Promise<void> => {
    if (isNativeUnavailable(native)) {
      update({ phase: 'error', error: t('local.error.unavailable') });
      return;
    }
    const opId = ++sequence;
    update({ phase: 'preparing', error: null });
    let prepared: RuntimePrepareResult;
    try {
      prepared = await native.prepare();
    } catch (error) {
      if (opId !== sequence || disposed) {
        return;
      }
      fail('prepare', error);
      return;
    }
    if (opId !== sequence || disposed) {
      return;
    }
    const version =
      typeof prepared?.version === 'string' && prepared.version
        ? prepared.version
        : state.version;
    update({ phase: 'idle', error: null, version });
  };

  const start = (): Promise<LocalRuntimeStartOutcome> => {
    if (activeStart) {
      return activeStart;
    }
    const run = (async (): Promise<LocalRuntimeStartOutcome> => {
      if (isNativeUnavailable(native)) {
        const message = t('local.error.unavailable');
        update({ phase: 'error', error: message });
        return { ok: false, url: null, error: message };
      }
      const opId = ++sequence;
      update({ phase: 'preparing', error: null });
      let prepared: RuntimePrepareResult;
      try {
        prepared = await native.prepare();
      } catch (error) {
        if (opId !== sequence || disposed) {
          return { ok: false, url: null, error: null };
        }
        const message = fail('prepare', error);
        return { ok: false, url: null, error: message };
      }
      if (opId !== sequence || disposed) {
        return { ok: false, url: null, error: null };
      }
      const version =
        typeof prepared?.version === 'string' && prepared.version
          ? prepared.version
          : state.version;
      update({ phase: 'starting', error: null, version });
      let started: RuntimeStartResult;
      try {
        started = await native.start();
      } catch (error) {
        if (opId !== sequence || disposed) {
          return { ok: false, url: null, error: null };
        }
        const message = fail('start', error);
        return { ok: false, url: null, error: message };
      }
      if (opId !== sequence || disposed) {
        return { ok: false, url: null, error: null };
      }
      const rawUrl = typeof started?.url === 'string' ? started.url : '';
      if (!isLocalEngineUrl(rawUrl)) {
        const message = t('local.error.invalidUrl');
        update({ phase: 'error', error: message, url: null });
        return { ok: false, url: null, error: message };
      }
      const logs = await collectLogs();
      if (opId !== sequence || disposed) {
        return { ok: false, url: null, error: null };
      }
      update({ phase: 'running', url: rawUrl, error: null, version, logs });
      return { ok: true, url: rawUrl, error: null };
    })();
    const wrapped = run.finally(() => {
      if (activeStart === wrapped) {
        activeStart = null;
      }
    });
    activeStart = wrapped;
    return wrapped;
  };

  const stop = async (): Promise<void> => {
    sequence += 1;
    update({ phase: 'idle', error: null });
    if (activeStart) {
      try {
        await activeStart;
      } catch {
        // start() reports its own failures; stop still runs afterwards.
      }
    }
    try {
      await native.stop();
    } catch (error) {
      if (disposed) {
        return;
      }
      fail('stop', error);
      return;
    }
    const logs = await collectLogs();
    if (disposed) {
      return;
    }
    update({ phase: 'idle', url: null, error: null, logs });
  };

  const refresh = async (): Promise<void> => {
    if (isNativeUnavailable(native)) {
      update({ phase: 'error', error: t('local.error.unavailable') });
      return;
    }
    update({ phase: 'checking', error: null });
    let status: RuntimeStatusInfo;
    try {
      status = await native.status();
    } catch (error) {
      if (disposed) {
        return;
      }
      fail('status', error);
      return;
    }
    if (disposed) {
      return;
    }
    const version =
      typeof status?.version === 'string' && status.version
        ? status.version
        : state.version;
    if (status?.running) {
      if (state.url) {
        update({ phase: 'running', error: null, version });
      } else {
        update({
          phase: 'error',
          error: t('local.error.tokenLost'),
          version,
        });
      }
      return;
    }
    const logs = await collectLogs();
    if (disposed) {
      return;
    }
    update({ phase: 'idle', url: null, error: null, version, logs });
  };

  const handleEvent = (event: RuntimeEvent): void => {
    if (!event || disposed) {
      return;
    }
    if (event.type === 'log') {
      const prefix = event.stream === 'stderr' ? 'stderr' : 'stdout';
      const line = sanitizeRuntimeText(event.line);
      if (!line) {
        return;
      }
      update({ logs: appendLog(state.logs, `[${prefix}] ${line}`) });
      return;
    }
    if (event.type === 'error') {
      const detail = sanitizeRuntimeText(event.message);
      const message = detail
        ? t('local.error.runtime', { error: detail })
        : t('local.error.unknown');
      update({ phase: 'error', error: message });
      return;
    }
    if (event.type === 'exit') {
      if (state.phase === 'running' || state.phase === 'starting') {
        update({
          phase: 'error',
          url: null,
          error: t('local.error.exited', { code: String(event.code ?? '?') }),
        });
      }
    }
  };

  const dispose = (): void => {
    disposed = true;
    listeners.clear();
  };

  return {
    getState: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    prepare,
    start,
    stop,
    refresh,
    handleEvent,
    dispose,
  };
}

const LocalRuntimeContext = createContext<LocalRuntimeContextValue | null>(
  null,
);

const FALLBACK_LOCAL_RUNTIME: LocalRuntimeContextValue = {
  ...INITIAL_LOCAL_RUNTIME_STATE,
  prepare: async () => undefined,
  start: async () => ({
    ok: false,
    url: null,
    error: defaultTranslate('local.error.unavailable'),
  }),
  stop: async () => undefined,
  refresh: async () => undefined,
};

export interface LocalRuntimeProviderProps {
  children: ReactNode;
  native?: RuntimeNative;
}

export function LocalRuntimeProvider({
  children,
  native = runtimeNative,
}: LocalRuntimeProviderProps) {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [state, setState] = useState<LocalRuntimeState>(
    INITIAL_LOCAL_RUNTIME_STATE,
  );
  const controllerRef = useRef<LocalRuntimeController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createLocalRuntimeController({
      native,
      translate: (key, params) => tRef.current(key, params),
      onChange: next => setState(next),
    });
  }
  const controller = controllerRef.current;

  useEffect(() => {
    if (typeof native.onEvent !== 'function') {
      return;
    }
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = native.onEvent(controller.handleEvent);
    } catch {
      unsubscribe = null;
    }
    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [controller, native]);

  const prepare = useCallback(() => controller.prepare(), [controller]);
  const start = useCallback(() => controller.start(), [controller]);
  const stop = useCallback(() => controller.stop(), [controller]);
  const refresh = useCallback(() => controller.refresh(), [controller]);

  const value = useMemo<LocalRuntimeContextValue>(
    () => ({
      ...state,
      prepare,
      start,
      stop,
      refresh,
    }),
    [state, prepare, start, stop, refresh],
  );

  return (
    <LocalRuntimeContext.Provider value={value}>
      {children}
    </LocalRuntimeContext.Provider>
  );
}

/**
 * Falls back to an inert value outside the provider so existing screens and
 * standalone render tests keep working; in the app the provider is always mounted.
 */
export function useLocalRuntime(): LocalRuntimeContextValue {
  return useContext(LocalRuntimeContext) ?? FALLBACK_LOCAL_RUNTIME;
}
