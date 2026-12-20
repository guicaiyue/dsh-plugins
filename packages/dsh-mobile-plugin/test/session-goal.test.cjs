'use strict';

/**
 * /session/goal：create（无 ref）/ complete（有 CAS ref）/ edit/pause/resume/clear 与 GOAL_* 错误映射；
 * /session/goal/history：goal/change 事件分页（最新在前、beforeSeq 续传、稀疏事件受限扫描）。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const root = path.join(__dirname, '..');
const { handleGoalAction } = require(path.join(root, 'lib/mobile/session-goal.js'));
const { goalHistoryItemOf, handleGoalHistory } = require(path.join(root, 'lib/mobile/session-goal-history.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

function makeGoalCtx(handlers = {}) {
  const calls = [];
  const api = {};
  for (const method of ['create', 'edit', 'pause', 'resume', 'complete', 'clear']) {
    api[method] = async (req) => {
      calls.push({ method, req });
      if (handlers[method]) return handlers[method](req);
      if (method === 'create') return { result: { ok: true, value: { ref: { id: 'g1', revision: 1 } } } };
      return { result: { ok: true, value: { id: 'g1', revision: 2, objective: 'x', phase: 'complete', maxGoalRounds: 10, roundsStarted: 0, createdAt: 1, updatedAt: 2 } } };
    };
  }
  const ctx = { apiProxy: { goals: api } };
  return { ctx, calls };
}

async function callGoal(ctx, body) {
  const res = fakeRes();
  await handleGoalAction(ctx, { body, method: 'POST' }, res);
  return { status: res.status, body: JSON.parse(res.raw) };
}

test('goal create：无 ref，透传 objective 与可选 maxGoalRounds', async () => {
  const { ctx, calls } = makeGoalCtx();
  const res = await callGoal(ctx, { sessionId: 's1', action: 'create', objective: '  完成目标  ', maxGoalRounds: 12 });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, ref: { id: 'g1', revision: 1 } });
  assert.deepEqual(calls[0].req.payload, { sessionId: 's1', objective: '完成目标', maxGoalRounds: 12 });
  assert.equal(calls[0].method, 'create');

  const noRounds = await callGoal(ctx, { sessionId: 's1', action: 'create', objective: '再来' });
  assert.equal(noRounds.status, 200);
  assert.deepEqual(calls[1].req.payload, { sessionId: 's1', objective: '再来' });
});

test('goal create 校验：缺 objective / 非法 maxGoalRounds 回 400', async () => {
  const { ctx, calls } = makeGoalCtx();
  for (const body of [
    { sessionId: 's1', action: 'create', objective: '   ' },
    { sessionId: 's1', action: 'create', objective: 'x', maxGoalRounds: 0 },
    { sessionId: 's1', action: 'create', objective: 'x', maxGoalRounds: 1.5 },
  ]) {
    const res = await callGoal(ctx, body);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'bad-request');
  }
  assert.equal(calls.length, 0);
});

test('goal complete / pause / resume / clear：带 ref CAS 透传', async () => {
  const { ctx, calls } = makeGoalCtx();
  const ref = { id: 'g1', revision: 3 };
  const complete = await callGoal(ctx, { sessionId: 's1', action: 'complete', ref });
  assert.equal(complete.status, 200);
  assert.equal(complete.body.ok, true);
  assert.equal(calls[0].method, 'complete');
  assert.deepEqual(calls[0].req.payload, { sessionId: 's1', ref });
  for (const action of ['pause', 'resume', 'clear']) {
    const res = await callGoal(ctx, { sessionId: 's1', action, ref });
    assert.equal(res.status, 200, action);
  }
  const missingRef = await callGoal(ctx, { sessionId: 's1', action: 'complete' });
  assert.equal(missingRef.status, 400);
  const unknown = await callGoal(ctx, { sessionId: 's1', action: 'explode', ref });
  assert.equal(unknown.status, 400);
});

test('goal edit：objective / maxGoalRounds 可单独提供，空 objective 拒绝', async () => {
  const { ctx, calls } = makeGoalCtx();
  const res = await callGoal(ctx, { sessionId: 's1', action: 'edit', ref: { id: 'g1', revision: 1 }, maxGoalRounds: 5 });
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0].req.payload, { sessionId: 's1', ref: { id: 'g1', revision: 1 }, maxGoalRounds: 5 });
  const blank = await callGoal(ctx, { sessionId: 's1', action: 'edit', ref: { id: 'g1', revision: 1 }, objective: ' ' });
  assert.equal(blank.status, 400);
  const empty = await callGoal(ctx, { sessionId: 's1', action: 'edit', ref: { id: 'g1', revision: 1 } });
  assert.equal(empty.status, 400);
});

test('GOAL_* 错误码映射：保留宿主 code 并给对 HTTP 状态', async () => {
  const cases = [
    ['GOAL_NOT_FOUND', 404],
    ['GOAL_ALREADY_EXISTS', 409],
    ['GOAL_STALE_REVISION', 409],
    ['GOAL_INVALID_OBJECTIVE', 400],
    ['GOAL_INVALID_TRANSITION', 400],
    ['GOAL_AGENT_NOT_LIVE', 502],
    ['GOAL_STATE_CORRUPT', 502],
  ];
  for (const [code, status] of cases) {
    const { ctx } = makeGoalCtx({
      complete: () => ({ result: { ok: false, error: { code, message: code } } }),
    });
    const res = await callGoal(ctx, { sessionId: 's1', action: 'complete', ref: { id: 'g1', revision: 2 } });
    assert.equal(res.status, status, code);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error.code, code, '不得吞掉宿主 GOAL_* 码');
  }
});

test('goal history item 归一：快照事件与 clear tombstone', () => {
  const snapshot = goalHistoryItemOf({
    type: 'goal/change',
    seq: 12,
    time: 1000,
    data: {
      kind: 'goal/change',
      version: 1,
      operation: 'edit',
      goal: { id: 'g1', revision: 2, objective: '目标', phase: 'blocked', blockedReason: { code: 'round-limit', message: '到上限' }, maxGoalRounds: 12 },
      roundsStarted: 3,
      createdAt: 900,
      updatedAt: 1100,
    },
  });
  assert.deepEqual(snapshot, {
    seq: 12,
    time: 1000,
    operation: 'edit',
    goal: {
      id: 'g1', revision: 2, objective: '目标', phase: 'blocked',
      blockedReason: { code: 'round-limit', message: '到上限' }, maxGoalRounds: 12,
    },
    roundsStarted: 3,
    createdAt: 900,
    updatedAt: 1100,
  });
  const cleared = goalHistoryItemOf({
    type: 'goal/change', seq: 20, time: 2000,
    data: { kind: 'goal/change', version: 1, operation: 'clear', cleared: { id: 'g1', revision: 2 }, clearedAt: 2100 },
  });
  assert.deepEqual(cleared, {
    seq: 20, time: 2000, operation: 'clear', cleared: { id: 'g1', revision: 2 }, clearedAt: 2100,
  });
  assert.equal(goalHistoryItemOf({ type: 'goal/change', seq: 1, data: { operation: 'edit', goal: {} } }), null);
  assert.equal(goalHistoryItemOf({ type: 'user/message', seq: 1 }), null);
});

function makeHistoryCtx() {
  const events = [];
  for (let seq = 1; seq <= 100; seq += 1) {
    events.push({ type: 'user/message', seq, time: seq * 10, data: {} });
  }
  const put = (seq, operation, revision) => {
    events[seq - 1] = {
      type: 'goal/change',
      seq,
      time: seq * 10,
      data: operation === 'clear'
        ? { kind: 'goal/change', version: 1, operation: 'clear', cleared: { id: 'g1', revision }, clearedAt: seq * 10 }
        : { kind: 'goal/change', version: 1, operation, goal: { id: 'g1', revision, objective: `v${revision}`, phase: 'active', maxGoalRounds: 8 }, roundsStarted: revision, createdAt: 1, updatedAt: seq * 10 },
    };
  };
  put(40, 'create', 1);
  put(90, 'edit', 2);
  put(95, 'clear', 2);
  events.sort((left, right) => left.seq - right.seq);
  const pageCalls = [];
  const ctx = {
    get: (key) => key === 'typertGateway' ? {
      async invoke({ namespace, method, args }) {
        if (namespace !== 'session' || method !== 'page') throw new Error('unexpected invoke');
        pageCalls.push(args.request);
        const before = args.request.beforeSeq;
        const end = before === undefined ? 100 : before - 1;
        const start = before === undefined ? 51 : (before > 51 ? 51 : 1);
        const hasMore = start > 1;
        const records = events
          .filter((event) => event.seq >= start && event.seq <= end)
          .map((event) => ({ type: 'event', event }));
        return { records, hasMore };
      },
      stream({ namespace, method }) {
        if (namespace !== 'session' || method !== 'follow') throw new Error('unexpected stream');
        return (async function* () { yield { type: 'snapshot', cursor: 100 }; })();
      },
    } : undefined,
  };
  return { ctx, pageCalls };
}

async function callHistory(ctx, url) {
  const res = fakeRes();
  await handleGoalHistory(ctx, { url, method: 'GET', on() {}, off() {} }, res);
  return { status: res.status, body: JSON.parse(res.raw) };
}

test('goal history：最新在前、limit 截断、nextBeforeSeq 续传到更旧事件', async () => {
  const { ctx, pageCalls } = makeHistoryCtx();
  const first = await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&limit=1');
  assert.equal(first.status, 200);
  assert.equal(first.body.items.length, 1);
  assert.equal(first.body.items[0].seq, 95);
  assert.equal(first.body.items[0].operation, 'clear');
  assert.equal(first.body.hasMore, true);
  assert.equal(first.body.nextBeforeSeq, 95);
  assert.equal(pageCalls[0].throughSeq, 100);
  assert.equal('beforeSeq' in pageCalls[0], false);

  const second = await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&limit=1&beforeSeq=95');
  assert.equal(second.status, 200);
  assert.equal(second.body.items[0].seq, 90);
  assert.equal(second.body.items[0].operation, 'edit');
  assert.equal(second.body.hasMore, true);
  // 51 是本页扫描到的最旧 seq：更旧事件（40）在它之前，下一页直接用这个游标不重扫本页。
  assert.equal(second.body.nextBeforeSeq, 51);

  const rest = await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&limit=5&beforeSeq=51');
  assert.equal(rest.status, 200);
  assert.deepEqual(rest.body.items.map((item) => item.seq), [40]);
  assert.equal(rest.body.hasMore, false);
  assert.equal(rest.body.nextBeforeSeq, null);
});

test('goal history：参数校验与下游错误映射', async () => {
  const { ctx } = makeHistoryCtx();
  assert.equal((await callHistory(ctx, '/api/mobile/v1/session/goal/history')).status, 400);
  assert.equal((await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&beforeSeq=-1')).status, 400);
  assert.equal((await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&beforeSeq=abc')).status, 400);
  assert.equal((await callHistory(ctx, '/api/mobile/v1/session/goal/history?sessionId=s1&limit=0')).status, 400);

  const notFound = {
    get: () => ({
      stream() {
        return (async function* () { throw Object.assign(new Error('session not found'), { code: 'session/not-found' }); })();
      },
    }),
  };
  const failed = await callHistory(notFound, '/api/mobile/v1/session/goal/history?sessionId=missing');
  assert.equal(failed.status, 404);
  assert.equal(failed.body.error.code, 'session-not-found');
});

test('goal history：req close 不 abort，真实 HTTP 请求完整返回 200（回归）', async () => {
  const server = http.createServer(async (req, res) => {
    // 模拟宿主中间件读完请求体：IncomingMessage 的 close 会在响应结束前触发（旧实现因此误 abort）。
    req.resume();
    const ctx = {
      get: (key) => key === 'typertGateway' ? {
        async invoke({ namespace, method }) {
          if (namespace !== 'session' || method !== 'page') throw new Error('unexpected invoke');
          return {
            records: [{
              type: 'event',
              event: {
                type: 'goal/change',
                seq: 5,
                time: 5,
                data: {
                  kind: 'goal/change',
                  version: 1,
                  operation: 'create',
                  goal: { id: 'h1', revision: 1, objective: 'HTTP 回归', phase: 'active', maxGoalRounds: 3 },
                  roundsStarted: 0,
                  createdAt: 5,
                  updatedAt: 5,
                },
              },
            }],
            hasMore: false,
          };
        },
        stream(request) {
          return (async function* () {
            // 给请求侧的 close 事件留出触发窗口；旧实现（监听 req close）会在这里被 abort。
            await new Promise((resolve) => setTimeout(resolve, 30));
            if (request.signal && request.signal.aborted) {
              throw Object.assign(new Error('Remote invocation "session/follow" was aborted'), { code: 'host-call-failed' });
            }
            yield { type: 'snapshot', cursor: 5 };
          })();
        },
      } : undefined,
    };
    await handleGoalHistory(ctx, req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const response = await new Promise((resolve, reject) => {
      const request = http.get(
        `http://127.0.0.1:${port}/api/mobile/v1/session/goal/history?sessionId=s1`,
        (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk.toString('utf8'); });
          res.on('end', () => resolve({ status: res.statusCode, raw }));
        },
      );
      request.on('error', reject);
    });
    assert.equal(response.status, 200, response.raw);
    const body = JSON.parse(response.raw);
    assert.equal(body.ok, true);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].goal.id, 'h1');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('goal history：假 req 触发 close 不中断下游；监听的是 res.close', async () => {
  const req = Object.assign(new EventEmitter(), {
    url: '/api/mobile/v1/session/goal/history?sessionId=s1',
    method: 'GET',
  });
  const res = Object.assign(new EventEmitter(), {
    status: 0, raw: '', headersSent: false, writableEnded: false,
  });
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };

  let streamSignal = null;
  const ctx = {
    get: (key) => key === 'typertGateway' ? {
      stream(request) {
        streamSignal = request.signal;
        return (async function* () {
          await new Promise((resolve) => setTimeout(resolve, 20));
          if (request.signal && request.signal.aborted) {
            throw Object.assign(new Error('Remote invocation "session/follow" was aborted'), { code: 'host-call-failed' });
          }
          yield { type: 'snapshot', cursor: 1 };
        })();
      },
      async invoke() {
        return { records: [], hasMore: false };
      },
    } : undefined,
  };

  const pending = handleGoalHistory(ctx, req, res);
  setTimeout(() => req.emit('close'), 5);
  await pending;
  assert.equal(res.status, 200, res.raw);
  assert.equal(JSON.parse(res.raw).ok, true);
  assert.ok(streamSignal, '下游收到了 signal');
  assert.equal(streamSignal.aborted, false, 'req close 不应 abort 下游');
});
