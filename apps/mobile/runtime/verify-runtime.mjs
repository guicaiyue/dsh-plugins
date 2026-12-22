#!/usr/bin/env node
/**
 * verify-runtime.mjs — runtime truth-source validator for apps/mobile/runtime.
 *
 * schemaVersion 2: `engine`, `node`, `pnpm`, `proot`, `zstd` are shared pins;
 * every build variant lives in `targets[]` (id, abi, node, rootfs, proot
 * packages + recorded lib hashes, zstd, status). `hostTools` pins the host-only
 * glibc proot that `probe-runtime.sh` uses (never shipped).
 *
 * Android app seccomp kills glibc/musl-static proot/zstd (SIGSYS), so the
 * shipped proot is Termux's bionic build (proot + loader + libtalloc +
 * libandroid-shmem, patchelf'ed to $ORIGIN) and zstd is an NDK bionic-static
 * binary. Both are installed as jniLibs/<abi>/*.so and mirrored in the artifact
 * dir for verification.
 *
 * Default mode (no --strict): validates engine.json + plugins.json shape,
 * cross-target invariants and the derived aggregate status. Never reads
 * artifacts, never touches the network, never writes files.
 *
 * --strict mode: verifies the built artifact of each selected target —
 * runtime.json field-for-field against engine.json, the real sha256/size of
 * rootfs.tar.zst and of every jniLibs binary, the sibling jniLibs copies
 * (libproot.so + loader + proot libraries + libzstd.so) when that tree exists,
 * and assets/runtime/index.json (next to the artifact dir).
 *
 * Target selection:
 *   --target <id>    verify one target (repeatable)
 *   --all-targets    require every target to be built
 *   (neither)        verify every target currently marked status="built";
 *                    fails if no target is built
 *
 * Artifact directory:
 *   --dir <dir>      single selected target: <dir>; several: <dir>/<target-id>
 *   (default)        apps/mobile/android/app/src/main/assets/runtime/<target-id>
 *
 * Usage:
 *   node runtime/verify-runtime.mjs [--strict] [--target <id>]... [--all-targets]
 *                                   [--dir <dir>] [--jni-libs <dir>] [--index <file>]
 *                                   [--engine <path>] [--plugins <path>]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let semver;
try {
  semver = require('semver');
} catch {
  console.error(
    'runtime: error: the "semver" package is not resolvable; run `pnpm install` at the workspace root.',
  );
  process.exit(2);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ENGINE_PATH = join(HERE, 'engine.json');
const DEFAULT_PLUGINS_PATH = join(HERE, 'plugins.json');
const ASSETS_DIR = resolve(HERE, '..', 'android', 'app', 'src', 'main', 'assets', 'runtime');
const SHA256_RE = /^[0-9a-f]{64}$/i;
const TARGET_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const STATUS_VALUES = ['planned', 'partial', 'built'];
const REQUIRED_DISTRIBUTION = 'ubuntu-24.04';
const PROOT_VERSION_RE = /^[0-9][0-9A-Za-z._-]*$/;
const LIB_NAME_RE = /^lib[a-z0-9_.-]+\.so$/i;
const ZSTD_BUILDS = new Set(['android-ndk-bionic-static']);
const PROOT_PACKAGES = ['proot', 'libtalloc', 'libandroid-shmem'];
/** Arch tokens a Termux deb file/url may carry (used to catch a wrong-arch pin). */
const DEB_ARCH_TOKENS = ['x86_64', 'aarch64', 'i686'];

/** abi -> the arch names each layer must declare. */
const ABI_TABLE = {
  x86_64: { nodeArch: 'x64', rootfsArch: 'amd64', prootArch: 'x86_64', zstdArch: 'x86_64' },
  'arm64-v8a': { nodeArch: 'arm64', rootfsArch: 'arm64', prootArch: 'aarch64', zstdArch: 'arm64' },
};

function parseArgs(argv) {
  const args = {
    strict: false,
    allTargets: false,
    targets: [],
    dir: null,
    jniLibs: null,
    index: null,
    engine: DEFAULT_ENGINE_PATH,
    plugins: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--strict') args.strict = true;
    else if (arg === '--all-targets') args.allTargets = true;
    else if (arg === '--target') {
      if (!value || value.startsWith('--')) {
        console.error('runtime: error: --target requires a target id');
        process.exit(2);
      }
      args.targets.push(value);
      i += 1;
    } else if (arg === '--dir' || arg === '--jni-libs' || arg === '--engine' || arg === '--plugins' || arg === '--index') {
      if (!value || value.startsWith('--')) {
        console.error(`runtime: error: ${arg} requires a path`);
        process.exit(2);
      }
      if (arg === '--dir') args.dir = value;
      else if (arg === '--jni-libs') args.jniLibs = value;
      else if (arg === '--engine') args.engine = value;
      else if (arg === '--plugins') args.plugins = value;
      else args.index = value;
      i += 1;
    } else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`runtime: error: unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (args.plugins === null) {
    // A custom engine manifest keeps its sibling plugins.json unless overridden.
    args.plugins =
      args.engine === DEFAULT_ENGINE_PATH
        ? DEFAULT_PLUGINS_PATH
        : join(dirname(resolve(args.engine)), 'plugins.json');
  }
  return args;
}

function readJson(path, errors, label) {
  if (!existsSync(path)) {
    errors.push(`${label} not found: ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    errors.push(`${label} is not valid JSON: ${err.message}`);
    return null;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isPlainArray = (v) => Array.isArray(v);
const isHexSha256 = (v) => isNonEmptyString(v) && SHA256_RE.test(v);
const isHttpUrl = (v) => isNonEmptyString(v) && /^https?:\/\//.test(v);

/** Aggregate status implied by the per-target statuses. */
function deriveStatus(targets) {
  const statuses = targets.map((target) => (isObject(target) ? target.status : undefined));
  const built = statuses.filter((status) => status === 'built').length;
  if (built === 0) return 'planned';
  return built === statuses.length ? 'built' : 'partial';
}

/** jniLibs names the shipped runtime needs: proot + loader + libraries + zstd. */
function libNames(engine) {
  const loader = isNonEmptyString(engine.proot?.loader) ? engine.proot.loader : 'libproot-loader.so';
  const libraries = isPlainArray(engine.proot?.libraries) ? engine.proot.libraries : [];
  return ['libproot.so', loader, ...libraries];
}

function validateTarget(target, index, engine, errors, seenIds) {
  const label = `engine.json: targets[${index}]`;
  if (!isObject(target)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const idLabel = isNonEmptyString(target.id) ? `${label} (${target.id})` : label;

  if (!isNonEmptyString(target.id)) {
    errors.push(`${label}.id must be a non-empty string`);
  } else if (!TARGET_ID_RE.test(target.id)) {
    errors.push(`${idLabel}.id must match ${TARGET_ID_RE} (got ${JSON.stringify(target.id)})`);
  } else if (seenIds.has(target.id)) {
    errors.push(`${idLabel}.id is duplicated`);
  } else {
    seenIds.add(target.id);
  }

  if (!STATUS_VALUES.includes(target.status)) {
    errors.push(`${idLabel}.status must be one of ${STATUS_VALUES.join('|')} (got ${JSON.stringify(target.status)})`);
  }

  const abi = ABI_TABLE[target.abi];
  if (!abi) {
    errors.push(
      `${idLabel}.abi must be one of ${Object.keys(ABI_TABLE).join('|')} (got ${JSON.stringify(target.abi)})`,
    );
  }

  // node
  if (!isObject(target.node)) {
    errors.push(`${idLabel}.node must be an object`);
  } else {
    if (abi && target.node.arch !== abi.nodeArch) {
      errors.push(
        `${idLabel}.node.arch must be "${abi.nodeArch}" for abi ${target.abi} (got ${JSON.stringify(target.node.arch)})`,
      );
    }
    if (!isNonEmptyString(target.node.tarball)) {
      errors.push(`${idLabel}.node.tarball must be a non-empty string`);
    }
    if (!isHttpUrl(target.node.url)) {
      errors.push(`${idLabel}.node.url must be an http(s) URL`);
    }
    if (!isHexSha256(target.node.sha256)) {
      errors.push(`${idLabel}.node.sha256 must be a 64-char hex sha256`);
    }
  }

  // rootfs
  if (!isObject(target.rootfs)) {
    errors.push(`${idLabel}.rootfs must be an object`);
  } else {
    if (target.rootfs.distribution !== REQUIRED_DISTRIBUTION) {
      errors.push(
        `${idLabel}.rootfs.distribution must be "${REQUIRED_DISTRIBUTION}" (got ${JSON.stringify(target.rootfs.distribution)})`,
      );
    }
    if (abi && target.rootfs.arch !== abi.rootfsArch) {
      errors.push(
        `${idLabel}.rootfs.arch must be "${abi.rootfsArch}" for abi ${target.abi} (got ${JSON.stringify(target.rootfs.arch)})`,
      );
    }
    if (!isNonEmptyString(target.rootfs.image)) {
      errors.push(`${idLabel}.rootfs.image must be a non-empty string`);
    }
    if (abi && target.rootfs.platform !== `linux/${abi.rootfsArch}`) {
      errors.push(
        `${idLabel}.rootfs.platform must be "linux/${abi.rootfsArch}" (got ${JSON.stringify(target.rootfs.platform)})`,
      );
    }
  }

  // proot: Termux bionic packages + recorded jniLibs hashes
  if (!isObject(target.proot)) {
    errors.push(`${idLabel}.proot must be an object`);
  } else {
    if (abi && target.proot.arch !== abi.prootArch) {
      errors.push(
        `${idLabel}.proot.arch must be "${abi.prootArch}" for abi ${target.abi} (got ${JSON.stringify(target.proot.arch)})`,
      );
    }
    if (!isPlainArray(target.proot.packages)) {
      errors.push(`${idLabel}.proot.packages must be an array`);
    } else {
      target.proot.packages.forEach((pkg, pkgIndex) => {
        const pkgLabel = `${idLabel}.proot.packages[${pkgIndex}]`;
        if (!isObject(pkg)) {
          errors.push(`${pkgLabel} must be an object`);
          return;
        }
        if (!isNonEmptyString(pkg.name)) errors.push(`${pkgLabel}.name must be a non-empty string`);
        if (!isNonEmptyString(pkg.file)) errors.push(`${pkgLabel}.file must be a non-empty string`);
        if (!isHttpUrl(pkg.url)) errors.push(`${pkgLabel}.url must be an http(s) URL`);
        if (!isHexSha256(pkg.sha256)) errors.push(`${pkgLabel}.sha256 must be a 64-char hex sha256`);
        // A Termux deb carries its build arch in the file/url name; pinning the
        // x86_64 package into an arm64 target would ship a foreign binary.
        const expectedProotArch = isNonEmptyString(target.proot.arch) ? target.proot.arch : abi?.prootArch;
        if (expectedProotArch) {
          for (const field of ['file', 'url']) {
            const value = pkg[field];
            if (!isNonEmptyString(value)) continue;
            const found = DEB_ARCH_TOKENS.filter((token) => value.toLowerCase().includes(token));
            if (found.length > 0 && !found.includes(expectedProotArch)) {
              errors.push(
                `${pkgLabel}.${field} looks like a ${found.join('/')} package but the target proot arch is ${expectedProotArch}`,
              );
            }
          }
        }
      });
      if (target.status === 'built') {
        const names = target.proot.packages.map((pkg) => (isObject(pkg) ? pkg.name : null));
        for (const required of PROOT_PACKAGES) {
          if (!names.includes(required)) {
            errors.push(`${idLabel}.proot.packages must include "${required}" when status="built"`);
          }
        }
      }
    }

    const expectedLibs = libNames(engine);
    const libs = target.proot.libs;
    if (libs === null || libs === undefined) {
      if (target.status === 'built') {
        errors.push(`${idLabel}.proot.libs must record every jniLibs hash when status="built"`);
      }
    } else if (!isObject(libs)) {
      errors.push(`${idLabel}.proot.libs must be an object or null`);
    } else {
      for (const name of Object.keys(libs)) {
        if (!expectedLibs.includes(name)) {
          errors.push(
            `${idLabel}.proot.libs has unexpected key "${name}" (expected ${expectedLibs.join(', ')})`,
          );
        }
        const sha = libs[name];
        if (sha !== null && sha !== undefined && !isHexSha256(sha)) {
          errors.push(`${idLabel}.proot.libs["${name}"] must be a 64-char hex sha256 or null`);
        }
      }
      for (const name of expectedLibs) {
        if (!(name in libs)) {
          errors.push(`${idLabel}.proot.libs is missing "${name}"`);
        } else if (target.status === 'built' && !isHexSha256(libs[name])) {
          errors.push(`${idLabel}.proot.libs["${name}"] must be a 64-char hex sha256 when status="built"`);
        }
      }
    }
    // The redundant flat alias must not disagree with libs["libproot.so"].
    if (
      isObject(libs) &&
      isHexSha256(libs['libproot.so']) &&
      isNonEmptyString(target.proot.sha256) &&
      target.proot.sha256.toLowerCase() !== libs['libproot.so'].toLowerCase()
    ) {
      errors.push(`${idLabel}.proot.sha256 must equal proot.libs["libproot.so"] when both are set`);
    }
  }

  // zstd (NDK bionic-static, shipped as jniLibs/<abi>/libzstd.so)
  if (!isObject(target.zstd)) {
    errors.push(`${idLabel}.zstd must be an object`);
  } else {
    if (abi && target.zstd.arch !== abi.zstdArch) {
      errors.push(
        `${idLabel}.zstd.arch must be "${abi.zstdArch}" for abi ${target.abi} (got ${JSON.stringify(target.zstd.arch)})`,
      );
    }
    if (!isNonEmptyString(target.zstd.file)) {
      errors.push(`${idLabel}.zstd.file must be a non-empty string`);
    }
    if (!isNonEmptyString(target.zstd.build) || target.zstd.build !== engine.zstd?.build) {
      errors.push(
        `${idLabel}.zstd.build must match engine.json zstd.build (${JSON.stringify(engine.zstd?.build)})`,
      );
    }
    const zstdHash = target.zstd.sha256;
    if (zstdHash !== null && zstdHash !== undefined && !isHexSha256(zstdHash)) {
      errors.push(`${idLabel}.zstd.sha256 must be a 64-char hex sha256 or null`);
    }
    if (target.status === 'built' && !isHexSha256(zstdHash)) {
      errors.push(`${idLabel}.zstd.sha256 must be a 64-char hex sha256 when status="built"`);
    }
  }

  // built targets must carry a real rootfs artifact pin
  if (target.status === 'built') {
    if (!isObject(target.rootfs) || !isHexSha256(target.rootfs.sha256)) {
      errors.push(`${idLabel}.rootfs.sha256 must be a 64-char hex sha256 when status="built"`);
    } else if (
      target.rootfs.uncompressedSize !== undefined &&
      !(Number.isInteger(target.rootfs.uncompressedSize) && target.rootfs.uncompressedSize > 0)
    ) {
      errors.push(`${idLabel}.rootfs.uncompressedSize must be a positive integer when present`);
    }
    if (!isObject(target.rootfs) || !(Number.isInteger(target.rootfs.size) && target.rootfs.size > 0)) {
      errors.push(`${idLabel}.rootfs.size must be a positive integer (bytes) when status="built"`);
    }
  }
}

function validateEngine(engine, errors) {
  if (!isObject(engine)) {
    errors.push('engine.json: root must be an object');
    return;
  }
  if (engine.schemaVersion !== 2) {
    errors.push(
      `engine.json: schemaVersion must be 2 (got ${JSON.stringify(engine.schemaVersion)}); ` +
        'schemaVersion 1 had a single top-level rootfs/proot instead of targets[]',
    );
  }
  if (!STATUS_VALUES.includes(engine.status)) {
    errors.push(`engine.json: status must be one of ${STATUS_VALUES.join('|')} (got ${JSON.stringify(engine.status)})`);
  }

  if (!isObject(engine.engine)) {
    errors.push('engine.json: engine must be an object');
  } else {
    if (!isNonEmptyString(engine.engine.package)) {
      errors.push('engine.json: engine.package must be a non-empty string');
    }
    if (!isNonEmptyString(engine.engine.version) || !semver.valid(engine.engine.version)) {
      errors.push(`engine.json: engine.version must be a valid semver (got ${JSON.stringify(engine.engine.version)})`);
    }
    if (!isNonEmptyString(engine.engine.source)) {
      errors.push('engine.json: engine.source must be a non-empty string');
    }
  }

  if (!isObject(engine.node)) {
    errors.push('engine.json: node must be an object');
  } else {
    if (!isNonEmptyString(engine.node.version) || !semver.valid(engine.node.version)) {
      errors.push(`engine.json: node.version must be a valid semver (got ${JSON.stringify(engine.node.version)})`);
    }
    if (!isNonEmptyString(engine.node.range) || !semver.validRange(engine.node.range)) {
      errors.push(`engine.json: node.range must be a valid semver range (got ${JSON.stringify(engine.node.range)})`);
    } else if (semver.valid(engine.node.version) && !semver.satisfies(engine.node.version, engine.node.range)) {
      errors.push(`engine.json: node.version ${engine.node.version} does not satisfy node.range ${engine.node.range}`);
    }
    if (engine.node.libc !== 'glibc') {
      errors.push(`engine.json: node.libc must be "glibc" (got ${JSON.stringify(engine.node.libc)})`);
    }
  }

  if (!isObject(engine.pnpm)) {
    errors.push('engine.json: pnpm must be an object');
  } else if (!isNonEmptyString(engine.pnpm.version) || !semver.valid(engine.pnpm.version)) {
    errors.push(`engine.json: pnpm.version must be a valid semver (got ${JSON.stringify(engine.pnpm.version)})`);
  }

  if (!isObject(engine.proot)) {
    errors.push('engine.json: proot must be an object');
  } else {
    if (!isNonEmptyString(engine.proot.version) || !PROOT_VERSION_RE.test(engine.proot.version)) {
      errors.push(
        `engine.json: proot.version must be a version string like "5.1.107.105" (got ${JSON.stringify(engine.proot.version)})`,
      );
    }
    if (!isNonEmptyString(engine.proot.flavor)) {
      errors.push('engine.json: proot.flavor must be a non-empty string');
    }
    if (!isNonEmptyString(engine.proot.loader) || !LIB_NAME_RE.test(engine.proot.loader)) {
      errors.push(
        `engine.json: proot.loader must be a shared library name like "libproot-loader.so" (got ${JSON.stringify(engine.proot.loader)})`,
      );
    }
    if (
      !isPlainArray(engine.proot.libraries) ||
      engine.proot.libraries.length === 0 ||
      engine.proot.libraries.some((lib) => !isNonEmptyString(lib) || !LIB_NAME_RE.test(lib))
    ) {
      errors.push('engine.json: proot.libraries must be a non-empty array of library names');
    }
  }

  if (!isObject(engine.zstd)) {
    errors.push('engine.json: zstd must be an object');
  } else {
    if (!isNonEmptyString(engine.zstd.version) || !semver.valid(engine.zstd.version)) {
      errors.push(`engine.json: zstd.version must be a valid semver (got ${JSON.stringify(engine.zstd.version)})`);
    }
    if (!isNonEmptyString(engine.zstd.file) || !LIB_NAME_RE.test(engine.zstd.file)) {
      errors.push(`engine.json: zstd.file must be a shared library name (got ${JSON.stringify(engine.zstd.file)})`);
    }
    if (!isNonEmptyString(engine.zstd.build) || !ZSTD_BUILDS.has(engine.zstd.build)) {
      errors.push(
        `engine.json: zstd.build must be one of ${[...ZSTD_BUILDS].join('|')} (got ${JSON.stringify(engine.zstd.build)})`,
      );
    }
    if (engine.zstd.androidApi !== undefined && !(Number.isInteger(engine.zstd.androidApi) && engine.zstd.androidApi > 0)) {
      errors.push('engine.json: zstd.androidApi must be a positive integer when present');
    }
    const zstdSource = isObject(engine.zstd.source) ? engine.zstd.source : null;
    if (zstdSource === null) {
      errors.push('engine.json: zstd.source must be an object');
    } else {
      if (zstdSource.kind !== 'source-tarball') {
        errors.push(`engine.json: zstd.source.kind must be "source-tarball" (got ${JSON.stringify(zstdSource.kind)})`);
      }
      if (!isHttpUrl(zstdSource.url)) {
        errors.push('engine.json: zstd.source.url must be an http(s) URL');
      }
      if (!isHexSha256(zstdSource.sha256)) {
        errors.push('engine.json: zstd.source.sha256 must be a 64-char hex sha256');
      }
    }
  }

  if (!isObject(engine.hostTools)) {
    errors.push('engine.json: hostTools must be an object (host-only verification tools)');
  } else {
    const hostProot = isObject(engine.hostTools.proot) ? engine.hostTools.proot : null;
    if (hostProot === null) {
      errors.push('engine.json: hostTools.proot must be an object');
    } else {
      if (!isNonEmptyString(hostProot.version) || !PROOT_VERSION_RE.test(hostProot.version)) {
        errors.push('engine.json: hostTools.proot.version must be a version string');
      }
      if (!isHttpUrl(hostProot.url)) {
        errors.push('engine.json: hostTools.proot.url must be an http(s) URL');
      }
      if (!isHexSha256(hostProot.sha256)) {
        errors.push('engine.json: hostTools.proot.sha256 must be a 64-char hex sha256');
      }
    }
  }

  if (!isPlainArray(engine.patches)) {
    errors.push('engine.json: patches must be an array');
  }

  if (!isPlainArray(engine.targets) || engine.targets.length === 0) {
    errors.push('engine.json: targets must be a non-empty array');
    return;
  }

  const seenIds = new Set();
  engine.targets.forEach((target, index) => validateTarget(target, index, engine, errors, seenIds));

  const derived = deriveStatus(engine.targets);
  if (STATUS_VALUES.includes(engine.status) && engine.status !== derived) {
    errors.push(
      `engine.json: status ${JSON.stringify(engine.status)} does not match the aggregate of targets[].status (${JSON.stringify(derived)}); ` +
        'run build/build-runtime.sh --record to recompute it',
    );
  }

  if (!isNonEmptyString(engine.defaultTarget)) {
    errors.push('engine.json: defaultTarget must be a non-empty string');
  } else if (!seenIds.has(engine.defaultTarget)) {
    errors.push(`engine.json: defaultTarget ${JSON.stringify(engine.defaultTarget)} is not one of targets[]`);
  }
}

function validatePlugins(plugins, errors) {
  if (!isObject(plugins)) {
    errors.push('plugins.json: root must be an object');
    return;
  }
  if (plugins.schemaVersion !== 1) {
    errors.push(`plugins.json: schemaVersion must be 1 (got ${JSON.stringify(plugins.schemaVersion)})`);
  }
  if (!isNonEmptyString(plugins.profile)) {
    errors.push('plugins.json: profile must be a non-empty string');
  }
  if (!isObject(plugins.source)) {
    errors.push('plugins.json: source must be an object');
  } else {
    if (!isNonEmptyString(plugins.source.kind)) {
      errors.push('plugins.json: source.kind must be a non-empty string');
    }
    if (!isNonEmptyString(plugins.source.repo)) {
      errors.push('plugins.json: source.repo must be a non-empty string');
    }
  }
  for (const field of ['install', 'exclude']) {
    if (!isPlainArray(plugins[field]) || plugins[field].some((name) => !isNonEmptyString(name))) {
      errors.push(`plugins.json: ${field} must be an array of package names`);
    }
  }
  if (isPlainArray(plugins.install) && isPlainArray(plugins.exclude)) {
    const install = new Set(plugins.install);
    const exclude = new Set(plugins.exclude);
    if (install.size !== plugins.install.length) {
      errors.push('plugins.json: install contains duplicate package names');
    }
    if (exclude.size !== plugins.exclude.length) {
      errors.push('plugins.json: exclude contains duplicate package names');
    }
    const overlap = [...install].filter((name) => exclude.has(name));
    if (overlap.length > 0) {
      errors.push(`plugins.json: package names appear in both install and exclude: ${overlap.join(', ')}`);
    }
  }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** where a target's artifacts live */
function artifactDir(args, target, selectedCount) {
  if (args.dir) {
    const base = resolve(args.dir);
    return selectedCount === 1 ? base : join(base, target.id);
  }
  return join(ASSETS_DIR, target.id);
}

function eq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** every artifact file -> expected sha256 */
function expectedArtifacts(engine, target) {
  const map = { 'rootfs.tar.zst': target.rootfs.sha256 };
  for (const name of libNames(engine)) map[name] = target.proot?.libs?.[name];
  map[target.zstd?.file ?? 'libzstd.so'] = target.zstd?.sha256;
  return map;
}

function verifyArtifacts(engine, target, dir, options, errors) {
  const runtimeJsonPath = join(dir, 'runtime.json');
  if (!existsSync(runtimeJsonPath)) errors.push(`artifact missing: ${runtimeJsonPath}`);

  const artifacts = expectedArtifacts(engine, target);
  for (const name of Object.keys(artifacts)) {
    const file = join(dir, name);
    if (!existsSync(file)) {
      errors.push(`artifact missing: ${file}`);
      continue;
    }
    const expected = artifacts[name];
    if (!isHexSha256(expected)) {
      errors.push(`engine.json has no sha256 pin for artifact ${name}`);
      continue;
    }
    const actual = sha256File(file);
    if (actual !== expected.toLowerCase()) {
      errors.push(`${name} sha256 mismatch: engine.json=${expected}, file=${actual}`);
    }
    // Only the jniLibs binaries are executed on device; rootfs.tar.zst is data.
    if (name !== 'rootfs.tar.zst' && (statSync(file).mode & 0o111) === 0) {
      errors.push(`${name} is not executable: ${file}`);
    }
  }
  if (errors.length > 0) return null;

  const runtimeJson = readJson(runtimeJsonPath, errors, 'artifact runtime.json');
  if (!isObject(runtimeJson)) return null;

  if (runtimeJson.schemaVersion !== 2) {
    errors.push(
      `artifact runtime.json schemaVersion must be 2 (got ${JSON.stringify(runtimeJson.schemaVersion)})`,
    );
  }

  const check = (label, actual, expected) => {
    if (actual !== expected) {
      errors.push(`${label} mismatch: engine.json=${JSON.stringify(expected)}, runtime.json=${JSON.stringify(actual)}`);
    }
  };

  check('runtime.json target.id', runtimeJson.target?.id, target.id);
  check('runtime.json target.abi', runtimeJson.target?.abi, target.abi);
  check('runtime.json engine.package', runtimeJson.engine?.package, engine.engine.package);
  check('runtime.json engine.version', runtimeJson.engine?.version, engine.engine.version);
  check('runtime.json pnpm.version', runtimeJson.pnpm?.version, engine.pnpm.version);
  check('runtime.json node.version', runtimeJson.node?.version, engine.node.version);
  check('runtime.json node.arch', runtimeJson.node?.arch, target.node.arch);
  check('runtime.json node.libc', runtimeJson.node?.libc, engine.node.libc);
  check('runtime.json rootfs.distribution', runtimeJson.rootfs?.distribution, target.rootfs.distribution);
  check('runtime.json rootfs.arch', runtimeJson.rootfs?.arch, target.rootfs.arch);
  check('runtime.json proot.version', runtimeJson.proot?.version, engine.proot.version);
  check('runtime.json proot.flavor', runtimeJson.proot?.flavor, engine.proot.flavor);
  check('runtime.json proot.arch', runtimeJson.proot?.arch, target.proot.arch);
  check('runtime.json proot.loader', runtimeJson.proot?.loader, engine.proot.loader);
  check('runtime.json zstd.version', runtimeJson.zstd?.version, engine.zstd.version);
  check('runtime.json zstd.arch', runtimeJson.zstd?.arch, target.zstd.arch);
  check('runtime.json zstd.build', runtimeJson.zstd?.build, target.zstd.build);
  check('runtime.json zstd.file', runtimeJson.zstd?.file, target.zstd.file);

  if (!eq(runtimeJson.proot?.libraries ?? [], engine.proot.libraries)) {
    errors.push('artifact runtime.json proot.libraries do not match engine.json proot.libraries');
  }
  for (const name of libNames(engine)) {
    const runtimeSha = runtimeJson.proot?.libs?.[name];
    const expected = target.proot.libs?.[name];
    if (!isNonEmptyString(runtimeSha) || !isHexSha256(expected) || runtimeSha.toLowerCase() !== expected.toLowerCase()) {
      errors.push(
        `artifact runtime.json proot.libs["${name}"] ${JSON.stringify(runtimeSha)} does not match engine.json ${JSON.stringify(expected)}`,
      );
    }
  }
  const runtimeRootfsSha = runtimeJson.rootfs?.sha256 ?? runtimeJson.rootfsSha256;
  const runtimeRootfsSize = runtimeJson.rootfs?.size ?? runtimeJson.size;
  const runtimeZstdSha = runtimeJson.zstd?.sha256 ?? runtimeJson.zstdSha256;
  if (!isNonEmptyString(runtimeRootfsSha) || runtimeRootfsSha.toLowerCase() !== target.rootfs.sha256.toLowerCase()) {
    errors.push(
      `artifact runtime.json rootfs sha256 ${JSON.stringify(runtimeRootfsSha)} does not match engine.json rootfs.sha256 ${target.rootfs.sha256}`,
    );
  }
  if (runtimeRootfsSize !== target.rootfs.size) {
    errors.push(
      `artifact runtime.json rootfs size ${JSON.stringify(runtimeRootfsSize)} does not match engine.json rootfs.size ${target.rootfs.size}`,
    );
  }
  if (!isNonEmptyString(runtimeZstdSha) || runtimeZstdSha.toLowerCase() !== target.zstd.sha256.toLowerCase()) {
    errors.push(
      `artifact runtime.json zstd sha256 ${JSON.stringify(runtimeZstdSha)} does not match engine.json zstd.sha256 ${target.zstd.sha256}`,
    );
  }
  if (
    target.rootfs.uncompressedSize !== undefined &&
    runtimeJson.rootfs?.uncompressedSize !== undefined &&
    runtimeJson.rootfs.uncompressedSize !== target.rootfs.uncompressedSize
  ) {
    errors.push(
      `artifact runtime.json rootfs.uncompressedSize ${runtimeJson.rootfs.uncompressedSize} does not match engine.json ${target.rootfs.uncompressedSize}`,
    );
  }
  if (!eq(runtimeJson.patches ?? [], engine.patches)) {
    errors.push('artifact runtime.json patches do not match engine.json patches');
  }

  // jniLibs: the executables Android runs from nativeLibraryDir.
  // Default pairs the artifact dir with its sibling jniLibs tree
  // (assets/runtime/<id> -> ../../../jniLibs/<abi>), so verifying a foreign or
  // temporary artifact never compares against this checkout's own jniLibs.
  const jniDir = options.jniLibs
    ? join(resolve(options.jniLibs), target.abi)
    : resolve(dir, '..', '..', '..', 'jniLibs', target.abi);
  const jniNotes = [];
  let jniVerified = false;
  if (options.jniLibs || existsSync(jniDir)) {
    for (const [name, expected] of Object.entries(artifacts)) {
      if (name === 'rootfs.tar.zst') continue;
      const file = join(jniDir, name);
      if (!existsSync(file)) {
        errors.push(`jniLibs artifact missing: ${file}`);
        continue;
      }
      const actual = sha256File(file);
      if (isHexSha256(expected) && actual !== expected.toLowerCase()) {
        errors.push(`jniLibs ${name} sha256 mismatch: expected ${expected}, got ${actual}`);
      }
      if ((statSync(file).mode & 0o111) === 0) {
        errors.push(`jniLibs ${name} is not executable: ${file}`);
      }
    }
    jniVerified = true;
  } else {
    jniNotes.push(`jniLibs: not present at ${jniDir} (pass --jni-libs <dir> to verify)`);
  }

  // index.json: native-side abi -> target-id map, next to the target dirs.
  const indexPath = options.index ? resolve(options.index) : join(dirname(dir), 'index.json');
  const indexNotes = [];
  if (existsSync(indexPath)) {
    const index = readJson(indexPath, errors, 'artifact index.json');
    if (isObject(index)) {
      for (const [abi, id] of Object.entries(index)) {
        if (!Object.prototype.hasOwnProperty.call(ABI_TABLE, abi)) {
          errors.push(`index.json: unknown abi ${JSON.stringify(abi)}`);
        } else if (!engine.targets.some((entry) => entry.id === id)) {
          errors.push(`index.json: ${abi} -> ${JSON.stringify(id)} is not a declared target`);
        }
      }
      if (index[target.abi] !== target.id) {
        errors.push(
          `index.json: ${target.abi} must map to ${target.id} (got ${JSON.stringify(index[target.abi])})`,
        );
      }
    }
  } else {
    indexNotes.push(`index.json: not present at ${indexPath} (pass --index <file> to verify)`);
  }

  return { dir, runtimeJson, jniDir: jniVerified ? jniDir : null, jniNotes, indexNotes, indexPath };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node runtime/verify-runtime.mjs [--strict] [--target <id>]... [--all-targets]');
    console.log('                                        [--dir <dir>] [--jni-libs <dir>] [--index <file>]');
    console.log('                                        [--engine <path>] [--plugins <path>]');
    console.log('  --strict        verify built artifacts (runtime.json + real sha256/size)');
    console.log('  --target <id>   target to verify when --strict (repeatable)');
    console.log('  --all-targets   with --strict: require every target to be built');
    console.log('  --dir <dir>     artifact dir (default: android assets runtime/<target-id>)');
    console.log('  --jni-libs <dir> jniLibs root to verify (default: <artifact-dir>/../../../jniLibs when present)');
    console.log('  --index <file>  assets/runtime/index.json to verify (default: next to --dir)');
    console.log('  --engine <path> engine.json to validate (default: next to this script)');
    console.log('  --plugins <path> plugins.json to validate (default: sibling of engine.json)');
    process.exit(0);
  }

  const errors = [];
  const engine = readJson(args.engine, errors, 'engine.json');
  const plugins = readJson(args.plugins, errors, 'plugins.json');

  if (engine) validateEngine(engine, errors);
  if (plugins) validatePlugins(plugins, errors);

  if (errors.length > 0) {
    for (const err of errors) console.error(`runtime: error: ${err}`);
    process.exit(1);
  }

  const targets = engine.targets;
  const builtTargets = targets.filter((target) => target.status === 'built');
  const statusCounts = {
    planned: targets.filter((target) => target.status === 'planned').length,
    built: builtTargets.length,
  };

  console.log(`runtime: status=${engine.status}${args.strict ? ' (strict)' : ''}`);
  console.log(`  engine: ${engine.engine.package}@${engine.engine.version} (${engine.engine.source})`);
  console.log(`  node: ${engine.node.version} (range ${engine.node.range}) ${engine.node.libc}`);
  console.log(`  pnpm: ${engine.pnpm.version}`);
  console.log(`  proot: ${engine.proot.flavor}/${engine.proot.version} (${engine.proot.loader} + ${engine.proot.libraries.join(', ')})`);
  console.log(`  zstd: ${engine.zstd.version} (${engine.zstd.build}, -> ${engine.zstd.file})`);
  console.log(`  targets: ${targets.length} (default ${engine.defaultTarget}; built ${statusCounts.built}, planned ${statusCounts.planned})`);
  for (const target of targets) {
    const dir = artifactDir(args, target, targets.length);
    console.log(
      `    ${target.id.padEnd(20)} ${target.status.padEnd(8)} abi=${target.abi.padEnd(10)} ` +
        `node=${target.node.arch.padEnd(5)} rootfs=${target.rootfs.distribution}/${target.rootfs.arch.padEnd(5)} ` +
        `proot=${target.proot.arch}` + (args.strict ? '' : `\n${' '.repeat(6)}artifacts: ${dir}`),
    );
  }
  console.log(`  patches: ${engine.patches.length}`);
  console.log(
    `  plugins: profile=${plugins.profile}, install=${plugins.install.length}, exclude=${plugins.exclude.length}`,
  );

  if (!args.strict) {
    if (engine.status === 'planned') {
      console.log('runtime: planned (no target built yet); manifest is valid.');
    } else if (engine.status === 'partial') {
      console.log(
        `runtime: partial; ${targets.length - builtTargets.length} of ${targets.length} targets not built yet; ` +
          'manifest is valid (run --strict --target <id> to verify artifacts).',
      );
    } else {
      console.log('runtime: built; manifest is valid (run with --strict to verify artifacts).');
    }
    process.exit(0);
  }

  // ---- strict ------------------------------------------------------------
  const byId = new Map(targets.map((target) => [target.id, target]));
  let selected;
  if (args.targets.length > 0) {
    selected = [];
    for (const id of args.targets) {
      const target = byId.get(id);
      if (!target) {
        console.error(`runtime: error: unknown --target ${JSON.stringify(id)} (known: ${[...byId.keys()].join(', ')})`);
        process.exit(1);
      }
      selected.push(target);
    }
  } else if (args.allTargets) {
    selected = targets;
  } else {
    selected = builtTargets;
    if (selected.length === 0) {
      console.error(
        `runtime: error: no target is built (engine.json status=${JSON.stringify(engine.status)}); ` +
          'run build/build-runtime.sh --target <id>, or pass --target <id> to verify a specific built target.',
      );
      process.exit(1);
    }
  }

  const strictErrors = [];
  let verified = 0;
  for (const target of selected) {
    if (target.status !== 'built') {
      strictErrors.push(
        `target ${target.id} is not built (status=${JSON.stringify(target.status)}); run build/build-runtime.sh --target ${target.id}`,
      );
      continue;
    }
    const dir = artifactDir(args, target, selected.length);
    const targetErrors = [];
    const result = verifyArtifacts(engine, target, dir, args, targetErrors);
    if (targetErrors.length > 0) {
      strictErrors.push(...targetErrors);
      continue;
    }
    verified += 1;
    console.log(`  verified ${target.id}:`);
    console.log(`    dir: ${result.dir}`);
    console.log(`    rootfs.tar.zst: ${target.rootfs.size} bytes sha256=${target.rootfs.sha256} (match)`);
    console.log(
      `    proot: ${target.proot.arch} ${engine.proot.flavor}/${engine.proot.version} ` +
        `[${libNames(engine).map((name) => `${name}=${target.proot.libs[name].slice(0, 8)}`).join(', ')}] (match)`,
    );
    console.log(`    zstd: ${target.zstd.arch} sha256=${target.zstd.sha256} (${target.zstd.build}, match)`);
    console.log(
      `    runtime.json: engine=${result.runtimeJson.engine?.version} node=${result.runtimeJson.node?.version}/${result.runtimeJson.node?.arch} ` +
        `pnpm=${result.runtimeJson.pnpm?.version} patches=${(result.runtimeJson.patches ?? []).length}`,
    );
    if (result.jniDir) {
      console.log(`    jniLibs: ${result.jniDir} (${Object.keys(expectedArtifacts(engine, target)).filter((name) => name !== 'rootfs.tar.zst').join(' + ')} verified)`);
    }
    for (const note of [...result.jniNotes, ...result.indexNotes]) console.log(`    note: ${note}`);
  }

  if (strictErrors.length > 0) {
    for (const err of strictErrors) console.error(`runtime: error: ${err}`);
    process.exit(1);
  }
  console.log(`runtime: strict ok; ${verified} target artifact(s) verified.`);
  process.exit(0);
}

main();
