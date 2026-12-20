/**
 * 连接诊断（relay config / diagnostics / check-port / reconnect / restart-sidecar / probe）
 * 集成测试：自包含启动 mock-host.cjs，走协议 v2 信封验证 mock 路由契约。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('relay diagnostics mock integration', () => {
  let child;
  let client;

  beforeAll(async () => {
    const port = await freePort();
    const started = await startMockHost(port);
    child = started.child;
    const session = tailscaleSession(started.baseUrl);
    client = new MobileClient(session);
  });

  afterAll(async () => {
    if (child) {
      child.kill();
    }
  });

  test('relayConfig returns config and address candidates', async () => {
    const body = await client.relayConfig();
    expect(body.ok).toBe(true);
    expect(body.config).toMatchObject({
      enabled: true,
      name: 'Mock Desk',
      lanEnabled: true,
      lanDiscoveryEnabled: true,
      lanPort: 51887,
      relayUrl: 'https://relay.example.com',
      registerSecretSet: true,
    });
    expect(body.config.relayUrls).toEqual([
      'https://relay.example.com',
      'https://relay2.example.com',
    ]);
    expect(body.addresses.port).toBe(51887);
    expect(Array.isArray(body.addresses.lan)).toBe(true);
    expect(body.addresses.lan.length).toBeGreaterThan(0);
    expect(Array.isArray(body.addresses.public)).toBe(true);
    expect(Array.isArray(body.addresses.ipv6)).toBe(true);
    expect(body.addresses.preferred).toBe('192.168.1.20');
  });

  test('relayDiagnostics returns host, relay, port, tunnel, sidecar, mirror and faults', async () => {
    const body = await client.relayDiagnostics();
    expect(body.ok).toBe(true);
    expect(body.host).toMatchObject({
      plugin: '0.5.197',
      platform: 'linux',
      arch: 'x64',
      webPort: 51999,
    });
    expect(body.relay).toEqual({ enabled: true });
    expect(body.port).toEqual({ requested: 51887, inUse: 51887, adjusted: false });
    expect(body.tunnel).toMatchObject({ state: 'connected', kind: 'relay' });
    expect(body.sidecar).toMatchObject({ state: 'running', restartError: null });
    expect(body.mirror).toMatchObject({ ok: true, error: null });
    expect(body.addresses.lan).toEqual([
      'http://192.168.1.20:51887',
      'http://10.0.2.2:51887',
    ]);
    expect(body.faults.installed).toBe(true);
    expect(body.faults.total).toBe(1);
    expect(body.faults.faults[0]).toMatchObject({
      kind: 'relay-reconnect',
      fatal: false,
    });
    expect(body.faults.faults[0].message).toContain('超时');
    expect(body.apply).toMatchObject({ ok: true, stage: 'commit' });
  });

  test('relayCheckPort reports available/ours/host-web-port/in-use/out-of-range', async () => {
    await expect(client.relayCheckPort(51887)).resolves.toEqual({
      ok: true,
      port: 51887,
      available: true,
      ours: true,
      listening: true,
      currentPort: 51887,
    });
    await expect(client.relayCheckPort(51999)).resolves.toEqual({
      ok: true,
      port: 51999,
      available: false,
      ours: false,
      listening: true,
      currentPort: 51887,
      reason: 'host-web-port',
    });
    await expect(client.relayCheckPort(51888)).resolves.toEqual({
      ok: true,
      port: 51888,
      available: false,
      ours: false,
      listening: false,
      currentPort: 51887,
      reason: 'in-use',
    });
    await expect(client.relayCheckPort(52000)).resolves.toEqual({
      ok: true,
      port: 52000,
      available: true,
      ours: false,
      listening: false,
      currentPort: 51887,
    });
    await expect(client.relayCheckPort(80)).resolves.toEqual({
      ok: true,
      port: null,
      available: false,
      reason: 'out-of-range',
    });
    await expect(client.relayCheckPort(70000)).resolves.toEqual({
      ok: true,
      port: null,
      available: false,
      reason: 'out-of-range',
    });
  });

  test('relayProbe returns latency for http(s) urls and rejects empty input', async () => {
    const body = await client.relayProbe([
      'https://relay.example.com',
      'https://relay2.example.com/',
      'ftp://ignored.example.com',
      '',
    ]);
    expect(body.ok).toBe(true);
    expect(body.results).toHaveLength(2);
    expect(body.results.map(item => item.url)).toEqual([
      'https://relay.example.com',
      'https://relay2.example.com',
    ]);
    for (const item of body.results) {
      expect(typeof item.ms).toBe('number');
      expect(item.ms).toBeGreaterThanOrEqual(0);
    }
    await expect(client.relayProbe([])).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
  });

  test('relayReconnect and relayRestartSidecar start work and bump sidecar restarts', async () => {
    await expect(client.relayReconnect()).resolves.toEqual({
      ok: true,
      started: true,
    });
    const before = await client.relayDiagnostics();
    const beforeRestarts = before.sidecar.restarts ?? 0;
    await expect(client.relayRestartSidecar()).resolves.toEqual({
      ok: true,
      started: true,
    });
    const after = await client.relayDiagnostics();
    expect(after.sidecar.restarts).toBe(beforeRestarts + 1);
    expect(after.sidecar.restartedAt).toBeGreaterThan(0);
  });
});
