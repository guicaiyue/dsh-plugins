'use strict';

/**
 * GET /api/mobile/v1/session/goal/history?sessionId=&beforeSeq=&limit=
 *
 * 从会话日志的 `goal/change` 持久事件推导目标历史（T0 已确认 `session/events` / `session/page`
 * 返回区间内全部事件，不过滤事件类型）。分页沿用 `historyViaPage` 的方式：先取 `session/follow`
 * 首帧的 `snapshot.cursor` 作为 `throughSeq`，再用 `session/page` 带 `beforeSeq` 反向翻页。
 *
 * `goal/change` 是稀疏事件，不计入宿主的消息预算：单次请求限制扫描页数与返回条数，返回
 * `hasMore` 与 `nextBeforeSeq`，避免一次请求把整份日志拖完。输出最新在前（seq 降序）。
 */

const { sendJson } = require('../shared/http-util');
const { invoke, openStream, deadline, SYNTHETIC_DEADLINE_MS } = require('./host-bridge/transport.js');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_SCAN_PAGES = 12;
const PAGE_MESSAGES = 50;
const SESSION_ID_MAX = 200;

function intParam(url, name) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** 把宿主 event.data 归一成契约条目；坏事件丢掉（不伪造历史）。 */
function goalHistoryItemOf(event) {
  if (!event || event.type !== 'goal/change') return null;
  if (!Number.isSafeInteger(event.seq)) return null;
  const data = event.data && typeof event.data === 'object' ? event.data : null;
  if (!data) return null;
  const operation = typeof data.operation === 'string' ? data.operation : '';
  if (!operation) return null;
  const time = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : 0;
  if (operation === 'clear') {
    const cleared = data.cleared && typeof data.cleared === 'object' ? data.cleared : null;
    if (!cleared || typeof cleared.id !== 'string' || !Number.isSafeInteger(cleared.revision)) return null;
    return {
      seq: event.seq,
      time,
      operation,
      cleared: { id: cleared.id, revision: cleared.revision },
      clearedAt: typeof data.clearedAt === 'number' && Number.isFinite(data.clearedAt) ? data.clearedAt : time,
    };
  }
  const goal = data.goal && typeof data.goal === 'object' ? data.goal : null;
  if (!goal || typeof goal.id !== 'string' || !Number.isSafeInteger(goal.revision)
    || typeof goal.objective !== 'string' || typeof goal.phase !== 'string') return null;
  const blocked = goal.blockedReason && typeof goal.blockedReason === 'object' ? goal.blockedReason : null;
  return {
    seq: event.seq,
    time,
    operation,
    goal: {
      id: goal.id,
      revision: goal.revision,
      objective: goal.objective,
      phase: goal.phase,
      ...(blocked ? {
        blockedReason: {
          code: typeof blocked.code === 'string' ? blocked.code : '',
          message: typeof blocked.message === 'string' ? blocked.message : '',
        },
      } : {}),
      maxGoalRounds: Number.isSafeInteger(goal.maxGoalRounds) ? goal.maxGoalRounds : 0,
    },
    roundsStarted: Number.isSafeInteger(data.roundsStarted) ? data.roundsStarted : 0,
    createdAt: typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : time,
    updatedAt: typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : time,
  };
}

/** 取会话当前游标（follow 首帧 snapshot.cursor）；流只读这一帧。 */
async function sessionCursor(ctx, sessionId, signal) {
  const address = { kind: 'session', sessionId };
  const frames = await openStream(ctx, 'session', 'follow', {
    request: { address, maxMessages: 1 },
  }, deadline(signal, SYNTHETIC_DEADLINE_MS));
  for await (const frame of frames) {
    if (frame && frame.type === 'snapshot' && Number.isSafeInteger(frame.cursor)) return frame.cursor;
  }
  throw Object.assign(new Error('会话流没有返回游标'), { code: 'goal-history-no-cursor' });
}

function historyErrorStatus(error) {
  const code = error && typeof error.code === 'string' ? error.code : '';
  if (code === 'session/not-found') return 404;
  if (code === 'session/agent-busy' || code === 'gateway/bad-request' || code === 'gateway/arguments-invalid') return 400;
  return 502;
}

function historyErrorBody(error) {
  const code = error && typeof error.code === 'string' ? error.code : 'goal-history-failed';
  if (code === 'session/not-found') return { code: 'session-not-found', message: '会话不存在' };
  if (code === 'session/agent-busy') return { code: 'session-agent-busy', message: '子会话需要通过父会话读取目标历史' };
  return { code: 'goal-history-failed', message: error && error.message ? error.message : '读取目标历史失败' };
}

async function handleGoalHistory(ctx, req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '请求地址不合法' } });
  }
  const sessionId = (url.searchParams.get('sessionId') || '').trim();
  if (!sessionId || sessionId.length > SESSION_ID_MAX) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 sessionId' } });
  }
  const beforeSeqParam = intParam(url, 'beforeSeq');
  if (beforeSeqParam === null) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'beforeSeq 必须是非负整数' } });
  }
  const limitParam = intParam(url, 'limit');
  if (limitParam === null || limitParam === 0) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'limit 必须是正整数' } });
  }
  const limit = Math.min(limitParam === undefined ? DEFAULT_LIMIT : limitParam, MAX_LIMIT);

  const controller = new AbortController();
  const abort = () => controller.abort();
  // 只监听响应关闭：IncomingMessage 的 'close' 在 GET 请求读完时就触发，会当场 abort 掉
  // 后续的 session/follow / session/page（真机表现为 502 goal-history-failed: session/follow aborted）。
  // 与 jobs-follow.js / events.js 同口径：客户端断开等价于 ServerResponse close。
  if (res && typeof res.on === 'function') res.on('close', abort);
  const address = { kind: 'session', sessionId };
  try {
    let throughSeq;
    try {
      throughSeq = await sessionCursor(ctx, sessionId, controller.signal);
    } catch (error) {
      const status = historyErrorStatus(error);
      return sendJson(res, status, { ok: false, error: historyErrorBody(error) });
    }

    const items = [];
    let beforeSeq = beforeSeqParam;
    let hasMore = false;
    let nextBeforeSeq = null;

    for (let page = 0; page < MAX_SCAN_PAGES && items.length < limit; page += 1) {
      const request = {
        address,
        throughSeq,
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
        maxMessages: PAGE_MESSAGES,
      };
      const result = await invoke(ctx, 'session', 'page', { request }, controller.signal);
      if (result.error) {
        const status = historyErrorStatus(result.error);
        return sendJson(res, status, { ok: false, error: historyErrorBody(result.error) });
      }
      const value = result.value && typeof result.value === 'object' ? result.value : {};
      const records = Array.isArray(value.records) ? value.records : [];
      const events = records
        .map((record) => (record && record.type === 'event' ? record.event : record))
        .filter((event) => event && typeof event === 'object');
      const seqs = events.map((event) => event.seq).filter((seq) => Number.isSafeInteger(seq));
      const oldest = seqs.length > 0 ? Math.min(...seqs) : null;
      const pageItems = events
        .filter((event) => event.type === 'goal/change')
        .sort((left, right) => right.seq - left.seq)
        .map(goalHistoryItemOf)
        .filter(Boolean);

      const remaining = limit - items.length;
      if (pageItems.length > remaining) {
        items.push(...pageItems.slice(0, remaining));
        nextBeforeSeq = items[items.length - 1].seq;
        hasMore = true;
        break;
      }
      items.push(...pageItems);

      if (value.hasMore !== true) break;
      if (oldest === null) break;
      beforeSeq = oldest;
      if (items.length >= limit || page + 1 >= MAX_SCAN_PAGES) {
        // 条数到上限或扫描页数到上限：还有更旧事件时如实给续传点。
        nextBeforeSeq = oldest;
        hasMore = true;
        break;
      }
    }

    sendJson(res, 200, { ok: true, items, hasMore, nextBeforeSeq: hasMore ? nextBeforeSeq : null });
  } finally {
    if (res && typeof res.off === 'function') res.off('close', abort);
  }
}

module.exports = {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MAX_SCAN_PAGES,
  goalHistoryItemOf,
  handleGoalHistory,
};
