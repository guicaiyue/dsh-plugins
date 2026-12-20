'use strict';

/**
 * 移动端反馈路由：
 *   POST /api/mobile/v1/feedback            —— 提交反馈（复用 feedback.js 的 submitFeedback）
 *   GET  /api/mobile/v1/feedback/thread     —— 按 threadKey 读取线程（复用 feedback-read.cjs）
 *
 * 与分发平台同一个 4000 字上限与自检拦截；面板状态提示（只有标题+详情、没有真人补充）不进
 * 真人反馈队列。提交做进程内限流（最短间隔 + 每分钟条数），错误映射成稳定错误码；响应只回
 * threadKey/message 与线程视图，不回显任何密钥或平台内部元数据。
 */

const { sendJson, readJsonBody } = require('../shared/http-util');
const { submitFeedback, isPanelStatusOnly, panelFeedbackContext, CONTENT_MAX } = require('./feedback.js');
const { readFeedback } = require('./feedback-read.cjs');

const MIN_INTERVAL_MS = 1500;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 5;
const THREAD_KEY_MAX = 200;
const CONTEXT_BODY_MAX = 32 * 1024;

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return error === undefined || error === null ? '反馈服务调用失败' : String(error);
}

function isTimeoutError(error) {
  const status = error && typeof error.status === 'number' ? error.status : 0;
  return status === 504 || /超时/.test(errorMessage(error));
}

/**
 * 创建一对处理器（依赖可注入，便于单测）。
 * @param {object} [options]
 * @param {Function} [options.submit] 同 submitFeedback
 * @param {Function} [options.read] 同 readFeedback
 * @param {() => number} [options.now]
 */
function createFeedbackHandlers(options = {}) {
  const submit = typeof options.submit === 'function' ? options.submit : submitFeedback;
  const read = typeof options.read === 'function' ? options.read : readFeedback;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const hitsByKey = new Map();

  function rateLimit(key) {
    const at = now();
    const hits = (hitsByKey.get(key) || []).filter((stamp) => at - stamp < WINDOW_MS);
    if (hits.length >= MAX_PER_WINDOW) {
      return Math.max(1, WINDOW_MS - (at - hits[0]));
    }
    if (hits.length > 0 && at - hits[hits.length - 1] < MIN_INTERVAL_MS) {
      return Math.max(1, MIN_INTERVAL_MS - (at - hits[hits.length - 1]));
    }
    hits.push(at);
    hitsByKey.set(key, hits);
    return 0;
  }

  async function handleSubmit(ctx, req, res, deps) {
    let body;
    try {
      body = (await readJsonBody(req, CONTEXT_BODY_MAX)) || {};
    } catch {
      return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '请求体不是合法 JSON' } });
    }
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要非空 content' } });
    }
    if (content.length > CONTENT_MAX) {
      return sendJson(res, 400, { ok: false, error: { code: 'feedback-too-long', message: `反馈正文不能超过 ${CONTENT_MAX} 字` } });
    }
    let threadKey = '';
    if (body.threadKey !== undefined) {
      if (typeof body.threadKey !== 'string' || body.threadKey.trim().length > THREAD_KEY_MAX) {
        return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: 'threadKey 不合法' } });
      }
      threadKey = body.threadKey.trim();
    }
    const rawContext = body.context && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : null;
    if (rawContext && isPanelStatusOnly({ summary: content, context: rawContext })) {
      return sendJson(res, 400, { ok: false, error: { code: 'feedback-status-only', message: '只有状态读数没有真人描述的内容不提交到反馈队列' } });
    }
    const key = (rawContext && rawContext.device_source)
      || (req && req.__dshRecord && req.__dshRecord.deviceId)
      || 'tailscale';
    const retryAfterMs = rateLimit(key);
    if (retryAfterMs > 0) {
      return sendJson(res, 429, {
        ok: false,
        error: { code: 'feedback-rate-limited', message: '反馈提交太频繁，稍后再试', retryAfterMs },
      });
    }
    const resolvedDeps = typeof deps === 'function' ? deps(ctx) : (deps || { instanceId: () => '' });
    const context = rawContext ? panelFeedbackContext(rawContext) : undefined;
    let result;
    try {
      result = await submit(resolvedDeps, content, threadKey || undefined, undefined, {
        submitKind: 'user',
        ...(context && Object.keys(context).length > 0 ? { context } : {}),
      });
    } catch (error) {
      const status = error && typeof error.status === 'number' ? error.status : 0;
      if (status === 400) {
        const message = errorMessage(error);
        const code = /超长/.test(message) ? 'feedback-too-long' : (/自检|探针/.test(message) ? 'feedback-self-test' : 'bad-request');
        return sendJson(res, 400, { ok: false, error: { code, message } });
      }
      if (status === 429) {
        return sendJson(res, 429, { ok: false, error: { code: 'feedback-rate-limited', message: '反馈提交太频繁，稍后再试' } });
      }
      if (isTimeoutError(error)) {
        return sendJson(res, 504, { ok: false, error: { code: 'feedback-timeout', message: '反馈提交超时，网络可能不通' } });
      }
      return sendJson(res, 502, { ok: false, error: { code: 'feedback-failed', message: errorMessage(error) } });
    }
    const threadKeyOut = result && typeof result.threadKey === 'string' ? result.threadKey : '';
    if (!threadKeyOut) {
      return sendJson(res, 502, { ok: false, error: { code: 'feedback-failed', message: '反馈接口没有返回线程编号' } });
    }
    sendJson(res, 200, {
      ok: true,
      threadKey: threadKeyOut,
      ...(result && typeof result.message === 'string' ? { message: result.message } : {}),
    });
  }

  async function handleThread(_ctx, req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '请求地址不合法' } });
    }
    const threadKey = (url.searchParams.get('threadKey') || '').trim();
    if (!threadKey || threadKey.length > THREAD_KEY_MAX) {
      return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 threadKey' } });
    }
    let thread;
    try {
      thread = await read(threadKey);
    } catch (error) {
      const status = error && typeof error.status === 'number' ? error.status : 0;
      if (status === 404) {
        return sendJson(res, 404, { ok: false, error: { code: 'feedback-thread-not-found', message: '没有这条反馈线程' } });
      }
      if (status === 429) {
        return sendJson(res, 429, { ok: false, error: { code: 'feedback-rate-limited', message: '反馈读取太频繁，稍后再试' } });
      }
      if (isTimeoutError(error)) {
        return sendJson(res, 504, { ok: false, error: { code: 'feedback-timeout', message: '反馈读取超时，网络可能不通' } });
      }
      if (status === 400) {
        return sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: errorMessage(error) } });
      }
      return sendJson(res, 502, { ok: false, error: { code: 'feedback-failed', message: errorMessage(error) } });
    }
    sendJson(res, 200, { ok: true, thread });
  }

  return { handleFeedbackSubmit: handleSubmit, handleFeedbackThread: handleThread };
}

/** 默认处理器（真实平台请求 + 系统时钟）；mobile-api 路由直接使用。 */
const defaultHandlers = createFeedbackHandlers();

module.exports = {
  CONTENT_MAX,
  MAX_PER_WINDOW,
  MIN_INTERVAL_MS,
  createFeedbackHandlers,
  handleFeedbackSubmit: defaultHandlers.handleFeedbackSubmit,
  handleFeedbackThread: defaultHandlers.handleFeedbackThread,
};
