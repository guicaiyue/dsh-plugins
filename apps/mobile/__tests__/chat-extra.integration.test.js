/**
 * 聊天增强数据层集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * /session/turn-outline（轮次导航）与 /session/write-body（回答落成文件）的
 * 响应形状、搜索/分页/游标、路径解析、允许区与错误码。
 */
/* eslint-env node */

const {
  freePort,
  startMockHost,
  tailscaleSession,
} = require('../../../packages/test-fixtures/mobile-test-helpers.cjs');

const { MobileClient } = require('../src/api/client.ts');
const { utf8Decode } = require('../src/core/bytes.ts');

jest.setTimeout(30000);

const WORKSPACE = '/mock/workspace';
const DOCS = '/mock/docs';

describe('chat extra mock integration', () => {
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

  describe('turn-outline', () => {
    test('default page derives turns from session messages', async () => {
      const body = await client.turnOutline('s-1');
      expect(body).toMatchObject({
        ok: true,
        available: true,
        total: 2,
        hasMore: false,
        nextCursor: 1,
        asOfSeq: 4,
      });
      expect(body.turns).toHaveLength(2);
      expect(body.turns[0]).toMatchObject({ turn: 0, seq: 2, prompt: '' });
      expect(body.turns[0].response).toContain('## 富文本渲染');
      expect(body.turns[0].response).toContain('这一轮的产物包含');
      expect(body.turns[1]).toEqual({
        turn: 1,
        seq: 4,
        prompt: '请梳理这一轮的过程步骤',
        response: '',
      });
      expect(body.turns.map(item => item.turn)).toEqual([0, 1]);
    });

    test('history session exposes all turns in ascending order', async () => {
      const body = await client.turnOutline('s-history');
      expect(body.total).toBe(35);
      expect(body.turns).toHaveLength(35);
      expect(body.hasMore).toBe(false);
      expect(body.nextCursor).toBe(34);
      expect(body.asOfSeq).toBe(69);
      expect(body.turns[0]).toEqual({
        turn: 0,
        seq: 0,
        prompt: '历史消息 1',
        response: '历史消息 2',
      });
      expect(body.turns[34]).toEqual({
        turn: 34,
        seq: 68,
        prompt: '历史消息 69',
        response: '历史消息 70',
      });
      expect(body.turns.map(item => item.turn)).toEqual(
        Array.from({ length: 35 }, (_, index) => index),
      );
    });

    test('limit and cursor paginate by turn number', async () => {
      const first = await client.turnOutline('s-history', { limit: 5 });
      expect(first.turns.map(item => item.turn)).toEqual([0, 1, 2, 3, 4]);
      expect(first.total).toBe(35);
      expect(first.hasMore).toBe(true);
      expect(first.nextCursor).toBe(4);

      const second = await client.turnOutline('s-history', {
        limit: 5,
        cursor: first.nextCursor,
      });
      expect(second.turns.map(item => item.turn)).toEqual([5, 6, 7, 8, 9]);
      expect(second.hasMore).toBe(true);
      expect(second.nextCursor).toBe(9);

      const tail = await client.turnOutline('s-history', {
        limit: 5,
        cursor: 30,
      });
      expect(tail.turns.map(item => item.turn)).toEqual([31, 32, 33, 34]);
      expect(tail.hasMore).toBe(false);
      expect(tail.nextCursor).toBe(34);

      const last = await client.turnOutline('s-history', {
        limit: 5,
        cursor: 29,
      });
      expect(last.turns.map(item => item.turn)).toEqual([30, 31, 32, 33, 34]);
      expect(last.hasMore).toBe(false);
      expect(last.nextCursor).toBe(34);

      const empty = await client.turnOutline('s-history', { cursor: 34 });
      expect(empty.turns).toEqual([]);
      expect(empty.hasMore).toBe(false);
      expect(empty.nextCursor).toBe(34);
      expect(empty.total).toBe(35);

      const beyond = await client.turnOutline('s-history', { cursor: 999 });
      expect(beyond.turns).toEqual([]);
      expect(beyond.nextCursor).toBe(999);
    });

    test('limit defaults to 100 and clamps to 1..200', async () => {
      const zero = await client.turnOutline('s-history', { limit: 0 });
      expect(zero.turns.map(item => item.turn)).toEqual([0]);
      expect(zero.hasMore).toBe(true);
      expect(zero.nextCursor).toBe(0);

      const huge = await client.turnOutline('s-history', { limit: 999 });
      expect(huge.turns).toHaveLength(35);
      expect(huge.hasMore).toBe(false);
      expect(huge.nextCursor).toBe(34);
    });

    test('q searches prompt/response text case-insensitively and numeric turns exactly', async () => {
      const text = await client.turnOutline('s-history', { q: '历史消息 33' });
      expect(text.total).toBe(1);
      expect(text.turns).toHaveLength(1);
      expect(text.turns[0]).toMatchObject({
        turn: 16,
        seq: 32,
        prompt: '历史消息 33',
        response: '历史消息 34',
      });
      expect(text.nextCursor).toBe(16);

      const numeric = await client.turnOutline('s-history', { q: '16' });
      expect(numeric.total).toBe(1);
      expect(numeric.turns.map(item => item.turn)).toEqual([16]);

      const zero = await client.turnOutline('s-history', { q: '0' });
      expect(zero.total).toBe(1);
      expect(zero.turns[0].turn).toBe(0);

      const caseFold = await client.turnOutline('s-1', { q: 'MOCK' });
      expect(caseFold.total).toBe(1);
      expect(caseFold.turns[0].turn).toBe(0);
      expect(caseFold.turns[0].response).toContain('Mock');

      const blank = await client.turnOutline('s-history', { q: '   ' });
      expect(blank.total).toBe(35);
    });

    test('empty search result returns empty page and preserves cursor', async () => {
      const none = await client.turnOutline('s-history', {
        q: '不存在的关键词',
      });
      expect(none).toMatchObject({
        ok: true,
        available: true,
        total: 0,
        turns: [],
        hasMore: false,
        nextCursor: null,
      });

      const withCursor = await client.turnOutline('s-history', {
        q: '不存在的关键词',
        cursor: 5,
      });
      expect(withCursor.turns).toEqual([]);
      expect(withCursor.nextCursor).toBe(5);
    });

    test('rejects missing sessionId and unknown sessions', async () => {
      await expect(client.turnOutline('')).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      });
      await expect(client.turnOutline('missing-session')).rejects.toMatchObject({
        status: 404,
        code: 'session-not-found',
      });
    });
  });

  describe('write-body', () => {
    test('writes markdown and text at absolute paths and shows up in listing/read', async () => {
      const markdownPath = `${WORKSPACE}/chat-answer.md`;
      const markdown = '# 回答\n\n正文段落。\n';
      const markdownBytes = Buffer.byteLength(markdown, 'utf8');
      const writtenMarkdown = await client.writeBody(
        's-1',
        markdownPath,
        markdown,
        'markdown',
      );
      expect(writtenMarkdown).toEqual({
        ok: true,
        path: markdownPath,
        created: true,
        overwritten: false,
        bytes: markdownBytes,
        format: 'markdown',
        mediaType: 'text/markdown; charset=utf-8',
      });

      const readMarkdown = await client.fileRead(markdownPath);
      expect(utf8Decode(readMarkdown.bytes)).toBe(markdown);
      expect(readMarkdown.size).toBe(markdownBytes);
      expect(await client.fileStat(markdownPath)).toEqual({
        size: markdownBytes,
      });

      const listing = await client.directoryListing(WORKSPACE);
      expect(
        listing.listing.entries.find(entry => entry.name === 'chat-answer.md'),
      ).toMatchObject({
        kind: 'file',
        hidden: false,
        path: markdownPath,
        size: markdownBytes,
      });

      const textPath = `${DOCS}/chat-answer.txt`;
      const text = '纯文本回答\n第二行';
      const textBytes = Buffer.byteLength(text, 'utf8');
      const writtenText = await client.writeBody('s-1', textPath, text);
      expect(writtenText).toEqual({
        ok: true,
        path: textPath,
        created: true,
        overwritten: false,
        bytes: textBytes,
        format: 'text',
        mediaType: 'text/plain; charset=utf-8',
      });
      expect(utf8Decode((await client.fileRead(textPath)).bytes)).toBe(text);
      const docsListing = await client.directoryListing(DOCS);
      expect(
        docsListing.listing.entries.find(
          entry => entry.name === 'chat-answer.txt',
        ),
      ).toMatchObject({ kind: 'file', path: textPath, size: textBytes });
    });

    test('resolves relative paths against session cwd and honors overwrite', async () => {
      const relative = 'relative-answer.md';
      const target = `${WORKSPACE}/${relative}`;
      const first = await client.writeBody('s-1', relative, '第一版\n', 'markdown');
      expect(first).toMatchObject({
        ok: true,
        path: target,
        created: true,
        overwritten: false,
        bytes: Buffer.byteLength('第一版\n', 'utf8'),
        mediaType: 'text/markdown; charset=utf-8',
      });
      expect(utf8Decode((await client.fileRead(target)).bytes)).toBe('第一版\n');

      await expect(
        client.writeBody('s-1', relative, '第二版\n', 'markdown'),
      ).rejects.toMatchObject({ status: 409, code: 'file-exists' });
      expect(utf8Decode((await client.fileRead(target)).bytes)).toBe('第一版\n');

      const second = await client.writeBody(
        's-1',
        relative,
        '第二版\n',
        'markdown',
        true,
      );
      expect(second).toEqual({
        ok: true,
        path: target,
        created: false,
        overwritten: true,
        bytes: Buffer.byteLength('第二版\n', 'utf8'),
        format: 'markdown',
        mediaType: 'text/markdown; charset=utf-8',
      });
      expect(utf8Decode((await client.fileRead(target)).bytes)).toBe('第二版\n');
      expect(
        await client.fileStat(target),
      ).toEqual({ size: Buffer.byteLength('第二版\n', 'utf8') });

      const fromHistory = await client.writeBody(
        's-history',
        'history-relative.txt',
        'ok',
      );
      expect(fromHistory.path).toBe(`${WORKSPACE}/history-relative.txt`);

      await expect(
        client.writeBody('missing-session', 'no-cwd.txt', 'x'),
      ).rejects.toMatchObject({ status: 409, code: 'no-cwd' });
    });

    test('validates sessionId, path, content and format', async () => {
      await expect(
        client.writeBody('', `${WORKSPACE}/bad-session.txt`, 'x'),
      ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
      await expect(
        client.writeBody('s-1', '', 'x'),
      ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
      await expect(
        client.writeBody('s-1', `${WORKSPACE}/bad-content.txt`, null),
      ).rejects.toMatchObject({ status: 400, code: 'invalid-content' });
      await expect(
        client.writeBody('s-1', `${WORKSPACE}/bad-content.txt`, 42),
      ).rejects.toMatchObject({ status: 400, code: 'invalid-content' });
      await expect(
        client.writeBody('s-1', `${WORKSPACE}/bad-format.txt`, 'x', 'html'),
      ).rejects.toMatchObject({ status: 400, code: 'invalid-format' });
      await expect(
        client.fileRead(`${WORKSPACE}/bad-content.txt`),
      ).rejects.toMatchObject({ status: 404, code: 'missing' });
    });

    test('rejects outside paths, missing parents, directories and oversized content', async () => {
      await expect(
        client.writeBody('s-1', '/etc/answer.md', 'x'),
      ).rejects.toMatchObject({ status: 403, code: 'outside-allowed' });
      await expect(
        client.writeBody('s-1', '../escape.md', 'x'),
      ).rejects.toMatchObject({ status: 403, code: 'outside-allowed' });
      await expect(
        client.writeBody('s-1', `${WORKSPACE}/no-such-dir/answer.md`, 'x'),
      ).rejects.toMatchObject({ status: 404, code: 'parent-missing' });
      await expect(
        client.writeBody('s-1', `${WORKSPACE}/artifacts`, 'x'),
      ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
      await expect(
        client.writeBody(
          's-1',
          `${WORKSPACE}/too-large.txt`,
          'x'.repeat(256 * 1024 + 1),
        ),
      ).rejects.toMatchObject({ status: 413, code: 'too-large' });
      await expect(
        client.fileRead(`${WORKSPACE}/too-large.txt`),
      ).rejects.toMatchObject({ status: 404, code: 'missing' });
    });
  });
});
