// 2026-12-21：tsnet 命令加进 tailcat-host 源码但 npm 平台包仍是旧版，
// 解析必须先认本机构建/开发包产物，否则插件会拉起不认识 tsnet 命令的旧助手。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { resolveBinary, findWorkspaceRoot } = require('../lib/tailcat/host-process.cjs');

test('助手解析顺序：显式覆盖 → 插件包内产物 → 本仓构建 → 平台包', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tailcat-resolve-'));
  try {
    const platform = 'linux-x64';
    const packageRoot = path.join(workspace, 'packages', 'dsh-mobile-plugin');
    fs.mkdirSync(path.join(workspace, 'tailcat-host'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'tailcat-host', 'runtime-version.json'), '{"version":"1.1.12"}\n');

    const dev = path.join(workspace, 'build', 'tailcat-runtime', platform, 'dsh-tailcat-host');
    fs.mkdirSync(path.dirname(dev), { recursive: true });
    fs.writeFileSync(dev, 'dev-build');
    const options = { platformId: platform, workspaceRoot: workspace, packageRoot, env: {} };
    assert.equal(resolveBinary(options), dev, '源码树里优先用 build/tailcat-runtime 的本机构建');

    const bundled = path.join(packageRoot, 'native', platform, 'dsh-tailcat-host');
    fs.mkdirSync(path.dirname(bundled), { recursive: true });
    fs.writeFileSync(bundled, 'bundled-build');
    assert.equal(resolveBinary(options), bundled, '开发包内 native 产物优先于本机构建目录');

    const explicit = path.join(workspace, 'explicit-helper');
    fs.writeFileSync(explicit, 'explicit');
    assert.equal(resolveBinary({ ...options, env: { DSHM_TAILCAT_HELPER: explicit } }), explicit);
    assert.equal(
      resolveBinary({ ...options, env: { DSHM_TAILCAT_HELPER: path.join(workspace, 'missing') } }),
      bundled,
      '显式覆盖不存在时继续回落',
    );

    fs.rmSync(bundled);
    assert.equal(resolveBinary(options), dev, '没有包内产物时回到本机构建');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('findWorkspaceRoot 能从 packages 下的插件目录找到仓库根', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tailcat-root-'));
  try {
    const plugin = path.join(workspace, 'packages', 'dsh-mobile-plugin', 'lib', 'tailcat');
    fs.mkdirSync(plugin, { recursive: true });
    fs.mkdirSync(path.join(workspace, 'tailcat-host'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'tailcat-host', 'runtime-version.json'), '{}\n');
    assert.equal(findWorkspaceRoot(plugin), workspace);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
