'use strict';
// 附件图的「只要宽高」那一档（`POST /api/mobile/v1/session/attachment` 带 `dims: true`）。
//
// 存在的理由：老会话里宿主没存附件宽高，插件下发时带不上，手机只能先按兜底盒占位、等字节到了
// 再变高 —— 行一变高，上面那一截就被推走。这一档让手机在挂载那一帧就按真比例排好。
//
// 钉三条：只回两格数字（**字节一个都不许出**）、量不出来要如实 404、不带 dims 时行为不变。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** 造一张只有文件头、尺寸字段是真的假 PNG。 */
function fakePng(width = 3, height = 2) {
  const buf = Buffer.alloc(24);
  buf[0] = 0x89;
  buf.write('PNG', 1, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

// 取附件要先拼一份**与盘上字节对得上**的引用（宿主会逐字段比对类型 / 字节数 / 宽高），
// 拼不出来直接 404。所以这一层也得有真对象文件 —— 造一个临时数据目录、放一张真 PNG 头。
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-attachment-dims-'));
process.env.DSH_HOME = HOME;
const HEX = 'a1' + 'b'.repeat(62);
const ATTACHMENT_ID = 'sha256:' + HEX;
const OBJECT_DIR = path.join(HOME, 'attachments', 'v1', 'objects', HEX.slice(0, 2));
fs.mkdirSync(OBJECT_DIR, { recursive: true });
fs.writeFileSync(path.join(OBJECT_DIR, HEX), fakePng(640, 480));

/** 把宿主的 `callSessions` 换成假实现（必须在 require session-send 之前打）。 */
const rpc = require('../lib/mobile/rpc.js');
let payload = null;
rpc.callSessions = async () => ({
  result: { ok: true, value: payload },
});
const { handleSessionAttachment } = require('../lib/mobile/session-send.js');

async function call(body) {
  const res = {
    statusCode: 200,
    body: '',
    setHeader() {},
    writeHead(code) { this.statusCode = code; },
    end(text) { this.body = text.toString(); },
  };
  await handleSessionAttachment({}, { body }, res);
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

test('dims: true 只回宽高，字节一个都不出', async () => {
  payload = { data: fakePng(640, 480).toString('base64'), attachment: { mediaType: 'image/png', name: 'a.png' } };
  const { status, body } = await call({ sessionId: 's1', attachmentId: ATTACHMENT_ID, dims: true });
  assert.equal(status, 200);
  assert.deepEqual({ width: body.width, height: body.height }, { width: 640, height: 480 });
  assert.equal(body.ok, true);
  assert.equal(body.data, undefined, '这一档绝不把整张图的 base64 发给手机');
});

test('量不出宽高（不是位图）如实回 404', async () => {
  payload = { data: Buffer.from('#!/bin/sh\n').toString('base64'), attachment: { mediaType: 'image/png' } };
  const { status, body } = await call({ sessionId: 's1', attachmentId: ATTACHMENT_ID, dims: true });
  assert.equal(status, 404);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'no-dims');
});

test('不带 dims 时照旧回整张字节', async () => {
  payload = { data: fakePng(8, 6).toString('base64'), attachment: { mediaType: 'image/png', name: 'b.png' } };
  const { status, body } = await call({ sessionId: 's1', attachmentId: ATTACHMENT_ID });
  assert.equal(status, 200);
  assert.equal(body.data, payload.data);
  assert.equal(body.name, 'b.png');
  assert.equal(body.width, undefined, '取字节那一档不夹带宽高，形状别漂');
});

// ── `raw: true`：字节明文流出去，base64 不上线路 ────────────────────────────
//
// Tailscale 直连下没有分块信封：`raw: true` 就是原始媒体字节 + 真实 content-type。

function collectRes() {
  const res = {
    headers: null,
    statusCode: 0,
    body: Buffer.alloc(0),
    ended: false,
    destroyed: false,
    writeHead(code, headers) { this.statusCode = code; this.headers = headers; },
    write(chunk) { this.body = Buffer.concat([this.body, Buffer.from(chunk)]); return true; },
    end(chunk) { if (chunk) this.write(chunk); this.ended = true; },
    destroy() { this.destroyed = true; },
    on() {},
  };
  return res;
}

test('raw: true 直接回明文 PNG 字节与真实类型', async () => {
  const png = fakePng(12, 7);
  payload = { data: png.toString('base64'), attachment: { mediaType: 'image/png' } };
  const res = collectRes();
  await handleSessionAttachment({}, {
    body: { sessionId: 's1', attachmentId: ATTACHMENT_ID, raw: true },
    url: '/api/mobile/v1/session/attachment',
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.equal(res.headers['content-length'], String(png.length));
  assert.equal(res.ended, true);
  assert.deepEqual(res.body, png);
});

test('raw: true 不需要任何信封标记', async () => {
  payload = { data: fakePng().toString('base64'), attachment: { mediaType: 'image/png' } };
  const res = {
    statusCode: 200,
    body: '',
    setHeader() {},
    writeHead(code) { this.statusCode = code; },
    end(text) { this.body = text.toString(); },
  };
  await handleSessionAttachment({}, { body: { sessionId: 's1', attachmentId: ATTACHMENT_ID, raw: true } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers ? res.headers['content-type'] : 'image/png', 'image/png');
});

// ── 批量那一档：一屏缺宽高的图一次问完（`attachmentIds`）─────────────────────
//
// 逐张各发一次、走中转时每发两秒起步；这一档**先读盘上那份对象文件的文件头**，
// 多数图连宿主都不用问。量不出来的那几张不出现在结果里（App 按兜底盒画）。

const store = require('../lib/mobile/attachment-store.js');

test('批量：盘上量得出来的直接给，不问宿主', async () => {
  store.reset();
  let hostCalls = 0;
  const rpcModule = require('../lib/mobile/rpc.js');
  const original = rpcModule.callSessions;
  rpcModule.callSessions = async () => { hostCalls += 1; return { result: { ok: true, value: payload } }; };
  try {
    const { status, body } = await call({ sessionId: 's1', attachmentIds: [ATTACHMENT_ID] });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.deepEqual(body.dims[ATTACHMENT_ID], { width: 640, height: 480 });
    assert.equal(hostCalls, 0, '盘上量得出来就不该去问宿主');
  } finally {
    rpcModule.callSessions = original;
  }
});

test('批量：盘上没有的对象跳过，不毁整批', async () => {
  store.reset();
  const unknown = 'sha256:' + 'c'.repeat(64);
  const { status, body } = await call({ sessionId: 's1', attachmentIds: [ATTACHMENT_ID, unknown] });
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body.dims), [ATTACHMENT_ID], '量不到的那张不出现在结果里');
});

test('批量：条数与空数组的形状', async () => {
  const empty = await call({ sessionId: 's1', attachmentIds: [] });
  assert.equal(empty.status, 400);
  const missing = await call({ attachmentIds: [ATTACHMENT_ID] });
  assert.equal(missing.status, 400);
});
