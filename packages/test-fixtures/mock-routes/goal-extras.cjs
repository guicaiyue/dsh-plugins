/* eslint-env node, es2020 */
/**
 * Mock 路由：目标 create/complete、目标历史与计划模式。
 * - POST /session/goal 的 create / complete（其余动作留给 mock-host 内联实现）；
 * - GET  /session/goal/history（goal/change 事件分页）；
 * - POST /session/plan-mode（/plan 投影）。
 */

let goalCounter = 1;
let mockPlanMode = { active: false, pending: false };

const HISTORY = [
  {
    seq: 10,
    time: 1766000000000,
    operation: 'create',
    goal: { id: 'goal-1', revision: 1, objective: '完成移动端功能对齐与构建验证', phase: 'active', maxGoalRounds: 256 },
    roundsStarted: 0,
    createdAt: 1766000000000,
    updatedAt: 1766000000000,
  },
  {
    seq: 20,
    time: 1766000100000,
    operation: 'edit',
    goal: { id: 'goal-1', revision: 2, objective: '完成移动端功能对齐与构建验证（修订）', phase: 'active', maxGoalRounds: 12 },
    roundsStarted: 1,
    createdAt: 1766000000000,
    updatedAt: 1766000100000,
  },
  {
    seq: 30,
    time: 1766000200000,
    operation: 'clear',
    cleared: { id: 'goal-1', revision: 2 },
    clearedAt: 1766000200000,
  },
];

function goalView(entry) {
  const goal = entry && entry.goal ? entry.goal : {};
  return {
    id: goal.id,
    revision: goal.revision,
    objective: goal.objective,
    phase: goal.phase,
    maxGoalRounds: goal.maxGoalRounds,
    roundsStarted: entry.roundsStarted || 0,
    createdAt: entry.createdAt || entry.time,
    updatedAt: entry.updatedAt || entry.time,
  };
}

module.exports = {
  HISTORY,
  getMockPlanMode: () => mockPlanMode,
  async handle(ctx) {
    const { auth, pathname, query, res, sendJson, sendSealed, sessions, mockExtras, now } = ctx;
    if (auth.method === 'GET' && pathname === '/api/mobile/v1/session/goal/history') {
      const sessionId = (query.get('sessionId') || '').trim();
      if (!sessionId) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 sessionId' } });
        return true;
      }
      if (!sessions.get(sessionId)) {
        sendJson(res, 404, { ok: false, error: { code: 'session-not-found', message: '会话不存在' } });
        return true;
      }
      const beforeRaw = query.get('beforeSeq');
      const beforeSeq = beforeRaw === null || beforeRaw === '' ? null : Number(beforeRaw);
      if (beforeSeq !== null && (!Number.isSafeInteger(beforeSeq) || beforeSeq < 0)) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'beforeSeq 必须是非负整数' } });
        return true;
      }
      const limitRaw = query.get('limit');
      const limit = limitRaw === null || limitRaw === '' ? 20 : Number(limitRaw);
      if (!Number.isSafeInteger(limit) || limit <= 0) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'limit 必须是正整数' } });
        return true;
      }
      const sorted = [...HISTORY]
        .filter(item => beforeSeq === null || item.seq < beforeSeq)
        .sort((left, right) => right.seq - left.seq);
      const items = sorted.slice(0, Math.min(limit, 50));
      const hasMore = sorted.length > items.length;
      sendJson(res, 200, {
        ok: true,
        items,
        hasMore,
        nextBeforeSeq: hasMore ? items[items.length - 1].seq : null,
      });
      return true;
    }
    if (auth.method === 'POST' && pathname === '/api/mobile/v1/session/plan-mode') {
      const body = auth.body && typeof auth.body === 'object' ? auth.body : {};
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      if (!sessionId || typeof body.active !== 'boolean') {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 { sessionId, active }' } });
        return true;
      }
      if (!sessions.get(sessionId)) {
        sendJson(res, 404, { ok: false, error: { code: 'session-not-found', message: '会话不存在' } });
        return true;
      }
      mockPlanMode = { active: body.active, pending: false };
      if (mockExtras) mockExtras.planMode = mockPlanMode;
      sendJson(res, 200, { ok: true, active: mockPlanMode.active, pending: mockPlanMode.pending });
      return true;
    }
    if (auth.method !== 'POST' || pathname !== '/api/mobile/v1/session/goal') return false;
    const body = auth.body && typeof auth.body === 'object' ? auth.body : {};
    const action = typeof body.action === 'string' ? body.action : '';
    if (action !== 'create' && action !== 'complete') return false;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!sessionId || !sessions.get(sessionId)) {
      sendJson(res, sessionId ? 404 : 400, {
        ok: false,
        error: { code: sessionId ? 'session-not-found' : 'bad-request', message: sessionId ? '会话不存在' : '需要 sessionId' },
      });
      return true;
    }
    const current = mockExtras.getSessionGoal ? mockExtras.getSessionGoal() : null;
    if (action === 'create') {
      const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
      if (!objective) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'create 需要非空 objective' } });
        return true;
      }
      if (current && current.goal && current.goal.phase !== 'complete') {
        sendJson(res, 409, { ok: false, error: { code: 'GOAL_ALREADY_EXISTS', message: '当前会话已有进行中的目标' } });
        return true;
      }
      goalCounter += 1;
      const id = `goal-${goalCounter}`;
      const at = now();
      const goal = {
        id,
        revision: 1,
        objective,
        phase: 'active',
        ...(Number.isSafeInteger(body.maxGoalRounds) && body.maxGoalRounds > 0 ? { maxGoalRounds: body.maxGoalRounds } : { maxGoalRounds: 256 }),
      };
      mockExtras.setSessionGoal({ goal, roundsStarted: 0, createdAt: at, updatedAt: at });
      sendJson(res, 200, { ok: true, ref: { id, revision: 1 } });
      return true;
    }
    const ref = body.ref;
    if (!current || !current.goal) {
      sendJson(res, 404, { ok: false, error: { code: 'GOAL_NOT_FOUND', message: '当前会话没有目标' } });
      return true;
    }
    if (!ref || ref.id !== current.goal.id || ref.revision !== current.goal.revision) {
      sendJson(res, 409, { ok: false, error: { code: 'GOAL_STALE_REVISION', message: '目标已被别处更新，请刷新后再试' } });
      return true;
    }
    const at = now();
    current.goal.phase = 'complete';
    current.goal.revision += 1;
    current.updatedAt = at;
    mockExtras.setSessionGoal(current);
    sendSealed(res, auth, { ok: true, ...goalView(current) });
    return true;
  },
};
