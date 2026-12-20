// E2EE/bytes 单一真源契约：协议真源与宿主/remote-engine 生成物同步。
// 移动端配对/E2EE 信封已删除；e2ee.js 仅服务 remote computer 与 mirror 加密原语。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');
const { spawnSync } = require('node:child_process');

// 两个根：packages/ 在仓库层，lib/ 与脚本在插件包内。
const ROOT = repoPaths().root;
const PLUGIN = repoPaths().pluginRoot;
const SOURCE = path.join(ROOT, 'packages', 'protocol', 'src', 'e2ee.js');
const HOST = path.join(PLUGIN, 'lib', 'shared', 'e2ee.js');
const REMOTE = path.join(ROOT, 'packages', 'remote-engine', 'shared', 'e2ee.cjs');

test('E2EE 生成物与 packages/protocol 真源一致（--check --strict）', () => {
  const result = spawnSync(process.execPath, ['scripts/sync-protocol-e2ee.mjs', '--check', '--strict'], {
    cwd: PLUGIN,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /E2EE 生成物与协议真源一致/);
});

test('宿主与 remote-engine 的 E2EE 副本逐字节一致', () => {
  assert.equal(fs.readFileSync(REMOTE, 'utf8'), fs.readFileSync(HOST, 'utf8'));
});

test('协议真源、宿主副本、remote-engine 副本导出集合一致', () => {
  const protocol = require(SOURCE);
  const host = require(HOST);
  const remote = require(REMOTE);
  const expected = Object.keys(protocol).sort();
  assert.deepEqual(Object.keys(host).sort(), expected);
  assert.deepEqual(Object.keys(remote).sort(), expected);
});

test('test-fixtures 已删除旧配对/E2EE 分支，只保留 Tailscale 明文传播', () => {
  const fixturesDir = path.join(ROOT, 'packages', 'test-fixtures');
  const files = [
    path.join(fixturesDir, 'mock-host.cjs'),
    ...fs
      .readdirSync(path.join(fixturesDir, 'mock-routes'))
      .filter((file) => file.endsWith('.cjs'))
      .sort()
      .map((file) => path.join(fixturesDir, 'mock-routes', file)),
  ];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /lib[/\\_,\s'"]+shared[/\\_,\s'"]+e2ee\.js/, `${path.relative(ROOT, file)} 仍引用宿主 e2ee.js`);
    assert.doesNotMatch(source, /packages[/\\_,\s'"]+protocol[/\\_,\s'"]+src[/\\_,\s'"]+e2ee\.js/, `${path.relative(ROOT, file)} 仍引用协议 e2ee.js`);
    assert.doesNotMatch(source, /packages[/\\_,\s'"]+protocol[/\\_,\s'"]+src[/\\_,\s'"]+pairing\.js/, `${path.relative(ROOT, file)} 仍引用协议 pairing.js`);
    assert.doesNotMatch(source, /e2ee-pair/, `${path.relative(ROOT, file)} 仍引用宿主 e2ee-pair`);
  }
  const mockHost = fs.readFileSync(path.join(fixturesDir, 'mock-host.cjs'), 'utf8');
  assert.doesNotMatch(mockHost, /openSealedPairRequest|sealPairResponse|\/api\/mobile\/v1\/pair/, 'mock-host 不应再有旧配对入口');
  assert.doesNotMatch(mockHost, /x-dsh-device-credential|e2ee-unknown-device|e2ee-bad-envelope/, 'mock-host 不应再有旧设备凭据/E2EE 错误码');
});
