'use strict';

/**
 * POST /session/plan-mode：走 commands.execute 的 /plan 或 /plan off，读 plan 投影的 active/pending；
 * 未知命令 / 缺投影 / 缺网关 → plan-unavailable，不伪造成功。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { handleSessionPlanMode, planModeOf } = require(path.join(__dirname, '..', 'lib/mobile/session-plan-mode.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

function makeCtx(options = {}) {
  const calls = [];
  const plan = Object.prototype.hasOwnProperty.call(options, 'plan') ? options.plan : { active: true, pending: false };
  const ctx = {
    get: (key) => key === 'typertGateway'
      ? (options.noGateway ? null : {
          async invoke(request) {
            calls.push(request);
            if (options.execute === 'throw') throw Object.assign(new Error('boom'), { code: options.errorCode || 'gateway/bad-request' });
            if (options.unknownCommand) return undefined;
            return options.execution || { commandId: 'cmd-1', result: { kind: 'success' } };
          },
        })
      : undefined,
    apiProxy: {
      sessions: {
        projections: async () => {
          if (options.projectionError) return { result: { ok: false, error: { code: 'session/not-found', message: '不存在' } } };
          return { result: { ok: true, value: { values: plan === undefined ? {} : { plan } } } };
        },
      },
    },
  };
  return { ctx, calls };
}

async function callPlan(ctx, body) {
  const res = fakeRes();
  await handleSessionPlanMode(ctx, { body, method: 'POST' }, res);
  return { status: res.status, body: JSON.parse(res.raw) };
}

test('plan-mode 开：发 /plan，返回投影 active/pending', async () => {
  const { ctx, calls } = makeCtx({ plan: { active: true, pending: true } });
  const res = await callPlan(ctx, { sessionId: 's1', active: true });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, active: true, pending: true });
  assert.equal(calls[0].namespace, 'commands');
  assert.equal(calls[0].method, 'execute');
  assert.deepEqual(calls[0].args, { agentId: 's1', line: '/plan', submittedAttachments: [] });
});

test('plan-mode 关：发 /plan off', async () => {
  const { ctx, calls } = makeCtx({ plan: { active: false, pending: false } });
  const res = await callPlan(ctx, { sessionId: 's1', active: false });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, active: false, pending: false });
  assert.equal(calls[0].args.line, '/plan off');
});

test('未知命令 / 缺投影 / 缺网关：明确 plan-unavailable，不伪造 pending', async () => {
  const unknown = await callPlan(makeCtx({ unknownCommand: true }).ctx, { sessionId: 's1', active: true });
  assert.equal(unknown.status, 503);
  assert.equal(unknown.body.error.code, 'plan-unavailable');

  const noProjection = await callPlan(makeCtx({ plan: undefined }).ctx, { sessionId: 's1', active: true });
  assert.equal(noProjection.status, 503);
  assert.equal(noProjection.body.error.code, 'plan-unavailable');

  const noGateway = await callPlan(makeCtx({ noGateway: true }).ctx, { sessionId: 's1', active: true });
  assert.equal(noGateway.status, 503);
  assert.equal(noGateway.body.error.code, 'plan-unavailable');
});

test('命令拒绝（result.kind=error）与宿主错误：不报成功', async () => {
  const rejected = await callPlan(
    makeCtx({ execution: { commandId: 'c', result: { kind: 'error', text: '命令被拒绝' } } }).ctx,
    { sessionId: 's1', active: false },
  );
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, 'plan-command-failed');
  assert.equal(rejected.body.error.message, '命令被拒绝');

  const notFound = await callPlan(makeCtx({ execute: 'throw', errorCode: 'session/not-found' }).ctx, { sessionId: 's1', active: true });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.error.code, 'session-not-found');
});

test('参数校验与 planModeOf 投影归一', async () => {
  const { ctx, calls } = makeCtx();
  assert.equal((await callPlan(ctx, { sessionId: 's1' })).status, 400);
  assert.equal((await callPlan(ctx, { sessionId: '', active: true })).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual(planModeOf({ planMode: { active: true } }), { active: true, pending: false });
  assert.equal(planModeOf({ plan: { active: true } }), null);
  assert.equal(planModeOf({}), null);
});
