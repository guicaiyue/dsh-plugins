/**
 * Wave 2 client ↔ mock-host 路由集成：status 新字段、goal/plan/history、jobs/follow SSE、
 * feedback、announcements、host-settings/secret。Node 环境直连 mock-host（Tailscale 明文模式）。
 */
/* eslint-env node */

const http = require('node:http');
const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');
const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

function collectSse(url, headers) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error('SSE timeout'));
    }, 5000);
    const req = http.get(url, { headers }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk.toString('utf8'); });
      res.on('end', () => {
        clearTimeout(timer);
        const frames = raw
          .split('\n\n')
          .filter(block => block.startsWith('data: '))
          .map(block => JSON.parse(block.slice('data: '.length)));
        resolve({ status: res.statusCode, frames });
      });
    });
    req.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

describe('mock-host Wave 2 routes', () => {
  let host;
  let client;

  beforeAll(async () => {
    const port = await freePort();
    host = await startMockHost(port);
    client = new MobileClient(tailscaleSession(host.baseUrl));
  });

  afterAll(() => {
    if (host && host.child) host.child.kill('SIGTERM');
  });

  test('status returns serverTime and tailscaleUrls', async () => {
    const status = await client.status();
    expect(typeof status.serverTime).toBe('number');
    expect(status.tailscaleUrls).toEqual(['http://100.64.0.10:48945']);
  });

  test('goal complete/create/history and plan mode', async () => {
    const completed = await client.completeGoal('s-1', { id: 'goal-1', revision: 1 });
    expect(completed.ok).toBe(true);
    expect(completed.phase).toBe('complete');

    const created = await client.createGoal('s-1', '新的 mock 目标', 9);
    expect(created.ok).toBe(true);
    expect(created.ref.id).toMatch(/^goal-/);
    expect(created.ref.revision).toBe(1);

    const history = await client.goalHistory('s-1', { limit: 2 });
    expect(history.ok).toBe(true);
    expect(history.items.map(item => item.seq)).toEqual([30, 20]);
    expect(history.hasMore).toBe(true);
    expect(history.nextBeforeSeq).toBe(20);

    const page2 = await client.goalHistory('s-1', { beforeSeq: history.nextBeforeSeq, limit: 2 });
    expect(page2.items.map(item => item.seq)).toEqual([10]);
    expect(page2.hasMore).toBe(false);

    const planOn = await client.setPlanMode('s-1', true);
    expect(planOn).toEqual({ ok: true, active: true, pending: false });
    const planOff = await client.setPlanMode('s-1', false);
    expect(planOff).toEqual({ ok: true, active: false, pending: false });
  });

  test('jobs/follow SSE maps opened/output/status; jobsStart stays unsupported', async () => {
    const built = client.buildJobsFollowRequest('job-mock-bg-1', { sessionId: 's-1', from: 0 });
    const { status, frames } = await collectSse(built.url, built.headers);
    expect(status).toBe(200);
    expect(frames.map(frame => frame.type)).toEqual(['opened', 'output', 'status']);
    expect(frames[0].jobId).toBe('job-mock-bg-1');
    expect(frames[1].chunks[0].text).toContain('job-mock-bg-1');
    expect(frames[2].job.id).toBe('job-mock-bg-1');

    const missing = await collectSse(
      client.buildJobsFollowRequest('missing-job', { sessionId: 's-1' }).url,
      client.buildJobsFollowRequest('missing-job', { sessionId: 's-1' }).headers,
    ).catch(() => null);
    // 预检 404 是 JSON（不是 SSE 帧）；用客户端方法确认 jobsStart 的显式 unsupported。
    expect(missing === null || missing.status === 404).toBe(true);

    const started = await client.jobsStart('s-1');
    expect(started).toEqual({
      ok: false,
      supported: false,
      error: { code: 'jobs-start-unsupported', message: expect.any(String) },
    });
  });

  test('feedback submit/thread and announcements and host secret', async () => {
    const submitted = await client.feedbackSubmit({ content: 'mock 集成反馈' });
    expect(submitted.ok).toBe(true);
    expect(submitted.threadKey).toMatch(/^fb-mock-/);
    const thread = await client.feedbackThread(submitted.threadKey);
    expect(thread.ok).toBe(true);
    expect(thread.thread.messages[0].author).toBe('user');
    expect(thread.thread.messages[0].content).toBe('mock 集成反馈');

    const announcements = await client.announcements();
    expect(announcements.ok).toBe(true);
    expect(announcements.items.map(item => item.id)).toEqual(['ann-1']);

    const written = await client.setHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY', 'sk-mock-2');
    expect(written).toEqual({
      ok: true,
      ns: 'web-search-deepseek',
      ref: 'DEEPSEEK_API_KEY',
      configured: true,
      source: 'file',
      writable: true,
    });
    const described = await client.describeHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY');
    expect(described.configured).toBe(true);
    const cleared = await client.clearHostSecret('web-search-deepseek', 'DEEPSEEK_API_KEY');
    expect(cleared.configured).toBe(false);
    await expect(client.setHostSecret('web-deepseek-api', 'DEEPSEEK_SEARCH_API_KEY', 'x'))
      .rejects.toMatchObject({ status: 409, code: 'credential-source-env' });
  });
});
