/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 聊天下钻数据层路由：
 *  - GET /api/mobile/v1/session/answer-sources?sessionId=&turn=
 *  - GET /api/mobile/v1/session/changes?sessionId=&turn=
 *  - GET /api/mobile/v1/session/stop-summary?sessionId=&turn=
 *  - GET /api/mobile/v1/session/delivery?sessionId=&clientMessageId=
 *
 * 对齐宿主：
 *  - answer-sources：turn 可选，非法当 null（取最近一轮）；空结果回 200 + 空 sources。
 *  - changes：sessionId 与 turn 必填，turn 必须是非负整数；形状严格按 turnChangesSnapshot。
 *  - stop-summary：sessionId 必填、turn 可选；未知/无映射时回空交代（不报错）。
 *  - delivery：按会话消息里的 clientMessageId 回查，命中才 delivered:true（带 seq）。
 */

const PARAM_MAX = 200;

/** 非负整数查询参数（与宿主 intParam 同口径：非法按 null 处理）。 */
function intParam(query, name) {
  const raw = query.get(name);
  if (raw === null || raw === '') {
    return null;
  }
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** 会话最近一轮的轮号：按 user 消息数推导（与 turn-outline 的 deriveTurns 同口径）。 */
function latestTurnOf(session) {
  const messages =
    session && Array.isArray(session.messages) ? session.messages : [];
  let count = 0;
  for (const message of messages) {
    if (message && message.role === 'user') {
      count += 1;
    }
  }
  return count > 0 ? count - 1 : null;
}

function copySources(sources) {
  return sources.map(source => ({
    ...source,
    mediaIds: Array.isArray(source.mediaIds) ? [...source.mediaIds] : [],
  }));
}

const S1_TURN_0_SOURCES = [
  {
    obsId: 1,
    kind: 'web',
    place: 'https://example.com/docs',
    title: 'example.com',
    step: 1,
    mediaIds: [],
    source: 'web_fetch',
  },
  {
    obsId: 2,
    kind: 'file',
    place: '/mock/workspace/README.md',
    title: 'README.md',
    step: 2,
    mediaIds: [],
    source: 'read',
  },
  {
    obsId: 3,
    kind: 'search',
    place: 'mock 搜索词',
    title: 'mock 搜索词',
    step: 3,
    mediaIds: [],
    source: 'web_search',
  },
];

const S1_TURN_1_SOURCES = [
  {
    obsId: 1,
    kind: 'file',
    place: '/mock/workspace/notes.txt',
    title: 'notes.txt',
    step: 1,
    mediaIds: [],
    source: 'read',
  },
];

const HISTORY_SOURCES = [
  {
    obsId: 1,
    kind: 'file',
    place: '/mock/workspace/README.md',
    title: 'README.md',
    step: 1,
    mediaIds: [],
    source: 'read',
  },
];

const S1_TURN_0_CHANGES = {
  files: [
    {
      path: '/mock/workspace/README.md',
      oldText: '# 旧 README\n',
      newText: '# 新 README\n',
    },
  ],
  truncated: true,
};

const S1_TURN_1_CHANGES = {
  files: [
    {
      path: '/mock/workspace/notes.txt',
      newText: '- 新增文件浏览器\n',
    },
  ],
};

const HISTORY_CHANGES = {
  files: [
    {
      path: '/mock/workspace/notes.txt',
      oldText: '- 旧行\n',
      newText: '- 新行\n',
    },
  ],
};

const S1_LATEST_SUMMARY = {
  did: ['创建并保存了 README 示例文件', '运行了冒烟测试'],
  saw: ['读取 README.md', '查看 artifacts/screenshot.png'],
  unfinished: ['等待用户确认发布说明'],
  closing: '已整理本轮改动与下一步',
  outboundCount: 1,
};

const S1_TURN_0_SUMMARY = {
  did: ['生成了富文本示例'],
  saw: ['读取 README.md'],
  closing: '完成了第一轮示例',
};

const S1_TURN_1_SUMMARY = {
  did: ['梳理了过程步骤'],
  saw: ['读取步骤清单'],
  unfinished: ['等待继续'],
};

const HISTORY_LATEST_SUMMARY = {
  did: ['整理了 35 轮历史消息'],
  saw: ['读取 35 轮历史消息'],
  closing: '长会话交代',
};

const EMPTY_SUMMARY = { did: [], saw: [] };

function fail(ctx, status, code, message) {
  ctx.sendJson(ctx.res, status, {
    ok: false,
    error: { code, message },
  });
  return true;
}

function sendSealed(ctx, payload) {
  ctx.sendSealed(ctx.res, ctx.auth, payload);
  return true;
}

function trimParam(query, name) {
  const raw = query.get(name);
  return typeof raw === 'string' ? raw.trim() : '';
}

function handleAnswerSources(ctx) {
  const sessionId = trimParam(ctx.query, 'sessionId');
  if (!sessionId) {
    return fail(ctx, 400, 'bad-request', '缺少 sessionId');
  }
  const wantedTurn = intParam(ctx.query, 'turn');
  const session = ctx.sessions.get(sessionId);

  // no-sources 标记：不要求会话真实存在，回空来源（最近轮在会话存在时有值，否则 null）。
  if (sessionId.includes('no-sources')) {
    const turn =
      wantedTurn !== null
        ? wantedTurn
        : session
          ? latestTurnOf(session)
          : null;
    return sendSealed(ctx, { ok: true, turn, sources: [] });
  }

  if (!session) {
    return fail(ctx, 404, 'session-not-found', '会话不存在');
  }

  const turn = wantedTurn !== null ? wantedTurn : latestTurnOf(session);
  let sources = [];
  if (sessionId === 's-1') {
    if (turn === 0) {
      sources = copySources(S1_TURN_0_SOURCES);
    } else if (turn === 1) {
      sources = copySources(S1_TURN_1_SOURCES);
    }
  } else if (sessionId === 's-history') {
    // 长会话任一有效 turn 都给同一条 README 来源；turn 取请求值（或最近一轮）。
    sources = copySources(HISTORY_SOURCES);
  }
  return sendSealed(ctx, { ok: true, turn, sources });
}

function handleSessionChanges(ctx) {
  const sessionId = trimParam(ctx.query, 'sessionId');
  const turn = intParam(ctx.query, 'turn');
  if (!sessionId || turn === null) {
    return fail(ctx, 400, 'bad-request', '需要 sessionId 和有效 turn');
  }
  if (!ctx.sessions.has(sessionId)) {
    return fail(ctx, 404, 'session-not-found', '会话不存在');
  }
  if (sessionId === 's-1' && turn === 0) {
    return sendSealed(ctx, {
      ok: true,
      files: S1_TURN_0_CHANGES.files.map(file => ({ ...file })),
      truncated: true,
    });
  }
  if (sessionId === 's-1' && turn === 1) {
    return sendSealed(ctx, {
      ok: true,
      files: S1_TURN_1_CHANGES.files.map(file => ({ ...file })),
    });
  }
  if (sessionId === 's-history') {
    return sendSealed(ctx, {
      ok: true,
      files: HISTORY_CHANGES.files.map(file => ({ ...file })),
    });
  }
  return sendSealed(ctx, { ok: true, files: [] });
}

function handleStopSummary(ctx) {
  const sessionId = trimParam(ctx.query, 'sessionId');
  if (!sessionId) {
    return fail(ctx, 400, 'bad-request', '缺少 sessionId');
  }
  const wantedTurn = intParam(ctx.query, 'turn');
  const session = ctx.sessions.get(sessionId);
  if (!session) {
    return sendSealed(ctx, {
      ok: true,
      summary: { ...EMPTY_SUMMARY },
      source: 'history',
    });
  }
  let summary = { ...EMPTY_SUMMARY };
  if (sessionId === 's-1') {
    if (wantedTurn === null) {
      summary = S1_LATEST_SUMMARY;
    } else if (wantedTurn === 0) {
      summary = S1_TURN_0_SUMMARY;
    } else if (wantedTurn === 1) {
      summary = S1_TURN_1_SUMMARY;
    }
  } else if (sessionId === 's-history' && wantedTurn === null) {
    summary = HISTORY_LATEST_SUMMARY;
  }
  return sendSealed(ctx, { ok: true, summary, source: 'history' });
}

function handleSessionDelivery(ctx) {
  const sessionId = trimParam(ctx.query, 'sessionId');
  const clientMessageId = trimParam(ctx.query, 'clientMessageId');
  if (
    !sessionId ||
    !clientMessageId ||
    sessionId.length > PARAM_MAX ||
    clientMessageId.length > PARAM_MAX
  ) {
    return fail(ctx, 400, 'bad-request', '需要 { sessionId, clientMessageId }');
  }
  const session = ctx.sessions.get(sessionId);
  if (!session) {
    return fail(ctx, 404, 'session-not-found', '会话不存在');
  }
  const messages = Array.isArray(session.messages) ? session.messages : [];
  const hit = messages.find(
    message => message && message.clientMessageId === clientMessageId,
  );
  return sendSealed(ctx, {
    ok: true,
    delivered: Boolean(hit),
    ...(hit && typeof hit.seq === 'number' ? { seq: hit.seq } : {}),
  });
}

module.exports = {
  PARAM_MAX,
  intParam,
  latestTurnOf,
  async handle(ctx) {
    const { req, pathname } = ctx;
    if (req.method !== 'GET') {
      return false;
    }
    if (pathname === '/api/mobile/v1/session/answer-sources') {
      return handleAnswerSources(ctx);
    }
    if (pathname === '/api/mobile/v1/session/changes') {
      return handleSessionChanges(ctx);
    }
    if (pathname === '/api/mobile/v1/session/stop-summary') {
      return handleStopSummary(ctx);
    }
    if (pathname === '/api/mobile/v1/session/delivery') {
      return handleSessionDelivery(ctx);
    }
    return false;
  },
};
