/**
 * T10 连接韧性：Tailscale 候选填充/备用回写、时钟偏移与墙钟跳变、
 * 请求重试/幂等边界、断网错误分类、ConnectScreen 备用地址展示。
 */
/* eslint-env node */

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

jest.mock('react-native-keychain', () => ({
  __esModule: true,
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly' },
}));

let mockAppValue: Record<string, unknown> = {};

jest.mock('../src/state/AppContext', () => {
  const actual = jest.requireActual('../src/state/AppContext');
  return {
    ...actual,
    useApp: () => mockAppValue,
  };
});

jest.mock('../src/components/ui', () => {
  const React = require('react');
  return {
    PrimaryButton: ({ label }: { label: string }) =>
      React.createElement('button', null, label),
  };
});

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({
      goBack: jest.fn(),
      reset: jest.fn(),
      getState: () => ({ routeNames: [] }),
    }),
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
      locale: 'zh-CN',
      t: (key: string, params?: Record<string, string | number>) =>
        actual.translate('zh-CN', key, params),
      setLocale: async () => undefined,
    }),
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ApiError, MobileClient } from '../src/api/client';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import {
  buildSessionFromStatus,
  classifyConnectError,
  computeClockOffset,
  createClockAnchor,
  mergeBackupBaseUrls,
  normalizeTailscaleUrl,
  readClockNow,
  tailscaleCandidatesFromStatus,
} from '../src/state/AppContext';
import { ThemeProvider } from '../src/theme';
import type { StatusBody } from '../src/types/api';
import type { MobileSession } from '../src/types/session';

interface FetchCall {
  url: string;
  init: RequestInit;
}

interface FakeResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  headers: { get: (name: string) => string | null };
}

function jsonResponse(status: number, body: unknown): FakeResponse {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    arrayBuffer: async () => Uint8Array.from(text, c => c.charCodeAt(0)).buffer,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json' : null,
    },
  };
}

function session(overrides: Partial<MobileSession> = {}): MobileSession {
  return {
    version: 1,
    authMode: 'tailscale',
    instanceId: 'ts-instance',
    hostName: 'Tailscale 宿主',
    baseUrl: 'http://100.64.0.10:48945',
    backupBaseUrls: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('connect candidates', () => {
  test('地址归一化拒绝非 http/https scheme 与空 host，裸 host:port 仍补 http', () => {
    expect(normalizeTailscaleUrl('ftp://x')).toBe('');
    expect(normalizeTailscaleUrl('ftp://100.64.0.1:48945')).toBe('');
    expect(normalizeTailscaleUrl('file:///etc/passwd')).toBe('');
    expect(normalizeTailscaleUrl('http://')).toBe('');
    expect(normalizeTailscaleUrl('https://')).toBe('');
    expect(normalizeTailscaleUrl('http:///x')).toBe('');
    expect(normalizeTailscaleUrl('example.com:48945')).toBe(
      'http://example.com:48945',
    );
    expect(normalizeTailscaleUrl('http://100.64.0.1:48945/')).toBe(
      'http://100.64.0.1:48945',
    );
  });

  test('只消费 /status 的 tailscaleUrls，不回写 LAN/relay/主地址', () => {
    const status = {
      ok: true,
      baseUrl: 'http://100.64.0.10:48945',
      tailscaleUrls: [
        'http://100.64.0.11:48945/',
        'http://100.64.0.10:48945',
        'dsh-host.tailnet.ts.net:48945',
        'http://100.64.0.11:48945',
      ],
      relayUrl: 'https://relay.example.com',
      relayUrls: ['https://relay.example.com'],
      lanUrls: ['http://192.168.1.9:48945'],
      ipv6: ['http://[fd00::1]:48945'],
    } as unknown as StatusBody;
    expect(
      tailscaleCandidatesFromStatus(status, 'http://100.64.0.10:48945'),
    ).toEqual([
      'http://100.64.0.11:48945',
      'http://dsh-host.tailnet.ts.net:48945',
    ]);
    expect(
      tailscaleCandidatesFromStatus({ ok: true }, 'http://100.64.0.10:48945'),
    ).toEqual([]);
  });

  test('手动备用地址与宿主候选合并、去重且排除主地址', () => {
    expect(
      mergeBackupBaseUrls(
        'http://100.64.0.10:48945/',
        ['http://manual.tailnet.ts.net:48945', 'http://100.64.0.10:48945'],
        ['http://manual.tailnet.ts.net:48945/', 'http://100.64.0.12:48945'],
      ),
    ).toEqual([
      'http://manual.tailnet.ts.net:48945',
      'http://100.64.0.12:48945',
    ]);
  });

  test('buildSessionFromStatus 回写候选与时钟偏移，并保留手动地址顺序', () => {
    const status = {
      ok: true,
      instanceId: 'ts-host',
      name: 'demo-host',
      hostPlatform: 'darwin',
      serverTime: 1_000_000,
      tailscaleUrls: ['http://100.64.0.11:48945', 'http://100.64.0.12:48945'],
      relayUrl: 'https://relay.example.com',
    } as StatusBody;
    const { session: built, clockOffsetMs } = buildSessionFromStatus(
      'http://100.64.0.10:48945/',
      status,
      900_000,
      { manualBackupUrls: ['http://manual.tailnet.ts.net:48945'] },
    );
    expect(built.instanceId).toBe('ts-host');
    expect(built.hostName).toBe('demo-host');
    expect(built.hostPlatform).toBe('darwin');
    expect(built.baseUrl).toBe('http://100.64.0.10:48945');
    expect(built.backupBaseUrls).toEqual([
      'http://manual.tailnet.ts.net:48945',
      'http://100.64.0.11:48945',
      'http://100.64.0.12:48945',
    ]);
    expect(built.clockOffsetMs).toBe(100_000);
    expect(clockOffsetMs).toBe(100_000);
    expect(JSON.stringify(built)).not.toContain('relay.example.com');
  });

  test('主地址不可达时自动切换备用并回写会话', async () => {
    const deadUrl = 'http://100.64.0.10:48945';
    const backupUrl = 'http://100.64.0.11:48945';
    const calls: FetchCall[] = [];
    const patches: Array<Partial<MobileSession>> = [];
    const client = new MobileClient(
      session({ baseUrl: deadUrl, backupBaseUrls: [backupUrl] }),
      {
        fetchImpl: (async (url: string, init: RequestInit) => {
          calls.push({ url: String(url), init });
          if (String(url).startsWith(backupUrl)) {
            return jsonResponse(200, {
              ok: true,
              instanceId: 'ts-host',
              serverTime: 1_000_000,
            });
          }
          throw new TypeError('Network request failed');
        }) as unknown as typeof fetch,
        sleepImpl: async () => undefined,
        now: () => 5000,
        retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 20 },
        onSessionPatch: patch => {
          patches.push(patch);
        },
      },
    );
    const status = await client.status();
    expect(status.instanceId).toBe('ts-host');
    expect(client.getSession().baseUrl).toBe(backupUrl);
    expect(client.getSession().backupBaseUrls).toEqual([deadUrl]);
    expect(patches[patches.length - 1]).toMatchObject({ baseUrl: backupUrl });
    expect(calls.some(call => call.url.startsWith(backupUrl))).toBe(true);
  });
});

describe('clock calibration', () => {
  test('serverTime 计算 offset，缺字段时不覆盖', () => {
    expect(computeClockOffset(1_000_000, 900_000)).toBe(100_000);
    expect(computeClockOffset(undefined, 900_000)).toBeNull();
    expect(computeClockOffset(Number.NaN, 900_000)).toBeNull();
  });

  test('设备墙钟前后跳变不影响已校准时间，重新校准后恢复', () => {
    const offset = computeClockOffset(1_000_000, 500_000);
    expect(offset).toBe(500_000);
    const anchor = createClockAnchor(offset as number, 500_000, 10_000);
    expect(readClockNow(anchor, 500_000 + 3_600_000, 15_000)).toBe(1_005_000);
    expect(readClockNow(anchor, 500_000 - 3_600_000, 15_000)).toBe(1_005_000);

    const recalibrated = createClockAnchor(
      computeClockOffset(2_000_000, 500_000) as number,
      500_000,
      15_000,
    );
    expect(readClockNow(recalibrated, 500_000, 15_000)).toBe(2_000_000);
    expect(readClockNow(null, 1234, 10)).toBe(1234);
  });
});

describe('retry and error classification', () => {
  test('session/send 重试复用 clientMessageId，普通写操作不盲重试', async () => {
    const calls: FetchCall[] = [];
    const sleeps: number[] = [];
    let sendAttempts = 0;
    const client = new MobileClient(session(), {
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init });
        const path = new URL(String(url)).pathname;
        if (path === '/api/mobile/v1/session/send') {
          sendAttempts += 1;
          if (sendAttempts < 3) {
            return jsonResponse(503, {
              ok: false,
              error: { code: 'busy', message: 'busy' },
            });
          }
          return jsonResponse(200, { ok: true });
        }
        if (path === '/api/mobile/v1/session/rename') {
          return jsonResponse(500, {
            ok: false,
            error: { code: 'boom', message: 'boom' },
          });
        }
        return jsonResponse(404, {});
      }) as unknown as typeof fetch,
      sleepImpl: async (ms: number) => {
        sleeps.push(ms);
      },
      now: () => 1,
      retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000 },
    });

    await expect(
      client.sendMessage('s1', 'hi', 'cid-1'),
    ).resolves.toMatchObject({ ok: true });
    const sendCalls = calls.filter(call =>
      call.url.startsWith('http://100.64.0.10:48945/api/mobile/v1/session/send'),
    );
    expect(sendCalls).toHaveLength(3);
    const ids = sendCalls.map(
      call => (JSON.parse(String(call.init.body)) as { clientMessageId: string }).clientMessageId,
    );
    expect(ids).toEqual(['cid-1', 'cid-1', 'cid-1']);
    expect(sleeps).toEqual([100, 200]);

    const before = calls.length;
    await expect(
      client.renameSession('s1', 'new title'),
    ).rejects.toBeInstanceOf(ApiError);
    expect(calls.length - before).toBe(1);
  });

  test('错误分类：网络/超时/401 不可重试/5xx 可重试/其它 4xx', () => {
    expect(
      classifyConnectError(new ApiError(0, 'network', '连接失败')),
    ).toMatchObject({ kind: 'network', retryable: true, status: 0 });
    expect(
      classifyConnectError(new ApiError(0, 'network', '连接超时')),
    ).toMatchObject({ kind: 'timeout', retryable: true, status: 0 });
    expect(classifyConnectError(new Error('timed out'))).toMatchObject({
      kind: 'timeout',
      retryable: true,
    });
    expect(
      classifyConnectError(new ApiError(401, 'unauthorized', 'unauthorized')),
    ).toMatchObject({ kind: 'auth', retryable: false, status: 401 });
    expect(
      classifyConnectError(new ApiError(500, 'internal', 'boom')),
    ).toMatchObject({ kind: 'server', retryable: true, status: 500 });
    expect(
      classifyConnectError(new ApiError(429, 'rate-limited', 'slow down')),
    ).toMatchObject({ kind: 'server', retryable: true, status: 429 });
    expect(
      classifyConnectError(new ApiError(400, 'bad-request', 'bad')),
    ).toMatchObject({ kind: 'client', retryable: false, status: 400 });
  });
});

describe('ConnectScreen backup management', () => {
  test('展示已保存的备用地址与添加/删除入口', () => {
    mockAppValue = {
      connect: jest.fn(async () => undefined),
      error: null,
      clearError: jest.fn(),
      active: session({
        backupBaseUrls: ['http://100.64.0.11:48945'],
      }),
      setBackupBaseUrls: jest.fn(),
      refreshConnection: jest.fn(async () => null),
    };
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <ConnectScreen />
      </ThemeProvider>,
    );
    expect(html).toContain('备用地址');
    expect(html).toContain('http://100.64.0.11:48945');
    expect(html).toContain('删除');
    expect(html).toContain('刷新备用地址');
    expect(html).toContain('连接 Tailscale 宿主');
  });
});
