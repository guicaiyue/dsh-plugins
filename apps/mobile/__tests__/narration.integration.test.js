/**
 * 过程播报开关集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * GET/POST /api/mobile/v1/narration 的默认状态、切换、重复切换与参数校验。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient, ApiError } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('narration mock integration', () => {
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

  it('默认关闭：GET 返回 enabled:false', async () => {
    expect(await client.narration()).toEqual({ ok: true, enabled: false });
  });

  it('开启与关闭后 GET 与回包一致', async () => {
    const on = await client.setNarration(true);
    expect(on).toEqual({ ok: true, enabled: true });
    expect(await client.narration()).toEqual({ ok: true, enabled: true });

    const off = await client.setNarration(false);
    expect(off).toEqual({ ok: true, enabled: false });
    expect(await client.narration()).toEqual({ ok: true, enabled: false });
  });

  it('重复切换同一值保持稳定', async () => {
    expect(await client.setNarration(true)).toEqual({ ok: true, enabled: true });
    expect(await client.setNarration(true)).toEqual({ ok: true, enabled: true });
    expect((await client.narration()).enabled).toBe(true);

    expect(await client.setNarration(false)).toEqual({ ok: true, enabled: false });
    expect(await client.setNarration(false)).toEqual({ ok: true, enabled: false });
    expect((await client.narration()).enabled).toBe(false);
  });

  it('缺少 body 或 enabled 非布尔返回 400 bad-request', async () => {
    for (const body of [{}, { enabled: 'yes' }, { enabled: 1 }, { enabled: null }]) {
      let caught = null;
      try {
        await client.request('POST', '/api/mobile/v1/narration', undefined, body);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught.status).toBe(400);
      expect(caught.code).toBe('bad-request');
      expect(caught.message).toBe('enabled 必须是布尔值');
    }

    // 完全不发 body（POST 无第 4 参）也应当走同一条 400。
    let missing = null;
    try {
      await client.request('POST', '/api/mobile/v1/narration');
    } catch (err) {
      missing = err;
    }
    expect(missing).toBeInstanceOf(ApiError);
    expect(missing.status).toBe(400);
    expect(missing.code).toBe('bad-request');
    expect(missing.message).toBe('enabled 必须是布尔值');
  });

  it('非法请求不改变已保存的状态', async () => {
    await client.setNarration(true);
    await expect(
      client.request('POST', '/api/mobile/v1/narration', undefined, {
        enabled: 'no',
      }),
    ).rejects.toMatchObject({ code: 'bad-request', status: 400 });
    expect(await client.narration()).toEqual({ ok: true, enabled: true });
    await client.setNarration(false);
  });

  it('不依赖 session：带未知 sessionId 仍读写同一全局开关', async () => {
    const initial = await client.request('GET', '/api/mobile/v1/narration', {
      sessionId: 'ghost-session',
    });
    expect(initial).toEqual({ ok: true, enabled: false });

    const enabled = await client.request(
      'POST',
      '/api/mobile/v1/narration',
      undefined,
      { enabled: true, sessionId: 'ghost-session' },
    );
    expect(enabled).toEqual({ ok: true, enabled: true });
    expect(await client.narration()).toEqual({ ok: true, enabled: true });

    await client.setNarration(false);
  });
});
