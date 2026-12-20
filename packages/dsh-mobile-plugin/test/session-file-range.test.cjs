// 验证两路有界字节段、范围头与空尾兼容（Tailscale 明文直传，无分块信封）。
'use strict';

/**
 * 按块偏移取文件（`docs/streaming-media.md` §1）的契约。
 *
 * 边下边播靠这一条：客户端按段取字节，宿主从 `offset` 处开始读。这里能错的地方都很安静 ——
 * 播放页一直转，所以逐条钉住：
 *
 *  1. `offset` 必须是非负的 `CHUNK` 整数倍，否则 400 `bad-offset`；`offset > size` 越界回 416 `bad-range`。
 *  2. `offset === size` 合法：回 206 + 空体 + `bytes * /size`，客户端据此确认「到这里就是头」。
 *  3. 给了 `offset` 或 `length` 就回 206 + `content-range` + 长度，字节与整份取回的同一段逐字节相同。
 *  4. 两条路由（`/session/file`、`/file/read`）走同一份响应实现：同一个 offset 取回的字节必须相同。
 *
 * 起真 http 服务、真读临时目录，只有宿主那一侧是假对象。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createRequire } = require('node:module');
const vm = require('node:vm');

const { handleSessionFile, FILE_CHUNK_BYTES } = require('../lib/mobile/session-file.js');
const { handleFileRead } = require('../lib/mobile/file-read.js');

const SESSION_FILE = '/api/mobile/v1/session/file';
const FILE_READ = '/api/mobile/v1/file/read';

/**
 * 起一个把两条取文件路由都挂上的服务；宿主 sessions.* / workspace.* 是假对象。
 *
 * @param {object} options
 * @param {string} options.cwd 会话工作区
 * @param {Function} [options.sessionHandler] 替换 `/session/file` 的实现（变异测试用）
 */
async function serve(options) {
  const ctx = {
    apiProxy: {
      sessions: {
        history: async () => ({ result: { ok: true, value: { events: [] } } }),
        list: async () => ({ result: { ok: true, value: { items: [{ sessionId: 's1', cwd: options.cwd }] } } }),
      },
      workspace: {
        list: async () => ({ result: { ok: true, value: { items: [{ workspaceId: 'w1', path: options.cwd }] } } }),
      },
    },
  };

  const server = http.createServer((req, res) => {
    const handler = req.url === SESSION_FILE ? (options.sessionHandler || handleSessionFile) : handleFileRead;
    Promise.resolve(handler(ctx, req, res)).catch((error) => {
      if (res.headersSent || res.writableEnded) {
        try { res.destroy(); } catch { /* 连接已关闭 */ }
        return;
      }
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: { code: 'internal', message: String((error && error.message) || error) } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const post = async (route, body) => {
    const response = await fetch(`${origin}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const type = response.headers.get('content-type') || '';
    const bytes = Buffer.from(await response.arrayBuffer());
    const headers = response.headers;
    if (type.startsWith('application/json')) {
      return { status: response.status, body: JSON.parse(bytes.toString('utf8') || '{}'), type, headers };
    }
    return { status: response.status, bytes, type, headers };
  };

  return {
    sessionFile: (body) => post(SESSION_FILE, { sessionId: 's1', ...body }),
    fileRead: (body) => post(FILE_READ, body),
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

async function withHost(options, run) {
  const host = await serve(options);
  try {
    await run(host);
  } finally {
    await host.close();
  }
}

/** 建一个临时工作区，用例结束时删掉。 */
async function workspace(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-file-range-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

/** 一份跨多个块边界的测试文件内容：每个字节都不一样，按段比才比得出错位。 */
function contentOf(size) {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) buf[i] = (i * 31 + Math.floor(i / FILE_CHUNK_BYTES) * 17 + 7) & 0xff;
  return buf;
}

function assertRangeHeaders(res, size, offset, length) {
  assert.equal(res.headers.get('x-dsh-file-size'), String(size));
  assert.equal(res.headers.get('x-dsh-range-start'), String(offset));
  assert.equal(res.headers.get('x-dsh-range-length'), String(length));
}

test('明文档：带 offset 回 206 + content-range，字节与整份的同一段逐字节相同', async (t) => {
  const dir = await workspace(t);
  const size = FILE_CHUNK_BYTES * 3 + 1234;
  const content = contentOf(size);
  await fs.writeFile(path.join(dir, 'clip.mp4'), content);

  await withHost({ cwd: dir }, async (host) => {
    const full = await host.sessionFile({ path: 'clip.mp4' });
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-range'), null, '不带 offset 时行为与今天完全一致（200、全量）');
    assert.deepEqual(full.bytes, content);

    const offset = FILE_CHUNK_BYTES * 2;
    const ranged = await host.sessionFile({ path: 'clip.mp4', offset });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), `bytes ${offset}-${size - 1}/${size}`);
    assert.equal(Number(ranged.headers.get('content-length')), size - offset);
    assert.equal(ranged.type, 'video/mp4');
    assert.deepEqual(ranged.bytes, content.subarray(offset), '取回的字节必须与整份的同段相同');

    // 另一条路由同一份实现：同一个 offset 的字节与上面逐字节相同。
    const viaRead = await host.fileRead({ path: path.join(dir, 'clip.mp4'), offset });
    assert.equal(viaRead.status, 206);
    assert.equal(viaRead.headers.get('content-range'), `bytes ${offset}-${size - 1}/${size}`);
    assert.deepEqual(viaRead.bytes, ranged.bytes);
  });
});

test('明文档：offset === size 回 206 + 空体 + bytes */size', async (t) => {
  const dir = await workspace(t);
  const size = FILE_CHUNK_BYTES * 2;
  const content = contentOf(size);
  await fs.writeFile(path.join(dir, 'clip.mp4'), content);

  await withHost({ cwd: dir }, async (host) => {
    const res = await host.sessionFile({ path: 'clip.mp4', offset: size });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-range'), `bytes */${size}`);
    assert.equal(res.headers.get('content-length'), '0');
    assert.equal(res.bytes.length, 0);
  });
});

test('offset 不合法：没对齐 / 负数 / 不是整数一律 400 bad-offset，两条路由同一套', async (t) => {
  const dir = await workspace(t);
  await fs.writeFile(path.join(dir, 'clip.mp4'), contentOf(FILE_CHUNK_BYTES + 8));

  await withHost({ cwd: dir }, async (host) => {
    for (const offset of [1, FILE_CHUNK_BYTES - 1, FILE_CHUNK_BYTES + 1, -FILE_CHUNK_BYTES, 1.5]) {
      const viaSession = await host.sessionFile({ path: 'clip.mp4', offset });
      assert.equal(viaSession.status, 400, `offset=${offset} 应当 400`);
      assert.equal(viaSession.body.error.code, 'bad-offset');
      const viaRead = await host.fileRead({ path: path.join(dir, 'clip.mp4'), offset });
      assert.equal(viaRead.status, 400, `offset=${offset} 应当 400（/file/read）`);
      assert.equal(viaRead.body.error.code, 'bad-offset');
    }
  });
});

test('offset > size：回 416，体是 bad-range', async (t) => {
  const dir = await workspace(t);
  const size = FILE_CHUNK_BYTES;
  await fs.writeFile(path.join(dir, 'clip.mp4'), contentOf(size));
  const beyond = size + FILE_CHUNK_BYTES;

  await withHost({ cwd: dir }, async (host) => {
    const res = await host.sessionFile({ path: 'clip.mp4', offset: beyond });
    assert.equal(res.status, 416);
    assert.equal(res.body.error.code, 'bad-range');
  });
});

test('length 校验：坏值与非 EOF 不对齐段均 bad-length，两路一致', async (t) => {
  const dir = await workspace(t);
  await fs.writeFile(path.join(dir, 'blob.bin'), contentOf(3 * 1024 * 1024 + 7));
  await withHost({ cwd: dir }, async (host) => {
    for (const length of [null, 0, -1, 1.5, '65536', true, {}, 2 * 1024 * 1024 + 1, Number.MAX_SAFE_INTEGER + 1, 1, FILE_CHUNK_BYTES + 1]) {
      for (const res of [
        await host.sessionFile({ path: 'blob.bin', offset: FILE_CHUNK_BYTES, length }),
        await host.fileRead({ path: path.join(dir, 'blob.bin'), offset: FILE_CHUNK_BYTES, length }),
      ]) {
        assert.equal(res.status, 400, `length=${JSON.stringify(length)}`);
        assert.equal(res.body.error.code, 'bad-length');
      }
    }
  });
});

async function firstSegmentScenario(t, sessionHandler = handleSessionFile) {
  const dir = await workspace(t);
  const length = 2 * 1024 * 1024;
  const content = contentOf(length + FILE_CHUNK_BYTES + 17);
  await fs.writeFile(path.join(dir, 'blob.bin'), content);
  await withHost({ cwd: dir, sessionHandler }, async (host) => {
    const routes = [
      { request: (body) => host.sessionFile({ path: 'blob.bin', ...body }) },
      { request: (body) => host.fileRead({ path: path.join(dir, 'blob.bin'), ...body }) },
    ];
    for (const { request } of routes) {
      for (const body of [{ offset: 0, length }, { length }]) {
        const res = await request(body);
        assertRangeHeaders(res, content.length, 0, length);
        assert.equal(res.status, 206);
        assert.equal(res.headers.get('content-range'), `bytes 0-${length - 1}/${content.length}`);
        assert.equal(res.bytes.length, length);
        assert.deepEqual(res.bytes, content.subarray(0, length));
      }
      for (const body of [{}, { offset: FILE_CHUNK_BYTES }]) {
        const offset = body.offset || 0;
        const res = await request(body);
        assert.equal(res.status, offset === 0 ? 200 : 206);
        assertRangeHeaders(res, content.length, offset, content.length - offset);
        assert.deepEqual(res.bytes, content.subarray(offset), '省略 length 不得被 2MiB 上限截短');
      }
    }
  });
}

test('首段最多 2MiB：两路只回本段，旧无 length 仍回全量或 offset 到尾', async (t) => {
  await firstSegmentScenario(t);
});

test('变异：忽略 length 后，首段只取 2MiB 的同一行为断言必须失败', async (t) => {
  const filename = require.resolve('../lib/mobile/session-file.js');
  const source = await fs.readFile(filename, 'utf8');
  const changed = source.replace('const length = hasLength ? Math.min(rawLength, size - offset) : size - offset;', 'const length = size - offset;');
  assert.notEqual(changed, source, '变异必须真的替换到实现');
  const module = { exports: {} };
  vm.runInNewContext(changed, { module, exports: module.exports, require: createRequire(filename), Buffer, process }, { filename });
  await assert.rejects(() => firstSegmentScenario(t, module.exports.handleSessionFile), /2097152|Expected values/);
});

test('有界中段与 EOF 短尾：content-range 与实际段长相符', async (t) => {
  const dir = await workspace(t);
  const content = contentOf(FILE_CHUNK_BYTES * 4 + 123);
  await fs.writeFile(path.join(dir, 'blob.bin'), content);
  await withHost({ cwd: dir }, async (host) => {
    for (const { request } of [
      { request: (body) => host.sessionFile({ path: 'blob.bin', ...body }) },
      { request: (body) => host.fileRead({ path: path.join(dir, 'blob.bin'), ...body }) },
    ]) {
      for (const [offset, requested, length] of [
        [FILE_CHUNK_BYTES, FILE_CHUNK_BYTES * 2, FILE_CHUNK_BYTES * 2],
        [FILE_CHUNK_BYTES * 4, FILE_CHUNK_BYTES, 123],
        [FILE_CHUNK_BYTES * 4, 123, 123],
      ]) {
        const res = await request({ offset, length: requested });
        assertRangeHeaders(res, content.length, offset, length);
        assert.equal(res.status, 206);
        assert.equal(res.headers.get('content-range'), `bytes ${offset}-${offset + length - 1}/${content.length}`);
        assert.equal(Number(res.headers.get('content-length')), length);
        assert.deepEqual(res.bytes, content.subarray(offset, offset + length));
      }
    }
  });
});

test('显式 length 到合法空尾：两路都回 206 空体 + bytes */size', async (t) => {
  const dir = await workspace(t);
  for (const size of [0, FILE_CHUNK_BYTES * 2]) {
    await fs.writeFile(path.join(dir, `blob-${size}.bin`), contentOf(size));
    await withHost({ cwd: dir }, async (host) => {
      for (const { request } of [
        { request: () => host.sessionFile({ path: `blob-${size}.bin`, offset: size, length: FILE_CHUNK_BYTES }) },
        { request: () => host.fileRead({ path: path.join(dir, `blob-${size}.bin`), offset: size, length: FILE_CHUNK_BYTES }) },
      ]) {
        const res = await request();
        assertRangeHeaders(res, size, size, 0);
        assert.equal(res.status, 206);
        assert.equal(res.headers.get('content-range'), `bytes */${size}`);
        assert.equal(res.headers.get('content-length'), '0');
        assert.equal(res.bytes.length, 0);
      }
    });
  }
});
