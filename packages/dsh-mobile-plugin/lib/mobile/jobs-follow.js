'use strict';

/**
 * GET /api/mobile/v1/jobs/follow?sessionId=&jobId=&from= —— 单条后台任务的过程视图（SSE）。
 *
 * 直接调用宿主 `ctx.get('jobController').follow({sessionId?, jobId, from?}, signal)`（T0 已确认
 * `@Remote` 不替换方法，可直接调）。先取迭代器第一帧再写 SSE 响应头：首帧前的 `JOB_NOT_FOUND`
 * / `JOB_FOREIGN_SESSION` 映射成 404 `job-not-found`（不泄漏任务存在性），其他错误 502
 * `jobs_failed`；首帧正常后写 `200 text/event-stream`。
 *
 * 帧保持宿主字段并补 `sessionId`/`jobId`：
 *   - `{type:'opened', sessionId, jobId, job, from}`
 *   - `{type:'output', sessionId, jobId, chunks, next, lossy?}`
 *   - `{type:'status', sessionId, jobId, job}` 写入后结束响应
 * 流中途出错发一帧 `{type:'error', sessionId, jobId, error:{code,message}}` 后关闭。
 * `from` 原样续传给宿主；15s 心跳用 SSE 注释 `: keepalive`，不污染帧类型集。
 */

const { sendJson } = require('../shared/http-util');
const { UNAVAILABLE, jobControllerService } = require('./jobs-control.js');

const JOB_ID_MAX = 200;
const SESSION_ID_MAX = 200;
const HEARTBEAT_MS = 15000;

function intParam(url, name) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function errorText(error) {
  if (error === undefined || error === null) return '未知错误';
  if (typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

/** 宿主 JobError / RemoteError 的错误码 → 契约错误码（不泄漏任务存在性）。 */
function jobFollowErrorCode(error) {
  const raw = error && typeof error.code === 'string' ? error.code : '';
  const message = errorText(error);
  if (raw === 'JOB_NOT_FOUND' || raw === 'JOB_FOREIGN_SESSION' || raw === 'job/not-found'
    || /not[\s-]?found|foreign[\s_-]?session/i.test(message)) {
    return 'job-not-found';
  }
  return 'jobs_failed';
}

function prestreamError(res, error) {
  if (jobFollowErrorCode(error) === 'job-not-found') {
    return sendJson(res, 404, { ok: false, error: { code: 'job-not-found', message: '没有这个后台任务' } });
  }
  return sendJson(res, 502, { ok: false, error: { code: 'jobs_failed', message: errorText(error) } });
}

/** 宿主帧 → 手机 SSE 数据帧（补 sessionId/jobId）；返回 null 表示无法识别、跳过。 */
function jobFollowFrameOf(frame, sessionId, jobId) {
  if (!frame || typeof frame !== 'object') return null;
  const base = { sessionId: sessionId || null, jobId };
  if (frame.type === 'opened') {
    const from = Number.isSafeInteger(frame.from) && frame.from >= 0 ? frame.from : 0;
    return { type: 'opened', ...base, job: frame.job, from };
  }
  if (frame.type === 'output') {
    return {
      type: 'output',
      ...base,
      chunks: Array.isArray(frame.chunks) ? frame.chunks : [],
      next: Number.isSafeInteger(frame.next) && frame.next >= 0 ? frame.next : 0,
      ...(frame.lossy === true ? { lossy: true } : {}),
    };
  }
  if (frame.type === 'status') return { type: 'status', ...base, job: frame.job };
  if (typeof frame.type === 'string' && frame.type) return { ...frame, ...base };
  return null;
}

async function handleJobsFollow(ctx, req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '请求地址不合法' } });
  }
  const jobId = (url.searchParams.get('jobId') || '').trim();
  const sessionId = (url.searchParams.get('sessionId') || '').trim();
  if (!jobId || jobId.length > JOB_ID_MAX) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 jobId' } });
  }
  if (sessionId.length > SESSION_ID_MAX) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'sessionId 过长' } });
  }
  const from = intParam(url, 'from');
  if (from === null) {
    return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'from 必须是非负整数' } });
  }

  const service = jobControllerService(ctx);
  if (!service || typeof service.follow !== 'function') {
    return sendJson(res, 503, { ok: false, error: { ...UNAVAILABLE } });
  }

  const controller = new AbortController();
  let closed = false;
  let iterator = null;
  let heartbeat = null;
  const stopHeartbeat = () => {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  const cleanup = () => {
    stopHeartbeat();
    controller.abort();
    if (iterator && typeof iterator.return === 'function') {
      try {
        const returned = iterator.return();
        if (returned && typeof returned.catch === 'function') returned.catch(() => {});
      } catch { /* 迭代器已结束 */ }
    }
  };
  const onClose = () => {
    closed = true;
    cleanup();
  };
  // 听响应而不是请求：IncomingMessage 的 'close' 在请求读完时就触发，会当场掐掉活的 SSE。
  if (res && typeof res.on === 'function') res.on('close', onClose);

  let first;
  try {
    const iterable = service.follow({
      ...(sessionId ? { sessionId } : {}),
      jobId,
      ...(from === undefined ? {} : { from }),
    }, controller.signal);
    iterator = iterable[Symbol.asyncIterator]();
    first = await iterator.next();
  } catch (error) {
    cleanup();
    if (closed) return;
    return prestreamError(res, error);
  }
  if (closed) return;
  if (!first || first.done) {
    cleanup();
    try {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(': connected\n\n');
    } catch { /* 连接已关闭 */ }
    return;
  }

  try {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'x-dsh-heartbeat-ms': String(HEARTBEAT_MS),
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\n');
  } catch {
    cleanup();
    return;
  }
  heartbeat = setInterval(() => {
    if (closed || res.destroyed || res.writableEnded) return;
    try { res.write(': keepalive\n\n'); } catch { onClose(); }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const writeFrame = (payload) => {
    if (closed || res.destroyed || res.writableEnded) return false;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      return true;
    } catch {
      return false;
    }
  };

  const emit = (hostFrame) => {
    const frame = jobFollowFrameOf(hostFrame, sessionId, jobId);
    if (!frame) return true;
    if (!writeFrame(frame)) return false;
    return frame.type !== 'status';
  };

  try {
    if (!emit(first.value)) {
      // 首帧就是终态或写失败：收尾。
    } else {
      for (;;) {
        const next = await iterator.next();
        if (!next || next.done) break;
        if (!emit(next.value)) break;
      }
    }
  } catch (error) {
    if (!closed && !controller.signal.aborted) {
      const code = jobFollowErrorCode(error);
      writeFrame({
        type: 'error',
        sessionId: sessionId || null,
        jobId,
        error: code === 'job-not-found'
          ? { code, message: '没有这个后台任务' }
          : { code, message: errorText(error) },
      });
    }
  } finally {
    stopHeartbeat();
    if (res && typeof res.off === 'function') res.off('close', onClose);
    cleanup();
    if (!res.writableEnded) {
      try { res.end(); } catch { /* 连接已关闭 */ }
    }
  }
}

module.exports = {
  HEARTBEAT_MS,
  handleJobsFollow,
  jobFollowErrorCode,
  jobFollowFrameOf,
};
