'use strict';

/**
 * 移动端反馈路由（POST /feedback、GET /feedback/thread）：4000 字上限、限流、自检/状态提示拦截、
 * 错误码映射、无密钥回显、线程读取。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createFeedbackHandlers } = require(path.join(__dirname, '..', 'lib/mobile/mobile-feedback.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

function harness(options = {}) {
  let clock = 100000;
  const submits = [];
  const reads = [];
  let submitImpl = options.submit || (async () => ({ threadKey: 'thread-1', submissionId: 'sub-1', message: '已提交' }));
  const handlers = createFeedbackHandlers({
    now: () => clock,
    submit: (...args) => {
      submits.push(args);
      return submitImpl(...args);
    },
    read: async (key) => {
      reads.push(key);
      if (options.read) return options.read(key);
      return { id: 1, thread_key: key, status: 'open', messages: [], created_at: '', last_user_at: null, last_staff_at: null };
    },
  });
  return {
    handlers,
    submits,
    reads,
    advance: (ms) => { clock += ms; },
    setSubmit: (fn) => { submitImpl = fn; },
    deps: { instanceId: () => 'inst-1' },
  };
}

async function submit(handlers, body, deps = { instanceId: () => 'inst-1' }) {
  const res = fakeRes();
  await handlers.handleFeedbackSubmit({}, { body, method: 'POST', __dshRecord: { deviceId: 'tailscale' } }, res, deps);
  return { status: res.status, body: JSON.parse(res.raw) };
}

async function thread(handlers, url) {
  const res = fakeRes();
  await handlers.handleFeedbackThread({}, { url, method: 'GET' }, res);
  return { status: res.status, body: JSON.parse(res.raw) };
}

test('提交成功：复用 submitFeedback，返回 threadKey/message，不回显内容或密钥', async () => {
  const h = harness();
  const res = await submit(h.handlers, {
    content: '  我遇到了一个问题  ',
    threadKey: 't-old',
    context: { app_version: '1.2.3', platform: 'android', secret_token: 'should-drop', device_source: 'phone' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, threadKey: 'thread-1', message: '已提交' });
  assert.ok(!JSON.stringify(res.body).includes('secret'));
  assert.equal(h.submits.length, 1);
  const [deps, content, threadKey, deviceId, opts] = h.submits[0];
  assert.equal(deps.instanceId(), 'inst-1');
  assert.equal(content, '我遇到了一个问题');
  assert.equal(threadKey, 't-old');
  assert.equal(deviceId, undefined);
  assert.equal(opts.submitKind, 'user');
  assert.deepEqual(opts.context, { app_version: '1.2.3', platform: 'android', device_source: 'phone' }, 'context 走白名单，secret_token 被丢');
});

test('校验：空内容 / 超 4000 字 / 非法 threadKey / 状态提示 / 自检内容都不进队列', async () => {
  const h = harness();
  const empty = await submit(h.handlers, { content: '   ' });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, 'bad-request');

  const long = await submit(h.handlers, { content: 'a'.repeat(4001) });
  assert.equal(long.status, 400);
  assert.equal(long.body.error.code, 'feedback-too-long');

  const badKey = await submit(h.handlers, { content: 'x', threadKey: 'k'.repeat(201) });
  assert.equal(badKey.status, 400);

  const statusOnly = await submit(h.handlers, {
    content: '标题\n详情',
    context: { title: '标题', detail: '详情' },
  });
  assert.equal(statusOnly.status, 400);
  assert.equal(statusOnly.body.error.code, 'feedback-status-only');

  h.setSubmit(async () => { throw Object.assign(new Error('自检 / 探针内容不要提交到真人反馈队列'), { status: 400 }); });
  const selfTest = await submit(h.handlers, { content: '连接诊断探针' });
  assert.equal(selfTest.status, 400);
  assert.equal(selfTest.body.error.code, 'feedback-self-test');
  assert.equal(h.submits.length, 1, '被本地拦下的请求不调用 submitFeedback');
});

test('限流：1.5s 内二次提交 429，5 条/分钟上限，推进时钟后恢复', async () => {
  const h = harness();
  assert.equal((await submit(h.handlers, { content: 'first', context: { device_source: 'a' } })).status, 200);
  const fast = await submit(h.handlers, { content: 'second', context: { device_source: 'a' } });
  assert.equal(fast.status, 429);
  assert.equal(fast.body.error.code, 'feedback-rate-limited');
  assert.ok(fast.body.error.retryAfterMs > 0);
  assert.equal(h.submits.length, 1);

  h.advance(2000);
  assert.equal((await submit(h.handlers, { content: 'second', context: { device_source: 'a' } })).status, 200);
  for (let i = 0; i < 3; i += 1) {
    h.advance(2000);
    assert.equal((await submit(h.handlers, { content: `more-${i}`, context: { device_source: 'a' } })).status, 200);
  }
  h.advance(2000);
  const capped = await submit(h.handlers, { content: 'sixth', context: { device_source: 'a' } });
  assert.equal(capped.status, 429);
  h.advance(61000);
  assert.equal((await submit(h.handlers, { content: 'after-window', context: { device_source: 'a' } })).status, 200);
});

test('上游错误映射：400、429、超时 504、其他 502；无 threadKey 502', async () => {
  const h = harness();
  h.setSubmit(async () => { throw Object.assign(new Error('内容超长'), { status: 400 }); });
  const bad = await submit(h.handlers, { content: 'x' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'feedback-too-long');

  h.setSubmit(async () => { throw Object.assign(new Error('too many'), { status: 429 }); });
  h.advance(2000);
  const limited = await submit(h.handlers, { content: 'x2' });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'feedback-rate-limited');

  h.setSubmit(async () => { throw new Error('反馈提交超时，网络可能不通'); });
  h.advance(2000);
  const timedOut = await submit(h.handlers, { content: 'x3' });
  assert.equal(timedOut.status, 504);
  assert.equal(timedOut.body.error.code, 'feedback-timeout');

  h.setSubmit(async () => { throw Object.assign(new Error('upstream 500'), { status: 500 }); });
  h.advance(2000);
  const failed = await submit(h.handlers, { content: 'x4' });
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.code, 'feedback-failed');

  h.setSubmit(async () => ({ threadKey: '', message: 'ok' }));
  h.advance(2000);
  const noKey = await submit(h.handlers, { content: 'x5' });
  assert.equal(noKey.status, 502);
  assert.equal(noKey.body.error.code, 'feedback-failed');
});

test('feedback/thread：读取历史、缺 key 400、上游 404/超时/其他错误映射', async () => {
  const h = harness();
  const ok = await thread(h.handlers, '/api/mobile/v1/feedback/thread?threadKey=t-1');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.thread.thread_key, 't-1');
  assert.deepEqual(h.reads, ['t-1']);

  assert.equal((await thread(h.handlers, '/api/mobile/v1/feedback/thread')).status, 400);
  assert.equal((await thread(h.handlers, '/api/mobile/v1/feedback/thread?threadKey=')).status, 400);

  const h404 = createFeedbackHandlers({ read: async () => { throw Object.assign(new Error('missing'), { status: 404 }); } });
  assert.equal((await thread(h404, '/api/mobile/v1/feedback/thread?threadKey=x')).status, 404);

  const hTimeout = createFeedbackHandlers({ read: async () => { throw Object.assign(new Error('反馈读取超时，网络可能不通'), { status: 504 }); } });
  assert.equal((await thread(hTimeout, '/api/mobile/v1/feedback/thread?threadKey=x')).status, 504);

  const hOther = createFeedbackHandlers({ read: async () => { throw new Error('boom'); } });
  const other = await thread(hOther, '/api/mobile/v1/feedback/thread?threadKey=x');
  assert.equal(other.status, 502);
  assert.equal(other.body.error.code, 'feedback-failed');
});
