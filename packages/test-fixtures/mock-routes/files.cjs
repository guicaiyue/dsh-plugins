/* eslint-env node, es2021 */
'use strict';

/**
 * Mock 文件浏览器路由：目录列表、读字节、stat、新建、删除、改名。
 *
 * 对齐真实宿主：
 *  - GET  /api/mobile/v1/directory/listing?path=&sessionId=
 *  - POST /api/mobile/v1/file/read   { path, sessionId?, offset?, length? }
 *  - POST /api/mobile/v1/file/stat   { path, sessionId? }
 *  - POST /api/mobile/v1/file/create { path, content?, sessionId?, overwrite? }
 *  - POST /api/mobile/v1/file/delete { path, sessionId? }
 *  - POST /api/mobile/v1/file/rename { path, name, sessionId?, overwrite? }
 *
 * 虚拟文件系统自包含在 ctx.mockExtras.filesState 里（按路径维护 folder/file + 内容 Buffer +
 * modified 时间）。允许区对齐 mock-host 的工作区：`/mock/workspace` 与 `/mock/docs`；
 * 目录列表额外放行允许区的祖先（`/` 与 `/mock`），与真实宿主的面包屑翻页同口径。
 */

const path = require('node:path');

const FILE_MAX_CONTENT_BYTES = 256 * 1024;
const FILE_PATH_MAX = 4096;
const FILE_NAME_MAX = 255;
const SESSION_FILE_MAX_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const HOME = '/mock';
const DEFAULT_LISTING_PATH = '/mock/workspace';
const ALLOWED_ROOTS = ['/mock/workspace', '/mock/docs'];

const MEDIA_TYPES = Object.freeze({
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  json: 'application/json',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
});

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'log', 'json', 'csv', 'tsv', 'html', 'htm', 'css',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt',
  'swift', 'c', 'h', 'cpp', 'sh', 'bash', 'zsh', 'yml', 'yaml', 'toml', 'ini',
  'conf', 'sql', 'xml', 'svg', 'patch', 'diff',
]);

const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAAA0klEQVR42u3RQQ0AIAwEwSpBCUqQyBtrvIsKElLmsgpuoo2pwoULAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACLMCABViABViABViAAQuwAAuwKgPvzwYYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDFmABFmDAXgAswAIswAIswAIMWIAFWIB1FzhXV+EAAxZgARZgARZgAQYswAIswAIswAIMWIAFWK91AD5coOEe47SeAAAAAElFTkSuQmCC';

const MOCK_BIN_BYTES = [0, 1, 2, 3, 4, 255, 254, 0, 16, 32, 64, 128, 0];

/** 扩展名（小写、不含点）；与 host 的 mediaTypeOf 口径一致。 */
function extensionOf(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot <= 0 || dot === filePath.length - 1) {
    return '';
  }
  return filePath.slice(dot + 1).toLowerCase();
}

function mediaTypeOf(filePath) {
  const ext = extensionOf(filePath);
  if (MEDIA_TYPES[ext]) {
    return MEDIA_TYPES[ext];
  }
  if (TEXT_EXTENSIONS.has(ext)) {
    return 'text/plain; charset=utf-8';
  }
  return 'application/octet-stream';
}

function dispositionOf(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** 与 directory-listing.js 的 compareNames 同口径：大小写不敏感升序 + 码位兜底。 */
function compareNames(a, b) {
  const folded = a.localeCompare(b, undefined, { sensitivity: 'base' });
  if (folded !== 0) {
    return folded;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizedPath(input) {
  return path.posix.resolve(input);
}

function inZone(target) {
  return ALLOWED_ROOTS.some(
    root => target === root || target.startsWith(`${root}/`),
  );
}

/** 允许区本身或它的祖先（面包屑能从工作区往上翻，与真实宿主列表判定一致）。 */
function listable(target) {
  if (inZone(target)) {
    return true;
  }
  return ALLOWED_ROOTS.some(root => {
    if (root === target) {
      return true;
    }
    const prefix = target === '/' ? '/' : `${target}/`;
    return root.startsWith(prefix);
  });
}

function isFullyQualified(input) {
  return path.posix.isAbsolute(input);
}

function parentOf(target) {
  return path.posix.dirname(target);
}

function nameOf(target) {
  return path.posix.basename(target);
}

function childPath(parent, name) {
  return parent === '/' ? `/${name}` : `${parent}/${name}`;
}

function validSegment(name) {
  if (typeof name !== 'string') {
    return '';
  }
  const text = name.trim();
  if (!text || text === '.' || text === '..' || /[/\\]/.test(text)) {
    return '';
  }
  return text.length > FILE_NAME_MAX ? '' : text;
}

function seedState() {
  const base = Date.now() - 3600 * 1000;
  const nodes = new Map();
  const folder = (dir, modified) => {
    nodes.set(dir, { kind: 'folder', modified });
  };
  const file = (filePath, content, modified) => {
    nodes.set(filePath, {
      kind: 'file',
      bytes: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'),
      modified,
    });
  };
  folder('/', base - 3000);
  folder('/mock', base - 2000);
  folder('/mock/workspace', base - 1000);
  folder('/mock/workspace/artifacts', base - 900);
  folder('/mock/workspace/src', base - 800);
  folder('/mock/workspace/tests', base - 700);
  folder('/mock/docs', base - 600);
  file(
    '/mock/workspace/README.md',
    '# Mock 工作区\n\n这是右栏文件浏览器用来联调的 README 示例文件。\n\n- 文本预览\n- 分块读取\n',
    base - 500,
  );
  file(
    '/mock/workspace/notes.txt',
    '会议记录\n- 第一项\n- 第二项\n',
    base - 480,
  );
  file('/mock/workspace/empty.txt', '', base - 460);
  file('/mock/workspace/.env', 'MOCK_KEY=1\n', base - 440);
  file('/mock/workspace/.gitignore', 'node_modules/\n', base - 420);
  file(
    '/mock/workspace/artifacts/screenshot.png',
    Buffer.from(MOCK_PNG_BASE64, 'base64'),
    base - 400,
  );
  file(
    '/mock/workspace/artifacts/release.bin',
    Buffer.from(MOCK_BIN_BYTES),
    base - 380,
  );
  file('/mock/workspace/artifacts/empty.txt', '', base - 360);
  file(
    '/mock/workspace/artifacts/release-notes.md',
    '# 发布说明草稿\n\n- 新增文件浏览器\n- 修复分块读取\n',
    base - 340,
  );
  file(
    '/mock/workspace/src/app.ts',
    "export const appName = 'mock';\nexport function greet(name: string): string {\n  return `hello ${name}`;\n}\n",
    base - 320,
  );
  file(
    '/mock/workspace/tests/smoke.test.ts',
    "test('smoke', () => {\n  expect(1 + 1).toBe(2);\n});\n",
    base - 300,
  );
  file(
    '/mock/docs/guide.md',
    '# Mock 文档\n\n第二个允许区工作区里的示例文档。\n',
    base - 280,
  );
  return { nodes, initializedAt: Date.now() };
}

function stateOf(ctx) {
  if (!ctx.mockExtras) {
    ctx.mockExtras = {};
  }
  if (!ctx.mockExtras.filesState) {
    ctx.mockExtras.filesState = seedState();
  }
  return ctx.mockExtras.filesState;
}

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

/** 解析请求体里的 path；返回 null 时已经回了 400。 */
function parseDeclaredPath(ctx, body, missingMessage) {
  const declared = body && typeof body.path === 'string' ? body.path.trim() : '';
  if (!declared) {
    fail(ctx, 400, 'bad-request', missingMessage || '需要 { path }（绝对路径）');
    return null;
  }
  if (!isFullyQualified(declared)) {
    fail(ctx, 400, 'bad-request', 'path 必须是绝对路径');
    return null;
  }
  if (declared.length > FILE_PATH_MAX) {
    fail(ctx, 400, 'bad-request', 'path 太长');
    return null;
  }
  return normalizedPath(declared);
}

/** 写操作共用的落点校验：绝对路径、允许区、父目录存在。 */
function prepareWritePath(ctx, body) {
  const target = parseDeclaredPath(ctx, body);
  if (target === null) {
    return null;
  }
  if (!inZone(target)) {
    fail(
      ctx,
      403,
      'outside-allowed',
      '这个位置不在能改的范围里（只放行工作区目录和这条会话的项目目录）',
    );
    return null;
  }
  const state = stateOf(ctx);
  const parent = parentOf(target);
  const parentNode = state.nodes.get(parent);
  if (!parentNode) {
    fail(ctx, 404, 'parent-missing', '上级目录不在这台电脑上');
    return null;
  }
  if (parentNode.kind !== 'folder') {
    fail(ctx, 400, 'not-directory', '上级路径不是目录');
    return null;
  }
  return { target, parent, state };
}

function rowsOf(state, directory) {
  const names = [];
  for (const key of state.nodes.keys()) {
    if (key === directory) {
      continue;
    }
    if (parentOf(key) === directory) {
      names.push(nameOf(key));
    }
  }
  names.sort(compareNames);
  const truncated = names.length > MAX_ENTRIES;
  const kept = truncated ? names.slice(0, MAX_ENTRIES) : names;
  return {
    truncated,
    entries: kept.map(name => {
      const full = childPath(directory, name);
      const node = state.nodes.get(full);
      const row = {
        name,
        path: full,
        hidden: name.startsWith('.'),
        kind: node.kind === 'folder' ? 'folder' : 'file',
      };
      if (node.kind !== 'folder') {
        row.size = node.bytes.length;
        row.modified = Math.round(node.modified);
      }
      return row;
    }),
  };
}

function crumbsOf(target) {
  const crumbs = [];
  let current = target;
  for (;;) {
    const parent = parentOf(current);
    crumbs.unshift({
      name: parent === current ? current : nameOf(current),
      path: current,
      hidden: false,
    });
    if (parent === current) {
      return crumbs;
    }
    current = parent;
  }
}

function handleListing(ctx) {
  const raw = ctx.query.get('path') || '';
  const asked = raw.trim();
  if (asked && !isFullyQualified(asked)) {
    return fail(
      ctx,
      400,
      'bad-request',
      `cannot list "${asked}": not a fully qualified path`,
    );
  }
  const target = normalizedPath(asked || DEFAULT_LISTING_PATH);
  if (!listable(target)) {
    return fail(
      ctx,
      403,
      'outside-allowed',
      '这个目录不在能看的范围里（只放行工作区目录、这条会话的项目目录和它们的上级）',
    );
  }
  const state = stateOf(ctx);
  const node = state.nodes.get(target);
  if (!node) {
    return fail(ctx, 404, 'not-found', `cannot list ${target}: no such directory`);
  }
  if (node.kind !== 'folder') {
    return fail(ctx, 400, 'not-directory', `cannot list ${target}: not a directory`);
  }
  const { entries, truncated } = rowsOf(state, target);
  return sendSealed(ctx, {
    ok: true,
    listing: {
      path: target,
      home: HOME,
      crumbs: crumbsOf(target),
      entries,
      truncated,
    },
  });
}

/** 文件字节：Tailscale 明文模式直接返回原始字节与元数据头。 */
function sendEncryptedBytes(ctx, _pathname, content, contentType, meta) {
  const res = ctx.res;
  const totalSize = meta.totalSize;
  const rangeStart = meta.rangeStart;
  const slice = content;
  res.writeHead(200, {
    'content-type': contentType,
    'x-dsh-content-type': contentType,
    'x-dsh-file-size': String(totalSize),
    'x-dsh-range-start': String(rangeStart),
    'x-dsh-range-length': String(slice.length),
    'cache-control': 'no-store',
    'content-length': String(slice.length),
    'content-disposition': dispositionOf(nameOf(meta.path)),
  });
  res.end(slice);
}

/** 读/stat 共用的放行判定。返回 null 时已经回了错误。 */
function resolveReadTarget(ctx, body) {
  const target = parseDeclaredPath(ctx, body);
  if (target === null) {
    return null;
  }
  if (!inZone(target)) {
    fail(
      ctx,
      403,
      'outside-allowed',
      '这个文件不在能看的范围里（只放行工作区目录和这条会话的项目目录）',
    );
    return null;
  }
  const state = stateOf(ctx);
  const node = state.nodes.get(target);
  if (!node) {
    fail(ctx, 404, 'missing', '文件已经不在这台电脑上了');
    return null;
  }
  if (node.kind !== 'file') {
    fail(ctx, 400, 'not-a-file', '这条路径不是一个文件');
    return null;
  }
  return { target, node };
}

function handleRead(ctx) {
  const body = ctx.auth.body || {};
  const resolved = resolveReadTarget(ctx, body);
  if (!resolved) {
    return true;
  }
  const { target, node } = resolved;
  const bytes = node.bytes;
  if (bytes.length > SESSION_FILE_MAX_BYTES) {
    return fail(ctx, 413, 'too-large', '这个文件太大，手机这边不支持整份取回');
  }
  const hasOffset = body.offset !== undefined && body.offset !== null;
  const offset = hasOffset ? body.offset : 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return fail(ctx, 400, 'bad-offset', '偏移没有对齐');
  }
  if (offset > bytes.length) {
    return fail(ctx, 400, 'bad-range', '偏移超过了文件大小');
  }
  const hasLength = body.length !== undefined && body.length !== null;
  let length = bytes.length - offset;
  if (hasLength) {
    if (
      !Number.isSafeInteger(body.length) ||
      body.length <= 0 ||
      body.length > 2 * 1024 * 1024
    ) {
      return fail(
        ctx,
        400,
        'bad-length',
        '段长度必须是正整数且不超过 2MiB',
      );
    }
    length = Math.min(body.length, bytes.length - offset);
  }
  const slice = bytes.subarray(offset, offset + length);
  sendEncryptedBytes(
    ctx,
    '/api/mobile/v1/file/read',
    slice,
    mediaTypeOf(target),
    { totalSize: bytes.length, rangeStart: offset, path: target },
  );
  return true;
}

function handleStat(ctx) {
  const body = ctx.auth.body || {};
  const resolved = resolveReadTarget(ctx, body);
  if (!resolved) {
    return true;
  }
  return sendSealed(ctx, {
    ok: true,
    size: Number(resolved.node.bytes.length) || 0,
  });
}

function handleCreate(ctx) {
  const body = ctx.auth.body || {};
  const prepared = prepareWritePath(ctx, body);
  if (!prepared) {
    return true;
  }
  const { target, state } = prepared;
  const content =
    typeof body.content === 'string'
      ? body.content
      : body.content == null
        ? ''
        : null;
  if (content === null) {
    return fail(ctx, 400, 'invalid-content', 'content 必须是字符串');
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > FILE_MAX_CONTENT_BYTES) {
    return fail(
      ctx,
      413,
      'too-large',
      '文件太大，手机这边不支持一次性写这么大的文件',
    );
  }
  const existing = state.nodes.get(target);
  if (existing) {
    if (existing.kind === 'folder') {
      return fail(ctx, 400, 'not-a-file', '这条路径已经是一个目录');
    }
    if (!body.overwrite) {
      return fail(ctx, 409, 'file-exists', '同名文件已经存在');
    }
  }
  state.nodes.set(target, {
    kind: 'file',
    bytes: Buffer.from(content, 'utf8'),
    modified: ctx.now(),
  });
  return sendSealed(ctx, {
    ok: true,
    path: target,
    created: !existing,
    overwritten: !!existing,
    bytes,
  });
}

function handleDelete(ctx) {
  const body = ctx.auth.body || {};
  const prepared = prepareWritePath(ctx, body);
  if (!prepared) {
    return true;
  }
  const { target, state } = prepared;
  const node = state.nodes.get(target);
  if (!node) {
    return fail(ctx, 404, 'missing', '这个文件已经不在这台电脑上了');
  }
  if (node.kind !== 'file') {
    return fail(ctx, 400, 'not-a-file', '这条路径不是一个文件');
  }
  state.nodes.delete(target);
  return sendSealed(ctx, { ok: true, path: target, deleted: true });
}

function handleRename(ctx) {
  const body = ctx.auth.body || {};
  const prepared = prepareWritePath(ctx, body);
  if (!prepared) {
    return true;
  }
  const { target, parent, state } = prepared;
  const name = validSegment(body.name);
  if (!name) {
    return fail(
      ctx,
      400,
      'invalid-name',
      'name 必须是单个文件名（不含路径分隔符）',
    );
  }
  const source = state.nodes.get(target);
  if (!source) {
    return fail(ctx, 404, 'missing', '这个文件已经不在这台电脑上了');
  }
  if (source.kind !== 'file') {
    return fail(ctx, 400, 'not-a-file', '这条路径是一个目录，不在这里改名');
  }
  const destination = path.posix.resolve(childPath(parent, name));
  if (!inZone(destination)) {
    return fail(ctx, 403, 'outside-allowed', '改名后的位置不在允许区里');
  }
  if (destination === target) {
    return sendSealed(ctx, {
      ok: true,
      path: target,
      from: target,
      renamed: false,
    });
  }
  const destinationNode = state.nodes.get(destination);
  if (destinationNode) {
    if (!body.overwrite) {
      return fail(ctx, 409, 'file-exists', '目标名字已经有文件了');
    }
    if (destinationNode.kind === 'folder') {
      return fail(ctx, 400, 'not-a-file', '目标名字已经是一个目录');
    }
  }
  state.nodes.delete(target);
  state.nodes.set(destination, source);
  return sendSealed(ctx, {
    ok: true,
    path: destination,
    from: target,
    renamed: true,
  });
}

module.exports = {
  // 供 /session/write-body（turn-outline.cjs）复用同一份虚拟文件系统与路径判据：
  // 状态初始化、允许区、错误体、密封回包、写落点校验都不抄第二份。
  ALLOWED_ROOTS,
  FILE_MAX_CONTENT_BYTES,
  FILE_PATH_MAX,
  inZone,
  normalizedPath,
  parentOf,
  stateOf,
  fail,
  sendSealed,
  prepareWritePath,
  async handle(ctx) {
    const { req, pathname } = ctx;
    if (req.method === 'GET' && pathname === '/api/mobile/v1/directory/listing') {
      return handleListing(ctx);
    }
    if (req.method !== 'POST') {
      return false;
    }
    if (pathname === '/api/mobile/v1/file/read') {
      return handleRead(ctx);
    }
    if (pathname === '/api/mobile/v1/file/stat') {
      return handleStat(ctx);
    }
    if (pathname === '/api/mobile/v1/file/create') {
      return handleCreate(ctx);
    }
    if (pathname === '/api/mobile/v1/file/delete') {
      return handleDelete(ctx);
    }
    if (pathname === '/api/mobile/v1/file/rename') {
      return handleRename(ctx);
    }
    return false;
  },
};
