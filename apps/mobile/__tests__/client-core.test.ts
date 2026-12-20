/**
 * MobileClient 核心契约：Accept-Language 动态切换、退避重试/幂等边界、可注入时钟与网络、
 * 以及 Wave 2 新 client 方法的路径/请求体/响应解析。
 */

import {
  DEFAULT_RETRY_POLICY,
  MobileClient,
  getApiLocale,
  isRetryableRequest,
  parseJobsFollowFrame,
  retryDelayMs,
  setApiLocale,
} from '../src/api/client';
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
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    arrayBuffer: async () => Uint8Array.from(text, character => character.charCodeAt(0)).buffer,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
  };
}

function binaryResponse(bytes: Uint8Array, status = 200): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => '',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    headers: {
      get: (name: string) => {
        const key = name.toLowerCase();
        if (key === 'content-type') return 'application/octet-stream';
        if (key === 'x-dsh-file-size') return String(bytes.length);
        return null;
      },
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

function makeClient(
  handler: (call: FetchCall, count: number) => FakeResponse | Promise<FakeResponse>,
  options: { session?: Partial<MobileSession>; sleeps?: number[]; retry?: Partial<typeof DEFAULT_RETRY_POLICY>; patches?: unknown[] } = {},
) {
  const calls: FetchCall[] = [];
  const sleeps = options.sleeps ?? [];
  const patches = options.patches ?? [];
  const client = new MobileClient(session(options.session), {
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return handler(calls[calls.length - 1], calls.length);
    }) as unknown as typeof fetch,
    sleepImpl: async (ms: number) => {
      sleeps.push(ms);
    },
    now: () => 1234567890,
    ...(options.retry ? { retry: options.retry } : {}),
    onSessionPatch: patch => {
      patches.push(patch);
    },
  });
  return { client, calls, sleeps, patches };
}

function bodyOf(call: FetchCall): Record<string, unknown> {
  return JSON.parse(String(call.init.body ?? '{}')) as Record<string, unknown>;
}

afterEach(() => {
  setApiLocale('zh-CN');
});

describe('setApiLocale', () => {
  test('updates Accept-Language for plain requests and SSE builders', async () => {
    expect(getApiLocale()).toBe('zh-CN');
    setApiLocale('en');
    expect(getApiLocale()).toBe('en');

    const { client, calls } = makeClient(() => jsonResponse(200, { ok: true }));
    const sse = client.buildSseRequest('s1').headers;
    expect(sse['Accept-Language']).toBe('en');
    expect(client.buildEventStreamRequest().headers['Accept-Language']).toBe('en');

    await client.status();
    expect((calls[0].init.headers as Record<string, string>)['Accept-Language']).toBe('en');

    setApiLocale('zh-CN');
    expect(client.buildSseRequest('s1').headers['Accept-Language']).toBe('zh-CN');
  });

  test('applies to binary upload chunk headers too', async () => {
    setApiLocale('en');
    const { client, calls } = makeClient(() => jsonResponse(200, { ok: true, received: 3 }));
    await client.uploadChunkBin('up-1', 0, new Uint8Array([1, 2, 3]));
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Accept-Language']).toBe('en');
    expect(headers['X-Dsh-Wire']).toBe('bin');
  });
});

describe('retry policy', () => {
  test('pure classification: GET / range downloads / upload chunks / idempotency keys only', () => {
    expect(isRetryableRequest('GET', '/api/mobile/v1/status')).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/file/read', { path: 'x' })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/session/file', { sessionId: 's' })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/upload/chunk', { uploadId: 'u', index: 0 })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/session/send', { sessionId: 's' })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/session/rename', { sessionId: 's' })).toBe(false);
    expect(isRetryableRequest('POST', '/api/mobile/v1/session/rename', { sessionId: 's', clientMessageId: 'c1' })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/upload/finish', { uploadId: 'u1' })).toBe(true);
    expect(isRetryableRequest('POST', '/api/mobile/v1/upload/begin', { name: 'a' })).toBe(false);
  });

  test('exponential backoff delay is capped', () => {
    const policy = { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 250 };
    expect(retryDelayMs(1, policy)).toBe(100);
    expect(retryDelayMs(2, policy)).toBe(200);
    expect(retryDelayMs(3, policy)).toBe(250);
    expect(retryDelayMs(9, policy)).toBe(250);
  });

  test('GET retries on network errors with injected sleep, then succeeds', async () => {
    const { client, calls, sleeps } = makeClient(
      (_call, count) => {
        if (count < 3) throw new Error('socket reset');
        return jsonResponse(200, { ok: true, serverTime: 1700000000000, tailscaleUrls: ['http://100.64.0.10:48945'] });
      },
      { sleeps: [], retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 500 } },
    );
    const status = await client.status();
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
    expect(status.serverTime).toBe(1700000000000);
    expect(status.tailscaleUrls).toEqual(['http://100.64.0.10:48945']);
  });

  test('write without idempotency key is not retried', async () => {
    const { client, calls, sleeps } = makeClient(
      () => {
        throw new Error('socket reset');
      },
      { retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 50 } },
    );
    await expect(client.renameSession('s1', '新标题')).rejects.toMatchObject({ status: 0, code: 'network' });
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  test('session/send retries with the same clientMessageId', async () => {
    const { client, calls, sleeps } = makeClient(
      (_call, count) => {
        if (count === 1) throw new Error('timeout');
        return jsonResponse(200, { ok: true, accepted: true });
      },
      { retry: { maxAttempts: 3, baseDelayMs: 50, maxDelayMs: 200 } },
    );
    await client.sendMessage('s1', '你好', 'cid-fixed');
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([50]);
    expect(bodyOf(calls[0]).clientMessageId).toBe('cid-fixed');
    expect(bodyOf(calls[1]).clientMessageId).toBe('cid-fixed');
    expect(calls[0].url).toBe(calls[1].url);
  });

  test('upload binary chunk retries; 4xx is never retried; 5xx GET retries', async () => {
    const upload = makeClient(
      (_call, count) => (count === 1 ? Promise.reject(new Error('reset')) : jsonResponse(200, { ok: true, received: 4 })),
      { retry: { maxAttempts: 2, baseDelayMs: 5, maxDelayMs: 5 } },
    );
    await expect(upload.client.uploadChunkBin('u1', 0, new Uint8Array([1, 2, 3, 4]))).resolves.toEqual({ ok: true, received: 4 });
    expect(upload.calls).toHaveLength(2);

    const bad = makeClient(() => jsonResponse(404, { ok: false, error: { code: 'missing', message: '没了' } }), {
      retry: { maxAttempts: 3, baseDelayMs: 5, maxDelayMs: 5 },
    });
    await expect(bad.client.status()).rejects.toMatchObject({ status: 404, code: 'missing' });
    expect(bad.calls).toHaveLength(1);

    const flaky = makeClient(
      (_call, count) => (count < 3 ? jsonResponse(503, { ok: false, error: { code: 'busy', message: '忙' } }) : jsonResponse(200, { ok: true })),
      { retry: { maxAttempts: 3, baseDelayMs: 5, maxDelayMs: 5 } },
    );
    await expect(flaky.client.status()).resolves.toEqual({ ok: true });
    expect(flaky.calls).toHaveLength(3);
  });

  test('candidate fallback still works across base URLs, patch uses injected clock', async () => {
    const { client, calls, patches } = makeClient(
      call => {
        if (call.url.startsWith('http://100.64.0.10')) throw new Error('down');
        return jsonResponse(200, { ok: true });
      },
      {
        session: { baseUrl: 'http://100.64.0.10:48945', backupBaseUrls: ['http://100.64.0.11:48945'] },
        retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
      },
    );
    await expect(client.status()).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(2);
    expect(patches).toEqual([
      { baseUrl: 'http://100.64.0.11:48945', backupBaseUrls: ['http://100.64.0.10:48945'] },
    ]);
    expect(client.getSession().baseUrl).toBe('http://100.64.0.11:48945');
    expect(client.getSession().updatedAt).toBe(1234567890);
  });
});

describe('Wave 2 client methods', () => {
  test('goal create / complete / history and plan mode shapes', async () => {
    const { client, calls } = makeClient(call => {
      if (call.url.includes('/session/goal/history')) {
        return jsonResponse(200, { ok: true, items: [], hasMore: false, nextBeforeSeq: null });
      }
      if (call.url.includes('/session/plan-mode')) {
        return jsonResponse(200, { ok: true, active: true, pending: true });
      }
      if (call.url.includes('/session/goal')) {
        const body = bodyOf(call);
        return jsonResponse(200, body.action === 'create'
          ? { ok: true, ref: { id: 'g1', revision: 1 } }
          : { ok: true, id: 'g1', revision: 2, objective: 'x', phase: 'complete', maxGoalRounds: 8, roundsStarted: 0, createdAt: 1, updatedAt: 2 });
      }
      return jsonResponse(200, { ok: true });
    });
    await expect(client.createGoal('s1', '目标', 12)).resolves.toEqual({ ok: true, ref: { id: 'g1', revision: 1 } });
    expect(calls[0].url).toBe('http://100.64.0.10:48945/api/mobile/v1/session/goal');
    expect(bodyOf(calls[0])).toEqual({ sessionId: 's1', action: 'create', objective: '目标', maxGoalRounds: 12 });

    await client.completeGoal('s1', { id: 'g1', revision: 1 });
    expect(bodyOf(calls[1])).toEqual({ sessionId: 's1', action: 'complete', ref: { id: 'g1', revision: 1 } });

    await client.goalHistory('s1', { beforeSeq: 30, limit: 10 });
    expect(calls[2].url).toContain('/api/mobile/v1/session/goal/history?');
    expect(calls[2].url).toContain('sessionId=s1');
    expect(calls[2].url).toContain('beforeSeq=30');
    expect(calls[2].url).toContain('limit=10');

    await expect(client.setPlanMode('s1', true)).resolves.toEqual({ ok: true, active: true, pending: true });
    expect(bodyOf(calls[3])).toEqual({ sessionId: 's1', active: true });
  });

  test('jobsStart returns explicit unsupported on 501; jobsFollow request builder and frame parser', async () => {
    const { client, calls } = makeClient(() => jsonResponse(501, { ok: false, error: { code: 'jobs-start-unsupported', message: '不能启动' } }));
    await expect(client.jobsStart('s1')).resolves.toEqual({
      ok: false,
      supported: false,
      error: { code: 'jobs-start-unsupported', message: '不能启动' },
    });
    expect(calls[0].url).toBe('http://100.64.0.10:48945/api/mobile/v1/jobs/start');

    const follow = client.buildJobsFollowRequest('job-1', { sessionId: 's1', from: 42 });
    expect(follow.url).toBe(
      'http://100.64.0.10:48945/api/mobile/v1/jobs/follow?sessionId=s1&jobId=job-1&from=42',
    );
    expect(follow.headers.Accept).toBe('text/event-stream');

    expect(parseJobsFollowFrame('{"type":"opened","sessionId":"s1","jobId":"j","job":{},"from":0}')).toEqual({
      type: 'opened', sessionId: 's1', jobId: 'j', job: {}, from: 0,
    });
    expect(parseJobsFollowFrame('not json')).toBeNull();
    expect(parseJobsFollowFrame('{"foo":1}')).toBeNull();
    expect(parseJobsFollowFrame('{"type":"output","chunks":[],"next":1}')).toEqual({ type: 'output', chunks: [], next: 1 });
  });

  test('feedback submit/thread, announcements, hostWeb, host secret and preview connection', async () => {
    const { client, calls } = makeClient(call => {
      const url = call.url;
      if (url.includes('/host-settings/secret')) {
        return jsonResponse(200, { ok: true, ns: 'ns', ref: 'REF', configured: true, source: 'file', writable: true });
      }
      if (url.includes('/host-web')) return jsonResponse(200, { ok: true, available: true, port: 3080, token: 'tok' });
      if (url.includes('/announcements')) return jsonResponse(200, { ok: true, items: [] });
      if (url.includes('/feedback/thread')) {
        return jsonResponse(200, { ok: true, thread: { id: 1, thread_key: 't1', status: 'open', messages: [] } });
      }
      if (url.includes('/feedback')) return jsonResponse(200, { ok: true, threadKey: 't1', message: '已提交' });
      return jsonResponse(200, { ok: true });
    });

    await client.setHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY', 'sk-1');
    expect(bodyOf(calls[0])).toEqual({ ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'set', value: 'sk-1' });
    await client.describeHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY');
    expect(bodyOf(calls[1])).toEqual({ ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'describe' });
    await client.clearHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY');
    expect(bodyOf(calls[2])).toEqual({ ns: 'web-search-deepseek', ref: 'DEEPSEEK_API_KEY', action: 'unset' });

    await expect(client.hostWeb()).resolves.toEqual({ ok: true, available: true, port: 3080, token: 'tok' });
    await expect(client.announcements()).resolves.toEqual({ ok: true, items: [] });

    await client.feedbackSubmit({ content: '问题', threadKey: 't1', context: { app_version: '1.0.0' } });
    expect(bodyOf(calls[5])).toEqual({ content: '问题', threadKey: 't1', context: { app_version: '1.0.0' } });
    await client.feedbackThread('t1');
    expect(calls[6].url).toBe('http://100.64.0.10:48945/api/mobile/v1/feedback/thread?threadKey=t1');

    const preview = client.previewConnection({ port: 3001, mode: 'webapp' });
    expect(preview.url).toBe(
      'http://100.64.0.10:48945/api/mobile/v1/preview?port=3001&host=localhost&scheme=http&mode=webapp',
    );
    expect(preview.headers.Accept).toBe('text/event-stream');
    expect(client.previewConnection({ port: 3001, host: '192.168.1.5', scheme: 'https' }).url).toContain(
      'host=192.168.1.5&scheme=https',
    );
  });

  test('binary downloads retry and keep their bytes', async () => {
    const { client, calls, sleeps } = makeClient(
      (_call, count) => {
        if (count === 1) throw new Error('reset');
        return binaryResponse(new Uint8Array([1, 2, 3]));
      },
      { retry: { maxAttempts: 2, baseDelayMs: 7, maxDelayMs: 7 } },
    );
    const bytes = await client.fileRead('/tmp/a', 's1', 0, 10);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([7]);
    expect(Array.from(bytes.bytes)).toEqual([1, 2, 3]);
    expect(bytes.size).toBe(3);
  });
});
