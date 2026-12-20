/**
 * 项目写入暂停集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * GET/POST /project/writes 的默认状态、切换、按路径隔离与参数校验。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient, ApiError } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('project writes mock integration', () => {
  let child;
  let client;
  const pathA = '/mock/workspace';
  const pathB = '/mock/docs';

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

  it('默认允许写入并可按路径切换', async () => {
    const initial = await client.projectWrites(pathA);
    expect(initial).toEqual({ ok: true, path: pathA, paused: false });

    const paused = await client.setProjectWrites(pathA, true);
    expect(paused).toEqual({ ok: true, path: pathA, paused: true });
    expect(await client.projectWrites(pathA)).toEqual({
      ok: true,
      path: pathA,
      paused: true,
    });

    // 另一目录不受影响
    expect(await client.projectWrites(pathB)).toEqual({
      ok: true,
      path: pathB,
      paused: false,
    });

    const resumed = await client.setProjectWrites(pathA, false);
    expect(resumed).toEqual({ ok: true, path: pathA, paused: false });
    expect((await client.projectWrites(pathA)).paused).toBe(false);
  });

  it('同一路径重复暂停保持 paused=true', async () => {
    await client.setProjectWrites(pathB, true);
    const again = await client.setProjectWrites(pathB, true);
    expect(again.paused).toBe(true);
    expect((await client.projectWrites(pathB)).paused).toBe(true);
    await client.setProjectWrites(pathB, false);
  });

  it('GET 缺少 path 返回 400 bad-request', async () => {
    await expect(client.request('GET', '/api/mobile/v1/project/writes')).rejects.toMatchObject({
      code: 'bad-request',
      status: 400,
    });
    await expect(
      client.request('GET', '/api/mobile/v1/project/writes', { path: '   ' }),
    ).rejects.toMatchObject({ code: 'bad-request', status: 400 });
  });

  it('POST 缺少 path 或 paused 非布尔返回 400', async () => {
    for (const body of [
      {},
      { path: pathA },
      { path: pathA, paused: 'yes' },
      { path: '', paused: true },
      { path: '  ', paused: false },
    ]) {
      let caught = null;
      try {
        await client.request('POST', '/api/mobile/v1/project/writes', undefined, body);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught.status).toBe(400);
      expect(caught.code).toBe('bad-request');
      expect(caught.message).toContain('path');
    }
  });

  it('错误 / 成功响应都完整透传 path 与 paused', async () => {
    const res = await client.setProjectWrites('/mock/workspace/sub dir', true);
    expect(res).toEqual({
      ok: true,
      path: '/mock/workspace/sub dir',
      paused: true,
    });
    await client.setProjectWrites('/mock/workspace/sub dir', false);
  });
});
