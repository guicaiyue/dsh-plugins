/**
 * 会话单文件（/session/file）集成测试：自包含启动 mock-host.cjs，走协议 v2
 * 分块信封验证大文件多块解密、文本内容、大小与 artifacts stat 一致，以及
 * 403/404/400 错误分支。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');
const { utf8Decode } = require('../src/core/bytes.ts');

jest.setTimeout(30000);

const README_PATH = '/mock/workspace/README.md';
const RELEASE_NOTES_PATH = '/mock/workspace/artifacts/release-notes.md';

describe('session file mock integration', () => {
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

  test('README.md decrypts multiple chunks and matches artifacts stat size', async () => {
    const artifacts = await client.sessionArtifacts('s-1', [README_PATH]);
    const stat = artifacts.items.find(item => item.path === README_PATH);
    expect(stat).toMatchObject({ status: 'ok' });
    expect(stat.size).toBeGreaterThan(64 * 1024);

    const file = await client.sessionFile('s-1', README_PATH);
    expect(file.bytes).toBeInstanceOf(Uint8Array);
    expect(file.bytes.length).toBe(stat.size);
    expect(file.bytes.length).toBeGreaterThan(64 * 1024);
    expect(file.size).toBe(stat.size);
    expect(file.size).toBeGreaterThan(64 * 1024);
    expect(file.contentType).toContain('text/markdown');

    const text = utf8Decode(file.bytes);
    expect(text).toContain('# Mock 交付文件');
    expect(text).toContain('第 1600 行');
  });

  test('release-notes.md decodes text and matches artifacts stat size', async () => {
    const artifacts = await client.sessionArtifacts('s-1', [RELEASE_NOTES_PATH]);
    const stat = artifacts.items.find(item => item.path === RELEASE_NOTES_PATH);
    expect(stat).toMatchObject({ status: 'ok' });
    expect(stat.size).toBeGreaterThan(0);

    const file = await client.sessionFile('s-1', RELEASE_NOTES_PATH);
    expect(file.bytes.length).toBe(stat.size);
    expect(file.size).toBe(stat.size);
    expect(file.contentType).toContain('text/markdown');
    expect(utf8Decode(file.bytes)).toContain('发布说明草稿');
  });

  test('image and binary artifacts keep bytes and contentType', async () => {
    const png = await client.sessionFile(
      's-1',
      '/mock/workspace/artifacts/screenshot.png',
    );
    expect(png.contentType).toBe('image/png');
    expect(png.size).toBe(267);
    expect(Array.from(png.bytes.slice(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const bin = await client.sessionFile(
      's-1',
      '/mock/workspace/artifacts/release.bin',
    );
    expect(bin.contentType).toBe('application/octet-stream');
    expect(bin.size).toBe(13);
    expect(Array.from(bin.bytes)).toEqual([
      0, 1, 2, 3, 4, 255, 254, 0, 16, 32, 64, 128, 0,
    ]);

    const empty = await client.sessionFile(
      's-1',
      '/mock/workspace/artifacts/empty.txt',
    );
    expect(empty.contentType).toContain('text/plain');
    expect(empty.size).toBe(0);
    expect(empty.bytes.length).toBe(0);
  });

  test('secret paths are rejected as outside-allowed', async () => {
    await expect(
      client.sessionFile('s-1', '/mock/workspace/secret/keys.txt'),
    ).rejects.toMatchObject({ status: 403, code: 'outside-allowed' });
  });

  test('missing and unknown paths return 404 missing', async () => {
    await expect(
      client.sessionFile('s-1', '/mock/workspace/missing-report.pdf'),
    ).rejects.toMatchObject({ status: 404, code: 'missing' });
    await expect(
      client.sessionFile('s-1', '/mock/workspace/no-such-file.txt'),
    ).rejects.toMatchObject({ status: 404, code: 'missing' });
  });

  test('unknown session returns 404 session-not-found', async () => {
    await expect(
      client.sessionFile('no-such-session', README_PATH),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
  });

  test('missing path returns 400 bad-request', async () => {
    await expect(client.sessionFile('s-1', '')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(
      client.request('POST', '/api/mobile/v1/session/file', undefined, {
        sessionId: 's-1',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });
});
