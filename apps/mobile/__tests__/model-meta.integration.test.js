/**
 * 用 packages/test-fixtures/mock-host.cjs 做对端，验证模型公开资料查询与自建渠道能力写入链路。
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

async function expectApiError(promise, status, code) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeTruthy();
  expect(caught.status).toBe(status);
  expect(caught.code).toBe(code);
  return caught;
}

describe('model-meta mock integration', () => {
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

  test('GET 带 q 搜索 qwen 返回数组 items', async () => {
    const body = await client.modelMeta('qwen');
    expect(body.ok).toBe(true);
    expect(typeof body.revision).toBe('string');
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.some(item => item.id === 'qwen2.5')).toBe(true);
    expect(body.items.some(item => item.id === 'qwen2.5-coder')).toBe(true);
    expect(body.items[0]).toMatchObject({
      id: 'qwen2.5',
      name: 'Qwen 2.5',
      contextWindow: 131072,
      maxTokens: 8192,
      vision: false,
    });
    expect(Array.isArray(body.items[0].reasoning)).toBe(true);
    expect(body.overrides['local-gateway\u0001qwen2.5']).toMatchObject({
      protocol: 'openai-completions',
    });
  });

  test('GET 全量返回对象 items 与 overrides', async () => {
    const body = await client.modelMeta();
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.items)).toBe(false);
    expect(body.items.qwen25).toMatchObject({
      id: 'qwen2.5',
      name: 'Qwen 2.5',
      contextWindow: 131072,
      maxTokens: 8192,
      vision: false,
    });
    expect(body.items.claudesonnet45).toMatchObject({
      id: 'claude-sonnet-4-5',
      contextWindow: 200000,
      maxTokens: 64000,
      vision: true,
    });
    expect(body.items.gpt4o).toBeTruthy();
    expect(body.items.deepseekchat).toBeTruthy();
    expect(body.items.gemini25pro).toBeTruthy();
    expect(body.total).toBeGreaterThanOrEqual(5);
    expect(body.overrides['local-gateway\u0001qwen2.5']).toMatchObject({
      protocol: 'openai-completions',
    });
    expect(body.overrides['deepseek\u0001deepseek-chat']).toBeUndefined();
  });

  test('apply 写入 local-gateway/qwen2.5 后再次 GET 的 overrides 变化', async () => {
    const beforeChannels = await client.channels();
    const applied = await client.modelMetaApply({
      provider: 'local-gateway',
      model: 'qwen2.5',
      contextWindow: 131072,
      maxTokens: 8192,
      vision: true,
      reasoning: ['high', 'low', 'high'],
    });
    expect(applied).toMatchObject({
      ok: true,
      provider: 'local-gateway',
      model: 'qwen2.5',
    });
    expect(applied.capability).toMatchObject({
      contextWindow: 131072,
      maxTokens: 8192,
      vision: true,
      reasoning: ['low', 'high'],
    });

    const full = await client.modelMeta();
    expect(full.overrides['local-gateway\u0001qwen2.5']).toMatchObject({
      protocol: 'openai-completions',
      contextWindow: 131072,
      maxTokens: 8192,
      vision: true,
      reasoning: ['low', 'high'],
    });

    const afterChannels = await client.channels();
    expect(afterChannels.revision).not.toBe(beforeChannels.revision);
    const channel = afterChannels.channels.find(
      item => item.id === 'local-gateway',
    );
    expect(channel.models[0]).toMatchObject({
      id: 'qwen2.5',
      contextWindow: 131072,
      maxTokens: 8192,
      vision: true,
      reasoning: ['low', 'high'],
    });
  });

  test('apply 缺字段与空 provider 返回 400', async () => {
    await expectApiError(
      client.modelMetaApply({ provider: 'local-gateway', model: 'qwen2.5' }),
      400,
      'bad-request',
    );
    await expectApiError(
      client.modelMetaApply({
        provider: '   ',
        model: 'qwen2.5',
        contextWindow: 4096,
      }),
      400,
      'bad-request',
    );
    await expectApiError(
      client.modelMetaApply({
        provider: 'local-gateway',
        model: '',
        contextWindow: 4096,
      }),
      400,
      'bad-request',
    );
  });

  test('apply 外部渠道返回 409', async () => {
    await expectApiError(
      client.modelMetaApply({
        provider: 'deepseek',
        model: 'deepseek-chat',
        contextWindow: 65536,
      }),
      409,
      'model-meta-external',
    );
  });

  test('apply 不存在的模型返回 404', async () => {
    await expectApiError(
      client.modelMetaApply({
        provider: 'local-gateway',
        model: 'missing-model',
        contextWindow: 65536,
      }),
      404,
      'not-found',
    );
  });

  test('apply maxTokens >= contextWindow 返回 400', async () => {
    await expectApiError(
      client.modelMetaApply({
        provider: 'local-gateway',
        model: 'qwen2.5',
        contextWindow: 4096,
        maxTokens: 4096,
      }),
      400,
      'bad-request',
    );
    await expectApiError(
      client.modelMetaApply({
        provider: 'local-gateway',
        model: 'qwen2.5',
        maxTokens: 200000,
      }),
      400,
      'bad-request',
    );
  });

  test('apply 非法推理档位返回 400', async () => {
    const error = await expectApiError(
      client.modelMetaApply({
        provider: 'local-gateway',
        model: 'qwen2.5',
        reasoning: ['turbo'],
      }),
      400,
      'bad-request',
    );
    expect(error.message).toContain('推理档位');

    const full = await client.modelMeta();
    expect(full.overrides['local-gateway\u0001qwen2.5']).toMatchObject({
      contextWindow: 131072,
      maxTokens: 8192,
      vision: true,
      reasoning: ['low', 'high'],
    });
  });

  test('apply 只选 off 归一为不开启推理', async () => {
    const applied = await client.modelMetaApply({
      provider: 'local-gateway',
      model: 'qwen2.5',
      reasoning: ['off'],
    });
    expect(applied.capability.reasoning).toEqual([]);
    const full = await client.modelMeta();
    expect(full.overrides['local-gateway\u0001qwen2.5'].reasoning).toEqual([]);
  });
});
