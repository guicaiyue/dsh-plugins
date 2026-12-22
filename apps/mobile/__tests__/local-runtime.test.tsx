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

jest.mock('../src/native/runtime', () => ({
  __esModule: true,
  runtimeNative: {
    available: false,
    support: {
      supported: false,
      platform: 'jest',
      reason: 'missing-native-module',
    },
    prepare: jest.fn(async () => {
      throw Object.assign(new Error('unavailable'), { code: 'E_UNSUPPORTED' });
    }),
    start: jest.fn(async () => {
      throw Object.assign(new Error('unavailable'), { code: 'E_UNSUPPORTED' });
    }),
    stop: jest.fn(async () => undefined),
    status: jest.fn(async () => ({
      running: false,
      version: null,
      url: null,
      pid: null,
      startedAt: null,
    })),
    logs: jest.fn(async () => []),
    wipe: jest.fn(async () => undefined),
    onEvent: jest.fn(() => () => undefined),
  },
}));

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider, translate } from '../src/i18n';
import type { RuntimeNative } from '../src/native/runtime';
import {
  LocalRuntimeProvider,
  createLocalRuntimeController,
  displayLocalEngineUrl,
  isLocalEngineUrl,
  sanitizeRuntimeText,
  useLocalRuntime,
  type LocalRuntimeState,
} from '../src/state/LocalRuntimeContext';

const zh = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('zh-CN', key, params);

function makeNative(overrides: Record<string, unknown> = {}): RuntimeNative {
  return {
    available: true,
    support: { supported: true, platform: 'android', reason: null },
    prepare: jest.fn(async () => ({
      version: '0.3.0-rc.1',
      status: 'ready',
      progress: 1,
    })),
    start: jest.fn(async () => ({
      url: 'http://127.0.0.1:41234/?token=secret-token',
      port: 41234,
      token: 'secret-token',
      pid: 4242,
    })),
    stop: jest.fn(async () => undefined),
    status: jest.fn(async () => ({
      running: false,
      version: null,
      url: null,
      pid: null,
      startedAt: null,
    })),
    logs: jest.fn(async () => [
      'engine ready',
      'url=http://127.0.0.1:41234/?token=secret-token',
    ]),
    wipe: jest.fn(async () => undefined),
    onEvent: jest.fn(() => () => undefined),
    ...overrides,
  } as unknown as RuntimeNative;
}

function makeController(native: RuntimeNative, phases?: string[]) {
  return createLocalRuntimeController({
    native,
    translate: zh,
    onChange: (state: LocalRuntimeState) => {
      phases?.push(state.phase);
    },
  });
}

describe('LocalRuntimeContext controller', () => {
  test('idle -> preparing -> starting -> running on start()', async () => {
    const native = makeNative();
    const phases: string[] = [];
    const controller = makeController(native, phases);
    expect(controller.getState()).toMatchObject({
      phase: 'idle',
      url: null,
      error: null,
      version: null,
      logs: [],
    });

    const outcome = await controller.start();

    expect(outcome).toEqual({
      ok: true,
      url: 'http://127.0.0.1:41234/?token=secret-token',
      error: null,
    });
    expect(phases).toEqual(['preparing', 'starting', 'running']);
    expect(native.prepare).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(1);
    const state = controller.getState();
    expect(state.phase).toBe('running');
    expect(state.version).toBe('0.3.0-rc.1');
    expect(state.url).toBe('http://127.0.0.1:41234/?token=secret-token');
    expect(state.error).toBeNull();
    expect(state.logs).toEqual([
      'engine ready',
      'url=http://127.0.0.1:41234/?token=***',
    ]);
    expect(displayLocalEngineUrl(state.url)).toBe('http://127.0.0.1:41234');
    expect(displayLocalEngineUrl(state.url)).not.toContain('secret-token');
  });

  test('prepare failure (runtime not packaged) stops before start and reports readable error', async () => {
    const prepareError = Object.assign(new Error('assets missing'), {
      code: 'E_RUNTIME_NOT_PACKAGED',
    });
    const native = makeNative({
      prepare: jest.fn(async () => {
        throw prepareError;
      }),
    });
    const phases: string[] = [];
    const controller = makeController(native, phases);

    const outcome = await controller.start();

    expect(outcome.ok).toBe(false);
    expect(native.start).not.toHaveBeenCalled();
    expect(phases).toEqual(['preparing', 'error']);
    expect(controller.getState().phase).toBe('error');
    expect(controller.getState().error).toBe(zh('local.error.notPackaged'));
  });

  test('start failure reports readable error with token redacted', async () => {
    const startError = Object.assign(
      new Error('proot exited; url=http://127.0.0.1:41234/?token=secret-token'),
      { code: 'E_RUNTIME_START' },
    );
    const native = makeNative({
      start: jest.fn(async () => {
        throw startError;
      }),
    });
    const phases: string[] = [];
    const controller = makeController(native, phases);

    const outcome = await controller.start();

    expect(outcome.ok).toBe(false);
    expect(phases).toEqual(['preparing', 'starting', 'error']);
    const state = controller.getState();
    expect(state.phase).toBe('error');
    expect(state.error).toContain('启动本机引擎失败');
    expect(state.error).toContain('token=***');
    expect(state.error).not.toContain('secret-token');
    expect(state.url).toBeNull();
  });

  test('unavailable native module fails gracefully without calling native', async () => {
    const native = makeNative({ available: false });
    const controller = makeController(native);

    const outcome = await controller.start();

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe(zh('local.error.unavailable'));
    expect(controller.getState().phase).toBe('error');
    expect(native.prepare).not.toHaveBeenCalled();
    expect(native.start).not.toHaveBeenCalled();
  });

  test('rejects a non-loopback URL from the native start result', async () => {
    const native = makeNative({
      start: jest.fn(async () => ({
        url: 'http://evil.example:41234/?token=secret-token',
        port: 41234,
        token: 'secret-token',
        pid: 1,
      })),
    });
    const controller = makeController(native);

    const outcome = await controller.start();

    expect(outcome.ok).toBe(false);
    expect(controller.getState().phase).toBe('error');
    expect(controller.getState().error).toBe(zh('local.error.invalidUrl'));
    expect(controller.getState().url).toBeNull();
  });

  test('stop() stops the native engine and returns to idle with the URL cleared', async () => {
    const native = makeNative();
    const phases: string[] = [];
    const controller = makeController(native, phases);
    await controller.start();
    phases.length = 0;

    await controller.stop();

    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(phases).toEqual(['idle', 'idle']);
    const state = controller.getState();
    expect(state.phase).toBe('idle');
    expect(state.url).toBeNull();
    expect(state.error).toBeNull();
    expect(state.logs[1]).toBe('url=http://127.0.0.1:41234/?token=***');
  });

  test('stop failure surfaces a readable error', async () => {
    const native = makeNative({
      stop: jest.fn(async () => {
        throw new Error('kill failed');
      }),
    });
    const controller = makeController(native);
    await controller.start();

    await controller.stop();

    expect(controller.getState().phase).toBe('error');
    expect(controller.getState().error).toContain('停止本机引擎失败');
    expect(controller.getState().error).toContain('kill failed');
  });

  test('refresh() checks native status and keeps the live URL when running', async () => {
    const native = makeNative();
    const controller = makeController(native);
    await controller.start();
    (native.status as jest.Mock).mockResolvedValueOnce({
      running: true,
      version: '0.3.0-rc.1',
      url: 'http://127.0.0.1:41234/?token=***',
      pid: 4242,
      startedAt: 1,
    });

    await controller.refresh();

    expect(controller.getState().phase).toBe('running');
    expect(controller.getState().url).toBe(
      'http://127.0.0.1:41234/?token=secret-token',
    );
  });

  test('refresh() reports token loss when native is running but no live URL exists', async () => {
    const native = makeNative({
      status: jest.fn(async () => ({
        running: true,
        version: '0.3.0-rc.1',
        url: 'http://127.0.0.1:41234/?token=***',
        pid: 4242,
        startedAt: 1,
      })),
    });
    const controller = makeController(native);

    await controller.refresh();

    expect(controller.getState().phase).toBe('error');
    expect(controller.getState().error).toBe(zh('local.error.tokenLost'));
  });

  test('refresh() returns to idle when the engine is not running', async () => {
    const native = makeNative();
    const controller = makeController(native);

    await controller.refresh();

    expect(controller.getState().phase).toBe('idle');
    expect(controller.getState().url).toBeNull();
  });

  test('native events append sanitized logs and mark unexpected exits as errors', async () => {
    const native = makeNative();
    const controller = makeController(native);
    await controller.start();

    controller.handleEvent({
      type: 'log',
      stream: 'stderr',
      line: 'retry ?token=secret-token',
      at: 10,
    });
    controller.handleEvent({
      type: 'error',
      code: 'E_RUNTIME_START',
      message: 'boom token=secret-token',
    });
    expect(controller.getState().phase).toBe('error');
    expect(controller.getState().error).toContain('token=***');
    expect(controller.getState().error).not.toContain('secret-token');
    expect(controller.getState().logs.slice(-1)[0]).toBe(
      '[stderr] retry ?token=***',
    );

    const running = makeController(makeNative());
    await running.start();
    running.handleEvent({
      type: 'exit',
      code: 137,
      signal: null,
      at: 20,
    });
    expect(running.getState().phase).toBe('error');
    expect(running.getState().url).toBeNull();
    expect(running.getState().error).toContain('137');
  });

  test('concurrent start() calls share one native operation', async () => {
    const native = makeNative();
    const controller = makeController(native);
    const [first, second] = await Promise.all([
      controller.start(),
      controller.start(),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(native.prepare).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(1);
  });
});

describe('local engine URL helpers', () => {
  test('accepts loopback hosts and rejects everything else', () => {
    expect(isLocalEngineUrl('http://127.0.0.1:41234/?token=x')).toBe(true);
    expect(isLocalEngineUrl('http://localhost:41234')).toBe(true);
    expect(isLocalEngineUrl('https://[::1]:41234/')).toBe(true);
    expect(isLocalEngineUrl('http://127.0.0.1.evil.example:41234/')).toBe(
      false,
    );
    expect(isLocalEngineUrl('http://192.168.1.5:41234/')).toBe(false);
    expect(isLocalEngineUrl('file:///etc/passwd')).toBe(false);
    expect(isLocalEngineUrl('http://127.0.0.1:99999/')).toBe(false);
    expect(isLocalEngineUrl('')).toBe(false);
  });

  test('display URL never includes token or query', () => {
    expect(
      displayLocalEngineUrl('http://127.0.0.1:41234/?token=secret-token'),
    ).toBe('http://127.0.0.1:41234');
    expect(displayLocalEngineUrl('http://evil.example/?token=x')).toBe('');
  });

  test('sanitizeRuntimeText redacts query and key/value token forms', () => {
    expect(
      sanitizeRuntimeText('open http://127.0.0.1:1/?token=abc&x=1'),
    ).toBe('open http://127.0.0.1:1/?token=***&x=1');
    expect(sanitizeRuntimeText('token: abc')).toBe('token: ***');
    expect(sanitizeRuntimeText('x-dsh-tailscale-token=abc')).toBe(
      'x-dsh-tailscale-token=***',
    );
  });
});

describe('LocalRuntimeProvider', () => {
  function Probe() {
    const local = useLocalRuntime();
    return React.createElement('span', null, `phase:${local.phase}`);
  }

  test('renders children with an idle runtime state', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <LocalRuntimeProvider native={makeNative()}>
          <Probe />
        </LocalRuntimeProvider>
      </I18nProvider>,
    );
    expect(html).toContain('phase:idle');
  });

  test('useLocalRuntime outside a provider falls back safely', () => {
    const html = renderToStaticMarkup(<Probe />);
    expect(html).toContain('phase:idle');
  });
});
