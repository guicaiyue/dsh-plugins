import { MobileClient } from '../src/api/client';
import {
  relayCheckPort,
  relayConfig,
  relayDiagnostics,
  relayProbe,
  relayReconnect,
  relayRestartSidecar,
  type RelayRequester,
} from '../src/api/domains/relay';

interface RecordedCall {
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
}

function makeRequester<T>(response: T): {
  requester: RelayRequester;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const requester: RelayRequester = {
    request<R>(
      method: string,
      path: string,
      query?: Record<string, string | number | boolean | undefined | null>,
      body?: unknown,
    ): Promise<R> {
      calls.push({ method, path, query, body });
      return Promise.resolve(response as unknown as R);
    },
  };
  return { requester, calls };
}

describe('relay domain API', () => {
  test('relayConfig GETs /api/mobile/v1/relay/config', async () => {
    const body = { enabled: true } as never;
    const { requester, calls } = makeRequester(body);
    await expect(relayConfig(requester)).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'GET',
        path: '/api/mobile/v1/relay/config',
        query: undefined,
        body: undefined,
      },
    ]);
  });

  test('relayDiagnostics GETs /api/mobile/v1/relay/diagnostics', async () => {
    const body = { ok: true } as never;
    const { requester, calls } = makeRequester(body);
    await expect(relayDiagnostics(requester)).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'GET',
        path: '/api/mobile/v1/relay/diagnostics',
        query: undefined,
        body: undefined,
      },
    ]);
  });

  test('relayCheckPort POSTs { port } to /api/mobile/v1/relay/check-port', async () => {
    const body = { port: 8787, available: true } as never;
    const { requester, calls } = makeRequester(body);
    await expect(relayCheckPort(requester, 8787)).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/api/mobile/v1/relay/check-port',
        query: undefined,
        body: { port: 8787 },
      },
    ]);
  });

  test('relayReconnect POSTs {} to /api/mobile/v1/relay/reconnect', async () => {
    const body = { ok: true } as never;
    const { requester, calls } = makeRequester(body);
    await expect(relayReconnect(requester)).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/api/mobile/v1/relay/reconnect',
        query: undefined,
        body: {},
      },
    ]);
  });

  test('relayRestartSidecar POSTs {} to /api/mobile/v1/relay/restart-sidecar', async () => {
    const body = { ok: true } as never;
    const { requester, calls } = makeRequester(body);
    await expect(relayRestartSidecar(requester)).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/api/mobile/v1/relay/restart-sidecar',
        query: undefined,
        body: {},
      },
    ]);
  });

  test('relayProbe POSTs { urls } to /api/mobile/v1/relay/probe', async () => {
    const body = { results: [] } as never;
    const { requester, calls } = makeRequester(body);
    await expect(
      relayProbe(requester, ['http://127.0.0.1:8787', 'http://10.0.0.2:8787']),
    ).resolves.toBe(body);
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/api/mobile/v1/relay/probe',
        query: undefined,
        body: { urls: ['http://127.0.0.1:8787', 'http://10.0.0.2:8787'] },
      },
    ]);
  });
});

describe('MobileClient relay wrappers', () => {
  function makeClient<T>(response: T) {
    const client = Object.create(MobileClient.prototype) as MobileClient;
    const { requester, calls } = makeRequester(response);
    Object.assign(client, { request: requester.request });
    return { client, calls };
  }

  test('forwards each wrapper to the same transport call', async () => {
    const cases: Array<{
      call: () => Promise<unknown>;
      method: string;
      path: string;
      body: unknown;
    }> = [];
    const config = makeClient({ enabled: true } as never);
    cases.push({
      call: () => config.client.relayConfig(),
      method: 'GET',
      path: '/api/mobile/v1/relay/config',
      body: undefined,
    });
    const diagnostics = makeClient({ ok: true } as never);
    cases.push({
      call: () => diagnostics.client.relayDiagnostics(),
      method: 'GET',
      path: '/api/mobile/v1/relay/diagnostics',
      body: undefined,
    });
    const checkPort = makeClient({ port: 8787, available: true } as never);
    cases.push({
      call: () => checkPort.client.relayCheckPort(8787),
      method: 'POST',
      path: '/api/mobile/v1/relay/check-port',
      body: { port: 8787 },
    });
    const reconnect = makeClient({ ok: true } as never);
    cases.push({
      call: () => reconnect.client.relayReconnect(),
      method: 'POST',
      path: '/api/mobile/v1/relay/reconnect',
      body: {},
    });
    const restart = makeClient({ ok: true } as never);
    cases.push({
      call: () => restart.client.relayRestartSidecar(),
      method: 'POST',
      path: '/api/mobile/v1/relay/restart-sidecar',
      body: {},
    });
    const probe = makeClient({ results: [] } as never);
    cases.push({
      call: () => probe.client.relayProbe(['http://127.0.0.1:8787']),
      method: 'POST',
      path: '/api/mobile/v1/relay/probe',
      body: { urls: ['http://127.0.0.1:8787'] },
    });

    const recorders = [
      config.calls,
      diagnostics.calls,
      checkPort.calls,
      reconnect.calls,
      restart.calls,
      probe.calls,
    ];
    for (let index = 0; index < cases.length; index += 1) {
      const entry = cases[index];
      await entry.call();
      expect(recorders[index]).toEqual([
        {
          method: entry.method,
          path: entry.path,
          query: undefined,
          body: entry.body,
        },
      ]);
    }
  });
});
