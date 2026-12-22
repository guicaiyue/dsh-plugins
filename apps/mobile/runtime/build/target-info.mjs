#!/usr/bin/env node
/**
 * target-info.mjs — print the resolved build inputs for one engine target.
 *
 * Reads apps/mobile/runtime/engine.json (or --engine <path>) and prints
 * `key=value` lines (one per line) so build-runtime.sh can load them with a
 * plain `while IFS='=' read` loop. Values are never shell-quoted: this script
 * refuses values that contain newlines.
 *
 * Usage:
 *   node target-info.mjs --target <target-id> [--engine <path>]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ENGINE = join(HERE, '..', 'engine.json');

function fail(message) {
  console.error(`target-info: error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { target: null, engine: DEFAULT_ENGINE };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      args.target = argv[i + 1];
      i += 1;
    } else if (arg === '--engine') {
      args.engine = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node target-info.mjs --target <id> [--engine <path>]');
      process.exit(0);
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  if (!args.target) fail('--target <id> is required');
  return args;
}

const args = parseArgs(process.argv.slice(2));
let engine;
try {
  engine = JSON.parse(readFileSync(args.engine, 'utf8'));
} catch (err) {
  fail(`cannot read ${args.engine}: ${err.message}`);
}

const targets = Array.isArray(engine.targets) ? engine.targets : [];
const target = targets.find((entry) => entry && entry.id === args.target);
if (!target) {
  fail(`unknown target "${args.target}" (known: ${targets.map((t) => t.id).join(', ') || 'none'})`);
}

const str = (value) => (value === null || value === undefined ? '' : String(value));

const values = {
  target_id: str(target.id),
  target_abi: str(target.abi),
  target_status: str(target.status),
  engine_package: str(engine.engine?.package),
  engine_version: str(engine.engine?.version),
  engine_source: str(engine.engine?.source),
  pnpm_version: str(engine.pnpm?.version),
  node_version: str(engine.node?.version),
  node_range: str(engine.node?.range),
  node_libc: str(engine.node?.libc),
  node_arch: str(target.node?.arch),
  node_tarball: str(target.node?.tarball),
  node_url: str(target.node?.url),
  node_sha256: str(target.node?.sha256),
  rootfs_distribution: str(target.rootfs?.distribution),
  rootfs_arch: str(target.rootfs?.arch),
  rootfs_image: str(target.rootfs?.image),
  rootfs_platform: str(target.rootfs?.platform),
  proot_version: str(engine.proot?.version),
  proot_flavor: str(engine.proot?.flavor),
  proot_loader: str(engine.proot?.loader),
  proot_libraries: str((engine.proot?.libraries ?? []).join(',')),
  proot_arch: str(target.proot?.arch),
  zstd_version: str(engine.zstd?.version),
  zstd_file: str(engine.zstd?.file ?? 'libzstd.so'),
  zstd_build: str(engine.zstd?.build),
  zstd_source_url: str(engine.zstd?.source?.url),
  zstd_source_sha256: str(engine.zstd?.source?.sha256),
  zstd_arch: str(target.zstd?.arch),
  host_proot_version: str(engine.hostTools?.proot?.version),
  host_proot_url: str(engine.hostTools?.proot?.url),
  host_proot_sha256: str(engine.hostTools?.proot?.sha256),
};

// Empty values are printed as `key=`; build-runtime.sh validates the required
// keys and reports a clear error (proot.url / proot.sha256 may legitimately be
// empty for a target whose proot binary is not pinned yet).
for (const [key, value] of Object.entries(values)) {
  if (/[\r\n]/.test(value)) fail(`value for ${key} contains a newline`);
  process.stdout.write(`${key}=${value}\n`);
}
