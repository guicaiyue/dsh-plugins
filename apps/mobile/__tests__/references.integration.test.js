/**
 * 「@ 引用」发现（/file-references 与 /session-references）集成测试：
 * 自包含启动 Tailscale 明文模式 mock-host.cjs，由 MobileClient 调两条 GET 路由，
 * 验证过滤/上限/原样 mention 与 400 bad-request 错误契约。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient, ApiError } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('references mock integration', () => {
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

  test('file-references with empty query returns all 8 mock items', async () => {
    const body = await client.fileReferences('s-1', '');
    expect(body.ok).toBe(true);
    expect(body.items).toHaveLength(8);
    expect(body.items).toEqual(
      expect.arrayContaining([
        { path: '/mock/workspace/notes.txt', kind: 'file' },
        { path: '/mock/workspace/todo.md', kind: 'file' },
        { path: '/mock/workspace/README.md', kind: 'file' },
        { path: '/mock/workspace/docs', kind: 'directory' },
        { path: '/mock/workspace/docs/guide.md', kind: 'file' },
        { path: '/mock/workspace/src', kind: 'directory' },
        { path: '/mock/workspace/src/main.ts', kind: 'file' },
        { path: '/mock/workspace/src/util.ts', kind: 'file' },
      ]),
    );
  });

  test('file-references filters by path (case-insensitive contains)', async () => {
    const note = await client.fileReferences('s-1', 'note');
    expect(note.items).toEqual([
      { path: '/mock/workspace/notes.txt', kind: 'file' },
    ]);

    const src = await client.fileReferences('s-1', 'src');
    expect(src.items.map(item => item.path)).toEqual([
      '/mock/workspace/src',
      '/mock/workspace/src/main.ts',
      '/mock/workspace/src/util.ts',
    ]);

    const upper = await client.fileReferences('s-1', 'README');
    expect(upper.items.map(item => item.path)).toEqual([
      '/mock/workspace/README.md',
    ]);

    const none = await client.fileReferences('s-1', 'zzz-no-such-file');
    expect(none.items).toEqual([]);
  });

  test('session-references returns 2 items with mention verbatim', async () => {
    const body = await client.sessionReferences('s-1', '');
    expect(body.ok).toBe(true);
    expect(body.items).toHaveLength(2);
    expect(body.items).toEqual([
      {
        sessionId: 's-1',
        label: 'Mock 会话',
        mention: '@[Mock 会话](dsh-session:s-1)',
        cwd: '/mock/workspace',
        createdAt: 1766000000000,
      },
      {
        sessionId: 's-history',
        label: '长会话（历史分页）',
        mention: '@[长会话（历史分页）](dsh-session:s-history)',
        cwd: '/mock/workspace',
        createdAt: 1765990000000,
      },
    ]);
  });

  test('session-references filters by label/sessionId and keeps mention verbatim', async () => {
    const byLabel = await client.sessionReferences('s-1', 'Mock');
    expect(byLabel.items).toHaveLength(1);
    expect(byLabel.items[0]).toMatchObject({
      sessionId: 's-1',
      label: 'Mock 会话',
      mention: '@[Mock 会话](dsh-session:s-1)',
    });

    const byId = await client.sessionReferences('s-1', 'history');
    expect(byId.items).toHaveLength(1);
    expect(byId.items[0]).toMatchObject({
      sessionId: 's-history',
      mention: '@[长会话（历史分页）](dsh-session:s-history)',
    });
  });

  test('missing/empty/too-long sessionId rejects with 400 bad-request', async () => {
    const missing = await client
      .request('GET', '/api/mobile/v1/file-references', { query: 'note' })
      .catch(error => error);
    expect(missing).toBeInstanceOf(ApiError);
    expect(missing).toMatchObject({
      status: 400,
      code: 'bad-request',
      message: '缺少 sessionId',
    });

    const empty = await client
      .fileReferences('', '')
      .catch(error => error);
    expect(empty).toMatchObject({
      status: 400,
      code: 'bad-request',
      message: '缺少 sessionId',
    });

    const tooLong = await client
      .sessionReferences('s'.repeat(201), '')
      .catch(error => error);
    expect(tooLong).toBeInstanceOf(ApiError);
    expect(tooLong).toMatchObject({
      status: 400,
      code: 'bad-request',
      message: 'sessionId 过长',
    });
  });

  test('query over 200 chars rejects with 400 bad-request', async () => {
    const error = await client
      .fileReferences('s-1', 'q'.repeat(201))
      .catch(err => err);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'bad-request',
      message: 'query 过长（上限 200 字符）',
    });
    expect(error.body).toMatchObject({
      ok: false,
      error: {
        code: 'bad-request',
        message: 'query 过长（上限 200 字符）',
      },
    });

    const sessionError = await client
      .sessionReferences('s-1', 'q'.repeat(201))
      .catch(err => err);
    expect(sessionError).toMatchObject({
      status: 400,
      code: 'bad-request',
      message: 'query 过长（上限 200 字符）',
    });
  });

  test('query of exactly 200 chars is accepted', async () => {
    const body = await client.fileReferences('s-1', 'q'.repeat(200));
    expect(body).toEqual({ ok: true, items: [] });
    const sessions = await client.sessionReferences('s-1', 'q'.repeat(200));
    expect(sessions).toEqual({ ok: true, items: [] });
  });
});
