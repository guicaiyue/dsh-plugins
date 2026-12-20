/**
 * 用 packages/test-fixtures/mock-host.cjs 做对端，验证模型附加选项的读取与写入链路：
 * GET /session/models 的 options 行、POST /session/model-option 的校验与内存更新。
 * 不依赖模拟器，在 Node 里以 Tailscale 明文模式直连 mock-host。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

async function expectApiError(promise, status, code, message) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeTruthy();
  expect(caught.name).toBe('ApiError');
  expect(caught.status).toBe(status);
  expect(caught.code).toBe(code);
  if (message !== undefined) {
    expect(caught.message).toBe(message);
  }
  return caught;
}

describe('model options mock integration', () => {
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

  test('GET session/models 返回 speed 与 verbosity 两行 options', async () => {
    const body = await client.sessionModels('s-1');
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.options)).toBe(true);
    expect(body.options.map(row => row.id)).toEqual(['speed', 'verbosity']);

    const speed = body.options.find(row => row.id === 'speed');
    expect(speed).toMatchObject({ id: 'speed', title: '速度', value: 'standard' });
    expect(speed.choices.map(choice => choice.id)).toEqual(['standard', 'fast']);
    expect(speed.choices.map(choice => choice.name)).toEqual(['标准', '高速']);

    const verbosity = body.options.find(row => row.id === 'verbosity');
    expect(verbosity).toMatchObject({
      id: 'verbosity',
      title: '输出详略',
      value: 'default',
    });
    expect(verbosity.choices.map(choice => choice.id)).toEqual([
      'default',
      'low',
      'high',
    ]);
    expect(verbosity.choices.map(choice => choice.name)).toEqual([
      '模型默认',
      '简洁',
      '详细',
    ]);
  });

  test('POST model-option 改写内存值后 GET 反映新值', async () => {
    const result = await client.setModelOption('s-1', 'mock', 'speed', 'fast');
    expect(result).toEqual({ ok: true });

    let body = await client.sessionModels('s-1', { fresh: true });
    let speed = body.options.find(row => row.id === 'speed');
    let verbosity = body.options.find(row => row.id === 'verbosity');
    expect(speed.value).toBe('fast');
    expect(verbosity.value).toBe('default');

    await client.setModelOption('s-1', 'mock', 'verbosity', 'low');
    body = await client.sessionModels('s-1', { fresh: true });
    speed = body.options.find(row => row.id === 'speed');
    verbosity = body.options.find(row => row.id === 'verbosity');
    expect(speed.value).toBe('fast');
    expect(verbosity.value).toBe('low');
  });

  test('空 sessionId 允许（选项是 provider 级设置）', async () => {
    const result = await client.setModelOption('', 'mock', 'speed', 'standard');
    expect(result).toEqual({ ok: true });
    const body = await client.sessionModels('s-1', { fresh: true });
    const speed = body.options.find(row => row.id === 'speed');
    expect(speed.value).toBe('standard');
  });

  test('缺字段返回 400 bad-request「需要 { sessionId, provider, optionId, value }」', async () => {
    const message = '需要 { sessionId, provider, optionId, value }';
    await expectApiError(
      client.setModelOption(null, 'mock', 'speed', 'fast'),
      400,
      'bad-request',
      message,
    );
    await expectApiError(
      client.setModelOption('s-1', '', 'speed', 'fast'),
      400,
      'bad-request',
      message,
    );
    await expectApiError(
      client.setModelOption('s-1', 'mock', '', 'fast'),
      400,
      'bad-request',
      message,
    );
    await expectApiError(
      client.setModelOption('s-1', 'mock', 'speed', ''),
      400,
      'bad-request',
      message,
    );
  });

  test('未知 provider / optionId 返回 400 bad-request「未知的模型选项」', async () => {
    await expectApiError(
      client.setModelOption('s-1', 'openai-codex', 'speed', 'fast'),
      400,
      'bad-request',
      '未知的模型选项',
    );
    await expectApiError(
      client.setModelOption('s-1', 'mock', 'temperature', 'fast'),
      400,
      'bad-request',
      '未知的模型选项',
    );
  });

  test('未知 value 返回 400 bad-request「未知的选项值」', async () => {
    await expectApiError(
      client.setModelOption('s-1', 'mock', 'speed', 'ultrafast'),
      400,
      'bad-request',
      '未知的选项值',
    );
    await expectApiError(
      client.setModelOption('s-1', 'mock', 'verbosity', 'medium'),
      400,
      'bad-request',
      '未知的选项值',
    );
  });
});
