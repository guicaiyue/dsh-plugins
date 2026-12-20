/* eslint-env node, es2020 */
/**
 * Mock 路由：GET /api/mobile/v1/announcements。
 * 一条有效公告 + 一条已过期公告（宿主过滤后只回有效条）。
 */

module.exports = {
  async handle(ctx) {
    const { auth, pathname, res, sendJson, now } = ctx;
    if (auth.method !== 'GET' || pathname !== '/api/mobile/v1/announcements') return false;
    const at = now();
    const items = [
      {
        id: 'ann-1',
        title: 'Mock 公告',
        body: '这是宿主侧公告 fixture，用于验证公告列表。',
        url: 'https://example.com/announcements/1',
        publishedAt: at - 3600_000,
        expiresAt: at + 24 * 3600_000,
        level: 'info',
      },
      {
        id: 'ann-expired',
        title: '已过期公告',
        body: '这条不应出现。',
        publishedAt: at - 48 * 3600_000,
        expiresAt: at - 1,
        level: 'warning',
      },
    ].filter(item => !(item.expiresAt && item.expiresAt <= at));
    sendJson(res, 200, { ok: true, items });
    return true;
  },
};
