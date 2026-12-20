/* eslint-env node, es2020 */
/**
 * Mock 路由：POST /api/mobile/v1/feedback 与 GET /api/mobile/v1/feedback/thread。
 */

let threadCounter = 0;
const threads = new Map();

module.exports = {
  threads,
  async handle(ctx) {
    const { auth, pathname, query, res, sendJson, now } = ctx;
    if (auth.method === 'POST' && pathname === '/api/mobile/v1/feedback') {
      const body = auth.body && typeof auth.body === 'object' ? auth.body : {};
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (!content) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要非空 content' } });
        return true;
      }
      if (content.length > 4000) {
        sendJson(res, 400, { ok: false, error: { code: 'feedback-too-long', message: '反馈正文不能超过 4000 字' } });
        return true;
      }
      const existingKey = typeof body.threadKey === 'string' ? body.threadKey.trim() : '';
      const key = existingKey || `fb-mock-${(threadCounter += 1)}`;
      const createdAt = new Date(now()).toISOString();
      const thread = threads.get(key) || {
        id: threadCounter,
        thread_key: key,
        status: 'open',
        messages: [],
        created_at: createdAt,
        last_user_at: null,
        last_staff_at: null,
      };
      thread.messages.push({
        id: thread.messages.length + 1,
        author: 'user',
        content,
        created_at: createdAt,
        attachments: [],
      });
      thread.last_user_at = createdAt;
      threads.set(key, thread);
      sendJson(res, 200, { ok: true, threadKey: key, message: `已提交到分发平台，反馈编号 ${key}。` });
      return true;
    }
    if (auth.method === 'GET' && pathname === '/api/mobile/v1/feedback/thread') {
      const key = (query.get('threadKey') || '').trim();
      if (!key) {
        sendJson(res, 400, { ok: false, error: { code: 'bad-request', message: '需要 threadKey' } });
        return true;
      }
      const thread = threads.get(key);
      if (!thread) {
        sendJson(res, 404, { ok: false, error: { code: 'feedback-thread-not-found', message: '没有这条反馈线程' } });
        return true;
      }
      sendJson(res, 200, { ok: true, thread: JSON.parse(JSON.stringify(thread)) });
      return true;
    }
    return false;
  },
};
