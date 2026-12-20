/**
 * 上传 v3（`caps.wire === 'bin'`）端到端集成测试：真 mock-host（Tailscale 明文模式）。
 *
 * 覆盖：begin 能力协商与 4MB/6MB/窗口回执、size 缺失 400、二进制明文分片按字节偏移
 * 顺序/乱序/重复/跨边界、窗口封顶 409、跨 wire 400、finish 缺字节 400 incomplete
 * （带 received 且可补片重收）、finish 重放与旧 v2 路径不变。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');
const uploadRoutes = require('../../../packages/test-fixtures/mock-routes/uploads.cjs');

jest.setTimeout(60000);

const BIN_CHUNK = 4 * 1024 * 1024;
const BIN_MAX_CHUNK = 6 * 1024 * 1024;

function bytesOf(size, seed) {
  const out = Buffer.alloc(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

describe('upload v3 binary wire integration', () => {
  let child;
  let client;

  beforeAll(async () => {
    const port = await freePort();
    const started = await startMockHost(port);
    child = started.child;
    const session = tailscaleSession(started.baseUrl);
    client = new MobileClient(session);
  });

  afterAll(async () => {
    if (child) {
      child.kill();
    }
  });

  test('begin 协商 wire=bin：回 4MB/6MB/pipeline/windowBytes，size 缺失 400', async () => {
    const begin = await client.uploadBegin({
      name: 'a.bin',
      size: 100,
      caps: { wire: 'bin', pipeline: 4 },
    });
    expect(begin).toMatchObject({
      ok: true,
      wire: 'bin',
      chunkSize: BIN_CHUNK,
      maxChunkSize: BIN_MAX_CHUNK,
      pipeline: 4,
      windowBytes: 4 * BIN_MAX_CHUNK,
    });
    expect(begin.uploadId).toMatch(/^up-mock-/);

    const narrowed = await client.uploadBegin({
      name: 'b.bin',
      size: 10,
      caps: { wire: 'bin', pipeline: 2 },
    });
    expect(narrowed.pipeline).toBe(2);
    expect(narrowed.windowBytes).toBe(2 * BIN_MAX_CHUNK);

    const clamped = await client.uploadBegin({
      name: 'c.bin',
      size: 10,
      caps: { wire: 'bin', pipeline: 99 },
    });
    expect(clamped.pipeline).toBe(8);
    expect(clamped.windowBytes).toBe(8 * BIN_MAX_CHUNK);

    // 不带 caps 的老路必须还是 v2（无 wire 字段，256KB/2MB）。
    const legacy = await client.uploadBegin({ name: 'legacy.txt' });
    expect(legacy.chunkSize).toBe(256 * 1024);
    expect(legacy.maxChunkSize).toBe(2 * 1024 * 1024);
    expect(legacy.wire).toBeUndefined();

    await expect(
      client.uploadBegin({ name: 'nosize.bin', caps: { wire: 'bin' } }),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });
  test('顺序上传 4MB+尾片：字节 ACK 递增，finish 成功且可重放', async () => {
    const payload = bytesOf(BIN_CHUNK + 1024, 5);
    const begin = await client.uploadBegin({
      name: 'big.bin',
      size: payload.length,
      caps: { wire: 'bin', pipeline: 4 },
    });
    let received = 0;
    for (let offset = 0; offset < payload.length; offset += begin.chunkSize) {
      const piece = payload.subarray(
        offset,
        Math.min(offset + begin.chunkSize, payload.length),
      );
      const ack = await client.uploadChunkBin(begin.uploadId, offset, piece);
      expect(ack.ok).toBe(true);
      expect(ack.received).toBe(offset + piece.length);
      received = ack.received;
    }
    expect(received).toBe(payload.length);

    const finish = await client.uploadFinish(begin.uploadId);
    expect(finish).toMatchObject({
      ok: true,
      uploadId: begin.uploadId,
      name: 'big.bin',
      bytes: payload.length,
    });
    expect(finish.path).toMatch(/^\/mock\/inbox\/\d{4}-\d{2}-\d{2}\/big\.bin$/);

    const replay = await client.uploadFinish(begin.uploadId);
    expect(replay).toMatchObject({
      ok: true,
      uploadId: begin.uploadId,
      path: finish.path,
      bytes: finish.bytes,
    });
  });

  test('乱序窗口：后片先进窗口、前片补齐后一起落盘', async () => {
    const payload = bytesOf(9 * 1024, 11);
    const first = payload.subarray(0, 3 * 1024);
    const second = payload.subarray(3 * 1024, 6 * 1024);
    const third = payload.subarray(6 * 1024);
    const begin = await client.uploadBegin({
      name: 'out.bin',
      size: payload.length,
      caps: { wire: 'bin' },
    });
    const uploadId = begin.uploadId;

    const late3 = await client.uploadChunkBin(uploadId, 6 * 1024, third);
    expect(late3.received).toBe(0);
    const late2 = await client.uploadChunkBin(uploadId, 3 * 1024, second);
    expect(late2.received).toBe(0);
    const head = await client.uploadChunkBin(uploadId, 0, first);
    expect(head.received).toBe(payload.length);

    const finish = await client.uploadFinish(uploadId);
    expect(finish.bytes).toBe(payload.length);
  });

  test('重复偏移幂等；跨过已收边界 400 bad-offset', async () => {
    const payload = bytesOf(2048, 13);
    const begin = await client.uploadBegin({
      name: 'dup.bin',
      size: payload.length,
      caps: { wire: 'bin' },
    });
    const uploadId = begin.uploadId;
    const head = payload.subarray(0, 1024);
    const tail = payload.subarray(1024);

    expect((await client.uploadChunkBin(uploadId, 0, head)).received).toBe(1024);
    const retry = await client.uploadChunkBin(uploadId, 0, head);
    expect(retry.received).toBe(1024);

    await expect(
      client.uploadChunkBin(uploadId, 512, payload.subarray(512, 1536)),
    ).rejects.toMatchObject({ status: 400, code: 'bad-offset' });

    expect((await client.uploadChunkBin(uploadId, 1024, tail)).received).toBe(
      payload.length,
    );
    const finish = await client.uploadFinish(uploadId);
    expect(finish.bytes).toBe(payload.length);
  });

  test('窗口片数封顶：超限 409 window-exceeded，被拒的片不落盘', async () => {
    const begin = await client.uploadBegin({
      name: 'win.bin',
      size: 32 * 1024 * 1024,
      caps: { wire: 'bin', pipeline: 1 },
    });
    expect(begin.windowBytes).toBe(BIN_MAX_CHUNK);
    const uploadId = begin.uploadId;
    const piece = bytesOf(1024, 17);
    for (let i = 0; i < 4; i += 1) {
      const ack = await client.uploadChunkBin(
        uploadId,
        (i + 1) * 4096,
        piece,
      );
      expect(ack.received).toBe(0);
    }
    await expect(
      client.uploadChunkBin(uploadId, 5 * 4096, piece),
    ).rejects.toMatchObject({ status: 409, code: 'window-exceeded' });

    await expect(client.uploadFinish(uploadId)).rejects.toMatchObject({
      status: 400,
      code: 'incomplete',
    });
  });

  test('跨 wire 混发 400 wire-mismatch，v2 老路仍可用', async () => {
    const bin = await client.uploadBegin({
      name: 'a.bin',
      size: 8,
      caps: { wire: 'bin' },
    });
    await expect(
      client.uploadChunk(
        bin.uploadId,
        0,
        Buffer.from('xxxxxxxx').toString('base64'),
      ),
    ).rejects.toMatchObject({ status: 400, code: 'wire-mismatch' });

    const json = await client.uploadBegin({ name: 'b.txt' });
    await expect(
      client.uploadChunkBin(json.uploadId, 0, Uint8Array.from([1, 2, 3, 4])),
    ).rejects.toMatchObject({ status: 400, code: 'wire-mismatch' });

    const chunk = await client.uploadChunk(
      json.uploadId,
      0,
      Buffer.from('hello').toString('base64'),
    );
    expect(chunk).toMatchObject({ received: 1, receivedBytes: 5 });
    const finish = await client.uploadFinish(json.uploadId);
    expect(finish.bytes).toBe(5);
  });

  test('finish 缺字节 400 incomplete 带 received，补片后仍可收口', async () => {
    const payload = bytesOf(3000, 23);
    const begin = await client.uploadBegin({
      name: 'half.bin',
      size: payload.length,
      caps: { wire: 'bin' },
    });
    const uploadId = begin.uploadId;
    await client.uploadChunkBin(uploadId, 0, payload.subarray(0, 1000));

    let incomplete = null;
    try {
      await client.uploadFinish(uploadId);
    } catch (err) {
      incomplete = err;
    }
    expect(incomplete).toMatchObject({ status: 400, code: 'incomplete' });
    expect(incomplete.body.error.received).toBe(1000);

    expect(
      (await client.uploadChunkBin(uploadId, 1000, payload.subarray(1000)))
        .received,
    ).toBe(payload.length);
    const finish = await client.uploadFinish(uploadId);
    expect(finish.bytes).toBe(payload.length);
  });
  test('mock 路由拼出的文件字节与原文逐字节一致（进程内）', async () => {
    const mockExtras = {};
    const calls = { sealed: [], plain: [] };
    const makeCtx = ({ headers = {}, body, rawBody, pathname }) => ({
      req: { method: 'POST', headers },
      res: {},
      pathname,
      query: new URLSearchParams(),
      auth: { body, rawBody },
      mockExtras,
      sessions: new Map(),
      sendJson: (_res, status, payload) => {
        calls.plain.push({ status, payload });
        return true;
      },
      sendSealed: (_res, _auth, payload) => {
        calls.sealed.push(payload);
        return true;
      },
    });

    await uploadRoutes.handle(
      makeCtx({
        pathname: '/api/mobile/v1/upload/begin',
        body: { name: 'bytes.bin', size: 9, caps: { wire: 'bin' } },
      }),
    );
    const begin = calls.sealed[calls.sealed.length - 1];
    expect(begin).toMatchObject({ ok: true, wire: 'bin' });
    const uploadId = begin.uploadId;
    const binHeaders = headers => ({
      'x-dsh-wire': 'bin',
      'x-dsh-upload-id': uploadId,
      ...headers,
    });

    await uploadRoutes.handle(
      makeCtx({
        pathname: '/api/mobile/v1/upload/chunk',
        headers: binHeaders({ 'x-dsh-upload-offset': '6' }),
        rawBody: Buffer.from('ghi'),
      }),
    );
    await uploadRoutes.handle(
      makeCtx({
        pathname: '/api/mobile/v1/upload/chunk',
        headers: binHeaders({ 'x-dsh-upload-offset': '3' }),
        rawBody: Buffer.from('def'),
      }),
    );
    await uploadRoutes.handle(
      makeCtx({
        pathname: '/api/mobile/v1/upload/chunk',
        headers: binHeaders({ 'x-dsh-upload-offset': '0' }),
        rawBody: Buffer.from('abc'),
      }),
    );
    expect(calls.sealed[calls.sealed.length - 1]).toMatchObject({
      ok: true,
      received: 9,
    });

    await uploadRoutes.handle(
      makeCtx({
        pathname: '/api/mobile/v1/upload/finish',
        body: { uploadId },
      }),
    );
    expect(calls.sealed[calls.sealed.length - 1]).toMatchObject({
      ok: true,
      uploadId,
      bytes: 9,
    });
    expect(mockExtras.uploadContents.get(uploadId).equals(Buffer.from('abcdefghi'))).toBe(
      true,
    );
  });
});
