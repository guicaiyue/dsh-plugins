#!/usr/bin/env node
/**
 * emit-runtime-json.mjs — write runtime.json + SHA256SUMS for a built target.
 *
 * Hashes and sizes are computed from the real artifact files in --out; nothing
 * is copied from the manifest except the version pins (which the build scripts
 * have already asserted against the actual binaries).
 *
 * Artifact layout produced by build-runtime.sh:
 *   rootfs.tar.zst
 *   libproot.so            Termux bionic proot (NEEDED/RUNPATH patched to $ORIGIN)
 *   libproot-loader.so     Termux proot loader (static)
 *   libtalloc.so           libtalloc dependency
 *   libandroid-shmem.so    libandroid-shmem dependency
 *   libzstd.so             Android NDK bionic-static zstd
 *   runtime.json / SHA256SUMS
 *
 * Usage:
 *   node emit-runtime-json.mjs --engine <engine.json> --target <id> --out <dir> \
 *     --uncompressed-size <bytes> --global-node-modules <path> \
 *     --jni-libs-rel <android/app/src/main/jniLibs/<abi>> [--generated-at <iso>]
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function fail(message) {
  console.error(`emit-runtime-json: error: ${message}`);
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
  for (const required of [
    'engine',
    'target',
    'out',
    'uncompressed-size',
    'global-node-modules',
    'jni-libs-rel',
  ]) {
    if (!args[required]) fail(`--${required} is required`);
  }
  return args;
}

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

const args = parseArgs(process.argv.slice(2));
const engine = JSON.parse(readFileSync(resolve(args.engine), 'utf8'));
const target = (engine.targets ?? []).find((entry) => entry.id === args.target);
if (!target) fail(`unknown target "${args.target}" in ${args.engine}`);

const outDir = resolve(args.out);
const rootfsPath = join(outDir, 'rootfs.tar.zst');
if (!existsSync(rootfsPath)) fail(`artifact missing: ${rootfsPath}`);

const zstdFile = target.zstd?.file ?? engine.zstd?.file ?? 'libzstd.so';
const libNames = [
  'libproot.so',
  engine.proot?.loader ?? 'libproot-loader.so',
  ...(engine.proot?.libraries ?? ['libtalloc.so', 'libandroid-shmem.so']),
];

const rootfsSha = await sha256File(rootfsPath);
const rootfsSize = statSync(rootfsPath).size;
const prootLibHashes = {};
for (const name of libNames) {
  const file = join(outDir, name);
  if (!existsSync(file)) fail(`artifact missing: ${file}`);
  prootLibHashes[name] = await sha256File(file);
}
const zstdPath = join(outDir, zstdFile);
if (!existsSync(zstdPath)) fail(`artifact missing: ${zstdPath}`);
const zstdSha = await sha256File(zstdPath);

const uncompressedSize = Number(args['uncompressed-size']);
if (!Number.isInteger(uncompressedSize) || uncompressedSize <= 0) {
  fail(`--uncompressed-size must be a positive integer (got ${args['uncompressed-size']})`);
}

const allLibFiles = [...libNames, zstdFile];
const runtime = {
  schemaVersion: 2,
  generatedBy: 'apps/mobile/runtime/build/build-runtime.sh',
  generatedAt: args['generated-at'] ?? new Date().toISOString(),
  engine: {
    package: engine.engine.package,
    version: engine.engine.version,
    source: engine.engine.source,
  },
  pnpm: { version: engine.pnpm.version },
  target: {
    id: target.id,
    abi: target.abi,
    nodeArch: target.node.arch,
    rootfsArch: target.rootfs.arch,
    prootArch: target.proot.arch,
    zstdArch: target.zstd.arch,
  },
  node: {
    version: engine.node.version,
    arch: target.node.arch,
    libc: engine.node.libc,
  },
  rootfs: {
    distribution: target.rootfs.distribution,
    arch: target.rootfs.arch,
    image: target.rootfs.image,
    file: 'rootfs.tar.zst',
    compression: 'zstd',
    sha256: rootfsSha,
    size: rootfsSize,
    uncompressedSize,
  },
  proot: {
    version: engine.proot.version,
    flavor: engine.proot.flavor,
    arch: target.proot.arch,
    loader: engine.proot.loader,
    libraries: engine.proot.libraries,
    files: libNames,
    libs: prootLibHashes,
    // flat alias for the primary executable
    sha256: prootLibHashes['libproot.so'],
  },
  zstd: {
    version: engine.zstd.version,
    arch: target.zstd.arch,
    build: target.zstd.build ?? engine.zstd.build,
    file: zstdFile,
    sha256: zstdSha,
  },
  layout: {
    globalNodeModules: args['global-node-modules'],
    node: '/opt/node',
    nodeBin: '/usr/local/bin/node',
    dshBin: '/usr/local/bin/dsh',
    pnpmBin: '/usr/local/bin/pnpm',
  },
  jniLibs: {
    abiDir: target.abi,
    dir: args['jni-libs-rel'],
    files: allLibFiles,
    proot: 'libproot.so',
    loader: engine.proot.loader,
    zstd: zstdFile,
  },
  patches: Array.isArray(engine.patches) ? engine.patches : [],
  // Flat aliases kept for older readers of runtime.json.
  rootfsSha256: rootfsSha,
  prootSha256: prootLibHashes['libproot.so'],
  zstdSha256: zstdSha,
  size: rootfsSize,
};

writeFileSync(join(outDir, 'runtime.json'), `${JSON.stringify(runtime, null, 2)}\n`);
writeFileSync(
  join(outDir, 'SHA256SUMS'),
  `${rootfsSha}  rootfs.tar.zst\n` +
    allLibFiles.map((name) => `${prootLibHashes[name] ?? zstdSha}  ${name}`).join('\n') +
    '\n',
);

console.log(
  `emit-runtime-json: wrote ${join(outDir, 'runtime.json')} ` +
    `(rootfs ${rootfsSize} bytes sha256=${rootfsSha}, ${allLibFiles.length} jniLibs files)`,
);
