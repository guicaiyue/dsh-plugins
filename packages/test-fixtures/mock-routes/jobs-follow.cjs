/* eslint-env node, es2020 */
/**
 * Mock 路由：GET /api/mobile/v1/jobs/follow?sessionId=&jobId=&from=（SSE）。
 * 回 opened / output / status 三帧后关闭；任务不存在回 404 job-not-found。
 */

const terminal = new Set(['completed', 'killed', 'failed']);

module.exports = {
  async handle(ctx) {
    const { auth, pathname, query, res, sendJson, sessions, mockExtras } = ctx;
    if (auth.method !== 'GET' || pathname !== '/api/mobile/v1/jobs/follow') return false;
    const jobId = (query.get('jobId') || '').trim();
    const sessionId = (query.get('sessionId') || '').trim();
    const fromRaw = query.get('from');
    const from = fromRaw === null || fromRaw === '' ? 0 : Number(fromRaw);
    if (!jobId) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 jobId' } });
      return true;
    }
    if (!Number.isSafeInteger(from) || from < 0) {
      sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'from 必须是非负整数' } });
      return true;
    }
    if (sessionId && !sessions.get(sessionId)) {
      sendJson(res, 404, { ok: false, error: { code: 'job-not-found', message: '没有这个后台任务' } });
      return true;
    }
    const jobsBySession = mockExtras.jobsBySession || new Map();
    const keys = sessionId ? [sessionId] : [...jobsBySession.keys()];
    let job = null;
    for (const key of keys) {
      const jobs = jobsBySession.get(key);
      const hit = Array.isArray(jobs) ? jobs.find(item => item && item.id === jobId) : null;
      if (hit) { job = hit; break; }
    }
    if (!job) {
      sendJson(res, 404, { ok: false, error: { code: 'job-not-found', message: '没有这个后台任务' } });
      return true;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const jobView = {
      id: job.id,
      kind: job.kind,
      label: job.label,
      status: job.status,
      startedAt: job.startedAt,
      ...(job.detail ? { detail: job.detail } : {}),
      ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    };
    const base = { sessionId: sessionId || null, jobId };
    res.write(`data: ${JSON.stringify({ type: 'opened', ...base, job: jobView, from })}\n\n`);
    const text = `mock output for ${job.id}\n`;
    const slice = from < text.length ? text.slice(from) : '';
    if (slice) {
      res.write(`data: ${JSON.stringify({
        type: 'output',
        ...base,
        chunks: [{ at: job.startedAt || 0, text: slice, channel: 'stdout' }],
        next: from + slice.length,
      })}\n\n`);
    }
    const finalStatus = terminal.has(job.status) ? job.status : job.status;
    res.write(`data: ${JSON.stringify({ type: 'status', ...base, job: { ...jobView, status: finalStatus } })}\n\n`);
    res.end();
    return true;
  },
};
