/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 聊天增强数据层路由：
 *  - GET  /api/mobile/v1/session/turn-outline?sessionId=&limit=&cursor=&q=
 *  - POST /api/mobile/v1/session/write-body { sessionId, path, content, format?, overwrite? }
 *
 * 对齐宿主：
 *  - turn-outline 的响应形状、搜索/分页/游标规则与 lib/mobile/turn-outline.js 一致；
 *    mock 的轮次表从 ctx.sessions 的会话消息推导（每条 user 消息生成一轮，紧随的
 *    assistant 文本并成 response）。
 *  - write-body 的落点判据、回包字段与 lib/mobile/session-write-body.js /
 *    lib/mobile/file-ops.js 的 writeContentAt 一致；虚拟文件系统与 files.cjs 共用。
 */

const path = require('node:path');

const files = require('./files.cjs');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

const MEDIA_TYPE_BY_FORMAT = Object.freeze({
  markdown: 'text/markdown; charset=utf-8',
  text: 'text/plain; charset=utf-8',
});
const DEFAULT_FORMAT = 'text';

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

/** 从会话消息推导轮次表：user 消息开一轮，紧随的 assistant 文本拼成 response。 */
function deriveTurns(session) {
  const messages = Array.isArray(session && session.messages)
    ? session.messages
    : [];
  const turns = [];
  let current = null;
  const responses = [];
  const finish = () => {
    if (!current) {
      return;
    }
    current.response = responses.join('\n');
    turns.push(current);
    current = null;
    responses.length = 0;
  };
  let nextTurn = 0;
  for (const message of messages) {
    if (!message || typeof message !== 'object') {
      continue;
    }
    if (message.role === 'user') {
      finish();
      const seq =
        Number.isSafeInteger(message.seq) && message.seq >= 0
          ? message.seq
          : 1;
      current = {
        turn: nextTurn,
        seq,
        prompt: typeof message.text === 'string' ? message.text : '',
        response: '',
      };
      nextTurn += 1;
    } else if (message.role === 'assistant' && current) {
      const text = typeof message.text === 'string' ? message.text : '';
      if (text) {
        responses.push(text);
      }
    }
  }
  finish();
  return turns;
}

function asOfSeqOf(session) {
  const messages = Array.isArray(session && session.messages)
    ? session.messages
    : [];
  let max = null;
  for (const message of messages) {
    if (
      message &&
      typeof message === 'object' &&
      Number.isSafeInteger(message.seq) &&
      message.seq >= 0 &&
      (max === null || message.seq > max)
    ) {
      max = message.seq;
    }
  }
  return max;
}

/** 与宿主 filterTurns 同口径：纯数字按轮号精确匹配，否则大小写不敏感 includes。 */
function filterTurns(turns, query) {
  if (typeof query !== 'string' || query.trim() === '') {
    return turns;
  }
  const needle = query.trim().toLocaleLowerCase();
  if (/^\d+$/.test(needle)) {
    const turn = Number(needle);
    return turns.filter(item => item.turn === turn);
  }
  return turns.filter(
    item =>
      item.turn.toString().includes(needle) ||
      item.prompt.toLocaleLowerCase().includes(needle) ||
      item.response.toLocaleLowerCase().includes(needle),
  );
}

/** 与宿主 pageOf 同口径：cursor 是轮号，页内升序；空页回传入的 cursor。 */
function pageOf(turns, cursor, limit) {
  let from = 0;
  if (cursor !== null) {
    const found = turns.findIndex(item => item.turn > cursor);
    from = found < 0 ? turns.length : found;
  }
  const slice = turns.slice(from, from + limit);
  return {
    turns: slice,
    hasMore: from + slice.length < turns.length,
    nextCursor: slice.length > 0 ? slice[slice.length - 1].turn : cursor,
  };
}

function handleTurnOutline(ctx) {
  const sessionIdRaw = ctx.query.get('sessionId');
  const sessionId =
    typeof sessionIdRaw === 'string' ? sessionIdRaw.trim() : '';
  if (!sessionId) {
    ctx.sendJson(ctx.res, 400, {
      ok: false,
      error: { code: 'bad-request', message: '缺少 sessionId' },
    });
    return true;
  }
  const session = ctx.sessions.get(sessionId);
  if (!session) {
    ctx.sendJson(ctx.res, 404, {
      ok: false,
      error: { code: 'session-not-found', message: '会话不存在' },
    });
    return true;
  }
  if (sessionId.includes('no-outline') || session.noOutline === true) {
    return files.sendSealed(ctx, {
      ok: true,
      available: false,
      total: 0,
      turns: [],
      hasMore: false,
      nextCursor: null,
    });
  }

  const requestedLimit = intParam(ctx.query, 'limit');
  const limit = Math.max(
    1,
    Math.min(
      MAX_LIMIT,
      requestedLimit === null ? DEFAULT_LIMIT : requestedLimit,
    ),
  );
  const cursor = intParam(ctx.query, 'cursor');
  const query = ctx.query.get('q') || '';

  const filtered = filterTurns(deriveTurns(session), query);
  const page = pageOf(filtered, cursor, limit);
  const asOfSeq = asOfSeqOf(session);
  return files.sendSealed(ctx, {
    ok: true,
    available: true,
    total: filtered.length,
    turns: page.turns,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
    ...(asOfSeq !== null ? { asOfSeq } : {}),
  });
}

function handleWriteBody(ctx) {
  const body =
    ctx.auth && ctx.auth.body && typeof ctx.auth.body === 'object'
      ? ctx.auth.body
      : {};
  const sessionId =
    typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!sessionId) {
    files.fail(
      ctx,
      400,
      'bad-request',
      '需要 { sessionId, path, content }',
    );
    return true;
  }

  const declared = typeof body.path === 'string' ? body.path.trim() : '';
  if (!declared) {
    files.fail(
      ctx,
      400,
      'bad-request',
      '需要落成的路径（绝对路径，或相对会话工作区）',
    );
    return true;
  }

  const content = typeof body.content === 'string' ? body.content : null;
  if (content === null) {
    files.fail(ctx, 400, 'invalid-content', 'content 必须是字符串');
    return true;
  }

  const format =
    body.format === undefined || body.format === null
      ? DEFAULT_FORMAT
      : body.format;
  if (
    typeof format !== 'string' ||
    !Object.prototype.hasOwnProperty.call(MEDIA_TYPE_BY_FORMAT, format)
  ) {
    files.fail(ctx, 400, 'invalid-format', 'format 只能是 markdown 或 text');
    return true;
  }

  // 相对路径按这条会话的 cwd 解析；没有 cwd 不能拿 mock 进程的 cwd 顶替。
  let absolute = declared;
  if (!path.posix.isAbsolute(absolute)) {
    const session = ctx.sessions.get(sessionId);
    const cwd =
      session && typeof session.cwd === 'string' ? session.cwd.trim() : '';
    if (!cwd || !path.posix.isAbsolute(cwd)) {
      files.fail(
        ctx,
        409,
        'no-cwd',
        '这条会话没有工作区目录，落点要给绝对路径',
      );
      return true;
    }
    absolute = path.posix.resolve(cwd, declared);
  }

  const prepared = files.prepareWritePath(ctx, { path: absolute });
  if (!prepared) {
    return true;
  }
  const { target, state } = prepared;

  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > files.FILE_MAX_CONTENT_BYTES) {
    files.fail(
      ctx,
      413,
      'too-large',
      '文件太大，手机这边不支持一次性写这么大的文件',
    );
    return true;
  }

  const existing = state.nodes.get(target);
  if (existing) {
    if (existing.kind === 'folder') {
      files.fail(ctx, 400, 'not-a-file', '这条路径已经是一个目录');
      return true;
    }
    if (!body.overwrite) {
      files.fail(ctx, 409, 'file-exists', '同名文件已经存在');
      return true;
    }
  }

  state.nodes.set(target, {
    kind: 'file',
    bytes: Buffer.from(content, 'utf8'),
    modified: ctx.now(),
  });
  return files.sendSealed(ctx, {
    ok: true,
    path: target,
    created: !existing,
    overwritten: !!existing,
    bytes,
    format,
    mediaType: MEDIA_TYPE_BY_FORMAT[format],
  });
}

module.exports = {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MEDIA_TYPE_BY_FORMAT,
  DEFAULT_FORMAT,
  deriveTurns,
  filterTurns,
  pageOf,
  async handle(ctx) {
    const { req, pathname } = ctx;
    if (
      req.method === 'GET' &&
      pathname === '/api/mobile/v1/session/turn-outline'
    ) {
      return handleTurnOutline(ctx);
    }
    if (
      req.method === 'POST' &&
      pathname === '/api/mobile/v1/session/write-body'
    ) {
      return handleWriteBody(ctx);
    }
    return false;
  },
};
