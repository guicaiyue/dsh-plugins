/**
 * Mock 分片上传：/upload/begin、/upload/chunk、/upload/finish、/upload/abort。
 *
 * 与 lib/mobile/uploads.js 对齐：
 *  - v2（默认 json wire）：256KB 起步片长、顺序收片、重复片幂等、跳号 409；
 *  - v3（`caps.wire === 'bin'`）：4MB 起步 / 6MB 上限、裸密文分片按字节偏移收、
 *    乱序窗口（按字节数与片数双封顶）、重复偏移幂等、跨边界 400 bad-offset、
 *    缺字节 finish 400 incomplete、跨 wire 400 wire-mismatch；
 *  - 两种 wire 共用 finish 落盘回执（按 uploadId 回放）与 abort 清理。
 */
/* eslint-env node, es2021 */

const CHUNK_BYTES = 256 * 1024;
const CHUNK_MAX_BYTES = 2 * 1024 * 1024;
const BIN_CHUNK_BYTES = 4 * 1024 * 1024;
const BIN_CHUNK_MAX_BYTES = 6 * 1024 * 1024;
const BIN_PIPELINE = 4;
const BIN_PIPELINE_MAX = 8;

function stateOf(ctx) {
  const extras = ctx.mockExtras;
  if (!(extras.uploads instanceof Map)) {
    extras.uploads = new Map();
    extras.uploadReceipts = new Map();
    extras.uploadContents = new Map();
    extras.uploadSeq = 0;
    extras.uploadPaths = new Set();
  }
  if (!(extras.uploadReceipts instanceof Map)) {
    extras.uploadReceipts = new Map();
  }
  if (!(extras.uploadContents instanceof Map)) {
    extras.uploadContents = new Map();
  }
  if (typeof extras.uploadSeq !== 'number') {
    extras.uploadSeq = 0;
  }
  if (!(extras.uploadPaths instanceof Set)) {
    extras.uploadPaths = new Set();
  }
  return extras;
}

function fail(ctx, status, code, message, extra) {
  ctx.sendJson(ctx.res, status, {
    ok: false,
    error: { code, message, ...(extra || {}) },
  });
  return true;
}

function sendSealed(ctx, payload) {
  return ctx.sendSealed(ctx.res, ctx.auth, payload) || true;
}

function text(value, max) {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function pad2(value) {
  return value < 10 ? `0${value}` : String(value);
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function uniquePath(taken, dir, name) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = `${dir}/${name}`;
  for (let index = 1; taken.has(candidate) && index < 1000; index += 1) {
    candidate = `${dir}/${stem}-${index}${ext}`;
  }
  taken.add(candidate);
  return candidate;
}

function headerOf(req, name) {
  const headers = req && req.headers;
  if (!headers || typeof headers !== 'object') {
    return '';
  }
  const target = name.toLowerCase();
  for (const [key, raw] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) {
      continue;
    }
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' ? value : '';
  }
  return '';
}

/** 与 lib/mobile/uploads.js 的 resolveCaps 同一口径：只有明确 wire=bin 才进 v3。 */
function resolveCaps(body) {
  const caps = body.caps && typeof body.caps === 'object' ? body.caps : null;
  if (!caps || caps.wire !== 'bin') {
    return { wire: 'json' };
  }
  const size = body.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
    return {
      status: 400,
      code: 'bad-request',
      message: '二进制分片需要 { size }（总字节数）',
    };
  }
  const asked = Number(caps.pipeline);
  const pipeline =
    Number.isInteger(asked) && asked > 0
      ? Math.min(asked, BIN_PIPELINE_MAX)
      : BIN_PIPELINE;
  return {
    wire: 'bin',
    pipeline,
    windowBytes: pipeline * BIN_CHUNK_MAX_BYTES,
    windowPieces: Math.max(4, pipeline * 2),
    total: size,
  };
}

async function handleBegin(ctx) {
  const body = ctx.auth.body || {};
  const name = text(body.name, 120);
  if (!name) {
    return fail(ctx, 400, 'bad-request', '需要 { name }');
  }
  const caps = resolveCaps(body);
  if (caps.status) {
    return fail(ctx, caps.status, caps.code, caps.message);
  }
  if (body.destPath !== undefined && body.destPath !== null) {
    if (typeof body.destPath !== 'string' || !body.destPath.trim()) {
      return fail(ctx, 400, 'bad-request', 'destPath 必须是非空目录路径');
    }
    const dest = body.destPath.trim();
    if (dest !== '/mock/workspace' && !dest.startsWith('/mock/workspace/')) {
      return fail(ctx, 403, 'outside-allowed', '这个落点不在允许写入的目录里');
    }
  }
  if (body.sessionId !== undefined && body.sessionId !== null) {
    if (
      typeof body.sessionId !== 'string' ||
      !ctx.sessions.has(body.sessionId)
    ) {
      return fail(ctx, 404, 'session-not-found', '会话不存在');
    }
  }
  const extras = stateOf(ctx);
  extras.uploadSeq += 1;
  const uploadId = `up-mock-${extras.uploadSeq}`;
  const job = {
    name,
    destPath:
      typeof body.destPath === 'string'
        ? body.destPath.trim().replace(/\/+$/, '') || '/'
        : null,
    size:
      typeof body.size === 'number' && Number.isFinite(body.size)
        ? body.size
        : null,
    chunks: [],
    received: 0,
    receivedBytes: 0,
    wire: caps.wire,
    total: caps.wire === 'bin' ? caps.total : 0,
    pipeline: caps.wire === 'bin' ? caps.pipeline : 0,
    windowBytes: caps.wire === 'bin' ? caps.windowBytes : 0,
    windowPieces: caps.wire === 'bin' ? caps.windowPieces : 0,
    window: [],
    pendingWindowBytes: 0,
    binParts: [],
  };
  extras.uploads.set(uploadId, job);
  if (caps.wire === 'bin') {
    return sendSealed(ctx, {
      ok: true,
      uploadId,
      chunkSize: BIN_CHUNK_BYTES,
      maxChunkSize: BIN_CHUNK_MAX_BYTES,
      wire: 'bin',
      pipeline: job.pipeline,
      windowBytes: job.windowBytes,
    });
  }
  return sendSealed(ctx, {
    ok: true,
    uploadId,
    chunkSize: CHUNK_BYTES,
    maxChunkSize: CHUNK_MAX_BYTES,
    receivedBytes: 0,
  });
}

async function handleChunk(ctx) {
  const body = ctx.auth.body || {};
  const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
  const extras = stateOf(ctx);
  const job = extras.uploads.get(uploadId);
  if (!job) {
    return fail(ctx, 404, 'unknown-upload', '上传会话不存在或已结束');
  }
  if (job.wire === 'bin') {
    return fail(
      ctx,
      400,
      'wire-mismatch',
      '这个上传是按二进制分片协商的，不能混发 JSON 分片',
    );
  }
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0) {
    return fail(ctx, 400, 'bad-request', 'index 必须是非负整数');
  }
  if (typeof body.data !== 'string') {
    return fail(ctx, 400, 'bad-request', 'data 必须是 base64 字符串');
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body.data) || body.data.length % 4 !== 0) {
    return fail(ctx, 400, 'bad-request', 'data 不是合法 base64');
  }
  if (index < job.received) {
    return sendSealed(ctx, {
      ok: true,
      received: job.received,
      receivedBytes: job.receivedBytes,
    });
  }
  if (index > job.received) {
    return fail(
      ctx,
      409,
      'out-of-order',
      `期望分片 ${job.received}，收到 ${index}`,
    );
  }
  const chunk = Buffer.from(body.data, 'base64');
  if (chunk.length > 4 * 1024 * 1024) {
    return fail(ctx, 413, 'too-large', '分片过大');
  }
  job.chunks.push(chunk);
  job.received += 1;
  job.receivedBytes += chunk.length;
  return sendSealed(ctx, {
    ok: true,
    received: job.received,
    receivedBytes: job.receivedBytes,
  });
}

/** 只追加 `receivedBytes` 之后的那部分；返回写入字节数（0 表示整片已在盘上）。 */
function appendPiece(job, offset, piece) {
  const skip = job.receivedBytes - offset;
  if (skip >= piece.length) {
    return 0;
  }
  const tail = skip > 0 ? piece.subarray(skip) : piece;
  job.binParts.push(Buffer.from(tail));
  job.receivedBytes += tail.length;
  return tail.length;
}

/** 顺着窗口把接得上的后续片一并落盘。 */
function flushWindow(job) {
  while (job.window.length) {
    const next = job.window[0];
    if (next.offset > job.receivedBytes) {
      break;
    }
    job.window.shift();
    job.pendingWindowBytes -= next.data.length;
    appendPiece(job, next.offset, next.data);
  }
}

async function handleBinChunk(ctx) {
  const uploadId = headerOf(ctx.req, 'x-dsh-upload-id').trim();
  const extras = stateOf(ctx);
  const job = extras.uploads.get(uploadId);
  if (!job) {
    return fail(ctx, 404, 'unknown-upload', '上传会话不存在或已结束');
  }
  if (job.wire !== 'bin') {
    return fail(
      ctx,
      400,
      'wire-mismatch',
      '这个上传是按 JSON 分片协商的，不能混发二进制分片',
    );
  }
  const offsetText = headerOf(ctx.req, 'x-dsh-upload-offset').trim();
  const offset = Number(offsetText);
  if (!/^\d+$/.test(offsetText) || !Number.isSafeInteger(offset)) {
    return fail(ctx, 400, 'bad-offset', 'X-Dsh-Upload-Offset 必须是非负整数');
  }
  // 守卫已解出明文片放在 auth.rawBody；拿不到就是空片。
  const raw = ctx.auth && ctx.auth.rawBody;
  const piece = Buffer.isBuffer(raw) ? raw : Buffer.from(raw || []);
  if (piece.length > BIN_CHUNK_MAX_BYTES) {
    return fail(ctx, 413, 'too-large', '分片过大');
  }
  if (!piece.length) {
    return fail(ctx, 400, 'bad-offset', '分片不能是空的');
  }

  const end = offset + piece.length;
  if (offset < job.receivedBytes) {
    if (end <= job.receivedBytes) {
      return sendSealed(ctx, { ok: true, received: job.receivedBytes });
    }
    return fail(
      ctx,
      400,
      'bad-offset',
      `这一片跨过了已收边界（已收 ${job.receivedBytes} 字节）`,
    );
  }

  if (offset === job.receivedBytes) {
    appendPiece(job, offset, piece);
    flushWindow(job);
    return sendSealed(ctx, { ok: true, received: job.receivedBytes });
  }

  // offset > receivedBytes：进乱序窗口等前面补齐，按字节数与积压片数双封顶。
  const existing = job.window.find((entry) => entry.offset === offset);
  const added = existing ? piece.length - existing.data.length : piece.length;
  if (
    job.pendingWindowBytes + added > job.windowBytes ||
    (!existing && job.window.length >= job.windowPieces)
  ) {
    return fail(
      ctx,
      409,
      'window-exceeded',
      `乱序窗口已满（${job.windowPieces} 片 / ${job.windowBytes} 字节），请退避后重发这一片`,
    );
  }
  if (existing) {
    existing.data = piece;
  } else {
    const at = job.window.findIndex((entry) => entry.offset > offset);
    const entry = { offset, data: piece };
    if (at < 0) {
      job.window.push(entry);
    } else {
      job.window.splice(at, 0, entry);
    }
  }
  job.pendingWindowBytes += added;
  return sendSealed(ctx, { ok: true, received: job.receivedBytes });
}

async function handleFinish(ctx) {
  const body = ctx.auth.body || {};
  const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
  const extras = stateOf(ctx);
  const job = extras.uploads.get(uploadId);
  if (!job) {
    const replay = extras.uploadReceipts.get(uploadId);
    if (replay) {
      return sendSealed(ctx, { ok: true, uploadId, ...replay });
    }
    return fail(ctx, 404, 'unknown-upload', '上传会话不存在或已结束');
  }
  if (job.wire === 'bin' && job.receivedBytes !== job.total) {
    return fail(
      ctx,
      400,
      'incomplete',
      `上传还没收齐（已收 ${job.receivedBytes} / ${job.total} 字节）`,
      { received: job.receivedBytes },
    );
  }
  const dir = job.destPath || `/mock/inbox/${today()}`;
  const target = uniquePath(extras.uploadPaths, dir, job.name);
  const receipt = {
    path: target,
    name: target.slice(target.lastIndexOf('/') + 1),
    bytes: job.receivedBytes,
  };
  // 记录拼好的文件字节供集成测试逐字节对账（mock 不落真实盘）。
  const content = Buffer.concat(job.wire === 'bin' ? job.binParts : job.chunks);
  extras.uploadContents.set(uploadId, content);
  extras.uploadReceipts.set(uploadId, receipt);
  extras.uploads.delete(uploadId);
  return sendSealed(ctx, { ok: true, uploadId, ...receipt });
}

async function handleAbort(ctx) {
  const body = ctx.auth.body || {};
  const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
  const extras = stateOf(ctx);
  extras.uploads.delete(uploadId);
  return sendSealed(ctx, { ok: true });
}

module.exports = {
  async handle(ctx) {
    const { req, pathname } = ctx;
    if (req.method === 'POST' && pathname === '/api/mobile/v1/upload/begin') {
      return handleBegin(ctx);
    }
    if (req.method === 'POST' && pathname === '/api/mobile/v1/upload/chunk') {
      if (headerOf(req, 'x-dsh-wire').trim().toLowerCase() === 'bin') {
        return handleBinChunk(ctx);
      }
      return handleChunk(ctx);
    }
    if (req.method === 'POST' && pathname === '/api/mobile/v1/upload/finish') {
      return handleFinish(ctx);
    }
    if (req.method === 'POST' && pathname === '/api/mobile/v1/upload/abort') {
      return handleAbort(ctx);
    }
    return false;
  },
};
