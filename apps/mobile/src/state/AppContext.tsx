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
import { ApiError, MobileClient } from '../api/client';
import {
  loadSessionStore,
  saveSessionStore,
  type SessionStoreState,
} from '../storage/sessionStore';
import type { StatusBody } from '../types/api';
import type { MobileSession } from '../types/session';

interface AppContextValue {
  ready: boolean;
  sessions: MobileSession[];
  active: MobileSession | null;
  client: MobileClient | null;
  error: string | null;
  /** 当前宿主时钟相对设备时钟的偏移（毫秒）。 */
  clockOffsetMs: number;
  /** 按最近一次 `/status` 校准后的宿主时间（毫秒）；未校准时等于设备时间。 */
  now: () => number;
  clearError: () => void;
  connect: (rawUrl: string, backupUrls?: string[]) => Promise<MobileSession>;
  refreshConnection: (instanceId?: string) => Promise<MobileSession | null>;
  setBackupBaseUrls: (urls: string[]) => void;
  selectSession: (instanceId: string) => Promise<void>;
  removeSession: (instanceId: string) => Promise<void>;
  patchSession: (instanceId: string, patch: Partial<MobileSession>) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const EMPTY_STORE: SessionStoreState = { activeInstanceId: null, sessions: [] };

export function normalizeTailscaleUrl(raw: string): string {
  if (typeof raw !== 'string') {
    return '';
  }
  let text = raw.trim();
  if (!text) {
    return '';
  }
  // 显式写了非 http/https 的 scheme（如 ftp://）直接拒绝，不能把 scheme 当 host 补成 http://。
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(text);
  if (schemeMatch && !/^https?$/i.test(schemeMatch[1]!)) {
    return '';
  }
  if (!/^https?:\/\//i.test(text)) {
    text = `http://${text}`;
  }
  const match = /^(https?:\/\/[^/?#]+)/i.exec(text);
  return match ? match[1]!.replace(/\/+$/, '') : '';
}

/**
 * 合并备用地址：只保留规范化后的 http(s) origin，去掉主地址与重复项。
 * 顺序按传入列表先后（用户手动地址在前，宿主 `/status` 候选在后）。
 */
export function mergeBackupBaseUrls(
  baseUrl: string,
  ...lists: Array<readonly string[] | undefined | null>
): string[] {
  const primary = normalizeTailscaleUrl(baseUrl);
  const result: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) {
      continue;
    }
    for (const entry of list) {
      if (typeof entry !== 'string') {
        continue;
      }
      const normalized = normalizeTailscaleUrl(entry);
      if (!normalized || normalized === primary || result.includes(normalized)) {
        continue;
      }
      result.push(normalized);
    }
  }
  return result;
}

/**
 * 从 `/status` 取 Tailscale 候选备用地址。
 * 只消费 `tailscaleUrls` 字段；不读取 relay / LAN / IPv6 / 自定义线路等字段。
 */
export function tailscaleCandidatesFromStatus(
  status: unknown,
  baseUrl: string,
): string[] {
  if (!status || typeof status !== 'object') {
    return [];
  }
  const tailscaleUrls = (status as { tailscaleUrls?: unknown }).tailscaleUrls;
  if (!Array.isArray(tailscaleUrls)) {
    return [];
  }
  return mergeBackupBaseUrls(
    baseUrl,
    tailscaleUrls.filter((entry): entry is string => typeof entry === 'string'),
  );
}

// ── 时钟校准 ─────────────────────────────────────────────────────────────────
export interface ClockAnchor {
  offsetMs: number;
  /** 校准时刻对应的宿主时间（毫秒）。 */
  serverAtSync: number;
  /** 校准时刻的单调时钟读数；不可用时为 null。 */
  monoAtSync: number | null;
  /** 校准时刻的设备墙钟读数（毫秒）。 */
  wallAtSync: number;
}

export function computeClockOffset(
  serverTime: unknown,
  localNow: number,
): number | null {
  if (
    typeof serverTime !== 'number' ||
    !Number.isFinite(serverTime) ||
    !Number.isFinite(localNow)
  ) {
    return null;
  }
  return Math.round(serverTime - localNow);
}

export function createClockAnchor(
  offsetMs: number,
  wallNow: number,
  monoNow: number | null,
): ClockAnchor {
  return {
    offsetMs,
    serverAtSync: wallNow + offsetMs,
    monoAtSync:
      typeof monoNow === 'number' && Number.isFinite(monoNow) ? monoNow : null,
    wallAtSync: wallNow,
  };
}

/**
 * 读取校准后的宿主时间。有单调时钟时以单调推进为锚，设备墙钟跳变不影响结果；
 * 没有单调时钟时退回墙钟增量，并避免设备时钟回拨导致时间倒退。
 */
export function readClockNow(
  anchor: ClockAnchor | null,
  wallNow: number,
  monoNow: number | null,
): number {
  if (!anchor) {
    return wallNow;
  }
  if (
    anchor.monoAtSync !== null &&
    typeof monoNow === 'number' &&
    Number.isFinite(monoNow)
  ) {
    const elapsed = Math.max(0, monoNow - anchor.monoAtSync);
    return Math.round(anchor.serverAtSync + elapsed);
  }
  const elapsed = Math.max(0, wallNow - anchor.wallAtSync);
  return Math.round(anchor.serverAtSync + elapsed);
}

function readMonotonicNow(): number | null {
  const perf = (
    globalThis as { performance?: { now?: () => number } }
  ).performance;
  if (perf && typeof perf.now === 'function') {
    const value = perf.now();
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

export type ConnectErrorKind = 'network' | 'timeout' | 'auth' | 'server' | 'client';

export interface ConnectErrorInfo {
  kind: ConnectErrorKind;
  retryable: boolean;
  status?: number;
  code?: string;
  message: string;
}

const TIMEOUT_MESSAGE = /timeout|timed out|超时|abort/i;

/**
 * 连接错误分类：网络 / 超时 / 401·403 / 5xx·429 / 其它 4xx。
 * 只有网络、超时、429、5xx 可重试；身份与请求错误重试也不会解决。
 */
export function classifyConnectError(error: unknown): ConnectErrorInfo {
  if (error instanceof ApiError) {
    const message = error.message || '';
    if (error.status === 0) {
      const timeout =
        error.code === 'timeout' || TIMEOUT_MESSAGE.test(message);
      return {
        kind: timeout ? 'timeout' : 'network',
        retryable: true,
        status: 0,
        code: error.code,
        message,
      };
    }
    if (error.status === 401 || error.status === 403) {
      return {
        kind: 'auth',
        retryable: false,
        status: error.status,
        code: error.code,
        message,
      };
    }
    if (error.status === 408) {
      return {
        kind: 'timeout',
        retryable: true,
        status: error.status,
        code: error.code,
        message,
      };
    }
    if (error.status === 429 || error.status >= 500) {
      return {
        kind: 'server',
        retryable: true,
        status: error.status,
        code: error.code,
        message,
      };
    }
    return {
      kind: 'client',
      retryable: false,
      status: error.status,
      code: error.code,
      message,
    };
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return {
    kind: TIMEOUT_MESSAGE.test(message) ? 'timeout' : 'network',
    retryable: true,
    message,
  };
}

export interface BuildSessionOptions {
  manualBackupUrls?: string[];
  previous?: MobileSession | null;
  fallbackInstanceId?: string;
  fallbackHostName?: string;
  preserveIdentity?: boolean;
}

/**
 * 用 `/status` 结果构建/刷新会话：回写 Tailscale 备用地址与时钟偏移。
 */
export function buildSessionFromStatus(
  baseUrl: string,
  status: StatusBody,
  localNow: number,
  options: BuildSessionOptions = {},
): { session: MobileSession; clockOffsetMs: number | null } {
  const normalizedBase = normalizeTailscaleUrl(baseUrl);
  const previous = options.previous ?? null;
  const instanceId =
    options.preserveIdentity && previous
      ? previous.instanceId
      : typeof status.instanceId === 'string' && status.instanceId
        ? status.instanceId
        : options.fallbackInstanceId ?? previous?.instanceId ?? 'tailscale';
  const hostName =
    typeof status.name === 'string' && status.name
      ? status.name
      : options.fallbackHostName ?? previous?.hostName ?? 'Tailscale 宿主';
  const hostPlatform =
    typeof status.hostPlatform === 'string'
      ? status.hostPlatform
      : previous?.hostPlatform;
  const backupBaseUrls = mergeBackupBaseUrls(
    normalizedBase,
    previous?.backupBaseUrls,
    options.manualBackupUrls,
    tailscaleCandidatesFromStatus(status, normalizedBase),
  );
  const clockOffsetMs = computeClockOffset(status.serverTime, localNow);
  const persistedOffset =
    clockOffsetMs !== null
      ? clockOffsetMs
      : typeof previous?.clockOffsetMs === 'number' &&
          Number.isFinite(previous.clockOffsetMs)
        ? previous.clockOffsetMs
        : undefined;
  const session: MobileSession = {
    version: 1,
    authMode: 'tailscale',
    instanceId,
    hostName,
    ...(hostPlatform ? { hostPlatform } : {}),
    baseUrl: normalizedBase,
    backupBaseUrls,
    ...(persistedOffset !== undefined ? { clockOffsetMs: persistedOffset } : {}),
    createdAt: previous?.createdAt ?? localNow,
    updatedAt: localNow,
  };
  return { session, clockOffsetMs };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<SessionStoreState>(EMPTY_STORE);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const storeRef = useRef(store);
  storeRef.current = store;
  const clockAnchorRef = useRef<ClockAnchor | null>(null);

  const now = useCallback(
    () => readClockNow(clockAnchorRef.current, Date.now(), readMonotonicNow()),
    [],
  );

  const applyClockOffset = useCallback((offsetMs: number, localNow?: number) => {
    const wall = localNow ?? Date.now();
    clockAnchorRef.current = createClockAnchor(
      offsetMs,
      wall,
      readMonotonicNow(),
    );
    setClockOffsetMs(offsetMs);
  }, []);

  const commit = useCallback((next: SessionStoreState) => {
    storeRef.current = next;
    setStore(next);
    void saveSessionStore(next);
  }, []);

  useEffect(() => {
    let alive = true;
    void loadSessionStore().then(loaded => {
      if (alive) {
        storeRef.current = loaded;
        setStore(loaded);
        const loadedActive =
          loaded.sessions.find(
            item => item.instanceId === loaded.activeInstanceId,
          ) ?? loaded.sessions[0];
        if (
          loadedActive &&
          typeof loadedActive.clockOffsetMs === 'number' &&
          Number.isFinite(loadedActive.clockOffsetMs)
        ) {
          clockAnchorRef.current = createClockAnchor(
            loadedActive.clockOffsetMs,
            Date.now(),
            readMonotonicNow(),
          );
          setClockOffsetMs(loadedActive.clockOffsetMs);
        }
        setReady(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const patchSession = useCallback(
    (instanceId: string, patch: Partial<MobileSession>) => {
      const current = storeRef.current;
      let changed = false;
      const sessions = current.sessions.map(item => {
        if (item.instanceId !== instanceId) {
          return item;
        }
        changed = true;
        return { ...item, ...patch, updatedAt: now() };
      });
      if (changed) {
        commit({ ...current, sessions });
      }
    },
    [commit, now],
  );

  const active = useMemo(
    () =>
      store.sessions.find(item => item.instanceId === store.activeInstanceId) ??
      null,
    [store],
  );

  const client = useMemo(() => {
    if (!active) {
      return null;
    }
    return new MobileClient(active, {
      onSessionPatch: patch => patchSession(active.instanceId, patch),
      now,
    });
  }, [active, now, patchSession]);

  const connect = useCallback(
    async (rawUrl: string, backupUrls?: string[]): Promise<MobileSession> => {
      setError(null);
      const baseUrl = normalizeTailscaleUrl(rawUrl);
      if (!baseUrl) {
        throw new Error('请输入 Tailscale 入口地址，例如 http://100.x.x.x:48945');
      }
      const stamp = now();
      const manualBackups = mergeBackupBaseUrls(baseUrl, backupUrls);
      const candidate: MobileSession = {
        version: 1,
        authMode: 'tailscale',
        instanceId: 'tailscale',
        hostName: 'Tailscale 宿主',
        baseUrl,
        backupBaseUrls: manualBackups,
        createdAt: stamp,
        updatedAt: stamp,
      };
      // 先探一次 /status：确认 Tailscale 入口可达、宿主接受 tailnet 身份，再落盘。
      // 客户端在主地址失败时会自动尝试备用地址，成功后把成功的地址挪到 baseUrl。
      const probe = new MobileClient(candidate, { now });
      const status = await probe.status();
      const used = probe.getSession();
      const localNow = Date.now();
      const { session, clockOffsetMs: offset } = buildSessionFromStatus(
        used.baseUrl,
        status,
        localNow,
        {
          manualBackupUrls: used.backupBaseUrls,
          fallbackInstanceId: 'tailscale',
          fallbackHostName: 'Tailscale 宿主',
        },
      );
      if (offset !== null) {
        applyClockOffset(offset, localNow);
      }
      // 已砍掉多宿主：一次只保留当前 Tailscale 宿主。
      commit({ activeInstanceId: session.instanceId, sessions: [session] });
      return session;
    },
    [applyClockOffset, commit, now],
  );

  const refreshConnection = useCallback(
    async (instanceId?: string): Promise<MobileSession | null> => {
      const current = storeRef.current;
      const targetId = instanceId ?? current.activeInstanceId;
      const existing = current.sessions.find(item => item.instanceId === targetId);
      if (!existing) {
        return null;
      }
      const probe = new MobileClient(existing, {
        onSessionPatch: patch => patchSession(existing.instanceId, patch),
        now,
      });
      const status = await probe.status();
      const used = probe.getSession();
      const localNow = Date.now();
      const { session, clockOffsetMs: offset } = buildSessionFromStatus(
        used.baseUrl,
        status,
        localNow,
        {
          manualBackupUrls: used.backupBaseUrls,
          previous: used,
          preserveIdentity: true,
          fallbackInstanceId: existing.instanceId,
          fallbackHostName: existing.hostName,
        },
      );
      if (offset !== null) {
        applyClockOffset(offset, localNow);
      }
      const latest = storeRef.current;
      const sessions = latest.sessions.map(item =>
        item.instanceId === session.instanceId ? session : item,
      );
      commit({ ...latest, sessions });
      return session;
    },
    [applyClockOffset, commit, now, patchSession],
  );

  const setBackupBaseUrls = useCallback(
    (urls: string[]) => {
      const current = storeRef.current;
      const targetId = current.activeInstanceId;
      const target = current.sessions.find(item => item.instanceId === targetId);
      if (!target) {
        return;
      }
      patchSession(target.instanceId, {
        backupBaseUrls: mergeBackupBaseUrls(target.baseUrl, urls),
      });
    },
    [patchSession],
  );

  const selectSession = useCallback(
    async (instanceId: string) => {
      const current = storeRef.current;
      if (!current.sessions.some(item => item.instanceId === instanceId)) {
        return;
      }
      commit({ ...current, activeInstanceId: instanceId });
    },
    [commit],
  );

  const removeSession = useCallback(
    async (instanceId: string) => {
      const current = storeRef.current;
      const sessions = current.sessions.filter(
        item => item.instanceId !== instanceId,
      );
      const activeInstanceId =
        current.activeInstanceId === instanceId
          ? sessions[0]?.instanceId ?? null
          : current.activeInstanceId;
      commit({ activeInstanceId, sessions });
      if (sessions.length === 0) {
        clockAnchorRef.current = null;
        setClockOffsetMs(0);
      }
    },
    [commit],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      sessions: store.sessions,
      active,
      client,
      error,
      clockOffsetMs,
      now,
      clearError: () => setError(null),
      connect,
      refreshConnection,
      setBackupBaseUrls,
      selectSession,
      removeSession,
      patchSession,
    }),
    [
      ready,
      store.sessions,
      active,
      client,
      error,
      clockOffsetMs,
      now,
      connect,
      refreshConnection,
      setBackupBaseUrls,
      selectSession,
      removeSession,
      patchSession,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return value;
}
