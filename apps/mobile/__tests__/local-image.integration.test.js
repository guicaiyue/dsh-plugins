/**
 * 正文内联本地图片（/session/local-image）集成测试：自包含启动 mock-host.cjs，
 * 走协议 v2 验证 img-mock-1 的 base64 PNG、img-large 的 413 details.maxBytes、
 * 未知编号 404、缺失/空 id 400，以及 s-1 富文本消息里种入的图片 markdown。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');
const { parseInline } = require('../src/core/markdown.ts');

jest.setTimeout(30000);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('local image mock integration', () => {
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

  test('img-mock-1 returns base64 PNG bytes with dimensions', async () => {
    const body = await client.sessionLocalImage('img-mock-1');
    expect(body).toMatchObject({
      ok: true,
      mediaType: 'image/png',
      width: 120,
      height: 80,
    });
    expect(typeof body.data).toBe('string');
    const bytes = Buffer.from(body.data, 'base64');
    expect(bytes.length).toBeGreaterThan(PNG_MAGIC.length);
    expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  });

  test('img-large rejects with 413 too-large and details.maxBytes', async () => {
    let error = null;
    try {
      await client.sessionLocalImage('img-large');
    } catch (err) {
      error = err;
    }
    expect(error).toBeTruthy();
    expect(error).toMatchObject({
      status: 413,
      code: 'too-large',
      message: '这张图超过了单张上限，手机这边取不回来',
    });
    expect(error.body).toMatchObject({
      ok: false,
      error: {
        code: 'too-large',
        details: { maxBytes: 2621440 },
      },
    });
  });

  test('unknown id rejects with 404 not-found', async () => {
    await expect(client.sessionLocalImage('img-unknown')).rejects.toMatchObject({
      status: 404,
      code: 'not-found',
      message: '这张图没有登记，或登记已失效',
    });
  });

  test('missing or empty id rejects with 400 bad-request', async () => {
    await expect(client.sessionLocalImage('')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
      message: '需要 { id }',
    });
    await expect(
      client.request(
        'POST',
        '/api/mobile/v1/session/local-image',
        undefined,
        {},
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
      message: '需要 { id }',
    });
  });

  test('s-1 rich text message seeds a parseable local image markdown', async () => {
    const messages = await client.messages('s-1', { limit: 60 });
    const markdown = messages.items.find(item => item.id === 'm-md');
    expect(markdown).toBeTruthy();
    expect(markdown.text).toContain(
      '![Mock 内联图](dsh-local-image:img-mock-1?w=160&h=100)',
    );
    const tokens = parseInline(markdown.text);
    expect(tokens).toContainEqual({
      type: 'image',
      alt: 'Mock 内联图',
      url: 'dsh-local-image:img-mock-1?w=160&h=100',
    });
  });
});
