/**
 * Tests for tools/mobile/check-mobile-runtime.mjs and
 * apps/mobile/runtime/verify-runtime.mjs.
 *
 * Every test builds a throwaway workspace under os.tmpdir() that mirrors the repo
 * layout (apps/mobile/{package.json,runtime/*.json}, packages/<dir>/package.json,
 * tools/check-dsh-compat.mjs) and runs the exported checkMobileRuntime against it.
 * The verify-runtime CLI tests write a real (tiny) artifact directory — rootfs +
 * the Termux bionic proot libs + NDK bionic zstd — and run the script with
 * --engine/--plugins/--dir so nothing in the repository is touched.
 *
 * Run with: node --test tools/mobile/test/check-mobile-runtime.test.mjs
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkMobileRuntime } from '../check-mobile-runtime.mjs'

const ENGINE_VERSION = '0.3.0-rc.1'
const NODE_VERSION = '24.22.3'
const NODE_RANGE = '^24.22.3 || >=26.13.1'
const PNPM_VERSION = '12.16.1'
const PROOT_VERSION = '5.1.107.105'
const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)
const SHA_E = 'e'.repeat(64)
const SHA_F = 'f'.repeat(64)
const PROOT_LIBS = ['libproot.so', 'libproot-loader.so', 'libtalloc.so', 'libandroid-shmem.so']
const ZSTD_FILE = 'libzstd.so'
const ALL_JNI_LIBS = [...PROOT_LIBS, ZSTD_FILE]
const VERIFY_RUNTIME = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/mobile/runtime/verify-runtime.mjs',
)

/** Distinct valid-looking hashes per library file. */
const LIB_SHA = {
  'libproot.so': SHA_A,
  'libproot-loader.so': SHA_B,
  'libtalloc.so': SHA_C,
  'libandroid-shmem.so': SHA_D,
  'libzstd.so': SHA_E,
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function pluginPackage(name, tier, requires, dshRange = '^0.3.0-rc.1') {
  const dsh = { bundle: { patch: './cordis.patch.yml' } }
  if (tier !== undefined) dsh.mobile = { tier, requires: requires ?? [] }
  return {
    name,
    version: '0.1.0',
    type: 'module',
    dsh,
    engines: { node: NODE_RANGE, dsh: dshRange },
  }
}

function termuxPackages(arch = 'x86_64') {
  return [
    {
      name: 'proot',
      version: PROOT_VERSION,
      file: `proot_${PROOT_VERSION}_${arch}.deb`,
      url: `https://packages.termux.dev/apt/termux-main/pool/main/p/proot/proot_${PROOT_VERSION}_${arch}.deb`,
      sha256: SHA_D,
    },
    {
      name: 'libtalloc',
      version: '2.6.0',
      file: `libtalloc_2.6.0_${arch}.deb`,
      url: `https://packages.termux.dev/apt/termux-main/pool/main/libt/libtalloc/libtalloc_2.6.0_${arch}.deb`,
      sha256: SHA_C,
    },
    {
      name: 'libandroid-shmem',
      version: '0.7',
      file: `libandroid-shmem_0.7_${arch}.deb`,
      url: `https://packages.termux.dev/apt/termux-main/pool/main/liba/libandroid-shmem/libandroid-shmem_0.7_${arch}.deb`,
      sha256: SHA_B,
    },
  ]
}

/** One engine target, already shaped like schemaVersion 2. */
function engineTarget({ id, abi, nodeArch, rootfsArch, prootArch, zstdArch, nodeSha, packages }) {
  return {
    id,
    status: 'planned',
    abi,
    node: {
      arch: nodeArch,
      tarball: `node-v${NODE_VERSION}-linux-${nodeArch}.tar.xz`,
      url: `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${nodeArch}.tar.xz`,
      sha256: nodeSha,
    },
    rootfs: {
      distribution: 'ubuntu-24.04',
      arch: rootfsArch,
      image: 'ubuntu:24.04',
      platform: `linux/${rootfsArch}`,
      sha256: null,
      size: null,
    },
    proot: {
      arch: prootArch,
      packages: packages ?? [],
      libs: Object.fromEntries(PROOT_LIBS.map((name) => [name, null])),
    },
    zstd: {
      arch: zstdArch,
      file: ZSTD_FILE,
      build: 'android-ndk-bionic-static',
      sha256: null,
    },
  }
}

function baseEngineTargets() {
  return [
    engineTarget({
      id: 'android-x86_64-dev',
      abi: 'x86_64',
      nodeArch: 'x64',
      rootfsArch: 'amd64',
      prootArch: 'x86_64',
      zstdArch: 'x86_64',
      nodeSha: SHA_A,
      packages: termuxPackages('x86_64'),
    }),
    engineTarget({
      id: 'android-arm64',
      abi: 'arm64-v8a',
      nodeArch: 'arm64',
      rootfsArch: 'arm64',
      prootArch: 'aarch64',
      zstdArch: 'arm64',
      nodeSha: SHA_B,
    }),
  ]
}

function baseState() {
  return {
    packages: {
      'dsh-cockpit': pluginPackage('dsh-cockpit', 'full', []),
      'dsh-horon': pluginPackage(
        'dsh-horon',
        'partial',
        ['python3.12', 'uv'],
        '^0.2.1-rc.2 || ^0.3.0-rc.1',
      ),
      'dsh-plugin-updater': pluginPackage('@xirizhi/dsh-plugin-updater', 'full', [
        'pnpm',
        'network:github',
      ]),
      'dsh-mobile-plugin': pluginPackage(
        '@xirizhi/dsh-mobile-plugin',
        'desktop-only',
        ['tailscale', 'go-helper', 'bridge'],
        '^0.2.2-rc.1 || ^0.3.0-rc.1',
      ),
      'shared-private': {
        name: '@dsh-mobile/protocol',
        version: '0.1.0',
        private: true,
        type: 'module',
        engines: { node: '>=20.19', dsh: '^0.2.2-rc.1 || ^0.3.0-rc.1' },
      },
    },
    plugins: {
      schemaVersion: 1,
      profile: 'web',
      source: { kind: 'github-release', repo: 'guicaiyue/dsh-plugins' },
      install: ['dsh-cockpit', 'dsh-horon', '@xirizhi/dsh-plugin-updater'],
      exclude: ['@xirizhi/dsh-mobile-plugin'],
    },
    engine: {
      schemaVersion: 2,
      status: 'planned',
      defaultTarget: 'android-x86_64-dev',
      engine: { package: '@deepseek-ai/dsh', version: ENGINE_VERSION, source: 'npm' },
      node: { version: NODE_VERSION, range: NODE_RANGE, libc: 'glibc' },
      pnpm: { version: PNPM_VERSION },
      proot: {
        version: PROOT_VERSION,
        flavor: 'termux-bionic',
        loader: 'libproot-loader.so',
        libraries: ['libtalloc.so', 'libandroid-shmem.so'],
      },
      zstd: {
        version: '1.6.0',
        file: ZSTD_FILE,
        build: 'android-ndk-bionic-static',
        androidApi: 24,
        source: {
          kind: 'source-tarball',
          url: 'https://github.com/meta/zstd/releases/download/v1.6.0/zstd-1.6.0.tar.gz',
          sha256: SHA_F,
        },
      },
      hostTools: {
        proot: {
          version: '5.5.0',
          url: 'https://github.com/proot-me/proot/releases/download/v5.5.0/proot',
          sha256: SHA_A,
        },
      },
      patches: [],
      targets: baseEngineTargets(),
    },
    app: {
      name: 'dsh-mobile-app',
      version: '0.5.178',
      private: true,
      dependencies: { 'react-native': '0.89.1' },
      devDependencies: { jest: '29.6.3' },
    },
    managed: ['dsh-cockpit', 'dsh-horon', '@xirizhi/dsh-mobile-plugin'],
    compatTargets: ['0.3.0-rc.3', ENGINE_VERSION],
    skipEngine: false,
  }
}

function managedSource(names) {
  const rows = names
    .map((name) => `  Object.freeze({ dir: '${name}', name: '${name}', pack: '${name}' }),`)
    .join('\n')
  return `export const DEFAULT_MANAGED = Object.freeze([\n${rows}\n])\n`
}

function compatSource(targets) {
  return `const DEFAULT_TARGETS = [${targets.map((target) => `'${target}'`).join(', ')}]\n`
}

/** Build a temporary workspace, apply `mutate(state)`, write it out, run the check. */
async function runFixture(mutate = () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mobile-runtime-'))
  const state = baseState()
  mutate(state)

  for (const [dir, pkg] of Object.entries(state.packages)) {
    writeJson(path.join(root, 'packages', dir, 'package.json'), pkg)
  }
  fs.mkdirSync(path.join(root, 'packages', 'dsh-plugin-updater', 'lib'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'packages', 'dsh-plugin-updater', 'lib', 'config.js'),
    managedSource(state.managed),
  )
  fs.mkdirSync(path.join(root, 'apps', 'mobile', 'runtime'), { recursive: true })
  writeJson(path.join(root, 'apps', 'mobile', 'package.json'), state.app)
  if (!state.skipEngine) {
    writeJson(path.join(root, 'apps', 'mobile', 'runtime', 'engine.json'), state.engine)
  }
  writeJson(path.join(root, 'apps', 'mobile', 'runtime', 'plugins.json'), state.plugins)
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'tools', 'check-dsh-compat.mjs'),
    compatSource(state.compatTargets),
  )

  const result = await checkMobileRuntime({ root })
  return { root, state, result, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

const matching = (errors, pattern) => errors.filter((error) => pattern.test(error))

/** Fill a target with the hashes a real build would record (status=built). */
function markBuilt(target, { rootfsSha = SHA_A, size = 52_428_800, libs = LIB_SHA } = {}) {
  target.status = 'built'
  target.rootfs.sha256 = rootfsSha
  target.rootfs.size = size
  for (const name of Object.keys(target.proot.libs)) {
    target.proot.libs[name] = libs[name] ?? SHA_F
  }
  target.zstd.sha256 = libs[ZSTD_FILE] ?? SHA_E
}

/** Mark both targets built with distinct hashes and a consistent aggregate status. */
function markAllBuilt(state) {
  const [first, second] = state.engine.targets
  second.proot.packages = termuxPackages('aarch64')
  markBuilt(first, { rootfsSha: SHA_A, size: 52_428_800 })
  markBuilt(second, { rootfsSha: SHA_B, size: 61_865_984, libs: LIB_SHA })
  state.engine.status = 'built'
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

/**
 * Write a minimal engine + plugins manifest and a real artifact directory:
 * rootfs.tar.zst + the five jniLibs binaries + runtime.json + index.json.
 */
function writeVerifyFixture(state, targetId, { overrides = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-runtime-verify-'))
  const target = state.engine.targets.find((entry) => entry.id === targetId)
  const dir = path.join(root, 'artifact')
  fs.mkdirSync(dir, { recursive: true })

  const rootfs = Buffer.from('fake rootfs tar.zst bytes')
  fs.writeFileSync(path.join(dir, 'rootfs.tar.zst'), rootfs)

  const libBytes = {}
  const libShas = {}
  for (const name of ALL_JNI_LIBS) {
    libBytes[name] = Buffer.from(`fake ${name} for ${target.abi}`)
    libShas[name] = sha256(libBytes[name])
    fs.writeFileSync(path.join(dir, name), libBytes[name], { mode: 0o755 })
  }

  // A built target must pin the real artifact hashes, otherwise --strict would
  // (correctly) report a mismatch. Tests that tamper do it in runtime.json.
  if (target.status === 'built') {
    target.rootfs.sha256 = sha256(rootfs)
    target.rootfs.size = rootfs.length
    for (const name of PROOT_LIBS) target.proot.libs[name] = libShas[name]
    target.zstd.sha256 = libShas[ZSTD_FILE]
  }

  const runtime = {
    schemaVersion: 2,
    engine: { ...state.engine.engine },
    pnpm: { ...state.engine.pnpm },
    target: { id: target.id, abi: target.abi, nodeArch: target.node.arch },
    node: { version: NODE_VERSION, arch: target.node.arch, libc: 'glibc' },
    rootfs: {
      distribution: 'ubuntu-24.04',
      arch: target.rootfs.arch,
      file: 'rootfs.tar.zst',
      sha256: sha256(rootfs),
      size: rootfs.length,
      uncompressedSize: 1024,
      ...(overrides.rootfs ?? {}),
    },
    proot: {
      version: PROOT_VERSION,
      flavor: 'termux-bionic',
      arch: target.proot.arch,
      loader: state.engine.proot.loader,
      libraries: [...state.engine.proot.libraries],
      files: [...PROOT_LIBS],
      libs: { ...libShas },
      sha256: libShas['libproot.so'],
      ...(overrides.proot ?? {}),
    },
    zstd: {
      version: state.engine.zstd.version,
      arch: target.zstd.arch,
      build: state.engine.zstd.build,
      file: ZSTD_FILE,
      sha256: libShas[ZSTD_FILE],
      ...(overrides.zstd ?? {}),
    },
    patches: [],
    ...(overrides.top ?? {}),
  }
  writeJson(path.join(dir, 'runtime.json'), runtime)

  const enginePath = path.join(root, 'engine.json')
  const pluginsPath = path.join(root, 'plugins.json')
  writeJson(enginePath, state.engine)
  writeJson(pluginsPath, state.plugins)
  const indexPath = path.join(root, 'index.json')
  writeJson(
    indexPath,
    Object.fromEntries(state.engine.targets.map((entry) => [entry.abi, entry.id])),
  )
  return {
    root,
    dir,
    enginePath,
    pluginsPath,
    indexPath,
    libShas,
    libBytes,
    runtime,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  }
}

function runVerify(args) {
  return spawnSync(process.execPath, [VERIFY_RUNTIME, ...args], { encoding: 'utf8' })
}

function strictArgsFor(fixture, targetId, extra = []) {
  return [
    '--engine',
    fixture.enginePath,
    '--plugins',
    fixture.pluginsPath,
    '--strict',
    '--target',
    targetId,
    '--dir',
    fixture.dir,
    ...extra,
  ]
}

function strictArgs(fixture, extra = []) {
  return strictArgsFor(fixture, 'android-x86_64-dev', extra)
}

test('happy path: a coherent planned workspace has no errors', async (t) => {
  const { result, cleanup } = await runFixture()
  t.after(cleanup)

  assert.deepEqual(result.errors, [])
  assert.equal(result.summary.publishable, 4)
  assert.equal(result.summary.install, 3)
  assert.equal(result.summary.exclude, 1)
  assert.deepEqual(result.summary.tiers, { full: 2, partial: 1, 'desktop-only': 1 })
  assert.equal(result.summary.managed, 3)
  assert.equal(result.summary.engineVersion, ENGINE_VERSION)
  assert.equal(result.summary.status, 'planned')
  assert.equal(result.summary.builtTargets, 0)
  assert.deepEqual(
    result.summary.targets.map((target) => [target.id, target.status, target.abi]),
    [
      ['android-x86_64-dev', 'planned', 'x86_64'],
      ['android-arm64', 'planned', 'arm64-v8a'],
    ],
  )
  assert.ok(
    result.warnings.some((warning) => warning.includes('status=planned')),
    'planned status should be reported as a warning',
  )
})

test('missing dsh.mobile.tier is an error', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    delete state.packages['dsh-cockpit'].dsh.mobile
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /dsh\.mobile is missing/).length, 1)
  assert.ok(result.errors.some((error) => error.includes('packages/dsh-cockpit/package.json')))
})

test('an unknown tier and a partial tier without requires are errors', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.packages['dsh-cockpit'].dsh.mobile = { tier: 'mobile' }
    delete state.packages['dsh-horon'].dsh.mobile.requires
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /tier must be one of/).length, 1)
  assert.equal(matching(result.errors, /requires must be an array for tier "partial"/).length, 1)
})

test('install/exclude must split the publishable set exactly', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.plugins.install = ['dsh-cockpit', 'dsh-cockpit', 'dsh-ghost']
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /install contains "dsh-cockpit" twice/).length, 1)
  assert.equal(
    matching(result.errors, /install lists "dsh-ghost", which is not a publishable/).length,
    1,
  )
  assert.equal(
    matching(result.errors, /"dsh-horon" is in neither install nor exclude/).length,
    1,
  )
  assert.equal(
    matching(result.errors, /"@xirizhi\/dsh-plugin-updater" is in neither install nor exclude/)
      .length,
    1,
  )
})

test('a desktop-only plugin in the install list is an error', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.plugins.install.push('@xirizhi/dsh-mobile-plugin')
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /"@xirizhi\/dsh-mobile-plugin" is in both install and exclude/).length,
    1,
  )
})

test('engine version must satisfy every publishable engines.dsh range', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.engine.version = '9.9.9'
    state.compatTargets = ['0.3.0-rc.3', '9.9.9']
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /engines\.dsh .* does not accept the runtime engine 9\.9\.9/).length,
    4,
  )
})

test('an invalid engine version and a node.version outside node.range are errors', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.engine.version = 'latest'
    state.engine.node.version = '20.11.0'
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /engine\.version is not a valid semver version/).length, 1)
  assert.equal(
    matching(result.errors, /node\.version 20\.11\.0 does not satisfy node\.range/).length,
    1,
  )
})

test('status=planned is allowed, but a built target requires rootfs + lib + zstd hashes', async (t) => {
  const planned = await runFixture((state) => {
    state.engine.status = 'planned'
  })
  t.after(planned.cleanup)
  assert.deepEqual(planned.result.errors, [])

  const built = await runFixture((state) => {
    state.engine.status = 'built'
    state.engine.targets[1].proot.packages = termuxPackages('aarch64')
    for (const target of state.engine.targets) target.status = 'built'
  })
  t.after(built.cleanup)
  assert.equal(
    matching(built.result.errors, /rootfs\.sha256 must be a 64-character hex digest when status="built"/)
      .length,
    2,
  )
  assert.equal(
    matching(built.result.errors, /rootfs\.size must be a positive number of bytes when status="built"/)
      .length,
    2,
  )
  assert.equal(
    matching(built.result.errors, /proot\.libs\["libproot\.so"\] must be a 64-character hex digest when status="built"/)
      .length,
    2,
  )
  assert.equal(
    matching(built.result.errors, /zstd\.sha256 must be a 64-character hex digest when status="built"/)
      .length,
    2,
  )

  const complete = await runFixture((state) => {
    markAllBuilt(state)
  })
  t.after(complete.cleanup)
  assert.deepEqual(complete.result.errors, [])
  assert.equal(complete.result.summary.status, 'built')
  assert.equal(complete.result.summary.builtTargets, 2)
})

test('one built target + one planned target is a valid partial runtime', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    markBuilt(state.engine.targets[0])
    state.engine.status = 'partial'
  })
  t.after(cleanup)

  assert.deepEqual(result.errors, [])
  assert.equal(result.summary.status, 'partial')
  assert.equal(result.summary.builtTargets, 1)
  assert.ok(result.warnings.some((warning) => warning.includes('status=partial')))
})

test('aggregate status must match the per-target statuses', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    markBuilt(state.engine.targets[0])
    state.engine.status = 'planned'
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /does not match the aggregate of targets\[\]\.status/).length, 1)
})

test('per-target arch names must match the ABI', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.targets[0].node.arch = 'arm64'
    state.engine.targets[1].rootfs.arch = 'amd64'
    state.engine.targets[0].proot.arch = 'aarch64'
    state.engine.targets[1].zstd.arch = 'x86_64'
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /node\.arch must be "x64" for abi x86_64/).length, 1)
  assert.equal(matching(result.errors, /rootfs\.arch must be "arm64" for abi arm64-v8a/).length, 1)
  assert.equal(matching(result.errors, /proot\.arch must be "x86_64" for abi x86_64/).length, 1)
  assert.equal(matching(result.errors, /zstd\.arch must be "arm64" for abi arm64-v8a/).length, 1)
})

test('target ids must be unique slugs and both required targets must exist', async (t) => {
  const duplicate = await runFixture((state) => {
    state.engine.targets[1].id = 'android-x86_64-dev'
  })
  t.after(duplicate.cleanup)
  assert.equal(matching(duplicate.result.errors, /id is duplicated/).length, 1)

  const missing = await runFixture((state) => {
    state.engine.targets = state.engine.targets.slice(0, 1)
  })
  t.after(missing.cleanup)
  assert.equal(
    matching(missing.result.errors, /targets must include "android-arm64"/).length,
    1,
  )
})

test('an unknown abi and an invalid node tarball hash are errors', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.targets[0].abi = 'mips'
    state.engine.targets[1].node.sha256 = 'not-a-hash'
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /abi must be one of x86_64\|arm64-v8a/).length, 1)
  assert.equal(matching(result.errors, /node\.sha256 must be a 64-character hex digest/).length, 1)
})

test('the zstd NDK pin and per-target build are validated', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.zstd.build = 'glibc-static'
    state.engine.zstd.source.sha256 = 'not-a-hash'
    state.engine.targets[0].zstd.build = 'android-ndk-bionic-static'
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /zstd\.build must be one of android-ndk-bionic-static/).length,
    1,
  )
  assert.equal(
    matching(result.errors, /zstd\.source\.sha256 must be a 64-character hex digest/).length,
    1,
  )
})

test('a missing zstd block is an error', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    delete state.engine.zstd
    delete state.engine.targets[1].zstd
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /engine\.json: zstd must be an object/).length, 1)
  // engine-level + the one target whose zstd block was removed
  assert.equal(matching(result.errors, /zstd must be an object/).length, 2)
})

test('the Termux proot package pins and recorded libs are validated', async (t) => {
  const badPin = await runFixture((state) => {
    state.engine.targets[0].proot.packages[0].sha256 = 'not-a-hash'
    state.engine.targets[0].proot.libs['libtalloc.so'] = 'also-bad'
  })
  t.after(badPin.cleanup)
  assert.equal(
    matching(badPin.result.errors, /proot\.packages\[0\]\.sha256 must be a 64-character hex digest/).length,
    1,
  )
  assert.equal(
    matching(badPin.result.errors, /proot\.libs\["libtalloc\.so"\] must be a 64-character hex digest or null/).length,
    1,
  )

  const unexpected = await runFixture((state) => {
    state.engine.targets[0].proot.libs['libnope.so'] = SHA_A
  })
  t.after(unexpected.cleanup)
  assert.equal(
    matching(unexpected.result.errors, /proot\.libs has unexpected key "libnope\.so"/).length,
    1,
  )

  const builtWithoutPackages = await runFixture((state) => {
    markBuilt(state.engine.targets[0])
    state.engine.status = 'partial'
    state.engine.targets[0].proot.packages = []
  })
  t.after(builtWithoutPackages.cleanup)
  assert.equal(
    matching(builtWithoutPackages.result.errors, /proot\.packages must include "proot" when status="built"/)
      .length,
    1,
  )
})

test('Termux packages must be built for the target proot arch', async (t) => {
  // The arm64 target is pinned with x86_64 debs: the pin would ship a foreign binary.
  const wrongArch = await runFixture((state) => {
    state.engine.targets[1].proot.packages = termuxPackages('x86_64')
  })
  t.after(wrongArch.cleanup)
  assert.equal(
    matching(
      wrongArch.result.errors,
      /proot\.packages\[0\]\.file looks like a x86_64 package but the target proot arch is aarch64/,
    ).length,
    1,
  )
  assert.equal(
    matching(
      wrongArch.result.errors,
      /proot\.packages\[0\]\.url looks like a x86_64 package but the target proot arch is aarch64/,
    ).length,
    1,
  )
  // every package is validated, not just the first one
  assert.equal(
    matching(wrongArch.result.errors, /the target proot arch is aarch64/).length,
    6,
  )

  // The real pin (aarch64 debs on the arm64 target, x86_64 debs on the dev target)
  // stays clean.
  const correct = await runFixture((state) => {
    state.engine.targets[1].proot.packages = termuxPackages('aarch64')
  })
  t.after(correct.cleanup)
  assert.deepEqual(correct.result.errors, [])
})

test('the host-only probe proot pin is required', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    delete state.engine.hostTools
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /hostTools must be an object \(host-only verification tools\)/).length,
    1,
  )
})

test('defaultTarget must point at a declared target', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.engine.defaultTarget = 'android-armv7'
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /defaultTarget "android-armv7" is not one of targets\[\]/).length,
    1,
  )
})

test('apps/mobile must not depend on plugin packages or the DSH engine', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.app.dependencies['dsh-cockpit'] = '^0.1.0'
    state.app.devDependencies['@deepseek-ai/dsh'] = '0.3.0-rc.1'
  })
  t.after(cleanup)

  assert.equal(matching(result.errors, /must not be an app dependency — plugins/).length, 1)
  assert.equal(
    matching(result.errors, /devDependencies\.@deepseek-ai\/dsh must not be an app dependency/).length,
    1,
  )
})

test('DEFAULT_MANAGED must cover every publishable plugin except the updater', async (t) => {
  const missing = await runFixture((state) => {
    state.managed = ['dsh-cockpit', 'dsh-horon']
  })
  t.after(missing.cleanup)
  assert.equal(
    matching(
      missing.result.errors,
      /DEFAULT_MANAGED is missing publishable plugin "@xirizhi\/dsh-mobile-plugin"/,
    ).length,
    1,
  )

  const selfManaged = await runFixture((state) => {
    state.managed = [...state.managed, '@xirizhi/dsh-plugin-updater']
  })
  t.after(selfManaged.cleanup)
  assert.equal(
    matching(selfManaged.result.errors, /must not manage the updater itself/).length,
    1,
  )
})

test('DEFAULT_TARGETS must include the runtime engine version', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.compatTargets = ['0.3.0-rc.3', '0.3.0-rc.4']
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /DEFAULT_TARGETS .* does not include the runtime engine version/).length,
    1,
  )
})

test('a missing engine.json is reported instead of throwing', async (t) => {
  const { result, cleanup } = await runFixture((state) => {
    state.skipEngine = true
  })
  t.after(cleanup)

  assert.equal(
    matching(result.errors, /apps\/mobile\/runtime\/engine\.json: not found/).length,
    1,
  )
  // The independent checks still run.
  assert.ok(result.summary.publishable > 0)
})

// ---------------------------------------------------------------------------
// verify-runtime.mjs CLI (multi-target artifact verification)
// ---------------------------------------------------------------------------

test('verify-runtime: --strict passes for a built target with matching artifacts', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /verified android-x86_64-dev/)
  assert.match(result.stdout, /strict ok; 1 target artifact\(s\) verified\./)
})

test('verify-runtime: --strict rejects a tampered rootfs size', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev', {
    overrides: { rootfs: { size: 1 } },
  })
  t.after(fixture.cleanup)

  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /rootfs size/)
})

test('verify-runtime: --strict rejects a proot lib hash that disagrees with engine.json', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  writeJson(path.join(fixture.dir, 'runtime.json'), {
    ...fixture.runtime,
    proot: { ...fixture.runtime.proot, libs: { ...fixture.runtime.proot.libs, 'libtalloc.so': SHA_F } },
  })
  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /proot\.libs\["libtalloc\.so"\]/)
})

test('verify-runtime: --strict fails for a target that is not built', (t) => {
  const state = baseState()
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /is not built \(status="planned"\)/)
})

test('verify-runtime: a planned manifest is valid without --strict', (t) => {
  const state = baseState()
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  const result = runVerify(['--engine', fixture.enginePath, '--plugins', fixture.pluginsPath])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /status=planned/)
  assert.match(result.stdout, /android-arm64/)
})

test('verify-runtime: --strict verifies the five jniLibs binaries when present', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  const jniRoot = path.join(fixture.root, 'jniLibs')
  const jniDir = path.join(jniRoot, 'x86_64')
  fs.mkdirSync(jniDir, { recursive: true })
  for (const name of ALL_JNI_LIBS) {
    fs.copyFileSync(path.join(fixture.dir, name), path.join(jniDir, name))
    fs.chmodSync(path.join(jniDir, name), 0o755)
  }

  const ok = runVerify(strictArgs(fixture, ['--jni-libs', jniRoot]))
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /jniLibs: .*libproot\.so \+ libproot-loader\.so/)

  fs.writeFileSync(path.join(jniDir, ZSTD_FILE), Buffer.from('tampered'), { mode: 0o755 })
  const bad = runVerify(strictArgs(fixture, ['--jni-libs', jniRoot]))
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /jniLibs libzstd\.so sha256 mismatch/)
})

test('verify-runtime: --strict rejects a tampered zstd hash', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev', {
    overrides: { zstd: { sha256: SHA_A } },
  })
  t.after(fixture.cleanup)

  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /zstd sha256|zstd\.sha256/)
})

test('verify-runtime: --strict rejects an index.json that maps the wrong target', (t) => {
  const state = baseState()
  markBuilt(state.engine.targets[0])
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  writeJson(fixture.indexPath, { x86_64: 'android-arm64', 'arm64-v8a': 'android-arm64' })
  const result = runVerify(strictArgs(fixture))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /index\.json: x86_64 must map to android-x86_64-dev/)
})

test('verify-runtime: an unknown --target is a usage error', (t) => {
  const state = baseState()
  const fixture = writeVerifyFixture(state, 'android-x86_64-dev')
  t.after(fixture.cleanup)

  const result = runVerify([
    '--engine',
    fixture.enginePath,
    '--plugins',
    fixture.pluginsPath,
    '--strict',
    '--target',
    'android-riscv64',
  ])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /unknown --target "android-riscv64"/)
})

test('verify-runtime: --strict passes for a built arm64 target with aarch64 pins', (t) => {
  const state = baseState()
  state.engine.targets[1].proot.packages = termuxPackages('aarch64')
  markBuilt(state.engine.targets[1], { rootfsSha: SHA_B, size: 61_865_984 })
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-arm64')
  t.after(fixture.cleanup)

  const result = runVerify(strictArgsFor(fixture, 'android-arm64'))
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /verified android-arm64/)
  assert.match(result.stdout, /proot: aarch64 termux-bionic\/5\.1\.107\.105/)
  assert.match(result.stdout, /zstd: arm64 sha256=/)
  assert.match(result.stdout, /strict ok; 1 target artifact\(s\) verified\./)
})

test('verify-runtime: --strict rejects x86_64 Termux packages pinned on an arm64 target', (t) => {
  const state = baseState()
  state.engine.targets[1].proot.packages = termuxPackages('x86_64')
  markBuilt(state.engine.targets[1], { rootfsSha: SHA_B, size: 61_865_984 })
  state.engine.status = 'partial'
  const fixture = writeVerifyFixture(state, 'android-arm64')
  t.after(fixture.cleanup)

  const result = runVerify(strictArgsFor(fixture, 'android-arm64'))
  assert.equal(result.status, 1)
  assert.match(
    result.stderr,
    /looks like a x86_64 package but the target proot arch is aarch64/,
  )
})
