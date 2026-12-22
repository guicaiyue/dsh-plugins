#!/usr/bin/env bash
# ============================================================================
# build-runtime.sh — build one Android runtime target (Phase 2).
#
# Builds the rootfs with Docker, exports it as rootfs.tar.zst, turns the pinned
# Termux debs into Android bionic proot jniLibs (proot + loader + libtalloc +
# libandroid-shmem, patchelf'ed to $ORIGIN), builds the pinned zstd with the
# Android NDK as a bionic static libzstd.so, writes runtime.json + SHA256SUMS,
# probes the result on the host (host-only glibc proot for the rootfs + static
# checks of the bionic binaries), writes assets/runtime/index.json, and records
# the artifact hashes into engine.json (on by default; --no-record opts out).
#
# Target definitions (versions, URLs, sha256 pins) live in
# apps/mobile/runtime/engine.json (schemaVersion 2). Nothing here invents
# versions: a missing pin or an unavailable platform fails the build.
#
# Usage:
#   bash build-runtime.sh [--target <id>] [--out <dir>] [--no-record]
#                         [--no-probe] [--jni-libs <dir>] [--help]
#
# Defaults:
#   --target   host arch x86_64 -> android-x86_64-dev; aarch64 -> android-arm64
#   --out      apps/mobile/android/app/src/main/assets/runtime/<target-id>/
#   --record   on by default: docker export is not bit-reproducible, so every
#              build re-pins its hashes (rootfs + every jniLibs binary) into
#              engine.json after the probe passes (--no-record keeps it untouched)
#   cache      apps/mobile/runtime/build/.cache (gitignored; override with
#              DSH_RUNTIME_CACHE)
#   jniLibs    apps/mobile/android/app/src/main/jniLibs/<abi> (gitignored;
#              override with --jni-libs or DSH_RUNTIME_JNI_LIBS). Receives the
#              Termux bionic proot bundle (libproot.so, libproot-loader.so,
#              libtalloc.so, libandroid-shmem.so) and the NDK bionic-static
#              libzstd.so, executable from Android's nativeLibraryDir.
#
# Environment:
#   DSH_RUNTIME_CACHE       cache dir (docker context, probe rootfs)
#   DSH_RUNTIME_OUT         artifact root (default: android app assets runtime/)
#   DSH_RUNTIME_JNI_LIBS    jniLibs root (default: android app src/main/jniLibs)
#   DSH_RUNTIME_ZSTD_LEVEL  zstd level for rootfs.tar.zst (default 19)
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${RUNTIME_DIR}/../.." && cd .. && pwd)"
ENGINE_JSON="${DSH_RUNTIME_ENGINE_JSON:-${RUNTIME_DIR}/engine.json}"
CACHE_DIR="${DSH_RUNTIME_CACHE:-${SCRIPT_DIR}/.cache}"
ARTIFACT_ROOT="${DSH_RUNTIME_OUT:-${REPO_ROOT}/apps/mobile/android/app/src/main/assets/runtime}"
JNI_LIBS_ROOT="${DSH_RUNTIME_JNI_LIBS:-${REPO_ROOT}/apps/mobile/android/app/src/main/jniLibs}"
ZSTD_LEVEL="${DSH_RUNTIME_ZSTD_LEVEL:-19}"

usage() {
  sed -n '2,40p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

fail() {
  echo "build-runtime: error: $*" >&2
  exit 1
}

info() {
  echo "build-runtime: $*"
}

TARGET=""
OUT_DIR=""
# A new rootfs.tar.zst is never byte-identical to the previous one, so the
# recorded pins must follow the artifact. --no-record leaves engine.json alone.
RECORD=1
PROBE=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      [[ $# -ge 2 ]] || fail "--target requires a target id"
      TARGET="$2"
      shift 2
      ;;
    --out)
      [[ $# -ge 2 ]] || fail "--out requires a directory"
      OUT_DIR="$2"
      shift 2
      ;;
    --record)
      RECORD=1
      shift
      ;;
    --no-record)
      RECORD=0
      shift
      ;;
    --no-probe)
      PROBE=0
      shift
      ;;
    --jni-libs)
      [[ $# -ge 2 ]] || fail "--jni-libs requires a directory"
      JNI_LIBS_ROOT="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "unknown argument: $1 (see --help)"
      ;;
  esac
done

# --- host facts -------------------------------------------------------------
HOST_ARCH="$(uname -m)"
case "${HOST_ARCH}" in
  x86_64) HOST_ROOTFS_ARCH="amd64" ;;
  aarch64|arm64) HOST_ROOTFS_ARCH="arm64" ;;
  *) HOST_ROOTFS_ARCH="${HOST_ARCH}" ;;
esac

if [[ -z "${TARGET}" ]]; then
  case "${HOST_ARCH}" in
    x86_64) TARGET="android-x86_64-dev" ;;
    aarch64|arm64) TARGET="android-arm64" ;;
    *) fail "cannot pick a default target for host arch ${HOST_ARCH}; pass --target <id>" ;;
  esac
fi

# --- required tools ---------------------------------------------------------
for tool in node docker zstd curl sha256sum tar; do
  command -v "${tool}" >/dev/null 2>&1 || fail "required tool not found: ${tool}"
done
node -v >/dev/null 2>&1 || fail "node is not runnable"
docker info >/dev/null 2>&1 || fail "docker daemon is not reachable"

# --- load the target definition from engine.json ----------------------------
declare -A T=()
while IFS= read -r line; do
  [[ -z "${line}" ]] && continue
  key="${line%%=*}"
  value="${line#*=}"
  T["${key}"]="${value}"
done < <(node "${SCRIPT_DIR}/target-info.mjs" --target "${TARGET}" --engine "${ENGINE_JSON}")

for key in target_id target_abi engine_package engine_version pnpm_version \
           node_version node_arch node_tarball node_url node_sha256 \
           rootfs_distribution rootfs_arch rootfs_image rootfs_platform \
           proot_version proot_flavor proot_loader proot_libraries proot_arch \
           zstd_version zstd_file zstd_build zstd_source_url zstd_source_sha256 zstd_arch \
           host_proot_version host_proot_url host_proot_sha256; do
  [[ -n "${T[${key}]:-}" ]] || fail "engine.json target ${TARGET}: missing required field (${key})"
done

ENGINE_PACKAGE="${T[engine_package]}"
ENGINE_VERSION="${T[engine_version]}"
PNPM_VERSION="${T[pnpm_version]}"
NODE_VERSION="${T[node_version]}"
NODE_TARBALL="${T[node_tarball]}"
NODE_URL="${T[node_url]}"
NODE_SHA256="${T[node_sha256]}"
ROOTFS_ARCH="${T[rootfs_arch]}"
ROOTFS_IMAGE="${T[rootfs_image]}"
ROOTFS_PLATFORM="${T[rootfs_platform]}"
ZSTD_VERSION="${T[zstd_version]}"
ZSTD_FILE="${T[zstd_file]}"
ZSTD_SOURCE_URL="${T[zstd_source_url]}"
ZSTD_SOURCE_SHA256="${T[zstd_source_sha256]}"
ZSTD_ARCH="${T[zstd_arch]}"

if [[ -z "${OUT_DIR}" ]]; then
  OUT_DIR="${ARTIFACT_ROOT}/${TARGET}"
fi
# Absolute path without creating the directory yet (creation happens only after
# the target is known to be buildable, so a blocked target leaves no empty dir).
OUT_DIR="$(node -e 'console.log(require("node:path").resolve(process.argv[1]))' "${OUT_DIR}")"

info "target=${TARGET} abi=${T[target_abi]} node=${NODE_VERSION}/${T[node_arch]} rootfs=${T[rootfs_distribution]}/${ROOTFS_ARCH} proot=${T[proot_version]}/${T[proot_arch]}@${T[proot_flavor]} zstd=${ZSTD_VERSION}/${ZSTD_ARCH}@${T[zstd_build]}"
info "out=${OUT_DIR}"
info "jniLibs=${JNI_LIBS_ROOT}/${T[target_abi]}"
info "cache=${CACHE_DIR}"

# --- platform feasibility (never fake a cross-arch build) -------------------
PLATFORM_ARGS=()
if [[ "${ROOTFS_PLATFORM}" != "linux/${HOST_ROOTFS_ARCH}" ]]; then
  info "checking whether docker can execute ${ROOTFS_PLATFORM} binaries on this ${HOST_ARCH} host"
  if ! docker run --rm --platform "${ROOTFS_PLATFORM}" "${ROOTFS_IMAGE}" true >/dev/null 2>&1; then
    fail "cannot build ${TARGET} on this host: docker cannot execute ${ROOTFS_PLATFORM} binaries (no qemu/binfmt for ${ROOTFS_ARCH}). Install binfmt (e.g. 'docker run --privileged --rm tonistiigi/binfmt --install arm64') or build on an ${ROOTFS_ARCH} host. Refusing to fake artifacts."
  fi
  PLATFORM_ARGS=(--platform "${ROOTFS_PLATFORM}")
fi

if [[ -z "${ZSTD_SOURCE_URL}" || -z "${ZSTD_SOURCE_SHA256}" ]]; then
  fail "cannot build ${TARGET}: engine.json has no pinned zstd source for arch ${ZSTD_ARCH}"
fi

if [[ -z "${T[proot_flavor]}" || -z "${T[proot_loader]}" || -z "${T[proot_libraries]}" ]]; then
  fail "cannot build ${TARGET}: engine.json is missing the proot flavor/loader/libraries pins"
fi

mkdir -p "${CACHE_DIR}/context" "${OUT_DIR}"

# --- 1. build the rootfs image ---------------------------------------------
IMAGE="dsh-runtime:${TARGET}"
info "docker build ${IMAGE} (base ${ROOTFS_IMAGE}, platform ${ROOTFS_PLATFORM})"
docker build \
  "${PLATFORM_ARGS[@]}" \
  -f "${SCRIPT_DIR}/Dockerfile.runtime" \
  --build-arg "BASE_IMAGE=${ROOTFS_IMAGE}" \
  --build-arg "NODE_VERSION=${NODE_VERSION}" \
  --build-arg "NODE_TARBALL=${NODE_TARBALL}" \
  --build-arg "NODE_SHA256=${NODE_SHA256}" \
  --build-arg "PNPM_VERSION=${PNPM_VERSION}" \
  --build-arg "DSH_PACKAGE=${ENGINE_PACKAGE}" \
  --build-arg "DSH_VERSION=${ENGINE_VERSION}" \
  -t "${IMAGE}" \
  "${CACHE_DIR}/context"

# --- 2. assert the in-image versions before exporting ----------------------
run_in_image() {
  docker run --rm "${PLATFORM_ARGS[@]}" "${IMAGE}" "$@" | tr -d '\r'
}

NODE_OUT="$(run_in_image node -v)"
[[ "${NODE_OUT}" == "v${NODE_VERSION}" ]] || fail "node version mismatch in image: expected v${NODE_VERSION}, got ${NODE_OUT}"

DSH_OUT="$(run_in_image dsh --version)"
if [[ "${DSH_OUT}" != "${ENGINE_VERSION}" && "${DSH_OUT}" != *"${ENGINE_VERSION}"* ]]; then
  fail "dsh --version mismatch in image: expected ${ENGINE_VERSION}, got ${DSH_OUT}"
fi

PNPM_OUT="$(run_in_image pnpm --version)"
[[ "${PNPM_OUT}" == "${PNPM_VERSION}" ]] || fail "pnpm version mismatch in image: expected ${PNPM_VERSION}, got ${PNPM_OUT}"

GLOBAL_NODE_MODULES="$(run_in_image cat /etc/dsh-runtime-global-node-modules)"
[[ -n "${GLOBAL_NODE_MODULES}" ]] || fail "could not read the global node_modules root from the image"

info "image versions: node=${NODE_OUT} dsh=${DSH_OUT} pnpm=${PNPM_OUT} globalNodeModules=${GLOBAL_NODE_MODULES}"

# --- 3. export the rootfs and compress with zstd ---------------------------
THREADS="$(nproc 2>/dev/null || echo 4)"
if [[ "${THREADS}" -gt 8 ]]; then THREADS=8; fi

CID="$(docker create "${PLATFORM_ARGS[@]}" "${IMAGE}")"
cleanup_container() {
  if [[ -n "${CID:-}" ]]; then
    docker rm -f "${CID}" >/dev/null 2>&1 || true
  fi
}
trap cleanup_container EXIT

info "exporting rootfs -> ${OUT_DIR}/rootfs.tar.zst (zstd -${ZSTD_LEVEL}, ${THREADS} threads)"
docker export "${CID}" | zstd -q -f "-${ZSTD_LEVEL}" -T"${THREADS}" -o "${OUT_DIR}/rootfs.tar.zst"
docker rm "${CID}" >/dev/null
CID=""
trap - EXIT

ROOTFS_SIZE="$(stat -c %s "${OUT_DIR}/rootfs.tar.zst")"
info "rootfs.tar.zst: ${ROOTFS_SIZE} bytes"
UNCOMPRESSED_SIZE="$(zstd -dc "${OUT_DIR}/rootfs.tar.zst" | wc -c | tr -d ' ')"
[[ "${UNCOMPRESSED_SIZE}" -gt 0 ]] || fail "could not compute the uncompressed rootfs size"

# --- 4. Termux bionic proot bundle (Android app seccomp kills glibc static) --
# glibc/musl-static proot and a distro-linked proot die with SIGSYS in the app
# sandbox, so the shipped proot is Termux's bionic build plus its loader and
# libtalloc/libandroid-shmem, all patched to load from $ORIGIN.
info "preparing Termux bionic proot ${T[proot_version]} (${T[proot_arch]})"
bash "${SCRIPT_DIR}/make-proot-libs.sh" \
  --target "${TARGET}" \
  --out "${OUT_DIR}" \
  --engine "${ENGINE_JSON}" \
  --cache "${CACHE_DIR}"

# --- 4b. pinned zstd -> Android NDK bionic static --------------------------
# A dynamically linked zstd cannot run from nativeLibraryDir, and a
# glibc/musl-static one is killed by app seccomp; rebuild it with the NDK.
info "building bionic-static zstd ${ZSTD_VERSION} (${ZSTD_ARCH}) with the Android NDK"
bash "${SCRIPT_DIR}/make-zstd-lib.sh" \
  --target "${TARGET}" \
  --out "${OUT_DIR}" \
  --engine "${ENGINE_JSON}" \
  --cache "${CACHE_DIR}"

# --- 4c. install the executable native libs into jniLibs -------------------
IFS=',' read -r -a PROOT_LIBRARIES <<< "${T[proot_libraries]}"
JNI_FILES=("libproot.so" "${T[proot_loader]}" "${PROOT_LIBRARIES[@]}" "${ZSTD_FILE}")
ABI_DIR="${JNI_LIBS_ROOT}/${T[target_abi]}"
mkdir -p "${ABI_DIR}"
for file in "${JNI_FILES[@]}"; do
  [[ -f "${OUT_DIR}/${file}" ]] || fail "missing artifact ${OUT_DIR}/${file}"
  install -m 0755 "${OUT_DIR}/${file}" "${ABI_DIR}/${file}"
done
JNI_LIBS_REL="$(node -e '
const p = require("node:path");
const rel = p.relative(process.argv[1], process.argv[2]);
console.log(rel.startsWith("..") ? process.argv[2] : rel);
' "${REPO_ROOT}" "${ABI_DIR}")"
info "jniLibs ${ABI_DIR}: ${JNI_FILES[*]}"

# --- 5. write runtime.json + SHA256SUMS + assets/runtime/index.json --------
node "${SCRIPT_DIR}/emit-runtime-json.mjs" \
  --engine "${ENGINE_JSON}" \
  --target "${TARGET}" \
  --out "${OUT_DIR}" \
  --uncompressed-size "${UNCOMPRESSED_SIZE}" \
  --global-node-modules "${GLOBAL_NODE_MODULES}" \
  --jni-libs-rel "${JNI_LIBS_REL}"

# The native module selects the target from assets/runtime/index.json
# ({ "<abi>": "<target-id>" }), written next to the per-target directories.
node "${SCRIPT_DIR}/emit-runtime-index.mjs" --engine "${ENGINE_JSON}" --out "$(dirname "${OUT_DIR}")"

# --- 6. probe the built runtime ---------------------------------------------
# The shipped proot is bionic (Android-only) and cannot execute on Linux, so the
# probe executes the rootfs with a host-only glibc static proot from the build
# cache and statically checks the shipped bionic libs. On an x86_64 host an
# android-arm64 target cannot use a host proot for a foreign architecture: probe
# -runtime.sh then runs the extracted arm64 rootfs inside a
# `docker run --platform linux/arm64` userland with `chroot` (needs registered
# binfmt/qemu-aarch64) and asserts `node -p process.arch` -> arm64, so a
# cross-arch artifact is never recorded without real aarch64 execution.
PROBE_RAN=0
if [[ "${PROBE}" == "1" ]]; then
  if [[ "${ROOTFS_ARCH}" == "${HOST_ROOTFS_ARCH}" ]]; then
    HOST_PROOT_TOOL="${CACHE_DIR}/hostTools/proot-${T[host_proot_version]}"
    mkdir -p "${CACHE_DIR}/hostTools"
    if [[ ! -x "${HOST_PROOT_TOOL}" ]] || ! (echo "${T[host_proot_sha256]}  ${HOST_PROOT_TOOL}" | sha256sum -c - >/dev/null 2>&1); then
      info "fetching host-only glibc proot ${T[host_proot_version]} for the probe"
      curl -fsSL --retry 3 -o "${HOST_PROOT_TOOL}.tmp" "${T[host_proot_url]}"
      echo "${T[host_proot_sha256]}  ${HOST_PROOT_TOOL}.tmp" | sha256sum -c - >/dev/null || {
        rm -f "${HOST_PROOT_TOOL}.tmp"
        fail "host probe proot sha256 mismatch: engine.json pin ${T[host_proot_sha256]}"
      }
      chmod 0755 "${HOST_PROOT_TOOL}.tmp"
      mv -f "${HOST_PROOT_TOOL}.tmp" "${HOST_PROOT_TOOL}"
    fi
    info "probing the built runtime on the host with glibc proot ${T[host_proot_version]}"
    bash "${SCRIPT_DIR}/probe-runtime.sh" --target "${TARGET}" --dir "${OUT_DIR}" --proot-tool "${HOST_PROOT_TOOL}"
    PROBE_RAN=1
  else
    info "target rootfs arch ${ROOTFS_ARCH} != host arch ${HOST_ROOTFS_ARCH}: probing ${TARGET} under emulation (${ROOTFS_PLATFORM} via docker chroot)"
    bash "${SCRIPT_DIR}/probe-runtime.sh" --target "${TARGET}" --dir "${OUT_DIR}"
    PROBE_RAN=1
  fi
else
  info "probe disabled (--no-probe); engine.json will not be re-pinned"
fi

# --- 7. optionally record the artifact hashes into engine.json -------------
if [[ "${RECORD}" == "1" ]]; then
  if [[ "${PROBE_RAN}" != "1" && "${PROBE}" == "1" ]]; then
    fail "refusing to record hashes without a passed host probe for this target"
  fi
  node "${SCRIPT_DIR}/record-artifact.mjs" --engine "${ENGINE_JSON}" --target "${TARGET}" --out "${OUT_DIR}"
fi

# --- summary ----------------------------------------------------------------
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MiB`;
console.log(`build-runtime: done target=${r.target.id}`);
console.log(`  artifact dir: ${process.argv[2]}`);
console.log(`  rootfs.tar.zst: ${r.rootfs.size} bytes (${mb(r.rootfs.size)}), uncompressed ${mb(r.rootfs.uncompressedSize)}`);
console.log(`  rootfs.sha256: ${r.rootfs.sha256}`);
console.log(`  proot: ${r.proot.flavor}/${r.proot.version} (${r.proot.arch})`);
console.log(`  proot libs: ${Object.entries(r.proot.libs).map(([name, sha]) => `${name}=${sha.slice(0, 8)}`).join(", ")}`);
console.log(`  zstd: ${r.zstd.sha256} (${r.zstd.version}/${r.zstd.arch}, ${r.zstd.build})`);
console.log(`  jniLibs: ${r.jniLibs.dir} [${r.jniLibs.files.join(", ")}]`);
console.log(`  engine: ${r.engine.package}@${r.engine.version}, node ${r.node.version}/${r.node.arch}, pnpm ${r.pnpm.version}`);
' "${OUT_DIR}/runtime.json" "${OUT_DIR}"
