'use strict';

/**
 * GET /announcements：宿主侧 announcements.json；默认空列表、过期过滤、字段归一、排序，
 * 状态里 announcementsFile 可覆盖路径。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  announcementsFileOf,
  handleAnnouncements,
  readAnnouncements,
  selectAnnouncements,
} = require(path.join(__dirname, '..', 'lib/mobile/announcements.js'));

function fakeRes() {
  const res = { status: 0, raw: '', headersSent: false, writableEnded: false };
  res.writeHead = (status) => { res.status = status; res.headersSent = true; };
  res.setHeader = () => {};
  res.write = () => true;
  res.end = (chunk) => { res.raw = String(chunk == null ? '' : chunk); res.writableEnded = true; };
  return res;
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-announcements-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('默认文件路径为 $DSH_HOME/announcements.json，状态配置可覆盖', () => {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = '/tmp/custom-dsh-home';
  try {
    assert.equal(announcementsFileOf({}), path.join('/tmp/custom-dsh-home', 'announcements.json'));
    assert.equal(announcementsFileOf({ announcementsFile: '/var/lib/ann.json' }), '/var/lib/ann.json');
    assert.equal(announcementsFileOf({ announcementsFile: '   ' }), path.join('/tmp/custom-dsh-home', 'announcements.json'));
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});

test('文件不存在 / 畸形 JSON：空列表，不报错', () => {
  withTempDir((dir) => {
    assert.deepEqual(readAnnouncements({ announcementsFile: path.join(dir, 'missing.json') }, Date.now()), []);
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{not json');
    assert.deepEqual(readAnnouncements({ announcementsFile: bad }, Date.now()), []);
    const wrongShape = path.join(dir, 'shape.json');
    fs.writeFileSync(wrongShape, JSON.stringify({ nope: true }));
    assert.deepEqual(readAnnouncements({ announcementsFile: wrongShape }, Date.now()), []);
  });
});

test('过期过滤、排序（publishedAt 降序）、去重、坏条目丢弃、字段白名单', () => {
  const now = 1_700_000_000_000;
  const items = selectAnnouncements([
    { id: 'a', title: '旧', body: 'b', publishedAt: now - 10_000, expiresAt: now + 1000, url: 'https://example.com/a', level: 'info' },
    { id: 'b', title: '新', body: 'b', publishedAt: now - 1000, expiresAt: now + 1000 },
    { id: 'expired', title: '过期', body: 'b', publishedAt: now - 5000, expiresAt: now - 1 },
    { id: 'b', title: '重复', body: 'dup', publishedAt: now },
    { id: '', title: '无 id', body: 'b', publishedAt: now },
    { id: 'no-title', body: 'b', publishedAt: now },
    { id: 'bad-time', title: '坏时间', body: 'b', publishedAt: 'not-a-date' },
    { id: 'iso', title: 'ISO', body: 'b', publishedAt: new Date(now - 2000).toISOString(), url: 'javascript:alert(1)' },
    { id: 'full', title: '完整', body: '正文', publishedAt: now - 3000, expiresAt: new Date(now + 5000).toISOString(), level: 'warning', extra: 'dropped' },
  ], now);
  assert.deepEqual(items.map((item) => item.id), ['b', 'iso', 'full', 'a']);
  assert.deepEqual(items[0], { id: 'b', title: '新', body: 'b', publishedAt: now - 1000, expiresAt: now + 1000 });
  assert.equal('url' in items[1], false, 'javascript: 链接被丢弃');
  assert.deepEqual(items[2], {
    id: 'full', title: '完整', body: '正文', publishedAt: now - 3000, expiresAt: now + 5000, level: 'warning',
  });
  assert.equal(items[3].url, 'https://example.com/a');
  assert.equal('extra' in items[2], false);
});

test('handleAnnouncements：200 {ok, items}，状态配置的文件内容原样归一下发', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'announcements.json');
    const now = Date.now();
    fs.writeFileSync(file, JSON.stringify({
      items: [
        { id: 'n1', title: '公告', body: '正文', publishedAt: now - 1000, expiresAt: now + 60_000 },
        { id: 'old', title: '过期', body: 'x', publishedAt: now - 1000, expiresAt: now - 1 },
      ],
    }));
    const res = fakeRes();
    await handleAnnouncements({ announcementsFile: file }, {}, res);
    assert.equal(res.status, 200);
    const body = JSON.parse(res.raw);
    assert.equal(body.ok, true);
    assert.deepEqual(body.items.map((item) => item.id), ['n1']);

    const emptyRes = fakeRes();
    await handleAnnouncements({ announcementsFile: path.join(dir, 'none.json') }, {}, emptyRes);
    assert.deepEqual(JSON.parse(emptyRes.raw), { ok: true, items: [] });
  });
});
