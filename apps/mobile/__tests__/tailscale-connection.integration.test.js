/**
 * Tailscale 直连模式：不配对、不 E2EE，明文 JSON / 明文文件 / v3 二进制分片。
 * 宿主侧由 x-dsh-via: tailscale 的信任入口认证（见 test/tailscale-auth.test.cjs）。
 */
/* eslint-env node */

const http = require('node:http');
const { MobileClient } = require('../src/api/client.ts');
const { createSseFrameDecoder } = require('../src/core/sseFrame.ts');
const { freePort } = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

jest.setTimeout(20000);

function readBody(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function tailscaleSession(baseUrl) {
  const now = Date.now();
  return {
    version: 1,
    authMode: 'tailscale',
    instanceId: 'tailscale',
    hostName: 'Tailscale 宿主',
    baseUrl,
    backupBaseUrls: [],
    createdAt: now,
    updatedAt: now,
  };
}

test('Tailscale 模式发明文 JSON、文件字节与二进制分片，且不带 E2EE/配对头', async () => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const url = req.url || '/';
    const path = url.split('?')[0];
    seen.push({ path, method: req.method, headers: req.headers, raw });
    const json = (payload, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (path === '/api/mobile/v1/status') {
      return json({ ok: true, instanceId: 'ts-instance', name: 'host' });
    }
    if (path === '/api/mobile/v1/sessions') {
      return json({ ok: true, sessions: [] });
    }
    if (path === '/api/mobile/v1/session/send') {
      return json({ ok: true, body: JSON.parse(raw.toString('utf8')) });
    }
    if (path === '/api/mobile/v1/file/read') {
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'X-Dsh-File-Size': '5',
      });
      return res.end('hello');
    }
    if (path === '/api/mobile/v1/upload/chunk') {
      return json({ ok: true, received: raw.length });
    }
    return json({ ok: false, error: { code: 'not-found', message: 'not found' } }, 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const client = new MobileClient(tailscaleSession(baseUrl));
  try {
    const status = await client.status();
    expect(status.instanceId).toBe('ts-instance');
    await client.request('POST', '/api/mobile/v1/session/send', undefined, {
      sessionId: 's1',
      text: 'hi',
    });
    const file = await client.requestBytes(
      'POST',
      '/api/mobile/v1/file/read',
      undefined,
      { path: 'a.txt' },
    );
    expect(Buffer.from(file.bytes).toString('utf8')).toBe('hello');
    const chunk = await client.uploadChunkBin(
      'upload-1',
      0,
      new Uint8Array([1, 2, 3]),
    );
    expect(chunk.received).toBe(3);

    for (const entry of seen) {
      expect(entry.headers['x-dsh-proto']).toBeUndefined();
      expect(entry.headers['x-dsh-device-credential']).toBeUndefined();
      expect(entry.headers['x-dsh-key-id']).toBeUndefined();
    }
    const send = seen.find(entry => entry.path === '/api/mobile/v1/session/send');
    expect(JSON.parse(send.raw.toString('utf8'))).toEqual({
      sessionId: 's1',
      text: 'hi',
    });
    const upload = seen.find(entry => entry.path === '/api/mobile/v1/upload/chunk');
    expect(upload.headers['x-dsh-wire']).toBe('bin');
    expect(upload.headers['x-dsh-upload-id']).toBe('upload-1');
    expect(upload.headers['x-dsh-upload-offset']).toBe('0');
    expect(Buffer.from(upload.raw).toString('hex')).toBe('010203');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Tailscale 模式的 SSE 解码器直接返回明文帧', () => {
  const decode = createSseFrameDecoder();
  expect(decode({ type: 'session/heartbeat' })).toEqual({ type: 'session/heartbeat' });
});

test('主地址不可达时回退到 backupBaseUrls 并回写会话', async () => {
  const server = http.createServer((req, res) => {
    if ((req.url || '').split('?')[0] === '/api/mobile/v1/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, instanceId: 'ts-backup', name: 'backup' }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'not found' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadPort = await freePort();
  const deadUrl = `http://127.0.0.1:${deadPort}`;
  const patches = [];
  const client = new MobileClient(
    {
      ...tailscaleSession(deadUrl),
      backupBaseUrls: [baseUrl],
    },
    { onSessionPatch: patch => patches.push(patch) },
  );
  try {
    const status = await client.status();
    expect(status.instanceId).toBe('ts-backup');
    expect(client.getSession().baseUrl).toBe(baseUrl);
    expect(client.getSession().backupBaseUrls).toEqual([deadUrl]);
    expect(patches[patches.length - 1]).toMatchObject({ baseUrl });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
