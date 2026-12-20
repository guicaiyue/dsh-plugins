/**
 * 会话产物打包（/session/archive）集成测试：读取明文 zip、包内条目名与错误分支。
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

describe('session archive mock integration', () => {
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

  test('archives usable files into one encrypted zip', async () => {
    const archive = await client.sessionArchive('s-1', [
      '/mock/workspace/README.md',
      '/mock/workspace/artifacts/release-notes.md',
    ]);
    expect(archive.contentType).toContain('application/zip');
    expect(archive.bytes).toBeInstanceOf(Uint8Array);
    expect(archive.size).toBe(archive.bytes.length);
    expect(archive.bytes.length).toBeGreaterThan(64 * 1024);
    const head = Buffer.from(archive.bytes.subarray(0, 4));
    expect(head.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(includesText(archive.bytes, 'PK\u0005\u0006')).toBe(true);
    expect(includesText(archive.bytes, 'README.md')).toBe(true);
    expect(includesText(archive.bytes, 'release-notes.md')).toBe(true);
  });

  test('folders map puts entries under a sanitized folder name', async () => {
    const archive = await client.sessionArchive(
      's-1',
      ['/mock/workspace/README.md'],
      { '/mock/workspace/README.md': 'round-1/../escape' },
    );
    expect(includesText(archive.bytes, 'round-1-escape/README.md')).toBe(true);
    expect(includesText(archive.bytes, '../')).toBe(false);
  });

  test('skips missing/denied entries and rejects when nothing is usable', async () => {
    const mixed = await client.sessionArchive('s-1', [
      '/mock/workspace/README.md',
      '/mock/workspace/secret/keys.txt',
      '/mock/workspace/missing-report.pdf',
    ]);
    expect(includesText(mixed.bytes, 'README.md')).toBe(true);
    expect(includesText(mixed.bytes, 'keys.txt')).toBe(false);
    expect(includesText(mixed.bytes, 'missing-report.pdf')).toBe(false);

    await expect(
      client.sessionArchive('s-1', [
        '/mock/workspace/secret/keys.txt',
        '/mock/workspace/missing-report.pdf',
      ]),
    ).rejects.toMatchObject({ status: 404, code: 'empty-archive' });
  });

  test('validates paths and session', async () => {
    await expect(client.sessionArchive('s-1', [])).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(
      client.sessionArchive('s-1', ['/mock/workspace/README.md', '']),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.sessionArchive('nope', ['/mock/workspace/README.md']),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
  });
});
