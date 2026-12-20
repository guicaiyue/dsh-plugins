/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 运行时间线路由：
 *  - GET /api/mobile/v1/session/run-timeline?sessionId=&turn=
 *
 * 对齐宿主 lib/mobile/run-timeline.js 的 buildRunTimeline / stepOfEntry 形状：
 *  - 一轮一次运行：{ id, title, status, startedAt?, endedAt?, steps:[RunTimelineStep] }；
 *  - step 只带宿主真的会产的字段（id/kind/title/tool?/callId?/seq?/index?/resultSeq?/state?/
 *    durationMs?/at?），不造 screenshotUrl/tags；
 *  - turn 可选（非负整数，非法按 null 处理 = 取会话最近一轮）。
 *
 * 数据是确定性的：s-1 的 turn 1（5 步，含 fail 的 tool）与 turn 0（2 步）；
 * s-history 的任意有效 turn 0..34（2 步）。其余 turn 或会话回 404 run-not-found。
 * 与 answer-sources 的 no-sources 同口径：id 含 no-timeline 是「过程不在」的快捷标记，
 * 先于会话表校验命中，不要求会话真实存在。
 */

const RUN_NOT_FOUND_MESSAGE = '这一轮的过程已经不在电脑上了';

/** 非负整数查询参数（与宿主 intParam 同口径：非法按 null 处理）。 */
function intParam(query, name) {
  const raw = query.get(name);
  if (raw === null || raw === '') {
    return null;
  }
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** 会话最近一轮的轮号：按 user 消息数推导（与 turn-outline 的 deriveTurns 同口径）。 */
function latestTurnOf(session) {
  const messages =
    session && Array.isArray(session.messages) ? session.messages : [];
  let count = 0;
  for (const message of messages) {
    if (message && message.role === 'user') {
      count += 1;
    }
  }
  return count > 0 ? count - 1 : null;
}

function fail(ctx, status, code, message) {
  ctx.sendJson(ctx.res, status, {
    ok: false,
    error: { code, message },
  });
  return true;
}

function sendSealed(ctx, payload) {
  ctx.sendSealed(ctx.res, ctx.auth, payload);
  return true;
}

function s1Turn0Run() {
  return {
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
  };
}

function s1Turn1Run() {
  return {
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
  };
}

function historyRun(sessionId, turn) {
  const startedAt = 1765900000000 + turn * 60000;
  const messageSeq = turn * 2 + 1;
  return {
    id: `${sessionId}:${turn}`,
    title: `历史消息 ${turn * 2 + 1}`,
    status: 'done',
    startedAt,
    endedAt: startedAt + 1800,
    steps: [
      {
        id: `think:${messageSeq}:0`,
        kind: 'think',
        title: '回看历史消息',
        seq: messageSeq,
        index: 0,
        state: 'ok',
        at: startedAt + 40,
      },
      {
        id: `tool:history-${turn}`,
        kind: 'tool',
        title: '读取 README.md',
        tool: 'Read',
        callId: `call-history-${turn}`,
        seq: messageSeq,
        state: 'ok',
        durationMs: 90,
        at: startedAt + 50,
      },
    ],
  };
}

function handleRunTimeline(ctx) {
  const sessionIdRaw = ctx.query.get('sessionId');
  const sessionId =
    typeof sessionIdRaw === 'string' ? sessionIdRaw.trim() : '';
  if (!sessionId) {
    return fail(ctx, 400, 'bad-request', '缺少 sessionId');
  }
  if (sessionId.includes('no-timeline')) {
    return fail(ctx, 404, 'run-not-found', RUN_NOT_FOUND_MESSAGE);
  }
  const session = ctx.sessions.get(sessionId);
  if (!session) {
    return fail(ctx, 404, 'session-not-found', '会话不存在');
  }

  const wantedTurn = intParam(ctx.query, 'turn');
  const turn = wantedTurn !== null ? wantedTurn : latestTurnOf(session);

  let run = null;
  if (sessionId === 's-1') {
    if (turn === 0) {
      run = s1Turn0Run();
    } else if (turn === 1) {
      run = s1Turn1Run();
    }
  } else if (sessionId === 's-history') {
    if (typeof turn === 'number' && turn >= 0 && turn <= 34) {
      run = historyRun(sessionId, turn);
    }
  }
  if (!run) {
    return fail(ctx, 404, 'run-not-found', RUN_NOT_FOUND_MESSAGE);
  }
  return sendSealed(ctx, { ok: true, run });
}

module.exports = {
  RUN_NOT_FOUND_MESSAGE,
  intParam,
  latestTurnOf,
  async handle(ctx) {
    const { req, pathname } = ctx;
    if (
      req.method === 'GET' &&
      pathname === '/api/mobile/v1/session/run-timeline'
    ) {
      return handleRunTimeline(ctx);
    }
    return false;
  },
};
