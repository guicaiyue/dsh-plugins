/**
 * 文件浏览器数据层集成测试：自包含启动 Tailscale 明文模式 mock-host.cjs 验证
 * /directory/listing 与 /file/{read,stat,create,delete,rename} 的返回形状、
 * 授权区/缺失/非目录错误、分块区间读取，以及写操作后 listing/read 的同步更新。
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

describe('files mock integration', () => {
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

  test('directoryListing defaults to the mock workspace', async () => {
    const body = await client.directoryListing();
    expect(body.ok).toBe(true);
    expect(body.listing.path).toBe(WORKSPACE);
    expect(body.listing.home).toBe('/mock');
    expect(body.listing.truncated).toBe(false);
    expect(body.listing.crumbs).toEqual([
      { name: '/', path: '/', hidden: false },
      { name: 'mock', path: '/mock', hidden: false },
      { name: 'workspace', path: '/mock/workspace', hidden: false },
    ]);
    expect(body.listing.entries.map(entry => entry.name)).toEqual([
      '.env',
      '.gitignore',
      'artifacts',
      'empty.txt',
      'notes.txt',
      'README.md',
      'src',
      'tests',
    ]);
  });

  test('listing rows carry kind, size, modified and hidden flags', async () => {
    const body = await client.directoryListing(WORKSPACE, 's-1');
    const byName = new Map(body.listing.entries.map(entry => [entry.name, entry]));
    expect(byName.get('.env')).toMatchObject({
      kind: 'file',
      hidden: true,
      path: `${WORKSPACE}/.env`,
      size: 11,
    });
    expect(byName.get('.env').modified).toEqual(expect.any(Number));
    expect(byName.get('artifacts')).toMatchObject({
      kind: 'folder',
      hidden: false,
      path: `${WORKSPACE}/artifacts`,
    });
    expect(byName.get('artifacts')).not.toHaveProperty('size');
    expect(byName.get('README.md')).toMatchObject({
      kind: 'file',
      hidden: false,
      size: Buffer.byteLength(
        '# Mock 工作区\n\n这是右栏文件浏览器用来联调的 README 示例文件。\n\n- 文本预览\n- 分块读取\n',
        'utf8',
      ),
    });
    expect(byName.get('README.md').modified).toEqual(expect.any(Number));
    expect(byName.get('empty.txt').size).toBe(0);
  });

  test('listing subdirectories and the mock root', async () => {
    const artifacts = await client.directoryListing(`${WORKSPACE}/artifacts`);
    expect(artifacts.listing.path).toBe(`${WORKSPACE}/artifacts`);
    expect(artifacts.listing.entries.map(entry => entry.name)).toEqual([
      'empty.txt',
      'release-notes.md',
      'release.bin',
      'screenshot.png',
    ]);
    const png = artifacts.listing.entries.find(
      entry => entry.name === 'screenshot.png',
    );
    expect(png).toMatchObject({
      kind: 'file',
      hidden: false,
      size: 267,
    });

    const src = await client.directoryListing(`${WORKSPACE}/src`);
    expect(src.listing.entries.map(entry => entry.name)).toEqual(['app.ts']);
    expect(src.listing.crumbs.map(crumb => crumb.name)).toEqual([
      '/',
      'mock',
      'workspace',
      'src',
    ]);

    const root = await client.directoryListing('/mock');
    expect(root.listing.entries.map(entry => entry.name)).toEqual([
      'docs',
      'workspace',
    ]);
    expect(root.listing.entries.every(entry => entry.kind === 'folder')).toBe(
      true,
    );
  });

  test('listing rejects missing, non-directory, outside and relative paths', async () => {
    await expect(
      client.directoryListing(`${WORKSPACE}/no-such-dir`),
    ).rejects.toMatchObject({ status: 404, code: 'not-found' });
    await expect(
      client.directoryListing(`${WORKSPACE}/README.md`),
    ).rejects.toMatchObject({ status: 400, code: 'not-directory' });
    await expect(client.directoryListing('/etc')).rejects.toMatchObject({
      status: 403,
      code: 'outside-allowed',
    });
    await expect(
      client.directoryListing('mock/workspace'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });

  test('fileRead returns text, PNG and binary bytes with matching metadata', async () => {
    const readme = await client.fileRead(`${WORKSPACE}/README.md`, 's-1');
    const stat = await client.fileStat(`${WORKSPACE}/README.md`, 's-1');
    expect(readme.bytes).toBeInstanceOf(Uint8Array);
    expect(readme.bytes.length).toBe(stat.size);
    expect(readme.size).toBe(stat.size);
    expect(readme.contentType).toBe('text/plain; charset=utf-8');
    expect(utf8Decode(readme.bytes)).toContain('# Mock 工作区');

    const png = await client.fileRead(
      `${WORKSPACE}/artifacts/screenshot.png`,
    );
    expect(png.contentType).toBe('image/png');
    expect(png.size).toBe(267);
    expect(Array.from(png.bytes.slice(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const bin = await client.fileRead(`${WORKSPACE}/artifacts/release.bin`);
    expect(bin.contentType).toBe('application/octet-stream');
    expect(bin.size).toBe(13);
    expect(Array.from(bin.bytes)).toEqual([
      0, 1, 2, 3, 4, 255, 254, 0, 16, 32, 64, 128, 0,
    ]);

    const empty = await client.fileRead(`${WORKSPACE}/empty.txt`);
    expect(empty.contentType).toBe('text/plain; charset=utf-8');
    expect(empty.size).toBe(0);
    expect(empty.bytes.length).toBe(0);
  });

  test('fileRead supports offset and length ranges', async () => {
    const full = await client.fileRead(`${WORKSPACE}/artifacts/release.bin`);
    const slice = await client.fileRead(
      `${WORKSPACE}/artifacts/release.bin`,
      undefined,
      3,
      4,
    );
    expect(Array.from(slice.bytes)).toEqual([3, 4, 255, 254]);
    expect(slice.size).toBe(full.size);
    expect(slice.contentType).toBe('application/octet-stream');

    const readme = await client.fileRead(`${WORKSPACE}/README.md`);
    const head = await client.fileRead(`${WORKSPACE}/README.md`, undefined, 0, 8);
    expect(Array.from(head.bytes)).toEqual(Array.from(readme.bytes.slice(0, 8)));

    await expect(
      client.fileRead(`${WORKSPACE}/artifacts/release.bin`, undefined, 99, 4),
    ).rejects.toMatchObject({ status: 400, code: 'bad-range' });
    await expect(
      client.fileRead(`${WORKSPACE}/artifacts/release.bin`, undefined, -1, 4),
    ).rejects.toMatchObject({ status: 400, code: 'bad-offset' });
    await expect(
      client.fileRead(`${WORKSPACE}/artifacts/release.bin`, undefined, 0, 0),
    ).rejects.toMatchObject({ status: 400, code: 'bad-length' });
  });

  test('fileRead rejects missing, directory, outside and relative paths', async () => {
    await expect(
      client.fileRead(`${WORKSPACE}/no-such-file.txt`),
    ).rejects.toMatchObject({ status: 404, code: 'missing' });
    await expect(
      client.fileRead(`${WORKSPACE}/artifacts`),
    ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
    await expect(client.fileRead('/etc/passwd')).rejects.toMatchObject({
      status: 403,
      code: 'outside-allowed',
    });
    await expect(client.fileRead('README.md')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
    await expect(client.fileRead('')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
  });

  test('fileStat mirrors read permissions and returns the byte size', async () => {
    expect(await client.fileStat(`${WORKSPACE}/README.md`)).toEqual({
      size: Buffer.byteLength(
        '# Mock 工作区\n\n这是右栏文件浏览器用来联调的 README 示例文件。\n\n- 文本预览\n- 分块读取\n',
        'utf8',
      ),
    });
    await expect(
      client.fileStat(`${WORKSPACE}/artifacts`),
    ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
    await expect(
      client.fileStat(`${WORKSPACE}/missing.txt`),
    ).rejects.toMatchObject({ status: 404, code: 'missing' });
    await expect(client.fileStat('/etc/passwd')).rejects.toMatchObject({
      status: 403,
      code: 'outside-allowed',
    });
    await expect(client.fileStat('README.md')).rejects.toMatchObject({
      status: 400,
      code: 'bad-request',
    });
  });

  test('fileCreate writes a new file that shows up in listing and read', async () => {
    const target = `${WORKSPACE}/created.txt`;
    const created = await client.fileCreate(target, 'hello\n', 's-1');
    expect(created).toEqual({
      ok: true,
      path: target,
      created: true,
      overwritten: false,
      bytes: 6,
    });

    const listing = await client.directoryListing(WORKSPACE);
    const row = listing.listing.entries.find(entry => entry.name === 'created.txt');
    expect(row).toMatchObject({
      kind: 'file',
      hidden: false,
      path: target,
      size: 6,
    });
    expect(row.modified).toEqual(expect.any(Number));
    expect(
      listing.listing.entries.map(entry => entry.name),
    ).toEqual(
      [...listing.listing.entries.map(entry => entry.name)].sort((a, b) => {
        const folded = a.localeCompare(b, undefined, { sensitivity: 'base' });
        if (folded !== 0) {
          return folded;
        }
        return a < b ? -1 : a > b ? 1 : 0;
      }),
    );

    const read = await client.fileRead(target);
    expect(utf8Decode(read.bytes)).toBe('hello\n');
    expect(read.size).toBe(6);
    expect(await client.fileStat(target)).toEqual({ size: 6 });

    const emptyPath = `${WORKSPACE}/created-empty.txt`;
    const empty = await client.fileCreate(emptyPath);
    expect(empty).toMatchObject({
      ok: true,
      path: emptyPath,
      created: true,
      overwritten: false,
      bytes: 0,
    });
    expect((await client.fileRead(emptyPath)).size).toBe(0);

    await expect(
      client.fileCreate(target, 'again'),
    ).rejects.toMatchObject({ status: 409, code: 'file-exists' });
  });

  test('fileCreate rejects missing parent, directory target and outside paths', async () => {
    await expect(
      client.fileCreate(`${WORKSPACE}/no-such-dir/x.txt`, 'x'),
    ).rejects.toMatchObject({ status: 404, code: 'parent-missing' });
    await expect(
      client.fileCreate(`${WORKSPACE}/artifacts`, 'x'),
    ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
    await expect(
      client.fileCreate('/etc/created.txt', 'x'),
    ).rejects.toMatchObject({ status: 403, code: 'outside-allowed' });
    await expect(
      client.fileCreate('relative.txt', 'x'),
    ).rejects.toMatchObject({ status: 400, code: 'bad-request' });
  });

  test('fileRename renames, handles same-name and overwrite, validates names', async () => {
    const source = `${WORKSPACE}/created.txt`;
    const renamed = await client.fileRename(source, 'renamed.txt');
    expect(renamed).toEqual({
      ok: true,
      path: `${WORKSPACE}/renamed.txt`,
      from: source,
      renamed: true,
    });
    await expect(client.fileRead(source)).rejects.toMatchObject({
      status: 404,
      code: 'missing',
    });
    expect(utf8Decode((await client.fileRead(`${WORKSPACE}/renamed.txt`)).bytes)).toBe(
      'hello\n',
    );
    const listing = await client.directoryListing(WORKSPACE);
    const names = listing.listing.entries.map(entry => entry.name);
    expect(names).toContain('renamed.txt');
    expect(names).not.toContain('created.txt');

    const same = await client.fileRename(`${WORKSPACE}/renamed.txt`, 'renamed.txt');
    expect(same).toEqual({
      ok: true,
      path: `${WORKSPACE}/renamed.txt`,
      from: `${WORKSPACE}/renamed.txt`,
      renamed: false,
    });

    const first = `${WORKSPACE}/rename-a.txt`;
    const second = `${WORKSPACE}/rename-b.txt`;
    await client.fileCreate(first, 'A');
    await client.fileCreate(second, 'B');
    await expect(
      client.fileRename(first, 'rename-b.txt'),
    ).rejects.toMatchObject({ status: 409, code: 'file-exists' });
    const overwritten = await client.fileRename(first, 'rename-b.txt', undefined, true);
    expect(overwritten).toEqual({
      ok: true,
      path: second,
      from: first,
      renamed: true,
    });
    expect(utf8Decode((await client.fileRead(second)).bytes)).toBe('A');
    await expect(client.fileRead(first)).rejects.toMatchObject({
      status: 404,
      code: 'missing',
    });

    for (const bad of ['', 'sub/inner.txt', '..', 'a\\b']) {
      await expect(
        client.fileRename(second, bad),
      ).rejects.toMatchObject({ status: 400, code: 'invalid-name' });
    }
    await expect(
      client.fileRename(`${WORKSPACE}/artifacts`, 'artifacts-2'),
    ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
    await expect(
      client.fileRename(`${WORKSPACE}/does-not-exist.txt`, 'x.txt'),
    ).rejects.toMatchObject({ status: 404, code: 'missing' });
  });

  test('fileDelete removes a file and updates listing and read', async () => {
    const target = `${WORKSPACE}/renamed.txt`;
    const deleted = await client.fileDelete(target, 's-1');
    expect(deleted).toEqual({ path: target, deleted: true });

    const listing = await client.directoryListing(WORKSPACE);
    expect(
      listing.listing.entries.map(entry => entry.name),
    ).not.toContain('renamed.txt');
    await expect(client.fileRead(target)).rejects.toMatchObject({
      status: 404,
      code: 'missing',
    });
    await expect(client.fileDelete(target)).rejects.toMatchObject({
      status: 404,
      code: 'missing',
    });
    await expect(
      client.fileDelete(`${WORKSPACE}/artifacts`),
    ).rejects.toMatchObject({ status: 400, code: 'not-a-file' });
    await expect(client.fileDelete('/etc/passwd')).rejects.toMatchObject({
      status: 403,
      code: 'outside-allowed',
    });

    // 清理本文件其余写测试留下的文件，避免影响别的测试。
    for (const leftover of ['created-empty.txt', 'rename-b.txt']) {
      await client.fileDelete(`${WORKSPACE}/${leftover}`).catch(() => {});
    }
  });
});
