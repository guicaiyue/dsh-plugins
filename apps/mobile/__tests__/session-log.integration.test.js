/**
 * 会话日志导出（GET /session-log）集成测试：加密分块 zip 解密、整树/单会话与参数校验。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

function includesText(bytes, text) {
  return Buffer.from(bytes).includes(Buffer.from(text, 'utf8'));
}

describe('session log mock integration', () => {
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

  test('exports the session tree as an encrypted multi-chunk zip', async () => {
    const log = await client.sessionLog('s-1');
    expect(log.contentType).toContain('application/zip');
    expect(log.bytes).toBeInstanceOf(Uint8Array);
    expect(log.size).toBe(log.bytes.length);
    expect(log.bytes.length).toBeGreaterThan(64 * 1024);
    expect(
      Buffer.from(log.bytes.subarray(0, 4)).equals(
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      ),
    ).toBe(true);
    expect(includesText(log.bytes, 'PK\u0005\u0006')).toBe(true);
    expect(includesText(log.bytes, 's-1.log')).toBe(true);
    expect(includesText(log.bytes, 's-1/meta.json')).toBe(true);
    expect(includesText(log.bytes, 's-1/children/child-s-1.log')).toBe(true);
    expect(includesText(log.bytes, 'mock session log padding line')).toBe(true);
    expect(includesText(log.bytes, '"includeDescendants": true')).toBe(true);
  });

  test('includeDescendants=false omits child logs', async () => {
    const log = await client.sessionLog('s-1', false);
    expect(includesText(log.bytes, 's-1.log')).toBe(true);
    expect(includesText(log.bytes, 's-1/children/child-s-1.log')).toBe(false);
    expect(includesText(log.bytes, '"includeDescendants": false')).toBe(true);
  });

  test('validates sessionId and includeDescendants', async () => {
    await expect(client.sessionLog('')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(client.sessionLog('nope')).rejects.toMatchObject({
      status: 404,
      code: 'export-failed',
    });
    await expect(
      client.requestBytes('GET', '/api/mobile/v1/session-log', {
        sessionId: 's-1',
        includeDescendants: 'yes',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });
});
