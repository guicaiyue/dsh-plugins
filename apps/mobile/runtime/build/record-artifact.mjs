#!/usr/bin/env node
/**
 * record-artifact.mjs — pin a verified build into apps/mobile/runtime/engine.json.
 *
 * Reads <out>/runtime.json (written by emit-runtime-json.mjs), checks it agrees
 * with engine.json, then updates the target entry:
 *   - status = "built"
 *   - rootfs.sha256 / rootfs.size / rootfs.uncompressedSize
 *   - proot.libs["libproot.so" ...] (every Termux bionic lib hash)
 *   - zstd.sha256 (NDK bionic-static zstd)
 *   - builtAt
 * and recomputes the aggregate top-level status (planned | partial | built).
 *
 * This is the ONLY writer that changes engine.json; build-runtime.sh calls it
 * by default, after the host probe passed (--no-record opts out).
 *
 * Usage:
 *   node record-artifact.mjs --engine <engine.json> --target <id> --out <artifact-dir>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function fail(message) {
  console.error(`record-artifact: error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) fail(`unexpected argument: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined) fail(`${arg} requires a value`);
    args[arg.slice(2)] = value;
    i += 1;
  }
  for (const required of ['engine', 'target', 'out']) {
    if (!args[required]) fail(`--${required} is required`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const enginePath = resolve(args.engine);
const engine = JSON.parse(readFileSync(enginePath, 'utf8'));
const runtime = JSON.parse(readFileSync(join(resolve(args.out), 'runtime.json'), 'utf8'));

const target = (engine.targets ?? []).find((entry) => entry.id === args.target);
if (!target) fail(`unknown target "${args.target}" in ${enginePath}`);

const checks = [
  ['target.id', runtime.target?.id, target.id],
  ['target.abi', runtime.target?.abi, target.abi],
  ['engine.package', runtime.engine?.package, engine.engine?.package],
  ['engine.version', runtime.engine?.version, engine.engine?.version],
  ['node.version', runtime.node?.version, engine.node?.version],
  ['node.arch', runtime.node?.arch, target.node?.arch],
  ['pnpm.version', runtime.pnpm?.version, engine.pnpm?.version],
  ['proot.version', runtime.proot?.version, engine.proot?.version],
  ['proot.flavor', runtime.proot?.flavor, engine.proot?.flavor],
  ['proot.arch', runtime.proot?.arch, target.proot?.arch],
  ['proot.loader', runtime.proot?.loader, engine.proot?.loader],
  ['zstd.version', runtime.zstd?.version, engine.zstd?.version],
  ['zstd.arch', runtime.zstd?.arch, target.zstd?.arch],
  ['rootfs.distribution', runtime.rootfs?.distribution, target.rootfs?.distribution],
  ['rootfs.arch', runtime.rootfs?.arch, target.rootfs?.arch],
];
for (const [label, actual, expected] of checks) {
  if (actual !== expected) {
    fail(`runtime.json ${label} mismatch: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const SHA_RE = /^[0-9a-f]{64}$/i;
const rootfsSha = runtime.rootfs?.sha256;
const zstdSha = runtime.zstd?.sha256;
const rootfsSize = runtime.rootfs?.size;
const uncompressedSize = runtime.rootfs?.uncompressedSize;
if (typeof rootfsSha !== 'string' || !SHA_RE.test(rootfsSha)) fail('runtime.json rootfs.sha256 is not a sha256');
if (typeof zstdSha !== 'string' || !SHA_RE.test(zstdSha)) fail('runtime.json zstd.sha256 is not a sha256');
if (!Number.isInteger(rootfsSize) || rootfsSize <= 0) fail('runtime.json rootfs.size is not a positive integer');
if (!Number.isInteger(uncompressedSize) || uncompressedSize <= 0) fail('runtime.json rootfs.uncompressedSize is not a positive integer');

const expectedLibs = Object.keys(target.proot?.libs ?? {});
const runtimeLibs = runtime.proot?.libs;
if (expectedLibs.length === 0) fail('engine.json target.proot.libs has no entries to record');
if (typeof runtimeLibs !== 'object' || runtimeLibs === null) fail('runtime.json proot.libs is missing');
for (const name of expectedLibs) {
  const sha = runtimeLibs[name];
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) {
    fail(`runtime.json proot.libs["${name}"] is not a sha256`);
  }
}
for (const name of Object.keys(runtimeLibs)) {
  if (!expectedLibs.includes(name)) fail(`runtime.json proot.libs has unexpected entry "${name}"`);
}

target.status = 'built';
target.rootfs.sha256 = rootfsSha.toLowerCase();
target.rootfs.size = rootfsSize;
target.rootfs.uncompressedSize = uncompressedSize;
for (const name of expectedLibs) target.proot.libs[name] = runtimeLibs[name].toLowerCase();
target.zstd.sha256 = zstdSha.toLowerCase();
target.builtAt = runtime.generatedAt ?? new Date().toISOString();

const statuses = engine.targets.map((entry) => entry.status);
const built = statuses.filter((status) => status === 'built').length;
engine.status = built === 0 ? 'planned' : built === statuses.length ? 'built' : 'partial';

writeFileSync(enginePath, `${JSON.stringify(engine, null, 2)}\n`);
console.log(
  `record-artifact: ${target.id} -> built ` +
    `(rootfs ${rootfsSize} bytes sha256=${rootfsSha}, proot libs ` +
    `${expectedLibs.map((name) => `${name}=${runtimeLibs[name].slice(0, 8)}`).join(' ')}, ` +
    `zstd sha256=${zstdSha}); engine status=${engine.status}`,
);
