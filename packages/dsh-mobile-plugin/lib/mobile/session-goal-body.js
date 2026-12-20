'use strict';

/**
 * 目标条动作的请求校验与宿主调用（从 session-goal.js 拆出，保持路由模块在行数上限内）。
 * 返回 `{ status, payload }`，由 session-goal.js 负责写响应。
 */

const { unwrap } = require('./envelope.js');

/** 宿主 GOAL_* 错误码 → HTTP 状态（其余按 400）。 */
const GOAL_ERROR_STATUS = Object.freeze({
  GOAL_NOT_FOUND: 404,
  GOAL_ALREADY_EXISTS: 409,
  GOAL_STALE_REVISION: 409,
  GOAL_AGENT_NOT_LIVE: 502,
  GOAL_STATE_CORRUPT: 502,
  GOAL_INVALID_TRANSITION: 400,
  GOAL_INVALID_EDIT: 400,
  GOAL_INVALID_OBJECTIVE: 400,
  GOAL_INVALID_MAX_ROUNDS: 400,
  GOAL_INVALID_BLOCK_REASON: 400,
});

function badRequest(message) {
  return { status: 400, payload: { ok: false, error: { code: 'bad-request', message } } };
}

function goalError(error) {
  const status = GOAL_ERROR_STATUS[error && error.code] || 400;
  return { status, payload: { ok: false, error } };
}

function positiveRounds(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** 执行一条 goal 动作；`callGoals` 由 session-goal.js 传入（保持宿主调用只有一个入口）。 */
async function performGoalAction(ctx, body, callGoals) {
  const action = body && typeof body.action === 'string' ? body.action : '';
  const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId : '';
  if (!action || !sessionId) return badRequest('需要 { sessionId, action }');

  if (action === 'create') {
    const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
    if (!objective) return badRequest('create 需要非空 objective');
    let maxGoalRounds;
    if (body.maxGoalRounds !== undefined) {
      maxGoalRounds = positiveRounds(body.maxGoalRounds);
      if (maxGoalRounds === null) return badRequest('maxGoalRounds 必须是正整数');
    }
    const { value, error } = unwrap(await callGoals(ctx, 'create', {
      sessionId,
      objective,
      ...(maxGoalRounds === undefined ? {} : { maxGoalRounds }),
    }));
    if (error) return goalError(error);
    return { status: 200, payload: { ok: true, ...(value || {}) } };
  }

  const ref = body && body.ref;
  if (!ref || typeof ref !== 'object' || typeof ref.id !== 'string' || !Number.isSafeInteger(ref.revision)) {
    return badRequest('需要 { sessionId, action, ref }');
  }
  if (action === 'edit') {
    const patch = {};
    if (body.objective !== undefined) {
      const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
      if (!objective) return badRequest('edit 的 objective 不能为空');
      patch.objective = objective;
    }
    if (body.maxGoalRounds !== undefined) {
      const maxGoalRounds = positiveRounds(body.maxGoalRounds);
      if (maxGoalRounds === null) return badRequest('maxGoalRounds 必须是正整数');
      patch.maxGoalRounds = maxGoalRounds;
    }
    if (Object.keys(patch).length === 0) return badRequest('edit 需要 objective 或 maxGoalRounds');
    const { value, error } = unwrap(await callGoals(ctx, 'edit', { sessionId, ref, ...patch }));
    if (error) return goalError(error);
    return { status: 200, payload: { ok: true, ...(value || {}) } };
  }
  const allowed = new Set(['pause', 'resume', 'complete', 'clear']);
  if (!allowed.has(action)) return badRequest(`不支持的目标动作: ${action}`);
  const { value, error } = unwrap(await callGoals(ctx, action, { sessionId, ref }));
  if (error) return goalError(error);
  return { status: 200, payload: { ok: true, ...(value || {}) } };
}

module.exports = { GOAL_ERROR_STATUS, performGoalAction };
