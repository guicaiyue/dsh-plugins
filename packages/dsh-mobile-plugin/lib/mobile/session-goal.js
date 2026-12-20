'use strict';

/** 目标条动作透传：create（无 ref）/ edit / pause / resume / complete / clear（ref 做 CAS）。 */

const { sendJson, readJsonBody } = require('../shared/http-util');
const { performGoalAction } = require('./session-goal-body.js');

/** 调宿主 apiProxy.goals.*（目标条动作：create/edit/pause/resume/complete/clear）。 */
function callGoals(ctx, method, payload) {
  return ctx.apiProxy.goals[method]({ rpcId: 'mobile', method: `goals.${method}`, payload });
}

/**
 * POST /api/mobile/v1/session/goal（token）
 * { sessionId, action, ref?, objective?, maxGoalRounds? }
 * create 不需要 ref；其余动作用投影给的 ref 做 CAS。
 */
async function handleGoalAction(ctx, req, res) {
  const body = await readJsonBody(req, 64 * 1024);
  const { status, payload } = await performGoalAction(ctx, body, callGoals);
  sendJson(res, status, payload);
}

module.exports = { callGoals, handleGoalAction };
