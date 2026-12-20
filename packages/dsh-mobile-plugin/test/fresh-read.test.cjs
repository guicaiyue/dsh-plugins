'use strict';

/**
 * 写操作之后的刷新必须「读己所写」：`?fresh=1` 跳过所有代读副本（真机回归）。
 *
 * 坏的不是宿主写入、也不是宿主缓存，而是**这次刷新走的是代读副本**：sidecar 的镜像快照
 * （桌面每 500ms 推一次）挡在任何回源之前，写后刷新会拿到镜像里尚未更新的那一行，一直到
 * 下一次轮询才消失。
 *
 * 修法：写后刷新带 `?fresh=1`，两端都跳过副本直接回源（见 lib/shared/fresh-request.js）——
 * tunnel 的镜像拦截，以及宿主插件的 10s 列表缓存。轮询/首屏/下拉刷新不带这个
 * 标记，快路径照旧。
 *
 * 本测试驱动真实的 handleSessions，不转写实现。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Readable } = require('node:stream');

const { isFreshRequest } = require('../lib/shared/fresh-request.js');
const { handleSessions } = require('../lib/mobile/sessions.js');

const ROOT = path.join(__dirname, '..');
const readSource = (relative) => {
  try { return fs.readFileSync(path.join(ROOT, relative), 'utf8'); } catch { return ''; }
};

// ---------------------------------------------------------------------------
// 1. 标记本身的判定：必须是完整的 fresh=1，不能把别的 query 误判进来
// ---------------------------------------------------------------------------

test('isFreshRequest 只认完整的 fresh=1', () => {
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?fresh=1'), true);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?a=1&fresh=1'), true);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?fresh=1&b=2'), true);
  assert.equal(isFreshRequest('?fresh=1'), true);

  assert.equal(isFreshRequest('/api/mobile/v1/sessions'), false);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?fresh=0'), false);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?afresh=1'), false);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?nofresh=1'), false);
  assert.equal(isFreshRequest('/api/mobile/v1/sessions?fresh=10'), false);
  assert.equal(isFreshRequest(undefined), false);
  assert.equal(isFreshRequest(null), false);
});

// ---------------------------------------------------------------------------
// 2. 宿主插件那层 10s 列表缓存：fresh 请求必须跳过它
// ---------------------------------------------------------------------------

function mkSession(sessionId, title, cwd, updatedAt) {
  // 标题来自宿主摘要的 projections.values.title（见 sessions.js 的 listTitle），不是顶层字段。
  return { sessionId, cwd, updatedAt, running: false, blank: false, projections: { values: { title } } };
}

function makeReq(body, deviceHeader, url) {
  const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  req.headers = {};
  if (deviceHeader) req.headers['x-dsh-device'] = deviceHeader;
  req.url = url || '/api/mobile/v1/sessions';
  return req;
}

function makeRes() {
  const res = { status: null, body: null };
  res.writeHead = (status) => { res.status = status; };
  res.end = (payload) => { res.body = JSON.parse(payload); };
  return res;
}

function makeCtx() {
  const state = {
    items: [
      mkSession('session-a', '旧标题', '/ws/a', 2000),
      mkSession('session-kept', '留下的会话', '/ws/a', 1000),
    ],
  };
  return {
    state,
    apiProxy: {
      sessions: {
        list: async () => ({ result: { ok: true, value: { items: state.items } } }),
        history: async () => ({ result: { ok: true, value: { events: [] } } }),
      },
      workspace: {
        list: async () => ({ result: { ok: true, value: { items: [], archivedSessionIds: [] } } }),
      },
    },
  };
}

async function readSessions(ctx, url, deviceKey) {
  const res = makeRes();
  await handleSessions(ctx, makeReq({}, deviceKey, url), res);
  assert.equal(res.status, 200, `GET ${url} 应返回 200，实际 ${res.status}`);
  return res.body;
}

const titlesOf = (body) => body.items.map(item => item.title);

test('宿主 10s 列表缓存：普通读拿缓存，?fresh=1 直接回源', async () => {
  const ctx = makeCtx();
  assert.deepEqual(titlesOf(await readSessions(ctx, '/api/mobile/v1/sessions')), ['旧标题', '留下的会话']);

  // 绕过 handler 直接改宿主数据：模拟「写入已在别处完成」。
  ctx.state.items = [mkSession('session-a', '宿主已改', '/ws/a', 2000), ctx.state.items[1]];

  // 普通读落在 10s 窗口内 → 还是旧值（证明这层缓存真的在挡）。
  assert.deepEqual(titlesOf(await readSessions(ctx, '/api/mobile/v1/sessions')), ['旧标题', '留下的会话']);

  // 写后刷新 → 必须看到宿主的最新状态。
  assert.deepEqual(titlesOf(await readSessions(ctx, '/api/mobile/v1/sessions?fresh=1')), ['宿主已改', '留下的会话']);
});

test('宿主缓存：?fresh=1 也不搭在途构建的车', async () => {
  const ctx = makeCtx();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  // 关键：把「调用当刻」的宿主状态冻结下来。否则等在途构建醒来时再去读 state.items，
  // 它也会读到新值，这条测试就变成了假通过（正是它第一次跑成 3004ms 的原因）。
  ctx.apiProxy.sessions.list = async () => {
    calls += 1;
    const captured = ctx.state.items;
    if (calls === 1) await gate;
    return { result: { ok: true, value: { items: captured } } };
  };
  const bail = setTimeout(() => release(), 5000);   // 兜底：断言失败也要放行，否则挂到超时

  const inFlight = readSessions(ctx, '/api/mobile/v1/sessions');   // 起飞（冻结的是旧 items）
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  ctx.state.items = [mkSession('session-a', '宿主已改', '/ws/a', 2000), ctx.state.items[1]];

  // 在途构建还挂着（读到的是改动前的旧数据），fresh 读必须自己重建、当场给出新值。
  const raced = await Promise.race([
    readSessions(ctx, '/api/mobile/v1/sessions?fresh=1').then(body => ({ done: true, titles: titlesOf(body) })),
    new Promise((resolve) => { setTimeout(() => resolve({ done: false, titles: null }), 1000); }),
  ]);
  clearTimeout(bail);
  release();
  const inFlightBody = await inFlight;

  assert.deepEqual(raced, { done: true, titles: ['宿主已改', '留下的会话'] }, 'fresh 读不能等在途构建（否则会把旧列表再显示一遍）');
  // 对照：挂在途的那次构建读到的确实是改动前的旧数据——说明上面那条不是「本来就没有在途」。
  assert.deepEqual(titlesOf(inFlightBody), ['旧标题', '留下的会话']);
});

// ---------------------------------------------------------------------------
// 4. 另外几处源码契约：中转隧道（公网那条路）与宿主 handler
// ---------------------------------------------------------------------------

test('中转隧道的镜像拦截也认 fresh 标记', () => {
  const tunnel = readSource('lib/relay/tunnel.js');
  assert.match(tunnel, /const \{ isFreshRequest \} = require\('\.\.\/shared\/fresh-request'\)/);
  assert.match(tunnel, /this\.readSnapshot && !isFreshRequest\(msg\.path\)/, '隧道侧必须跳过镜像');
});

test('宿主 handler 接了 fresh 标记', () => {
  const sessions = readSource('lib/mobile/sessions.js');
  assert.match(sessions, /const \{ isFreshRequest \} = require\('\.\.\/shared\/fresh-request'\)/);
  assert.match(sessions, /const wantFresh = isFreshRequest\(req\.url\);/);
  // `?archived=1`（App 的「只看已归档」筛选）取的是同一批会话的另一个子集，与默认视图
  // 共用全局投影会串味；fresh 与归档子集都不走默认投影。
  assert.match(sessions, /const snapshotEligible = !wantFresh && !archivedOnly && !page;/, 'fresh 读（与只看已归档）必须跳过全局投影');
  assert.match(sessions, /if \(wantFresh\) \{[\s\S]{0,200}?invalidateSessionListSnapshot\(ctx\);/, 'fresh 必须先作废旧投影再重建');
  assert.match(sessions, /if \(!wantFresh && projection\.buildPromise\) \{/, 'fresh 读不能搭旧的在途构建');
  assert.match(sessions, /if \(projection\.valid && projection\.rows\) \{/, '默认读命中投影时直接下发');
});

test('协议 v2 的读不许走镜像快照捷径（那条路不封信封、也不验信封）', () => {
  // 2026-10-24 现场：加密会话的列表 / 工作区 / 消息 / 统计全部由工人从快照直接回，
  // 绕开了主进程的守卫 —— 响应明文过中转，而且 App 收到明文只是安静降级。
  const worker = readSource('lib/sidecar-facade-worker.cjs');
  assert.match(worker, /info\.headers/, '工人侧必须能看到请求头');
  assert.match(worker, /x-dsh-proto/i, '按协议版本判');
  assert.match(worker, /=== '2'\) return null/, 'v2 必须回源主进程');
  const tunnel = readSource('lib/relay/tunnel.js');
  assert.match(tunnel, /readSnapshot\(\{ method: msg\.method, path: msg\.path, headers: msg\.headers \}\)/, '中转侧同样');
});
