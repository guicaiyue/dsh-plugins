'use strict';

/**
 * GET /jobs/follow（SSE）：直接调 jobController.follow；opened/output/status 帧、from 续传、
 * 终态关闭、预检错误 404/502/503、流中途错误帧。`/jobs/start` 保持 501（不回归）。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { handleJobsFollow, jobFollowFrameOf } = require(path.join(__dirname, '..', 'lib/mobile/jobs-follow.js'));
const { handleJobsStart } = require(path.join(__dirname, '..', 'lib/mobile/jobs-control.js'));

function fakeRes() {
  const res = {
    status: 0, chunks: [], headers: {}, headersSent: false, writableEnded: false, destroyed: false,
    listeners: new Map(),
  };
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers || {}; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = (chunk) => { res.chunks.push(String(chunk)); return true; };
  res.end = (chunk) => { if (chunk) res.chunks.push(String(chunk)); res.writableEnded = true; };
  res.on = (event, fn) => { res.listeners.set(event, fn); };
  res.off = () => {};
  return res;
}

function parseDataFrames(res) {
  return res.chunks
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice('data: '.length).trim()));
}

function makeCtx(follow) {
  return {
    get: (key) => key === 'jobController' ? (follow === null ? null : { follow }) : undefined,
  };
}

async function callFollow(ctx, url) {
  const res = fakeRes();
  await handleJobsFollow(ctx, { url, method: 'GET' }, res);
  return res;
}

test('follow 帧映射：opened/output/status 补 sessionId+jobId，status 后关闭', async () => {
  let seenRequest;
  const ctx = makeCtx(async function* (request, signal) {
    seenRequest = { request, aborted: () => signal.aborted };
    yield { type: 'opened', job: { id: 'j1', status: 'running' }, from: 0 };
    yield { type: 'output', chunks: [{ at: 1, text: 'hello', channel: 'stdout' }], next: 5 };
    yield { type: 'output', chunks: [{ at: 2, text: 'x', channel: 'stderr', gapBefore: true }], next: 8, lossy: true };
    yield { type: 'status', job: { id: 'j1', status: 'completed' } };
    yield { type: 'output', chunks: [], next: 8 }; // status 后不应再写
  });
  const res = await callFollow(ctx, '/api/mobile/v1/jobs/follow?sessionId=s1&jobId=j1&from=7');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/event-stream/);
  assert.equal(res.writableEnded, true);
  assert.deepEqual(seenRequest.request, { sessionId: 's1', jobId: 'j1', from: 7 });
  const frames = parseDataFrames(res);
  assert.deepEqual(frames.map((f) => f.type), ['opened', 'output', 'output', 'status']);
  assert.equal(frames[0].sessionId, 's1');
  assert.equal(frames[0].jobId, 'j1');
  assert.equal(frames[0].from, 0);
  assert.equal(frames[1].next, 5);
  assert.equal(frames[2].lossy, true);
  assert.equal(frames[3].job.status, 'completed');
});

test('无 sessionId 的任务：请求体不带 sessionId，帧里 sessionId 为 null', async () => {
  let seenRequest;
  const ctx = makeCtx(async function* (request) {
    seenRequest = request;
    yield { type: 'opened', job: { id: 'j2' }, from: 0 };
    yield { type: 'status', job: { id: 'j2', status: 'killed' } };
  });
  const res = await callFollow(ctx, '/api/mobile/v1/jobs/follow?jobId=j2');
  assert.equal(res.status, 200);
  assert.deepEqual(seenRequest, { jobId: 'j2' });
  const frames = parseDataFrames(res);
  assert.equal(frames[0].sessionId, null);
  assert.equal(frames[0].jobId, 'j2');
});

test('预检：任务不存在 / 不属于会话 404 job-not-found；其他失败 502；缺服务 503', async () => {
  const notFound = makeCtx(async function* () {
    throw Object.assign(new Error('missing'), { code: 'JOB_NOT_FOUND' });
  });
  const r404 = await callFollow(notFound, '/api/mobile/v1/jobs/follow?sessionId=s1&jobId=nope');
  assert.equal(r404.status, 404);
  assert.equal(JSON.parse(r404.chunks.join('')).error.code, 'job-not-found');

  const foreign = makeCtx(async function* () {
    throw Object.assign(new Error('foreign'), { code: 'JOB_FOREIGN_SESSION' });
  });
  const r404b = await callFollow(foreign, '/api/mobile/v1/jobs/follow?sessionId=s2&jobId=j1');
  assert.equal(r404b.status, 404);
  assert.equal(JSON.parse(r404b.chunks.join('')).error.code, 'job-not-found');

  const broken = makeCtx(async function* () {
    throw new Error('registry exploded');
  });
  const r502 = await callFollow(broken, '/api/mobile/v1/jobs/follow?jobId=j1');
  assert.equal(r502.status, 502);
  assert.equal(JSON.parse(r502.chunks.join('')).error.code, 'jobs_failed');

  const missing = await callFollow(makeCtx(null), '/api/mobile/v1/jobs/follow?jobId=j1');
  assert.equal(missing.status, 503);
  assert.equal(JSON.parse(missing.chunks.join('')).error.code, 'jobs-unavailable');
});

test('参数校验：缺 jobId / 非法 from 回 400', async () => {
  const ctx = makeCtx(async function* () {});
  for (const url of [
    '/api/mobile/v1/jobs/follow',
    '/api/mobile/v1/jobs/follow?jobId=j1&from=-1',
    '/api/mobile/v1/jobs/follow?jobId=j1&from=abc',
    '/api/mobile/v1/jobs/follow?jobId=j1&from=1.5',
  ]) {
    const res = await callFollow(ctx, url);
    assert.equal(res.status, 400, url);
  }
});

test('流中途错误：发一帧 error 后关闭，已发帧保留', async () => {
  const ctx = makeCtx(async function* () {
    yield { type: 'opened', job: { id: 'j1' }, from: 0 };
    throw Object.assign(new Error('lost'), { code: 'JOB_NOT_FOUND' });
  });
  const res = await callFollow(ctx, '/api/mobile/v1/jobs/follow?jobId=j1');
  assert.equal(res.status, 200);
  const frames = parseDataFrames(res);
  assert.deepEqual(frames.map((f) => f.type), ['opened', 'error']);
  assert.deepEqual(frames[1].error, { code: 'job-not-found', message: '没有这个后台任务' });
  assert.equal(res.writableEnded, true);
});

test('jobFollowFrameOf 纯映射：未知类型跳过/转发', () => {
  assert.equal(jobFollowFrameOf(null, 's', 'j'), null);
  assert.deepEqual(jobFollowFrameOf({ type: 'status', job: { id: 'j' } }, 's', 'j'), { type: 'status', sessionId: 's', jobId: 'j', job: { id: 'j' } });
  assert.deepEqual(jobFollowFrameOf({ type: 'weird', x: 1 }, 's', 'j'), { type: 'weird', x: 1, sessionId: 's', jobId: 'j' });
});

test('/jobs/start 保持 501 jobs-start-unsupported', async () => {
  const res = fakeRes();
  await handleJobsStart({}, {}, res);
  assert.equal(res.status, 501);
  assert.equal(JSON.parse(res.chunks.join('')).error.code, 'jobs-start-unsupported');
});
