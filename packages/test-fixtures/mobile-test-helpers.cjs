'use strict';

/**
 * App 集成测试共用的 Tailscale 明文 mock-host 启动工具。
 *
 * mock-host 只有 Tailscale 明文模式（旧配对/E2EE 已删除）；测试用
 * `tailscaleSession(baseUrl)` 构造 `MobileClient` 的 Tailscale 明文会话。
 */

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const HOST_SCRIPT = path.join(__dirname, 'mock-host.cjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

/** 启动 mock-host（固定 Tailscale 明文模式，`--plain` 仅为兼容保留）。 */
function startMockHost(port, options = {}) {
  const host = options.host || '127.0.0.1';
  const args = [HOST_SCRIPT, String(port), '--plain'];
  if (options.host) {
    args.push('--host', options.host);
  }
  const child = spawn(process.execPath, args, {
    cwd: options.cwd || path.join(__dirname, '..', '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    const timer = setTimeout(() => {
      reject(new Error(`mock host start timeout\n${output}\n${errors}`));
    }, 10000);
    child.stdout.on('data', chunk => {
      output += chunk.toString('utf8');
      if (output.includes(`[mock] listening on ${host}:${port}`)) {
        clearTimeout(timer);
        resolve({ child, baseUrl: `http://${host}:${port}`, output });
      }
    });
    child.stderr.on('data', chunk => {
      errors += chunk.toString('utf8');
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`mock host exited early code=${code}\n${output}\n${errors}`));
    });
  });
}

/** Tailscale 明文模式会话：不携带配对/E2EE 字段。 */
function tailscaleSession(baseUrl, overrides = {}) {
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
    ...overrides,
  };
}

module.exports = {
  freePort,
  startMockHost,
  tailscaleSession,
};
