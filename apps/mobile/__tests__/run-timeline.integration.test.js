/**
 * 运行时间线数据层集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * /session/run-timeline 的响应形状（buildRunTimeline / stepOfEntry）、
 * 轮次省略/指定（含 turn=0）、长会话任意轮、no-timeline 与错误分支。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

const RUN_NOT_FOUND_MESSAGE = '这一轮的过程已经不在电脑上了';

describe('run timeline mock integration', () => {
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

  describe('s-1', () => {
    test('omitting turn returns latest turn 1 with 5 steps', async () => {
      const body = await client.runTimeline('s-1');
      expect(body.ok).toBe(true);
      expect(body.run.id).toBe('s-1:1');
      expect(body.run.title).toBe('请梳理这一轮的过程步骤');
      expect(body.run.status).toBe('done');
      expect(body.run.startedAt).toBe(1766000000000);
      expect(body.run.endedAt).toBe(1766000004200);
      expect(body.run.steps).toHaveLength(5);
      expect(body.run.steps[1]).toMatchObject({
        kind: 'tool',
        tool: 'Read',
        callId: 'call-step-1',
        seq: 21,
        resultSeq: 22,
        durationMs: 120,
        state: 'ok',
      });
      expect(body.run.steps[2]).toMatchObject({
        kind: 'tool',
        tool: 'Bash',
        callId: 'call-step-2',
        seq: 23,
        resultSeq: 24,
        durationMs: 2400,
        state: 'ok',
      });
      expect(body.run.steps[3]).toMatchObject({
        kind: 'tool',
        tool: 'Bash',
        callId: 'call-step-3',
        seq: 25,
        resultSeq: 26,
        durationMs: 3200,
        state: 'error',
      });
      for (const step of body.run.steps) {
        expect(step).not.toHaveProperty('screenshotUrl');
        expect(step).not.toHaveProperty('tags');
      }
      expect(body.run).toEqual({
        id: 's-1:1',
        title: '请梳理这一轮的过程步骤',
        status: 'done',
        startedAt: 1766000000000,
        endedAt: 1766000004200,
        steps: [
          {
            id: 'think:20:0',
            kind: 'think',
            title: '先阅读项目结构与相关文档',
            seq: 20,
            index: 0,
            state: 'ok',
            at: 1766000000000,
          },
          {
            id: 'tool:call-step-1',
            kind: 'tool',
            title: '读取 README.md',
            tool: 'Read',
            callId: 'call-step-1',
            seq: 21,
            resultSeq: 22,
            state: 'ok',
            durationMs: 120,
            at: 1766000000100,
          },
          {
            id: 'tool:call-step-2',
            kind: 'tool',
            title: '运行 npm test',
            tool: 'Bash',
            callId: 'call-step-2',
            seq: 23,
            resultSeq: 24,
            state: 'ok',
            durationMs: 2400,
            at: 1766000000500,
          },
          {
            id: 'tool:call-step-3',
            kind: 'tool',
            title: '构建 release APK',
            tool: 'Bash',
            callId: 'call-step-3',
            seq: 25,
            resultSeq: 26,
            state: 'error',
            durationMs: 3200,
            at: 1766000001000,
          },
          {
            id: 'think:27:0',
            kind: 'think',
            title: '整理本轮改动与下一步',
            seq: 27,
            index: 0,
            state: 'ok',
            at: 1766000004000,
          },
        ],
      });
    });

    test('turn 0 is sent and returns the 2-step first turn', async () => {
      const body = await client.runTimeline('s-1', 0);
      expect(body).toEqual({
        ok: true,
        run: {
          id: 's-1:0',
          title: '生成富文本示例',
          status: 'done',
          startedAt: 1765999900000,
          endedAt: 1765999901800,
          steps: [
            {
              id: 'think:2:0',
              kind: 'think',
              title: '准备示例内容',
              seq: 2,
              index: 0,
              state: 'ok',
              at: 1765999900000,
            },
            {
              id: 'tool:call-step-0',
              kind: 'tool',
              title: '读取 README.md',
              tool: 'Read',
              callId: 'call-step-0',
              seq: 3,
              resultSeq: 4,
              state: 'ok',
              durationMs: 80,
              at: 1765999900100,
            },
          ],
        },
      });
    });

    test('unmapped turns return 404 run-not-found with host message', async () => {
      await expect(client.runTimeline('s-1', 99)).rejects.toMatchObject({
        status: 404,
        code: 'run-not-found',
        message: RUN_NOT_FOUND_MESSAGE,
      });
      await expect(client.runTimeline('s-1', 2)).rejects.toMatchObject({
        status: 404,
        code: 'run-not-found',
        message: RUN_NOT_FOUND_MESSAGE,
      });
    });

    test('invalid turn falls back to latest turn', async () => {
      const nonNumeric = await client.request(
        'GET',
        '/api/mobile/v1/session/run-timeline',
        { sessionId: 's-1', turn: 'abc' },
      );
      expect(nonNumeric.run.id).toBe('s-1:1');

      const negative = await client.request(
        'GET',
        '/api/mobile/v1/session/run-timeline',
        { sessionId: 's-1', turn: '-1' },
      );
      expect(negative.run.id).toBe('s-1:1');
    });
  });

  describe('s-history', () => {
    test('turn 10 returns title derived from turn and 2 steps', async () => {
      const body = await client.runTimeline('s-history', 10);
      expect(body.ok).toBe(true);
      expect(body.run.id).toBe('s-history:10');
      expect(body.run.title).toBe('历史消息 21');
      expect(body.run.status).toBe('done');
      expect(typeof body.run.startedAt).toBe('number');
      expect(typeof body.run.endedAt).toBe('number');
      expect(body.run.endedAt).toBeGreaterThan(body.run.startedAt);
      expect(body.run.steps).toHaveLength(2);
      expect(body.run.steps[0]).toMatchObject({
        kind: 'think',
        title: '回看历史消息',
        state: 'ok',
      });
      expect(body.run.steps[1]).toMatchObject({
        kind: 'tool',
        title: '读取 README.md',
        tool: 'Read',
        state: 'ok',
        durationMs: 90,
      });
    });

    test('omitting turn picks latest turn 34', async () => {
      const body = await client.runTimeline('s-history');
      expect(body.run.id).toBe('s-history:34');
      expect(body.run.title).toBe('历史消息 69');
      expect(body.run.status).toBe('done');
      expect(body.run.steps).toHaveLength(2);
      expect(body.run.steps.map(step => step.kind)).toEqual(['think', 'tool']);
    });

    test('turn 0 is not dropped on long sessions', async () => {
      const body = await client.runTimeline('s-history', 0);
      expect(body.run.id).toBe('s-history:0');
      expect(body.run.title).toBe('历史消息 1');
      expect(body.run.steps).toHaveLength(2);
    });

    test('turns beyond 0..34 return 404 run-not-found', async () => {
      await expect(client.runTimeline('s-history', 35)).rejects.toMatchObject({
        status: 404,
        code: 'run-not-found',
        message: RUN_NOT_FOUND_MESSAGE,
      });
    });
  });

  describe('errors and special ids', () => {
    test('missing sessionId returns 400 bad-request', async () => {
      await expect(client.runTimeline('')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
        message: '缺少 sessionId',
      });
      await expect(client.runTimeline('   ')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
        message: '缺少 sessionId',
      });
    });

    test('unknown session returns 404 session-not-found', async () => {
      await expect(
        client.runTimeline('missing-session'),
      ).rejects.toMatchObject({
        status: 404,
        code: 'session-not-found',
        message: '会话不存在',
      });
    });

    test('no-timeline ids return 404 run-not-found', async () => {
      await expect(
        client.runTimeline('s-1-no-timeline'),
      ).rejects.toMatchObject({
        status: 404,
        code: 'run-not-found',
        message: RUN_NOT_FOUND_MESSAGE,
      });
      await expect(
        client.runTimeline('s-history-no-timeline', 3),
      ).rejects.toMatchObject({
        status: 404,
        code: 'run-not-found',
        message: RUN_NOT_FOUND_MESSAGE,
      });
    });
  });
});
