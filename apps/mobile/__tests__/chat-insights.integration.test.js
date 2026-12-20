/**
 * 聊天下钻数据层集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * /session/answer-sources、/session/changes、/session/stop-summary 与
 * /session/delivery 的成功、空结果、turn 省略/指定与错误分支。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

const NOTES_SOURCE = {
  obsId: 1,
  kind: 'file',
  place: '/mock/workspace/notes.txt',
  title: 'notes.txt',
  step: 1,
  mediaIds: [],
  source: 'read',
};

const README_SOURCE = {
  obsId: 1,
  kind: 'file',
  place: '/mock/workspace/README.md',
  title: 'README.md',
  step: 1,
  mediaIds: [],
  source: 'read',
};

describe('chat insights mock integration', () => {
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

  describe('answer-sources', () => {
    test('turn 0 returns web/file/search pointers in reading order', async () => {
      const body = await client.answerSources('s-1', 0);
      expect(body).toEqual({
        ok: true,
        turn: 0,
        sources: [
          {
            obsId: 1,
            kind: 'web',
            place: 'https://example.com/docs',
            title: 'example.com',
            step: 1,
            mediaIds: [],
            source: 'web_fetch',
          },
          {
            obsId: 2,
            kind: 'file',
            place: '/mock/workspace/README.md',
            title: 'README.md',
            step: 2,
            mediaIds: [],
            source: 'read',
          },
          {
            obsId: 3,
            kind: 'search',
            place: 'mock 搜索词',
            title: 'mock 搜索词',
            step: 3,
            mediaIds: [],
            source: 'web_search',
          },
        ],
      });
    });

    test('turn 1 returns the notes.txt pointer', async () => {
      await expect(client.answerSources('s-1', 1)).resolves.toEqual({
        ok: true,
        turn: 1,
        sources: [NOTES_SOURCE],
      });
    });

    test('omitting turn uses the latest turn of the session', async () => {
      await expect(client.answerSources('s-1')).resolves.toEqual({
        ok: true,
        turn: 1,
        sources: [NOTES_SOURCE],
      });
    });

    test('unmapped turn returns empty sources with the requested turn', async () => {
      await expect(client.answerSources('s-1', 7)).resolves.toEqual({
        ok: true,
        turn: 7,
        sources: [],
      });
    });

    test('s-history returns a README pointer for any requested turn', async () => {
      await expect(client.answerSources('s-history')).resolves.toEqual({
        ok: true,
        turn: 34,
        sources: [README_SOURCE],
      });
      await expect(client.answerSources('s-history', 0)).resolves.toEqual({
        ok: true,
        turn: 0,
        sources: [README_SOURCE],
      });
    });

    test('no-sources ids return empty sources without requiring a session', async () => {
      await expect(client.answerSources('s-1-no-sources')).resolves.toEqual({
        ok: true,
        turn: null,
        sources: [],
      });
      await expect(
        client.answerSources('s-1-no-sources', 2),
      ).resolves.toEqual({
        ok: true,
        turn: 2,
        sources: [],
      });
    });

    test('invalid turn parameter is treated as omitted', async () => {
      const body = await client.request(
        'GET',
        '/api/mobile/v1/session/answer-sources',
        { sessionId: 's-1', turn: 'abc' },
      );
      expect(body).toEqual({
        ok: true,
        turn: 1,
        sources: [NOTES_SOURCE],
      });
    });

    test('rejects missing sessionId and unknown sessions', async () => {
      await expect(client.answerSources('')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(client.answerSources('missing-session')).rejects.toMatchObject({
        status: 404,
        code: 'session-not-found',
      });
    });
  });

  describe('changes', () => {
    test('turn 0 returns old/new text and truncated marker', async () => {
      await expect(client.sessionChanges('s-1', 0)).resolves.toEqual({
        ok: true,
        files: [
          {
            path: '/mock/workspace/README.md',
            oldText: '# 旧 README\n',
            newText: '# 新 README\n',
          },
        ],
        truncated: true,
      });
    });

    test('turn 1 returns a created file with only newText', async () => {
      await expect(client.sessionChanges('s-1', 1)).resolves.toEqual({
        ok: true,
        files: [
          {
            path: '/mock/workspace/notes.txt',
            newText: '- 新增文件浏览器\n',
          },
        ],
      });
    });

    test('unmapped turn returns empty files', async () => {
      await expect(client.sessionChanges('s-1', 5)).resolves.toEqual({
        ok: true,
        files: [],
      });
    });

    test('s-history returns its mapped change for any valid turn', async () => {
      await expect(client.sessionChanges('s-history', 7)).resolves.toEqual({
        ok: true,
        files: [
          {
            path: '/mock/workspace/notes.txt',
            oldText: '- 旧行\n',
            newText: '- 新行\n',
          },
        ],
      });
    });

    test('requires sessionId and a non-negative integer turn', async () => {
      await expect(client.sessionChanges('s-1')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(client.sessionChanges('s-1', -1)).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(client.sessionChanges('', 0)).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
    });

    test('rejects unknown sessions after validating params', async () => {
      await expect(
        client.sessionChanges('missing-session', 0),
      ).rejects.toMatchObject({
        status: 404,
        code: 'session-not-found',
      });
    });
  });

  describe('stop-summary', () => {
    test('s-1 without turn returns the full latest summary', async () => {
      await expect(client.stopSummary('s-1')).resolves.toEqual({
        ok: true,
        summary: {
          did: ['创建并保存了 README 示例文件', '运行了冒烟测试'],
          saw: ['读取 README.md', '查看 artifacts/screenshot.png'],
          unfinished: ['等待用户确认发布说明'],
          closing: '已整理本轮改动与下一步',
          outboundCount: 1,
        },
        source: 'history',
      });
    });

    test('s-1 turn 0 returns the simplified first-turn summary', async () => {
      await expect(client.stopSummary('s-1', 0)).resolves.toEqual({
        ok: true,
        summary: {
          did: ['生成了富文本示例'],
          saw: ['读取 README.md'],
          closing: '完成了第一轮示例',
        },
        source: 'history',
      });
    });

    test('s-1 turn 1 returns the process summary', async () => {
      await expect(client.stopSummary('s-1', 1)).resolves.toEqual({
        ok: true,
        summary: {
          did: ['梳理了过程步骤'],
          saw: ['读取步骤清单'],
          unfinished: ['等待继续'],
        },
        source: 'history',
      });
    });

    test('s-history without turn returns the long-session summary', async () => {
      await expect(client.stopSummary('s-history')).resolves.toEqual({
        ok: true,
        summary: {
          did: ['整理了 35 轮历史消息'],
          saw: ['读取 35 轮历史消息'],
          closing: '长会话交代',
        },
        source: 'history',
      });
    });

    test('unmapped turn returns an empty summary', async () => {
      await expect(client.stopSummary('s-1', 5)).resolves.toEqual({
        ok: true,
        summary: { did: [], saw: [] },
        source: 'history',
      });
    });

    test('unknown session returns an empty summary instead of an error', async () => {
      await expect(client.stopSummary('missing-session')).resolves.toEqual({
        ok: true,
        summary: { did: [], saw: [] },
        source: 'history',
      });
    });

    test('invalid turn parameter is treated as omitted', async () => {
      const body = await client.request(
        'GET',
        '/api/mobile/v1/session/stop-summary',
        { sessionId: 's-1', turn: 'not-a-turn' },
      );
      expect(body).toEqual({
        ok: true,
        summary: {
          did: ['创建并保存了 README 示例文件', '运行了冒烟测试'],
          saw: ['读取 README.md', '查看 artifacts/screenshot.png'],
          unfinished: ['等待用户确认发布说明'],
          closing: '已整理本轮改动与下一步',
          outboundCount: 1,
        },
        source: 'history',
      });
    });

    test('rejects missing sessionId', async () => {
      await expect(client.stopSummary('')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
    });
  });

  describe('delivery', () => {
    test('unknown clientMessageId reports delivered:false without seq', async () => {
      await expect(
        client.sessionDelivery('s-1', 'cid-not-delivered'),
      ).resolves.toEqual({
        ok: true,
        delivered: false,
      });
    });

    test('a sent message becomes deliverable with its seq', async () => {
      const created = await client.newSession('w-1');
      const cid = 'cid-delivery-1';
      await client.sendMessage(created.sessionId, '/approval', cid);
      const body = await client.sessionDelivery(created.sessionId, cid);
      expect(body).toEqual({
        ok: true,
        delivered: true,
        seq: expect.any(Number),
      });
      expect(typeof body.seq).toBe('number');
      // 同一个 clientMessageId 在别的会话里查不到。
      await expect(
        client.sessionDelivery('s-1', cid),
      ).resolves.toEqual({
        ok: true,
        delivered: false,
      });
    });

    test('validates required params and length limits', async () => {
      await expect(client.sessionDelivery('', 'cid')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(
        client.sessionDelivery('s-1', ''),
      ).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(
        client.sessionDelivery('s-1', 'x'.repeat(201)),
      ).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(
        client.sessionDelivery('s'.repeat(201), 'cid'),
      ).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
    });

    test('rejects unknown sessions with session-not-found', async () => {
      await expect(
        client.sessionDelivery('missing-session', 'cid'),
      ).rejects.toMatchObject({
        status: 404,
        code: 'session-not-found',
      });
    });
  });
});
