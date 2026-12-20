'use strict';

/**
 * POST /api/mobile/v1/session/plan-mode `{ sessionId, active }`
 *
 * 计划模式在 web profile 下由各 agent preset 隔离挂载，根上下文没有稳定的 `planMode` 服务，
 * 所以统一走 `commands.execute` 的 `/plan` 与 `/plan off`（与桌面端同一条命令派发路径），
 * 再读 `plan` 投影：
 *   - 投影 `{ active, pending }` 交给 `statsProjections` 归一成 `planMode`（`pending` 是布尔
 *     标记：存在与已落盘状态不同的待生效选择）；绝不暴露 `planMode.get().pending` 的目标状态；
 *   - 命令返回 undefined（预设没有 plan-mode / 未知命令）、投影缺失或网关缺失 → 明确
 *     `plan-unavailable`，不伪造成功。
 */

const { sendJson, readJsonBody } = require('../shared/http-util');
const { executeCommand } = require('./session-send.js');
const { statsProjections } = require('./session-stats.js');

/** GET/POST 响应里的安全字段检查：plan 投影归一后的 planMode。 */
function planModeOf(projections) {
  const plan = projections && typeof projections === 'object' ? projections.planMode : null;
  if (!plan || typeof plan !== 'object' || typeof plan.active !== 'boolean') return null;
  return {
    active: plan.active,
    pending: typeof plan.pending === 'boolean' ? plan.pending : false,
  };
}

/** 宿主错误 → HTTP 状态。 */
function commandFailure(res, error) {
  const code = error && typeof error.code === 'string' ? error.code : 'host-call-failed';
  if (code === 'host-unavailable' || code === 'host-unsupported') {
    return sendJson(res, 503, { ok: false, error: { code: 'plan-unavailable', message: '这台宿主没有提供计划模式命令' } });
  }
  if (code === 'session/not-found') {
    return sendJson(res, 404, { ok: false, error: { code: 'session-not-found', message: '会话不存在' } });
  }
  if (code === 'session/agent-busy') {
    return sendJson(res, 400, { ok: false, error: { code: 'session-agent-busy', message: '子会话需要通过父会话操作' } });
  }
  return sendJson(res, 502, { ok: false, error: { code: 'plan-unavailable', message: error && error.message ? error.message : '计划模式命令失败' } });
}

async function handleSessionPlanMode(ctx, req, res) {
  const body = await readJsonBody(req, 16 * 1024);
  const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const active = body ? body.active : undefined;
  if (!sessionId || typeof active !== 'boolean') {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 { sessionId, active }' } });
  }
  const outcome = await executeCommand(ctx, sessionId, active ? '/plan' : '/plan off');
  if (outcome.missing) {
    return sendJson(res, 503, { ok: false, error: { code: 'plan-unavailable', message: '宿主没有提供命令执行服务' } });
  }
  if (outcome.error) return commandFailure(res, outcome.error);
  const execution = outcome.execution;
  if (!execution || typeof execution !== 'object') {
    return sendJson(res, 503, { ok: false, error: { code: 'plan-unavailable', message: '当前会话的 agent 预设没有计划模式' } });
  }
  const result = execution.result && typeof execution.result === 'object' ? execution.result : null;
  if (result && result.kind === 'error') {
    return sendJson(res, 409, {
      ok: false,
      error: { code: 'plan-command-failed', message: typeof result.text === 'string' && result.text ? result.text : '计划模式命令被拒绝' },
    });
  }
  const stats = await statsProjections(ctx, sessionId);
  if (!stats.ok) {
    return sendJson(res, 502, { ok: false, error: { code: 'plan-unavailable', message: stats.error && stats.error.message ? stats.error.message : '读不到计划模式投影' } });
  }
  const mode = planModeOf(stats.projections);
  if (!mode) {
    return sendJson(res, 503, { ok: false, error: { code: 'plan-unavailable', message: '当前会话没有 plan 投影（预设未挂载计划模式）' } });
  }
  sendJson(res, 200, { ok: true, active: mode.active, pending: mode.pending });
}

module.exports = { handleSessionPlanMode, planModeOf };
