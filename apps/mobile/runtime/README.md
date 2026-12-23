# Mobile runtime truth source

This directory is the **single source of truth** for the DSH engine that the
Android app embeds, and the **install policy** for the plugins installed into
the mobile profile at first run.

> Status (2026-12-21): **both runtime targets are built** (`engine.json`
> `status: "built"`, 2/2 targets).
>
> - `android-x86_64-dev` — Ubuntu 24.04 amd64 rootfs + Node 24.22.3 x64 +
>   pnpm 12.16.1 + `@deepseek-ai/dsh@0.3.0-rc.1`, Termux **bionic proot**
>   (`libproot.so` + loader + libtalloc + libandroid-shmem) and an **NDK
>   bionic-static zstd**. Verified end to end on a local Android 14 x86_64
>   emulator — see [Emulator evidence](#emulator-evidence-android-14-x86_64).
> - `android-arm64` — Ubuntu 24.04 **arm64** rootfs + Node 24.22.3 **arm64** +
>   pnpm 12.16.1 + the same DSH, Termux **aarch64** bionic proot and an **NDK
>   aarch64** bionic-static zstd. Built and verified under emulation (aarch64
>   Docker userland + `chroot` of the extracted rootfs): `node -v`,
>   `dsh --version`, `pnpm --version`, `require('koffi')`,
>   `require('node-pty')` and `dsh web` all run as **arm64** — see
>   [arm64 evidence](#arm64-evidence-emulated). A test on a real arm64 phone
>   (Redmi K30 Pro / K60) is the remaining step — see
>   [Remaining real-device test](#remaining-real-device-test).
>
> Both artifact sets live in `android/app/src/main/assets/runtime/<target-id>/`
> and `android/app/src/main/jniLibs/<abi>/` (both gitignored). The embedded
> release path (Kotlin `DshRuntime` + local WebView for a release APK) is
> device-side work outside this directory; this directory only guarantees that
> the arm64 engine assets exist, are pinned, and really are aarch64.

## Why bionic (Android seccomp), not a glibc static proot

Measured on the emulator app sandbox: a **static glibc** proot/zstd (and a musl
static build) is killed by Android's app seccomp with `SIGSYS` (exit 159);
`adb shell` is not filtered, so host/shell-only testing looks fine and proves
nothing. A dynamically linked distro `zstd` cannot run from
`nativeLibraryDir` either.

So the shipped binaries are:

| Binary | Source | Why |
| --- | --- | --- |
| `libproot.so` | Termux `proot` 5.1.107.105 (`x86_64` deb for the dev target, `aarch64` deb for the release target), patched `NEEDED libtalloc.so.2 → libtalloc.so`, `RUNPATH=$ORIGIN` | bionic PIE, survives app seccomp |
| `libproot-loader.so` | Termux `proot` deb `libexec/proot/loader` | PRoot needs its own loader; native side sets `PROOT_LOADER` |
| `libtalloc.so` | Termux `libtalloc` 2.6.0 deb (same arch as the target) | proot dependency, resolves from `$ORIGIN` |
| `libandroid-shmem.so` | Termux `libandroid-shmem` 0.7 deb (same arch as the target) | proot dependency |
| `libzstd.so` | zstd **1.6.0 source**, built by the Android NDK (`x86_64-linux-android24-clang` / `aarch64-linux-android24-clang`) with `LDFLAGS=-static` | tool that runs on device: `libzstd.so -d -c rootfs.tar.zst` |

Device-side rules (native module owns them, documented here so the pins stay
honest):

- execute from `nativeLibraryDir`, never from `assets/`;
- set `PROOT_LOADER=<nativeLibraryDir>/libproot-loader.so` and
  `LD_LIBRARY_PATH=<nativeLibraryDir>`;
- **do not set `PROOT_NO_SECCOMP`** — it disables PRoot's own seccomp rewrites
  and `rename` then fails with `ENOSYS`;
- `PATH=/usr/local/bin:/usr/bin:/bin` (dsh's shebang is `#!/usr/bin/env node`),
  `DSH_HOME`, `HOME`, `TERM=xterm-256color`, `LANG=C.UTF-8`.

## Engine / plugin split

| Layer | Truth source | Where it lives | Change triggers APK rebuild? |
| --- | --- | --- | --- |
| **Engine** (DSH + Node + pnpm + rootfs + proot + zstd) | `engine.json` | `android/app/src/main/assets/runtime/<target-id>/` + `android/app/src/main/jniLibs/<abi>/` | **Yes** |
| **Plugins** (horon, credentials-vaultwarden; 其余能力在私有装配包 `dsh-harness` 的模块里 —— SH5 删掉旧 cockpit / leftpanel / design-system，OLD3 又删掉已搬进模块的 context-domains / archify-projects / plugin-updater，`dsh-harness` 不从 Release 分发) | `plugins.json` | `DSH_HOME/profiles/web` on device, installed by DSH/pnpm from GitHub Release tarballs | **No** |

- `plugins.json` is a **policy list only** — package names, not plugin code.
  `install` holds the mobile-usable plugins (`full` / `partial` tiers);
  `exclude` holds desktop-only plugins such as `@xirizhi/dsh-mobile-plugin`.
  The APK build graph must not depend on any individual plugin package; plugin
  releases never rebuild the APK.
- `verify-runtime.mjs` validates the manifests (shape, semver, ABI/arch
  agreement, Termux package pins, patch array, plugin list consistency) and,
  with `--strict`, the built artifacts. It never touches the network and never
  writes files.

## `engine.json` schema (schemaVersion 2)

Shared pins at the top level; every build variant in `targets[]`:

```jsonc
{
  "schemaVersion": 2,
  "status": "built",                      // aggregate: planned | partial | built
  "defaultTarget": "android-x86_64-dev",
  "engine": { "package": "@deepseek-ai/dsh", "version": "0.3.0-rc.1", "source": "npm" },
  "node": { "version": "24.22.3", "range": "^24.22.3 || >=26.13.1", "libc": "glibc" },
  "pnpm": { "version": "12.16.1" },
  "proot": {
    "version": "5.1.107.105",
    "flavor": "termux-bionic",
    "loader": "libproot-loader.so",
    "libraries": ["libtalloc.so", "libandroid-shmem.so"]
  },
  "zstd": {
    "version": "1.6.0",
    "file": "libzstd.so",
    "build": "android-ndk-bionic-static",
    "androidApi": 24,
    "source": { "kind": "source-tarball", "url": "…/zstd-1.6.0.tar.gz", "sha256": "…" }
  },
  "hostTools": {                          // host-only verification tool, never shipped
    "proot": { "version": "5.5.0", "url": "…/proot", "sha256": "…" }
  },
  "patches": [],
  "targets": [
    {
      "id": "android-x86_64-dev",
      "status": "built",                  // planned | built
      "abi": "x86_64",                    // x86_64 | arm64-v8a
      "node":   { "arch": "x64", "tarball": "…", "url": "…", "sha256": "…" },
      "rootfs": { "distribution": "ubuntu-24.04", "arch": "amd64", "image": "ubuntu:24.04",
                  "platform": "linux/amd64", "sha256": "…", "size": 0 },
      "proot": {
        "arch": "x86_64",
        "packages": [
          { "name": "proot", "version": "5.1.107.105", "file": "proot_5.1.107.105_x86_64.deb", "url": "…", "sha256": "…" },
          { "name": "libtalloc", "version": "2.6.0", "file": "libtalloc_2.6.0_x86_64.deb", "url": "…", "sha256": "…" },
          { "name": "libandroid-shmem", "version": "0.7", "file": "libandroid-shmem_0.7_x86_64.deb", "url": "…", "sha256": "…" }
        ],
        "libs": {                          // recorded by build-runtime.sh (--record)
          "libproot.so": "…", "libproot-loader.so": "…", "libtalloc.so": "…", "libandroid-shmem.so": "…"
        }
      },
      "zstd": { "arch": "x86_64", "file": "libzstd.so", "build": "android-ndk-bionic-static", "sha256": "…" }
    },
    {
      "id": "android-arm64",
      "status": "built",
      "abi": "arm64-v8a",
      "node":   { "arch": "arm64", "tarball": "node-v24.22.3-linux-arm64.tar.xz", "url": "…", "sha256": "…" },
      "rootfs": { "distribution": "ubuntu-24.04", "arch": "arm64", "image": "ubuntu:24.04",
                  "platform": "linux/arm64", "sha256": "…", "size": 251663461, "uncompressedSize": 1247561216 },
      "proot": {
        "arch": "aarch64",
        "packages": [                      // Termux binary-aarch64 index, sha256-pinned
          { "name": "proot", "version": "5.1.107.105", "file": "proot_5.1.107.105_aarch64.deb", "url": "…", "sha256": "…" },
          { "name": "libtalloc", "version": "2.6.0", "file": "libtalloc_2.6.0_aarch64.deb", "url": "…", "sha256": "…" },
          { "name": "libandroid-shmem", "version": "0.7", "file": "libandroid-shmem_0.7_aarch64.deb", "url": "…", "sha256": "…" }
        ],
        "libs": { "libproot.so": "…", "libproot-loader.so": "…", "libtalloc.so": "…", "libandroid-shmem.so": "…" }
      },
      "zstd": { "arch": "arm64", "file": "libzstd.so", "build": "android-ndk-bionic-static", "sha256": "…" }
    }
  ]
}
```

Rules enforced by both `verify-runtime.mjs` and `tools/mobile/check-mobile-runtime.mjs`:

- `engine` / `node` / `pnpm` / `proot` / `zstd` versions are **shared** by all
  targets. `node.version` must satisfy `node.range`; `libc` must be `glibc`.
- `proot.version` is a version string (Termux `5.1.107.105` is not semver);
  `flavor`/`loader`/`libraries` describe the bionic bundle.
- `zstd.build` must be `android-ndk-bionic-static` (a glibc build would be
  killed on device) and the source tarball pin (`url` + `sha256`) is required.
- `hostTools.proot` pins the host-only glibc static proot the probe uses.
- `targets[]` must include `android-x86_64-dev` (dev / emulator) and
  `android-arm64` (release), ids unique, `defaultTarget` declared.
- Per-target arch names must agree with the ABI:

  | abi | node.arch | rootfs.arch | proot.arch | zstd.arch |
  | --- | --- | --- | --- | --- |
  | `x86_64` | `x64` | `amd64` | `x86_64` | `x86_64` |
  | `arm64-v8a` | `arm64` | `arm64` | `aarch64` | `arm64` |

- Every pinned Termux deb must be built for the target: when a `proot.packages[]`
  entry's `file`/`url` carries an arch token (`x86_64`, `aarch64`, `i686`) it
  must be the token of `proot.arch`, otherwise the manifest is rejected (an
  `x86_64` deb pinned in `android-arm64` would ship a foreign binary).

- A `built` target must carry `rootfs.sha256` + `rootfs.size`, a **`proot.libs`
  entry for every shipped library** (libproot.so, the loader and each
  `proot.libraries` entry, all 64-hex), and `zstd.sha256`. It must also pin the
  three Termux packages (`proot`, `libtalloc`, `libandroid-shmem`) with
  `file`/`url`/`sha256`.
- Top-level `status` is the aggregate of `targets[].status`
  (`planned` / `partial` / `built`); `build-runtime.sh` recomputes it on
  `--record`.

### Hashes are a reference-build pin

`rootfs.tar.zst` comes from `docker export | zstd`, so a rebuild is **not
bit-reproducible** (tar mtimes, apt ordering, npm metadata). The hashes in
`engine.json` pin the artifact of the verified build; `build-runtime.sh`
re-pins them by default after the probe passes (`--no-record` opts out).
`--strict` checks the local artifact against these pins.

## Target matrix

| Target id | ABI | Rootfs | proot (jniLibs) | zstd | Status |
| --- | --- | --- | --- | --- | --- |
| `android-x86_64-dev` | `x86_64` | ubuntu-24.04 `amd64` | Termux bionic `proot 5.1.107.105` + `libtalloc 2.6.0` + `libandroid-shmem 0.7` + loader | NDK bionic-static `1.6.0` | **built** + emulator-verified |
| `android-arm64` | `arm64-v8a` | ubuntu-24.04 `arm64` | Termux **aarch64** bionic `proot 5.1.107.105` + `libtalloc 2.6.0` + `libandroid-shmem 0.7` + loader | NDK **aarch64** bionic-static `1.6.0` | **built** + emulated-verified + K30 Pro local smoke passed |

### How the arm64 target is built and (cross-arch) verified

Everything comes from `engine.json` (`targets[android-arm64]`); nothing is
hand-assembled and no artifact is ever faked:

1. **Termux aarch64 pins** — the three debs come from the `binary-aarch64`
   index (`https://packages.termux.dev/apt/termux-main/dists/stable/main/binary-aarch64/Packages.gz`):
   `proot_5.1.107.105_aarch64.deb` (sha256 `da3294…b1439`),
   `libtalloc_2.6.0_aarch64.deb` (sha256 `9e1a28…8d753d`),
   `libandroid-shmem_0.7_aarch64.deb` (sha256 `0da3a2…57ff6`). Each is
   sha256-verified before `ar` + `tar` extraction.
2. **arm64 rootfs** — `docker build --platform linux/arm64` on `ubuntu:24.04`
   with the Node `linux-arm64` tarball (sha256-checked). The build host needs
   registered binfmt:
   `docker run --privileged --rm tonistiigi/binfmt --install arm64`;
   the script pre-flights `docker run --rm --platform linux/arm64 ubuntu:24.04 true`
   and fails loudly instead of falling back to x86.
3. **patchelf + NDK cross-compile** work on any host arch: they only rewrite
   the `libproot.so` NEEDED/RUNPATH and compile `aarch64` static zstd.
4. **Executing** the rootfs is what the emulated probe adds: when
   `rootfs arch (arm64) != host arch (amd64)`, `probe-runtime.sh` runs an
   `ubuntu:24.04` `--platform linux/arm64` container that bind-mounts the
   extracted rootfs and `chroot`s into it with the **exact same** `env -i …`
   command vector as the host-proot mode, so every assertion is identical.
   Guest writable state is a tmpfs (`/tmp`, `/root`): the chroot never leaves
   root-owned files inside the repo. `--no-emul` refuses to probe a foreign
   rootfs instead of "verifying" it by static inspection only.

## Build

```bash
# x86_64 dev runtime (default on an x86_64 host); re-pins engine.json hashes
bash apps/mobile/runtime/build/build-runtime.sh --target android-x86_64-dev

# arm64 release runtime (cross-built from an x86_64 host via binfmt; re-pins hashes)
bash apps/mobile/runtime/build/build-runtime.sh --target android-arm64

# arm64 build on a host without binfmt: the pre-flight check fails loudly
# (docker run --privileged --rm tonistiigi/binfmt --install arm64 to enable it)

# build without touching engine.json
bash apps/mobile/runtime/build/build-runtime.sh --target android-x86_64-dev --no-record

# custom output dir / jniLibs root / skip the host probe
bash apps/mobile/runtime/build/build-runtime.sh --target android-x86_64-dev --out /tmp/rt
bash apps/mobile/runtime/build/build-runtime.sh --target android-x86_64-dev --jni-libs /tmp/jniLibs
bash apps/mobile/runtime/build/build-runtime.sh --target android-x86_64-dev --no-probe

# foreign-arch rootfs probing (android-arm64 on an x86_64 host) is refused
# instead of faked when the emulated path is not allowed
bash apps/mobile/runtime/build/probe-runtime.sh --target android-arm64 --no-emul \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-arm64
```

Steps (all versions/URLs/sha256 come from `engine.json`):

1. `docker build -f build/Dockerfile.runtime` on `ubuntu:24.04`:
   `ca-certificates curl xz-utils git python3.12 python3-venv tini procps`,
   Node from the official tarball into `/opt/node` (sha256-verified, symlinked
   into `/usr/local/bin`), npm prefix pinned to `/usr/local`, `pnpm@12.16.1`,
   `npm i -g @deepseek-ai/dsh@0.3.0-rc.1`. apt lists/caches and npm cache are
   removed. npm ≥ 11.19 blocks lifecycle scripts by default, so the install
   passes `--allow-scripts=…`; the Dockerfile fails loudly if dsh pulls in an
   install script that is not on the allow-list.
2. Asserts in-image `node -v`, `dsh --version`, `pnpm --version` match the pins.
3. `docker export | zstd -19` → `rootfs.tar.zst`; computes its sha256/size and
   the uncompressed size.
4. `make-proot-libs.sh`: downloads the three pinned Termux debs, verifies their
   sha256, unpacks them with `ar` + `tar` (no `dpkg-deb`), copies `proot` +
   `loader` + `libtalloc.so` + `libandroid-shmem.so` into the artifact dir under
   their jniLibs names, `patchelf --replace-needed libtalloc.so.2 libtalloc.so
   --set-rpath '$ORIGIN'`, then asserts Android ELF / bionic PIE / `$ORIGIN`
   RUNPATH / static loader.
5. `make-zstd-lib.sh`: locates the Android NDK (`ANDROID_NDK_HOME`, else the
   newest `/opt/android-sdk/ndk/*` or `~/Android/Sdk/ndk/*`), builds zstd from
   the pinned tarball with `<abi>-linux-android24-clang` + `LDFLAGS=-static`,
   strips it, asserts `file` reports an Android static ELF and that
   `--version` prints `v1.6.0`. **No NDK means a hard failure** — there is no
   glibc fallback.
6. Installs all five binaries into `jniLibs/<abi>/` (0755) and writes
   `assets/runtime/index.json` (`{"x86_64":"android-x86_64-dev","arm64-v8a":"android-arm64"}`).
7. `emit-runtime-json.mjs` writes `runtime.json` + `SHA256SUMS`.
8. `probe-runtime.sh`: executes the rootfs and statically validates the five
   bionic binaries. Native arch → **host mode**, using the **host-only glibc
   proot** from `hostTools` (the shipped one is Android-only). Cross arch →
   **emulated mode**, an arm64 Docker userland + `chroot` (see
   [How the arm64 target is built and (cross-arch) verified](#how-the-arm64-target-is-built-and-cross-arch-verified)).
9. Records by default: `record-artifact.mjs` pins the hashes into `engine.json`.

Default output: `apps/mobile/android/app/src/main/assets/runtime/<target-id>/`
(gitignored). Build cache: `apps/mobile/runtime/build/.cache/` (gitignored;
`DSH_RUNTIME_CACHE`). Probe work dir (extracted rootfs + probe logs):
`${TMPDIR:-/tmp}/dsh-runtime-probe/<target>/` (`DSH_RUNTIME_PROBE_DIR`) — kept
out of the repo because an emulated guest writes as uid 0. jniLibs root:
`apps/mobile/android/app/src/main/jniLibs/` (`--jni-libs` /
`DSH_RUNTIME_JNI_LIBS`).

### Artifact layout

```text
apps/mobile/android/app/src/main/assets/runtime/
  index.json                       {"x86_64":"android-x86_64-dev","arm64-v8a":"android-arm64"}
  android-x86_64-dev/
    rootfs.tar.zst   ~245 MiB compressed / ~1.19 GiB uncompressed
    libproot.so      ~324 KiB  Termux bionic proot, NEEDED [libtalloc.so libandroid-shmem.so], RUNPATH=$ORIGIN
    libproot-loader.so ~18 KiB static loader
    libtalloc.so     ~33 KiB
    libandroid-shmem.so ~14 KiB
    libzstd.so       ~1.3 MiB  NDK bionic-static, stripped
    runtime.json     pins + proot libs + zstd + jniLibs list + layout
    SHA256SUMS       sha256sum -c compatible
  android-arm64/
    rootfs.tar.zst   251663461 B (240.0 MiB) / 1247561216 B uncompressed (1189.8 MiB)
                     sha256 0439158528f908b4d6705b5899d4868107aa3a12c3b515f0c798a237a1935f9d
    libproot.so        331233 B sha256 d8acfa7eb29e6c9b886b3d86da843ec8e548b6d6c86104ee2d2853560f709e9d
    libproot-loader.so  18136 B sha256 1da54355333cca3fb6ee10e3b82a24df24fb230c99241ce83809bf9e240609b5
    libtalloc.so        34096 B sha256 71983028b0c38e5e3efe635a3c249724d6af73dfee7c40731430b397599e6cb5
    libandroid-shmem.so 14432 B sha256 84475798e07c8174dbbfaec70a827fdb02f19ffa69a589380c13e7507fd0e731
    libzstd.so         1256736 B sha256 996276a049f6e6dd6651c837ad341921e985ce6540e1a510e3b75530e01ea9ca
    runtime.json / SHA256SUMS      (same schema as the x86_64 target)
apps/mobile/android/app/src/main/jniLibs/x86_64/
  libproot.so  libproot-loader.so  libtalloc.so  libandroid-shmem.so  libzstd.so   (0755)
apps/mobile/android/app/src/main/jniLibs/arm64-v8a/
  libproot.so  libproot-loader.so  libtalloc.so  libandroid-shmem.so  libzstd.so   (0755)
```

`runtime.json` records the Termux proot version/flavor/loader/libraries, a
`proot.libs` hash map for every shipped library, the zstd build (`android-ndk-bionic-static`),
the `jniLibs.files` list, `layout.globalNodeModules` (`/usr/local/lib/node_modules`),
and the flat aliases (`rootfsSha256`, `prootSha256`, `zstdSha256`, `size`).
`jniLibs.dir` is repo-relative (`android/app/src/main/jniLibs/<abi>`), so the
device never needs a host path.

The artifact dir mirrors the jniLibs bytes so build/probe/`--strict` have one
verifiable source. Cost: ~1.7 MB extra per target inside the APK assets; the
native module only executes the `nativeLibraryDir` copies.

Rootfs contents: no plugin code, no user profile, no secrets. `node-pty` ships
`prebuilds/linux-x64/pty.node` (x86_64 rootfs) / `prebuilds/linux-arm64/pty.node`
(arm64 rootfs); koffi 3.1.1 ships its native binding in
`@koromix/koffi-linux-x64` / `@koromix/koffi-linux-arm64`. Both load inside the
runtime (the probe checks them in both targets).

## Verify / probe

```bash
# manifest only (no artifacts read); exit 0 for planned/partial/built
node apps/mobile/runtime/verify-runtime.mjs

# strict: one built target, artifact dir + sibling jniLibs + index.json
node apps/mobile/runtime/verify-runtime.mjs --strict --target android-x86_64-dev \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-x86_64-dev

# strict with explicit paths
node apps/mobile/runtime/verify-runtime.mjs --strict --target android-x86_64-dev \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-x86_64-dev \
  --jni-libs apps/mobile/android/app/src/main/jniLibs \
  --index apps/mobile/android/app/src/main/assets/runtime/index.json

# strict: every built target (fails if none is built) / all targets required
node apps/mobile/runtime/verify-runtime.mjs --strict
node apps/mobile/runtime/verify-runtime.mjs --strict --all-targets

# strict: the arm64 release runtime (artifact dir + jniLibs/arm64-v8a + index.json)
node apps/mobile/runtime/verify-runtime.mjs --strict --target android-arm64 \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-arm64

# host probe only (needs the hostTools proot from the cache)
bash apps/mobile/runtime/build/probe-runtime.sh --target android-x86_64-dev \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-x86_64-dev \
  --proot-tool apps/mobile/runtime/build/.cache/hostTools/proot-5.5.0

# emulated probe for the arm64 rootfs (aarch64 docker userland + chroot)
bash apps/mobile/runtime/build/probe-runtime.sh --target android-arm64 \
  --dir apps/mobile/android/app/src/main/assets/runtime/android-arm64

# gate + tests
node --test tools/mobile/test/check-mobile-runtime.test.mjs
pnpm nx run workspace-tools:mobile-runtime
```

`--strict` verifies, per selected target: `runtime.json` field-for-field
(engine/pnpm/target/node/rootfs/proot/zstd/patches), the real sha256 of
`rootfs.tar.zst` and each shipped binary, exec bits on the binaries, the jniLibs
copies (`libproot.so`, `libproot-loader.so`, `libtalloc.so`,
`libandroid-shmem.so`, `libzstd.so` — default path
`<artifact-dir>/../../../jniLibs/<abi>`, or `--jni-libs`), and `index.json`
(`<abi>` must map to the target id; unknown abi/target ids are errors).

What `probe-runtime.sh` checks:

- **rootfs** — native target arch: the host-only glibc proot
  (`-0 -r <rootfs> -b /proc -b /dev -b /sys -w /`); cross arch: an
  `--platform linux/<rootfs arch>` container + `chroot`. Same command vector:
  `node -v` → `v24.22.3`, `node -p process.arch` → the target arch
  (`x64`/`arm64`), `dsh --version` → `0.3.0-rc.1`, `pnpm --version` →
  `12.16.1`, `python3` 3.12.x, `git`, `require('koffi')`,
  `require('node-pty')`, and (best effort) `dsh web --no-open --host 127.0.0.1
  --port 0` printing `dsh web: http://127.0.0.1:<port>/?token=…` that answers
  HTTP 303.
- **bionic binaries** (they cannot run on a Linux host):
  `libproot.so` is an Android ELF bionic PIE **of the target arch** whose NEEDED
  is `libtalloc.so`+`libandroid-shmem.so` (not `libtalloc.so.2`) with
  `RUNPATH=$ORIGIN`; the loader is a static ELF; the two libraries are Android
  ELFs of the target arch; `libzstd.so` is an Android static ELF of the target
  arch and `--version` prints `v1.6.0` (run on the host through binfmt when the
  arch differs, else inside the emulated container).

## Emulator evidence (Android 14 x86_64)

Measured on the local Android 14 x86_64 emulator (`adb root`, app sandbox,
unpacked under app-private storage), token redacted:

- **glibc static proot/zstd in the app sandbox:** `SIGSYS`, exit 159 (app
  seccomp); musl static also fails on `set_robust_list`. The same binaries run
  from `adb shell`, which is not seccomp-filtered — shell-only testing is a
  false positive.
- **Termux bionic proot + NDK bionic-static zstd:** works.
  - `proot -0 -r rootfs -b /proc -b /dev -b /sys -w / … /usr/local/bin/node -v`
    → `v24.22.3` (with `PROOT_TMP_DIR` writable)
  - `… /usr/local/bin/dsh --version` → `0.3.0-rc.1`
    (with `PATH=/usr/local/bin:/usr/bin:/bin`; dsh's shebang is
    `#!/usr/bin/env node`)
  - `dsh web --no-open --host 127.0.0.1 --port 0` →
    `dsh web: http://127.0.0.1:<port>/?token=<redacted>`; without the token the
    HTTP answer is `401`, with it `303` (then the WebView login flow)
  - native side: `PROOT_LOADER=<nativeLibraryDir>/libproot-loader.so`,
    `LD_LIBRARY_PATH=<nativeLibraryDir>`, **no `PROOT_NO_SECCOMP`**
    (setting it disables PRoot's seccomp rewrites and `rename` fails with
    `ENOSYS`)
- **End to end:** `prepare()` unpacked the rootfs, the foreground service
  started `proot` + `dsh web`, the WebView loaded the local URL, and the
  processes `libproot.so` + `node` stayed alive.
- The emulator's built-in WebView 113 lacks `Promise.withResolvers` /
  `AbortSignal.any`; the App injects a small compatibility polyfill in
  `LocalWebScreen` before content loads, after which the DSH UI connects.
- Device-side fixes found by this E2E: `TarExtractor` restores the tar mode
  when Android SELinux denies hard links (otherwise a hard-linked `pnpm` is
  left `0600` and cannot be executed); a reinstall deletes the old rootfs
  before extracting the new one (avoid peak-space exhaustion); `resolv.conf`
  is written from the active Android network and bind-mounted into the guest
  (Docker export leaves it empty, so pnpm/DSH would otherwise fail DNS).

## arm64 evidence (emulated)

No arm64 phone was attached to the build host, so `android-arm64` was verified
by **executing the real arm64 rootfs under emulation**: `probe-runtime.sh`
emulated mode runs `docker run --platform linux/arm64 ubuntu:24.04` and
`chroot`s into the extracted rootfs (binfmt/qemu-aarch64 came from
`docker run --privileged --rm tonistiigi/binfmt --install arm64`).

`bash apps/mobile/runtime/build/build-runtime.sh --target android-arm64`
(port/timing vary; hashes are the ones recorded in `engine.json`):

```text
build-runtime: target=android-arm64 abi=arm64-v8a node=24.22.3/arm64 rootfs=ubuntu-24.04/arm64 proot=5.1.107.105/aarch64@termux-bionic zstd=1.6.0/arm64@android-ndk-bionic-static
build-runtime: image versions: node=v24.22.3 dsh=0.3.0-rc.1 pnpm=12.16.1 globalNodeModules=/usr/local/lib/node_modules
build-runtime: rootfs.tar.zst: 251663461 bytes
make-proot-libs: proot bundle ok: libproot-loader.so + libtalloc.so libandroid-shmem.so (bionic, RUNPATH=$ORIGIN)
make-zstd-lib: zstd lib ok: …/assets/runtime/android-arm64/libzstd.so
emit-runtime-json: wrote …/android-arm64/runtime.json (rootfs 251663461 bytes sha256=0439158528f908b4d6705b5899d4868107aa3a12c3b515f0c798a237a1935f9d, 5 jniLibs files)
probe-runtime: emulated probe: linux/arm64 container (ubuntu:24.04) + chroot of the extracted rootfs
probe-runtime: PASS  rootfs node -v -> v24.22.3
probe-runtime: PASS  rootfs node process.arch -> arm64 (emulated mode, expected arm64)
probe-runtime: rootfs uname -m -> aarch64 (kernel view; node process.arch=arm64 is the architecture proof)
probe-runtime: PASS  rootfs dsh --version -> 0.3.0-rc.1
probe-runtime: PASS  rootfs pnpm --version -> 12.16.1
probe-runtime: PASS  rootfs python3 --version -> Python 3.12.3
probe-runtime: PASS  rootfs git --version -> git version 2.43.0
probe-runtime: PASS  node-pty prebuilds/linux-arm64 present: pty.node
probe-runtime: PASS  koffi native package @koromix/koffi-linux-arm64 present: README.md index.js linux_arm64 musl_arm64 package.json
probe-runtime: PASS  require('koffi') -> koffi 3.1.1
probe-runtime: PASS  require('node-pty') -> spawn is function
probe-runtime: PASS  libproot.so: Android bionic PIE termux-bionic/5.1.107.105, NEEDED [libtalloc.so libandroid-shmem.so], RUNPATH=$ORIGIN
probe-runtime: PASS  libproot.so arch is aarch64: ELF 64-bit LSB shared object, ARM aarch64, version 1 (SYSV), dynamically linked, interpreter /system/bin/linker64, for Android 24, built by NDK r30 (16248370), stripped
probe-runtime: PASS  libproot-loader.so: static ELF (ELF 64-bit LSB executable, ARM aarch64, version 1 (SYSV), statically linked, stripped)
probe-runtime: PASS  libzstd.so: Android static arm64 ELF -> *** Zstandard CLI (64-bit) v1.6.0, by Yann Collet ***
probe-runtime: PASS  dsh web URL captured and answered HTTP 303 (fetch from inside the linux/arm64 guest): http://127.0.0.1:<port>/
probe-runtime: probe ok for android-arm64 in emulated mode
record-artifact: android-arm64 -> built (rootfs 251663461 bytes sha256=0439158528f908b4d6705b5899d4868107aa3a12c3b515f0c798a237a1935f9d, proot libs libproot.so=d8acfa7e libproot-loader.so=1da54355 libtalloc.so=71983028 libandroid-shmem.so=84475798, zstd sha256=996276a049f6e6dd6651c837ad341921e985ce6540e1a510e3b75530e01ea9ca); engine status=built
```

`<probe dir>/android-arm64/probe.json` (written next to the extracted rootfs):

```json
{
  "target": "android-arm64",
  "result": "ok",
  "mode": "emulated",
  "node": "v24.22.3",
  "nodeArch": "arm64",
  "unameMachine": "aarch64",
  "dsh": "0.3.0-rc.1",
  "pnpm": "12.16.1",
  "prootFlavor": "termux-bionic",
  "webUrlCaptured": true
}
```

Strict artifact verification (also checks `jniLibs/arm64-v8a` + `index.json`):

```text
$ node apps/mobile/runtime/verify-runtime.mjs --strict --target android-arm64 --dir apps/mobile/android/app/src/main/assets/runtime/android-arm64
runtime: status=built (strict)
  targets: 2 (default android-x86_64-dev; built 2, planned 0)
  verified android-arm64:
    rootfs.tar.zst: 251663461 bytes sha256=0439158528f908b4d6705b5899d4868107aa3a12c3b515f0c798a237a1935f9d (match)
    proot: aarch64 termux-bionic/5.1.107.105 [libproot.so=d8acfa7e, libproot-loader.so=1da54355, libtalloc.so=71983028, libandroid-shmem.so=84475798] (match)
    zstd: arm64 sha256=996276a049f6e6dd6651c837ad341921e985ce6540e1a510e3b75530e01ea9ca (android-ndk-bionic-static, match)
    runtime.json: engine=0.3.0-rc.1 node=24.22.3/arm64 pnpm=12.16.1 patches=0
    jniLibs: …/jniLibs/arm64-v8a (libproot.so + libproot-loader.so + libtalloc.so + libandroid-shmem.so + libzstd.so verified)
runtime: strict ok; 1 target artifact(s) verified.
```

What this does and does **not** prove:

- proves the rootfs really contains aarch64 Node/DSH/pnpm and the
  `linux-arm64` prebuilds, and that `dsh web` starts and serves as aarch64;
- proves the shipped proot/zstd are Android **arm64** bionic ELFs with the
  expected NEEDED/RUNPATH, and `libzstd.so --version` prints `v1.6.0`;
- does **not** prove PRoot itself runs inside the Android app sandbox on arm64:
  the shipped proot is bionic-only (a Linux host cannot load it) and qemu-user
  cannot reproduce an Android app's seccomp filter. The real-phone test below
  is the remaining verification — no arm64 artifact is claimed as
  device-verified.

## Remaining real-device test

1. Build the APK with the arm64 runtime present: the Gradle build reads
   `assets/runtime/index.json` → `arm64-v8a` → `android-arm64`, and a build for
   that abi without those assets must fail loudly.
2. On device, `adb shell getprop ro.product.cpu.abi` → `arm64-v8a`.
3. Start the local engine and confirm the same evidence the x86_64 emulator
   produced: `libproot.so` running from `nativeLibraryDir`, a live guest
   `node`, `dsh web: http://127.0.0.1:<port>/?token=…` printed, HTTP `303`
   with the token (`401` without), and the WebView showing the DSH UI.
4. Record the result here (device model, Android version, app version, date).

## First-run flow (target, native side)

The native module already has the device-side pieces; the intended flow is:

1. Read `assets/runtime/index.json` to pick the target for the device ABI.
2. Read `assets/runtime/<target-id>/runtime.json`, verify `rootfsSha256`.
3. Decompress `libzstd.so -d -c rootfs.tar.zst` into app-private storage.
4. Start `proot` from `nativeLibraryDir` (loader via `PROOT_LOADER`) and run
   `dsh web --host 127.0.0.1 --port 0`, parse the printed URL/token.
5. Load that URL in a WebView (local mode); install `plugins.json` entries into
   `DSH_HOME/profiles/web` on first online run.

Remote mode (Tailscale + bridge + the hand-written RN screens) is unchanged.
The **release APK is still remote-only**; the debug/dev APK now includes the
local mode described above.

## Nx targets

```bash
pnpm nx run dsh-mobile-app:runtime:build          # build default target (cache: false)
pnpm nx run dsh-mobile-app:runtime:verify         # manifest check (cached)
pnpm nx run dsh-mobile-app:runtime:verify:strict  # strict for android-x86_64-dev (build first)
pnpm nx run dsh-mobile-app:runtime:verify:strict:arm64  # strict for android-arm64 (build first)
pnpm nx run dsh-mobile-app:runtime:probe          # host probe (build first)
pnpm nx run dsh-mobile-app:runtime:probe:arm64    # emulated arm64 probe (build first, needs binfmt)
```

## Files

- `engine.json` — engine pins + per-target Termux proot packages, jniLibs
  hashes and NDK zstd pins (schemaVersion 2).
- `plugins.json` — mobile profile plugin install policy.
- `verify-runtime.mjs` — manifest/artifact validator.
- `build/Dockerfile.runtime` — rootfs image recipe.
- `build/build-runtime.sh` — build orchestrator.
- `build/make-proot-libs.sh` — Termux debs → patchelf'ed bionic jniLibs.
- `build/make-zstd-lib.sh` — pinned zstd source → NDK bionic-static libzstd.so.
- `build/target-info.mjs` — resolves one target from `engine.json`.
- `build/emit-runtime-json.mjs` — writes `runtime.json` + `SHA256SUMS`.
- `build/emit-runtime-index.mjs` — writes `assets/runtime/index.json`.
- `build/record-artifact.mjs` — pins a verified build into `engine.json`.
- `build/probe-runtime.sh` — rootfs + bionic binary verification (host-only
  glibc proot for native arch, emulated arm64 docker chroot for cross-arch).
- Generated assets (`android/app/src/main/assets/runtime/`,
  `android/app/src/main/jniLibs/`) and `build/.cache/` are gitignored;
  `apps/mobile/.gitignore` re-includes `runtime/build/` so these scripts stay
  committable.

## Known follow-ups

- `android-arm64`: built, pinned and emulated-verified, but **not yet run on a
  real arm64 phone** — see
  [Remaining real-device test](#remaining-real-device-test).
- `.github/workflows/release-app.yml` still reads the schemaVersion-1 fields
  `engine.rootfs?.sha256` / `engine.proot?.sha256` for `release-manifest.json`;
  it should read the target entry and the jniLibs list (out of scope here).
- Rootfs size (~240 MiB compressed / ~1.19 GiB uncompressed per target) exceeds
  the 220 MB plan budget; an APK that shipped both targets would carry both
  asset sets, so a release APK must select one abi.
- `index.json` lists every declared target, including unbuilt ones (by design:
  an arm64 release build must fail loudly instead of silently using x86_64).
- Device-side pieces (Kotlin `DshRuntime`, foreground service, WebView local
  mode, plugin bootstrap) live outside this directory.
- Cross-arch probing needs binfmt/qemu on the build host; a host without it
  cannot verify a foreign rootfs and the probe refuses (`--no-emul`) rather than
  inspecting the tarball only.
