/**
 * 用 packages/test-fixtures/mock-host.cjs 做对端，验证交互动作卡决策与后台任务取消链路。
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

describe('action card and job cancel integration', () => {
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

  test('action-card act validates input and settles decisions', async () => {
    await expect(
      client.actionCardAct('', 'card-1', 'enable'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.actionCardAct('s-1', '', 'enable'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.actionCardAct('s-1', 'card-1', ''),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(
      client.actionCardAct('s-missing', 'card-1', 'enable'),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
    await expect(
      client.actionCardAct('s-1', 'card-missing', 'enable'),
    ).rejects.toMatchObject({ status: 404, code: 'not-found' });
    await expect(
      client.actionCardAct('s-1', 'card-1', 'bogus'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });

    const enabled = await client.actionCardAct('s-1', 'card-1', 'enable', {
      source: 'jest',
    });
    expect(enabled).toMatchObject({
      ok: true,
      accepted: true,
      result: {
        status: 'settled',
        decision: {
          cardId: 'card-1',
          action: 'agent-team',
          phase: 'enabled',
          data: { source: 'jest' },
        },
      },
    });
    const afterEnable = await client.sessionStats('s-1');
    expect(afterEnable.projections.actionCards.decisions['card-1']).toMatchObject(
      {
        cardId: 'card-1',
        action: 'agent-team',
        phase: 'enabled',
        data: { source: 'jest' },
      },
    );

    const dismissed = await client.actionCardAct('s-1', 'card-1', 'dismiss');
    expect(dismissed.result).toMatchObject({
      status: 'settled',
      decision: { cardId: 'card-1', phase: 'dismissed', data: {} },
    });
    const afterDismiss = await client.sessionStats('s-1');
    expect(afterDismiss.projections.actionCards.decisions['card-1'].phase).toBe(
      'dismissed',
    );

    const restored = await client.actionCardAct('s-1', 'card-1', 'restore');
    expect(restored.result).toMatchObject({
      status: 'settled',
      decision: { cardId: 'card-1', phase: 'enabled', data: {} },
    });
    const afterRestore = await client.sessionStats('s-1');
    expect(afterRestore.projections.actionCards.decisions['card-1'].phase).toBe(
      'enabled',
    );

    const undone = await client.actionCardAct('s-1', 'card-1', 'undo');
    expect(undone.result).toMatchObject({
      status: 'settled',
      decision: { cardId: 'card-1', phase: 'dismissed' },
    });
  });

  test('jobs cancel kills a running job and jobs start is unsupported', async () => {
    // T1 契约：/jobs/start 恒 501，client 显式收敛成 unsupported 返回（不再抛成笼统网络错误）。
    await expect(client.jobsStart('s-1')).resolves.toEqual({
      ok: false,
      supported: false,
      error: { code: 'jobs-start-unsupported', message: expect.any(String) },
    });
    await expect(client.jobCancel('s-1', '')).rejects.toMatchObject({
      status: 400,
      code: 'invalid_selector',
    });
    await expect(
      client.jobCancel('s-missing', 'job-mock-bg-1'),
    ).rejects.toMatchObject({ status: 404, code: 'job-not-found' });
    await expect(
      client.jobCancel('s-1', 'job-missing'),
    ).rejects.toMatchObject({ status: 404, code: 'job-not-found' });
    await expect(
      client.jobCancel('s-1', 'job-mock-bg-2'),
    ).rejects.toMatchObject({ status: 404, code: 'job-not-found' });

    const canceled = await client.jobCancel('s-1', 'job-mock-bg-1');
    expect(canceled).toEqual({
      ok: true,
      id: 'job-mock-bg-1',
      outcome: 'killed',
    });
    await expect(
      client.jobCancel('s-1', 'job-mock-bg-1'),
    ).rejects.toMatchObject({ status: 404, code: 'job-not-found' });
  });
});
