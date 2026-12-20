/**
 * 分片上传 mock 契约集成测试：begin/chunk/finish/abort、顺序校验、重复片幂等与回放。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');

jest.setTimeout(30000);

describe('upload mock integration', () => {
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

  test('uploads a multi-chunk file and replays finish by uploadId', async () => {
    const payload = Buffer.alloc(600000);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 31 + 7) & 0xff;
    }
    const begin = await client.uploadBegin({
      name: 'demo.bin',
      size: payload.length,
    });
    expect(begin.uploadId).toMatch(/^up-mock-/);
    expect(begin.chunkSize).toBe(256 * 1024);
    expect(begin.maxChunkSize).toBe(2 * 1024 * 1024);

    let received = 0;
    let index = 0;
    for (let offset = 0; offset < payload.length; offset += begin.chunkSize) {
      const chunk = payload.subarray(offset, offset + begin.chunkSize);
      const result = await client.uploadChunk(
        begin.uploadId,
        index,
        chunk.toString('base64'),
      );
      expect(result.received).toBe(index + 1);
      received = result.receivedBytes;
      index += 1;
    }
    expect(index).toBe(3);
    expect(received).toBe(payload.length);

    const finish = await client.uploadFinish(begin.uploadId);
    expect(finish.name).toBe('demo.bin');
    expect(finish.bytes).toBe(payload.length);
    expect(finish.path).toMatch(/^\/mock\/inbox\/\d{4}-\d{2}-\d{2}\/demo\.bin$/);

    const replay = await client.uploadFinish(begin.uploadId);
    expect(replay).toMatchObject({
      ok: true,
      uploadId: begin.uploadId,
      path: finish.path,
      name: finish.name,
      bytes: finish.bytes,
    });
  });

  test('duplicate chunk is idempotent and out-of-order chunk is rejected', async () => {
    const begin = await client.uploadBegin({ name: 'order.bin' });
    const chunk = Buffer.alloc(1024, 9).toString('base64');
    const first = await client.uploadChunk(begin.uploadId, 0, chunk);
    expect(first).toMatchObject({ received: 1, receivedBytes: 1024 });
    const duplicate = await client.uploadChunk(begin.uploadId, 0, chunk);
    expect(duplicate).toMatchObject({ received: 1, receivedBytes: 1024 });
    await expect(
      client.uploadChunk(begin.uploadId, 2, chunk),
    ).rejects.toMatchObject({ status: 409, code: 'out-of-order' });
    await expect(client.uploadAbort(begin.uploadId)).resolves.toMatchObject({
      ok: true,
    });
  });

  test('rejects invalid begin/chunk inputs', async () => {
    await expect(client.uploadBegin({ name: '' })).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(
      client.uploadBegin({ name: 'x.bin', destPath: '/etc/passwd' }),
    ).rejects.toMatchObject({ status: 403, code: 'outside-allowed' });
    await expect(
      client.uploadBegin({ name: 'x.bin', sessionId: 'nope' }),
    ).rejects.toMatchObject({ status: 404, code: 'session-not-found' });
    await expect(
      client.uploadChunk('up-missing', 0, 'AAAA'),
    ).rejects.toMatchObject({ status: 404, code: 'unknown-upload' });
    const begin = await client.uploadBegin({ name: 'bad.bin' });
    await expect(
      client.uploadChunk(begin.uploadId, 0, 'not-base64!!'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(client.uploadFinish('up-missing')).rejects.toMatchObject({
      status: 404,
      code: 'unknown-upload',
    });
  });

  test('destPath under workspace is honored and duplicate names get a suffix', async () => {
    const one = await client.uploadBegin({
      name: 'note.txt',
      destPath: '/mock/workspace',
    });
    await client.uploadChunk(one.uploadId, 0, Buffer.from('hello').toString('base64'));
    const first = await client.uploadFinish(one.uploadId);
    expect(first.path).toBe('/mock/workspace/note.txt');
    expect(first.bytes).toBe(5);

    const two = await client.uploadBegin({
      name: 'note.txt',
      destPath: '/mock/workspace/',
    });
    await client.uploadChunk(two.uploadId, 0, Buffer.from('world').toString('base64'));
    const second = await client.uploadFinish(two.uploadId);
    expect(second.path).toBe('/mock/workspace/note-1.txt');
  });

  test('abort discards staging so finish and chunk fail', async () => {
    const begin = await client.uploadBegin({ name: 'aborted.bin' });
    await client.uploadChunk(begin.uploadId, 0, 'AAAA');
    await client.uploadAbort(begin.uploadId);
    await expect(client.uploadFinish(begin.uploadId)).rejects.toMatchObject({
      status: 404,
      code: 'unknown-upload',
    });
    await expect(
      client.uploadChunk(begin.uploadId, 1, 'AAAA'),
    ).rejects.toMatchObject({ status: 404, code: 'unknown-upload' });
  });
});
