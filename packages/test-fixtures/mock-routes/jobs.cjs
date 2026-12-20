/* eslint-env node, es2020 */
/**
 * Mock 路由：后台任务查看与取消。
 *  - POST /api/mobile/v1/jobs/cancel：把运行中的任务标记为 killed 并广播 session/jobs；
 *  - POST /api/mobile/v1/jobs/start：宿主移动 API 不支持启动任务，恒返回 501。
 */

const CANCELLABLE_STATUSES = new Set(['running', 'stopping', 'pending']);

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

module.exports = {
  async handle(ctx) {
    const { auth, pathname, res, sendJson, sendSealed } = ctx;
    if (auth.method !== 'POST') {
      return false;
    }
    if (pathname === '/api/mobile/v1/jobs/start') {
      sendJson(res, 501, {
        ok: false,
        error: {
          code: 'jobs-start-unsupported',
          message: '宿主的移动 API 不能启动后台任务，只能查看与取消',
        },
      });
      return true;
    }
    if (pathname !== '/api/mobile/v1/jobs/cancel') {
      return false;
    }
    const body = plainObject(auth.body);
    const jobId = trimmed(body.jobId);
    if (!jobId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'invalid_selector', message: '需要 jobId' },
      });
      return true;
    }
    const sessionId = trimmed(body.sessionId) || 's-1';
    if (!ctx.sessions.get(sessionId)) {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'job-not-found', message: '没有找到这个后台任务' },
      });
      return true;
    }
    const jobsBySession = ctx.mockExtras.jobsBySession;
    const jobs = jobsBySession && jobsBySession.get(sessionId);
    const job = Array.isArray(jobs)
      ? jobs.find(item => item && item.id === jobId)
      : null;
    if (!job || !CANCELLABLE_STATUSES.has(job.status)) {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'job-not-found', message: '没有找到这个后台任务' },
      });
      return true;
    }
    job.status = 'killed';
    job.finishedAt = ctx.now();
    ctx.broadcast(sessionId, {
      type: 'session/jobs',
      sessionId,
      jobs,
    });
    sendSealed(res, auth, {
      ok: true,
      id: jobId,
      outcome: 'killed',
    });
    return true;
  },
};
