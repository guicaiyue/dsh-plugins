import type { BuiltRequest } from '../src/api/client';
import {
  PreviewError,
  PreviewSessionController,
  buildHostWebLoginPath,
  buildHostWebLoginUrl,
  buildLocalUrl,
  classifyBrowserNavigation,
  displayAddressFor,
  formatTargetUrl,
  isAllowedPreviewHost,
  isLoopbackHost,
  parsePreviewUrl,
  previewConnectionParams,
  resolveMarkdownLink,
  rewriteSameTargetUrl,
  setMarkdownLinkPolicy,
  toWebSocketUrl,
  type PreviewBridgeLike,
  type PreviewClientLike,
  type PreviewSessionState,
} from '../src/core/previewClient';
import { createBrowserNative } from '../src/native/browser';
import type {
  BrowserBridgeEvent,
  BrowserBridgeOptions,
  BrowserBridgeStartResult,
} from '../src/native/browser';
import type { HostWebBody, PreviewConnectionParams } from '../src/types/api';

async function flush(times = 6): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
}

function createFakeClient(options: {
  hostWeb?: () => Promise<HostWebBody>;
  baseUrl?: string;
} = {}) {
  const previewCalls: PreviewConnectionParams[] = [];
  let hostWebCalls = 0;
  const client: PreviewClientLike = {
    async hostWeb(): Promise<HostWebBody> {
      hostWebCalls += 1;
      if (options.hostWeb) return options.hostWeb();
      return { ok: true, available: true, port: 3080, token: 'tok' };
    },
    previewConnection(params: PreviewConnectionParams): BuiltRequest {
      previewCalls.push(params);
      const query = new URLSearchParams();
      query.set('port', String(params.port));
      query.set('host', params.host ?? 'localhost');
      query.set('scheme', params.scheme ?? 'http');
      if (params.mode) query.set('mode', params.mode);
      return {
        url: `${options.baseUrl ?? 'http://100.64.0.1:48945'}/api/mobile/v1/preview?${query.toString()}`,
        headers: { 'X-Dsh-Device': 'tailscale', 'X-Dsh-Device-Name': 'Android Phone' },
      };
    },
  };
  return {
    client,
    previewCalls,
    get hostWebCalls() {
      return hostWebCalls;
    },
  };
}

function createFakeBridge() {
  const starts: BrowserBridgeOptions[] = [];
  const stops: string[] = [];
  let listener: ((event: BrowserBridgeEvent) => void) | null = null;
  let sessionCounter = 0;
  let nextPort = 41000;
  const bridge: PreviewBridgeLike & {
    starts: BrowserBridgeOptions[];
    stops: string[];
    emit: (event: BrowserBridgeEvent) => void;
    hasListener: () => boolean;
  } = {
    starts,
    stops,
    async startBridge(options: BrowserBridgeOptions) {
      starts.push(options);
      sessionCounter += 1;
      nextPort += 1;
      return { port: nextPort, sessionId: `session-${sessionCounter}` };
    },
    async stopBridge(sessionId?: string) {
      stops.push(sessionId ?? '');
    },
    onEvent(nextListener) {
      listener = nextListener;
      return () => {
        if (listener === nextListener) listener = null;
      };
    },
    emit(event) {
      listener?.(event);
    },
    hasListener() {
      return listener !== null;
    },
  };
  return bridge;
}

const sampleTarget = {
  host: 'localhost',
  port: 3001,
  scheme: 'http' as const,
};

describe('preview URL parsing and host policy', () => {
  test('parsePreviewUrl extracts scheme/host/port/path and defaults ports', () => {
    expect(parsePreviewUrl('http://localhost:3001/foo?x=1#top')).toEqual({
      url: 'http://localhost:3001/foo?x=1#top',
      scheme: 'http',
      host: 'localhost',
      port: 3001,
      path: '/foo?x=1#top',
    });
    expect(parsePreviewUrl('https://192.168.1.8/app')).toMatchObject({
      scheme: 'https',
      host: '192.168.1.8',
      port: 443,
      path: '/app',
    });
    expect(parsePreviewUrl('http://[::1]:5173/x')).toMatchObject({
      host: '::1',
      port: 5173,
      path: '/x',
    });
    expect(parsePreviewUrl('http://LOCALHOST/')).toMatchObject({
      host: 'localhost',
      port: 80,
      path: '/',
    });
    expect(parsePreviewUrl('http://localhost:0/')).toBeNull();
    expect(parsePreviewUrl('http://localhost:70000/')).toBeNull();
    expect(parsePreviewUrl('http://user:pass@localhost:3001/')).toBeNull();
    expect(parsePreviewUrl('ftp://localhost:21/')).toBeNull();
    expect(parsePreviewUrl('not a url')).toBeNull();
  });

  test('isAllowedPreviewHost mirrors host loopback/private/reserved policy', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '0.0.0.0',
      '::1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.1',
      '192.168.0.5',
      '100.64.0.1',
      '169.254.1.1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'dev.localhost',
      'app.test',
      'box.local',
      'svc.internal',
      'nas.lan',
      'printer.home.arpa',
    ]) {
      expect({ host, allowed: isAllowedPreviewHost(host) }).toEqual({
        host,
        allowed: true,
      });
    }
    for (const host of [
      '8.8.8.8',
      '172.32.0.1',
      'example.com',
      'localhost.evil.com',
      '192.168.1.1.evil.com',
      '',
    ]) {
      expect({ host, allowed: isAllowedPreviewHost(host) }).toEqual({
        host,
        allowed: false,
      });
    }
    expect(isLoopbackHost('[::1]')).toBe(true);
  });

  test('formatTargetUrl, local URLs and websocket URL conversion', () => {
    expect(formatTargetUrl(sampleTarget, '/a?b=1')).toBe(
      'http://localhost:3001/a?b=1',
    );
    expect(
      formatTargetUrl({ host: 'localhost', port: 443, scheme: 'https' }),
    ).toBe('https://localhost/');
    expect(formatTargetUrl({ host: '::1', port: 5173, scheme: 'http' })).toBe(
      'http://[::1]:5173/',
    );
    expect(buildLocalUrl(43210, '/x')).toBe('http://127.0.0.1:43210/x');
    expect(buildLocalUrl(43210, 'x')).toBe('http://127.0.0.1:43210/x');
    expect(toWebSocketUrl('http://100.64.0.1:48945/api/mobile/v1/preview')).toBe(
      'ws://100.64.0.1:48945/api/mobile/v1/preview',
    );
    expect(toWebSocketUrl('https://host.example/api')).toBe(
      'wss://host.example/api',
    );
    expect(toWebSocketUrl('ws://host/api')).toBe('ws://host/api');
  });

  test('previewConnectionParams only carries mode for webapp', () => {
    expect(previewConnectionParams(sampleTarget)).toEqual({
      port: 3001,
      host: 'localhost',
      scheme: 'http',
    });
    expect(
      previewConnectionParams({
        host: 'localhost',
        port: 3080,
        scheme: 'http',
        mode: 'webapp',
      }),
    ).toEqual({
      port: 3080,
      host: 'localhost',
      scheme: 'http',
      mode: 'webapp',
    });
  });

  test('host-web login URL encodes token', () => {
    expect(buildHostWebLoginPath('a b/c')).toBe('/connect?token=a%20b%2Fc');
    expect(buildHostWebLoginUrl(43210, 'a b/c')).toBe(
      'http://127.0.0.1:43210/connect?token=a%20b%2Fc',
    );
  });

  test('rewriteSameTargetUrl maps loopback aliases and rejects other ports', () => {
    expect(
      rewriteSameTargetUrl('http://localhost:3001/next?q=1', sampleTarget, 43210),
    ).toBe('http://127.0.0.1:43210/next?q=1');
    expect(
      rewriteSameTargetUrl('http://127.0.0.1:3001/', sampleTarget, 43210),
    ).toBe('http://127.0.0.1:43210/');
    expect(
      rewriteSameTargetUrl('http://localhost:3002/', sampleTarget, 43210),
    ).toBeNull();
    expect(
      rewriteSameTargetUrl('https://localhost:3001/', sampleTarget, 43210),
    ).toBeNull();
  });
});

describe('WebView navigation and Markdown link interception', () => {
  test('classifyBrowserNavigation routes local, external, block and rewrite', () => {
    const context = { localPort: 43210, target: sampleTarget };
    expect(
      classifyBrowserNavigation('http://127.0.0.1:43210/page', context),
    ).toEqual({ action: 'allow' });
    expect(
      classifyBrowserNavigation('http://127.0.0.1:43210/a', context),
    ).toEqual({ action: 'allow' });
    expect(
      classifyBrowserNavigation('about:blank', context),
    ).toEqual({ action: 'allow' });
    expect(
      classifyBrowserNavigation('http://localhost:3001/next', context),
    ).toEqual({ action: 'rewrite', url: 'http://127.0.0.1:43210/next' });
    expect(
      classifyBrowserNavigation('http://localhost:43210/local', context),
    ).toEqual({ action: 'rewrite', url: 'http://127.0.0.1:43210/local' });
    expect(
      classifyBrowserNavigation('http://192.168.1.9:5173/', context),
    ).toEqual({ action: 'open-preview', url: 'http://192.168.1.9:5173/' });
    expect(
      classifyBrowserNavigation('https://example.com/doc', context),
    ).toEqual({ action: 'external', url: 'https://example.com/doc' });
    expect(
      classifyBrowserNavigation('mailto:dev@example.com', context),
    ).toEqual({ action: 'external', url: 'mailto:dev@example.com' });
    expect(
      classifyBrowserNavigation('java' + 'script:alert(1)', context),
    ).toEqual({ action: 'block' });
  });

  test('resolveMarkdownLink sends localhost/private/preview links to in-app browser', () => {
    for (const url of [
      'http://localhost:3001/',
      'http://127.0.0.1:5173/',
      'http://[::1]:5173/',
      'http://192.168.1.20:8080/page',
      'http://10.0.0.8:3000/',
      'http://172.16.4.2:5173/',
      'http://100.64.1.2:5173/',
      'http://dev.localhost/',
      'http://box.local:8080/',
    ]) {
      expect({ url, decision: resolveMarkdownLink(url) }).toEqual({
        url,
        decision: { action: 'in-app', url, mode: 'preview' },
      });
    }
    expect(resolveMarkdownLink('https://example.com/a')).toEqual({
      action: 'system',
      url: 'https://example.com/a',
    });
    expect(resolveMarkdownLink('mailto:dev@example.com')).toEqual({
      action: 'system',
      url: 'mailto:dev@example.com',
    });
    expect(resolveMarkdownLink('java' + 'script:alert(1)').action).toBe('block');
  });

  test('Markdown link policy is configurable globally', () => {
    expect(resolveMarkdownLink('http://localhost:3001/').action).toBe('in-app');
    setMarkdownLinkPolicy('system');
    try {
      expect(resolveMarkdownLink('http://localhost:3001/')).toEqual({
        action: 'system',
        url: 'http://localhost:3001/',
      });
      expect(resolveMarkdownLink('http://localhost:3001/', 'local-in-app').action).toBe(
        'in-app',
      );
    } finally {
      setMarkdownLinkPolicy('local-in-app');
    }
  });
});

describe('PreviewSessionController', () => {
  test('openWebapp fetches host-web token, starts bridge and builds login URL', async () => {
    const fakeClient = createFakeClient({
      hostWeb: async () => ({
        ok: true,
        available: true,
        port: 3080,
        token: 't o k',
      }),
    });
    const bridge = createFakeBridge();
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
    });
    const state = await controller.openWebapp();
    expect(state).toMatchObject({
      mode: 'webapp',
      localPort: 41001,
      localOrigin: 'http://127.0.0.1:41001',
      localUrl: 'http://127.0.0.1:41001/connect?token=t%20o%20k',
      displayUrl: 'http://localhost:3080/',
      https: false,
    });
    expect(state.target).toEqual({
      host: 'localhost',
      port: 3080,
      scheme: 'http',
      mode: 'webapp',
    });
    expect(fakeClient.previewCalls).toEqual([
      { port: 3080, host: 'localhost', scheme: 'http', mode: 'webapp' },
    ]);
    expect(bridge.starts).toHaveLength(1);
    expect(bridge.starts[0]!.url).toMatch(
      /^ws:\/\/100\.64\.0\.1:48945\/api\/mobile\/v1\/preview\?port=3080&host=localhost&scheme=http&mode=webapp$/,
    );
    expect(bridge.starts[0]!.headers).toMatchObject({
      'X-Dsh-Device': 'tailscale',
    });
    await controller.dispose();
    expect(bridge.stops).toEqual(['session-1']);
    expect(bridge.hasListener()).toBe(false);
  });

  test('openWebapp surfaces unavailable host-web and request failures', async () => {
    const unavailable = new PreviewSessionController({
      client: createFakeClient({
        hostWeb: async () => ({
          ok: true,
          available: false,
          reason: 'no-launch-token',
        }),
      }).client,
      bridge: createFakeBridge(),
    });
    await expect(unavailable.openWebapp()).rejects.toMatchObject({
      code: 'host-web-unavailable',
      reason: 'no-launch-token',
    });
    await unavailable.dispose();

    const failing = new PreviewSessionController({
      client: createFakeClient({
        hostWeb: async () => {
          throw new Error('network down');
        },
      }).client,
      bridge: createFakeBridge(),
    });
    await expect(failing.openWebapp()).rejects.toMatchObject({
      code: 'host-web-failed',
      message: 'network down',
    });
    await failing.dispose();
  });

  test('openPreview validates URL/host and passes https scheme to host pipe', async () => {
    const fakeClient = createFakeClient();
    const bridge = createFakeBridge();
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
    });
    await expect(controller.openPreview('ftp://localhost/')).rejects.toMatchObject({
      code: 'invalid-preview-url',
    });
    await expect(controller.openPreview('http://8.8.8.8:3000/')).rejects.toMatchObject({
      code: 'host-not-allowed',
    });
    expect(bridge.starts).toHaveLength(0);

    const state = await controller.openPreview('https://localhost:3443/x?q=1');
    expect(state).toMatchObject({
      mode: 'preview',
      https: true,
      localUrl: 'http://127.0.0.1:41001/x?q=1',
      displayUrl: 'https://localhost:3443/x?q=1',
      target: { host: 'localhost', port: 3443, scheme: 'https' },
    });
    expect(fakeClient.previewCalls).toEqual([
      { port: 3443, host: 'localhost', scheme: 'https' },
    ]);
    expect(fakeClient.hostWebCalls).toBe(0);
    await controller.dispose();
  });

  test('openAuto detects host-web port and preserves deep-link path', async () => {
    const fakeClient = createFakeClient({
      hostWeb: async () => ({
        ok: true,
        available: true,
        port: 3080,
        token: 'web-token',
      }),
    });
    const bridge = createFakeBridge();
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
    });
    const state = await controller.openAuto(
      'http://127.0.0.1:3080/extensions/demo/index.html?tab=1',
    );
    expect(state).toMatchObject({
      mode: 'webapp',
      pendingPath: '/extensions/demo/index.html?tab=1',
      localUrl: 'http://127.0.0.1:41001/connect?token=web-token',
      displayUrl: 'http://localhost:3080/extensions/demo/index.html?tab=1',
    });
    expect(fakeClient.previewCalls).toEqual([
      { port: 3080, host: 'localhost', scheme: 'http', mode: 'webapp' },
    ]);
    await controller.dispose();
  });

  test('openAuto keeps private-network links on preview without hostWeb probe', async () => {
    const fakeClient = createFakeClient();
    const bridge = createFakeBridge();
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
    });
    const state = await controller.openAuto('http://192.168.1.50:5173/dev');
    expect(state.mode).toBe('preview');
    expect(fakeClient.hostWebCalls).toBe(0);
    await expect(controller.openAuto('https://example.com/')).rejects.toMatchObject({
      code: 'host-not-allowed',
    });
    await controller.dispose();
  });

  test('no client and unsupported/generic bridge failures are reported', async () => {
    const noClient = new PreviewSessionController({
      client: null,
      bridge: createFakeBridge(),
    });
    await expect(noClient.openPreview('http://localhost:3001/')).rejects.toMatchObject({
      code: 'no-client',
    });
    await noClient.dispose();

    const unsupported = new PreviewSessionController({
      client: createFakeClient().client,
      bridge: {
        startBridge: async () => {
          const error = new Error('unsupported') as Error & { code: string };
          error.code = 'E_UNSUPPORTED';
          throw error;
        },
        stopBridge: async () => undefined,
        onEvent: () => () => {},
      },
    });
    await expect(
      unsupported.openPreview('http://localhost:3001/'),
    ).rejects.toMatchObject({ code: 'unsupported' });
    await unsupported.dispose();

    const failing = new PreviewSessionController({
      client: createFakeClient().client,
      bridge: {
        startBridge: async () => {
          throw new Error('bind failed');
        },
        stopBridge: async () => undefined,
        onEvent: () => () => {},
      },
    });
    await expect(
      failing.openPreview('http://localhost:3001/'),
    ).rejects.toMatchObject({ code: 'bridge-start-failed', message: 'bind failed' });
    await failing.dispose();
  });

  test('bridge 401 on webapp re-fetches host-web token and restarts bridge', async () => {
    const responses: HostWebBody[] = [
      { ok: true, available: true, port: 3080, token: 'token-1' },
      { ok: true, available: true, port: 3081, token: 'token-2' },
    ];
    let index = 0;
    const fakeClient = createFakeClient({
      hostWeb: async () => responses[Math.min(index++, responses.length - 1)]!,
    });
    const bridge = createFakeBridge();
    const sessions: PreviewSessionState[] = [];
    const errors: PreviewError[] = [];
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
      onSession: state => sessions.push(state),
      onError: error => errors.push(error),
    });
    const first = await controller.openWebapp();
    expect(first.localUrl).toContain('token=token-1');

    bridge.emit({
      sessionId: first.sessionId,
      type: 'upgrade-failed',
      status: 401,
      message: 'Unauthorized',
    });
    await flush();

    expect(errors).toEqual([]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.localUrl).toBe(
      'http://127.0.0.1:41002/connect?token=token-2',
    );
    expect(controller.getState()!.sessionId).toBe('session-2');
    expect(bridge.starts).toHaveLength(2);
    expect(bridge.stops).toContain('session-1');
    expect(fakeClient.hostWebCalls).toBe(2);

    // 旧 session 的迟到事件必须被忽略。
    bridge.emit({
      sessionId: first.sessionId,
      type: 'upgrade-failed',
      status: 401,
    });
    await flush();
    expect(sessions).toHaveLength(1);
    expect(errors).toEqual([]);
    await controller.dispose();
  });

  test('token refresh is deduped and bounded until budget is reset', async () => {
    const fakeClient = createFakeClient({
      hostWeb: async () => ({
        ok: true,
        available: true,
        port: 3080,
        token: 'tok',
      }),
    });
    const bridge = createFakeBridge();
    const sessions: PreviewSessionState[] = [];
    const errors: PreviewError[] = [];
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
      maxTokenRefreshes: 1,
      onSession: state => sessions.push(state),
      onError: error => errors.push(error),
    });
    const first = await controller.openWebapp();

    // 同一次 401 重复派发（bridge 事件 + WebView 401 两个入口）只触发一次刷新。
    bridge.emit({ sessionId: first.sessionId, type: 'upgrade-failed', status: 401 });
    bridge.emit({ sessionId: first.sessionId, type: 'upgrade-failed', status: 401 });
    await flush();
    expect(sessions).toHaveLength(1);
    expect(errors).toEqual([]);

    const second = controller.getState()!;
    bridge.emit({ sessionId: second.sessionId, type: 'upgrade-failed', status: 401 });
    await flush();
    expect(errors.map(error => error.code)).toContain('token-refresh-exhausted');
    expect(sessions).toHaveLength(1);

    controller.resetRefreshBudget();
    bridge.emit({ sessionId: second.sessionId, type: 'upgrade-failed', status: 401 });
    await flush();
    expect(sessions).toHaveLength(2);
    await controller.dispose();
  });

  test('preview-mode 401 reports unauthorized without refreshing host-web', async () => {
    const fakeClient = createFakeClient();
    const bridge = createFakeBridge();
    const errors: PreviewError[] = [];
    const controller = new PreviewSessionController({
      client: fakeClient.client,
      bridge,
      onError: error => errors.push(error),
    });
    const state = await controller.openPreview('http://192.168.1.8:5173/');
    bridge.emit({
      sessionId: state.sessionId,
      type: 'upgrade-failed',
      status: 401,
      message: 'bad token',
    });
    await flush();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'unauthorized', status: 401 });
    expect(fakeClient.hostWebCalls).toBe(0);
    await controller.dispose();
  });

  test('upgrade failures and bridge errors surface via onError', async () => {
    const bridge = createFakeBridge();
    const errors: PreviewError[] = [];
    const controller = new PreviewSessionController({
      client: createFakeClient().client,
      bridge,
      onError: error => errors.push(error),
    });
    const state = await controller.openPreview('http://localhost:3001/');
    bridge.emit({
      sessionId: state.sessionId,
      type: 'upgrade-failed',
      status: 403,
      message: 'Forbidden',
    });
    bridge.emit({
      sessionId: state.sessionId,
      type: 'error',
      message: 'boom',
    });
    await flush();
    expect(errors.map(error => error.code)).toEqual([
      'bridge-upgrade-failed',
      'bridge-error',
    ]);
    expect(errors[0]!.status).toBe(403);
    await controller.dispose();
  });

  test('dispose cancels an in-flight bridge start and stops the late session', async () => {
    let resolveStart!: (value: BrowserBridgeStartResult) => void;
    const startPromise = new Promise<BrowserBridgeStartResult>(resolve => {
      resolveStart = resolve;
    });
    const stops: string[] = [];
    const bridge: PreviewBridgeLike = {
      startBridge: () => startPromise,
      stopBridge: async sessionId => {
        if (sessionId) stops.push(sessionId);
      },
      onEvent: () => () => {},
    };
    const controller = new PreviewSessionController({
      client: createFakeClient().client,
      bridge,
    });
    const opening = controller
      .openPreview('http://localhost:3001/')
      .then(
        () => null,
        error => error,
      );
    await flush(2);
    const disposing = controller.dispose();
    resolveStart({ port: 42000, sessionId: 'late-session' });
    const error = await opening;
    await disposing;
    expect(error).toMatchObject({ code: 'cancelled' });
    expect(stops).toContain('late-session');
    await expect(
      controller.openPreview('http://localhost:3001/'),
    ).rejects.toMatchObject({ code: 'cancelled' });
  });

  test('dispose stops the active session and ignores later events', async () => {
    const bridge = createFakeBridge();
    const errors: PreviewError[] = [];
    const controller = new PreviewSessionController({
      client: createFakeClient().client,
      bridge,
      onError: error => errors.push(error),
    });
    const state = await controller.openPreview('http://localhost:3001/');
    await controller.dispose();
    expect(bridge.stops).toEqual([state.sessionId]);
    bridge.emit({
      sessionId: state.sessionId,
      type: 'upgrade-failed',
      status: 401,
    });
    await flush();
    expect(errors).toEqual([]);
  });

  test('displayAddressFor hides webapp login token and restores target paths', () => {
    const webapp = {
      localOrigin: 'http://127.0.0.1:41001',
      mode: 'webapp' as const,
      target: { host: 'localhost', port: 3080, scheme: 'http' as const, mode: 'webapp' as const },
    };
    expect(
      displayAddressFor(
        'http://127.0.0.1:41001/connect?token=secret',
        webapp,
      ),
    ).toBe('http://localhost:3080/');
    expect(
      displayAddressFor(
        'http://127.0.0.1:41001/extensions/demo/index.html',
        webapp,
      ),
    ).toBe('http://localhost:3080/extensions/demo/index.html');
    const preview = {
      localOrigin: 'http://127.0.0.1:41002',
      mode: 'preview' as const,
      target: sampleTarget,
    };
    expect(
      displayAddressFor('http://127.0.0.1:41002/foo?x=1', preview),
    ).toBe('http://localhost:3001/foo?x=1');
    expect(displayAddressFor('https://example.com/', preview)).toBe(
      'https://example.com/',
    );
  });
});

describe('native browser bridge wrapper', () => {
  const options: BrowserBridgeOptions = {
    url: 'ws://100.64.0.1:48945/api/mobile/v1/preview?port=3001',
    headers: { 'X-Dsh-Device': 'tailscale' },
    target: sampleTarget,
  };

  test('degrades with E_UNSUPPORTED when native module is missing or platform is iOS', async () => {
    for (const native of [
      createBrowserNative({ nativeModule: null, platform: 'android' }),
      createBrowserNative({
        nativeModule: { startBridge: jest.fn() },
        platform: 'ios',
      }),
    ]) {
      expect(native.available).toBe(false);
      await expect(native.startBridge(options)).rejects.toMatchObject({
        code: 'E_UNSUPPORTED',
      });
      await expect(native.stopBridge('x')).resolves.toBeUndefined();
      await expect(native.getStatus()).resolves.toMatchObject({
        running: false,
        port: null,
        activeConnections: 0,
      });
      expect(typeof native.onEvent(() => undefined)).toBe('function');
    }
  });

  test('wraps Android native module methods and normalizes results', async () => {
    const nativeModule = {
      startBridge: jest.fn(async () => ({ port: 43210, sessionId: 'abc' })),
      stopBridge: jest.fn(async () => true),
      getStatus: jest.fn(async () => ({
        running: true,
        port: 43210,
        sessionId: 'abc',
        activeConnections: 2,
        totalConnections: 3,
        targetHost: 'localhost',
        targetPort: 3001,
        targetScheme: 'http',
        mode: 'webapp',
      })),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    const native = createBrowserNative({
      nativeModule,
      platform: 'android',
    });
    expect(native.available).toBe(true);
    await expect(native.startBridge(options)).resolves.toEqual({
      port: 43210,
      sessionId: 'abc',
    });
    expect(nativeModule.startBridge).toHaveBeenCalledWith(options);
    await native.stopBridge('abc');
    expect(nativeModule.stopBridge).toHaveBeenCalledWith('abc');
    await native.stopBridge();
    expect(nativeModule.stopBridge).toHaveBeenCalledWith(null);
    await expect(native.getStatus()).resolves.toMatchObject({
      running: true,
      port: 43210,
      activeConnections: 2,
      totalConnections: 3,
      targetHost: 'localhost',
      targetPort: 3001,
      targetScheme: 'http',
      mode: 'webapp',
    });
  });

  test('rejects invalid start results from native', async () => {
    const native = createBrowserNative({
      nativeModule: {
        startBridge: async () => ({ port: 0, sessionId: '' }),
        stopBridge: async () => true,
        getStatus: async () => ({}),
      },
      platform: 'android',
    });
    await expect(native.startBridge(options)).rejects.toMatchObject({
      code: 'E_BROWSER_BRIDGE',
    });
  });
});
