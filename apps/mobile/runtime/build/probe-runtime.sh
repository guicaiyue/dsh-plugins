#!/usr/bin/env bash
# ============================================================================
# probe-runtime.sh — verify a built runtime target.
#
# The shipped proot/zstd are Android **bionic** binaries (glibc/musl-static ones
# are killed by Android app seccomp with SIGSYS), so they cannot execute on the
# Linux host. The probe therefore does two things:
#
#   A. executes the rootfs and checks
#        - node -v, dsh --version, pnpm --version, python3, git
#        - require('koffi') and require('node-pty') inside the runtime
#        - node actually is the target architecture (process.arch)
#        - best effort: `dsh web --no-open --port 0` URL + HTTP answer
#   B. statically validates the shipped bionic binaries
#        - libproot.so: Android ELF, bionic PIE, NEEDED libtalloc.so +
#          libandroid-shmem.so (no Termux soname), RUNPATH=$ORIGIN
#        - libproot-loader.so: static ELF
#        - libtalloc.so / libandroid-shmem.so: Android shared objects
#        - libzstd.so: Android static ELF for the target arch, `--version`
#
# How A runs the rootfs depends on the target arch:
#
#   host mode (target rootfs arch == host arch)
#     a HOST-ONLY glibc static proot (--proot-tool, pinned in engine.json
#     hostTools, never shipped) + the same command list.
#
#   emulated mode (cross-arch, e.g. android-arm64 on an x86_64 host)
#     an arm64 userland container (`docker run --platform linux/<rootfs arch>`,
#     needs registered binfmt/qemu-aarch64) bind-mounts the extracted rootfs and
#     runs the very same binaries through `chroot`. Same assertions, plus proof
#     the executables really are aarch64. `--no-emul` forbids this path.
#
# The extracted rootfs and the guest scratch dir live outside the repository
# (default ${TMPDIR:-/tmp}/dsh-runtime-probe/<target>/, override with
# DSH_RUNTIME_PROBE_DIR): an emulated (docker chroot) guest writes as uid 0, and
# root-owned files inside apps/ break the repo's eslint walk. Download caches
# (hostTools, Termux debs, zstd) stay in build/.cache/.
#
# Usage:
#   bash probe-runtime.sh --target <id> --dir <artifact-dir> [--proot-tool <glibc proot>]
#                         [--no-web-probe] [--emul|--no-emul]
#
# --proot-tool defaults to engine.json hostTools.proot, downloaded into
# build/.cache/hostTools/ and sha256-verified. It is a host-only glibc proot:
# the shipped proot is Android bionic and cannot run on Linux.
#
# Environment:
#   DSH_RUNTIME_CACHE        cache dir (default: build/.cache)
#   DSH_RUNTIME_PROBE_DIR    extracted-rootfs / probe work dir
#                            (default: ${TMPDIR:-/tmp}/dsh-runtime-probe)
#   DSH_RUNTIME_EMUL_IMAGE   arm64 userland used in emulated mode
#                            (default: the target rootfs image, e.g. ubuntu:24.04)
#   ANDROID_NDK_HOME etc. are irrelevant here (only make-zstd-lib.sh needs them)
# ============================================================================
set -euo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENGINE_JSON="${DSH_RUNTIME_ENGINE_JSON:-${RUNTIME_DIR}/engine.json}"
CACHE_DIR="${DSH_RUNTIME_CACHE:-${SCRIPT_DIR}/.cache}"

fail() {
  echo "probe-runtime: error: $*" >&2
  exit 1
}

info() {
  echo "probe-runtime: $*"
}

TARGET=""
DIR=""
PROOT_TOOL=""
WEB_PROBE=1
EMUL_PREF="auto"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      [[ $# -ge 2 ]] || fail "--target requires a target id"
      TARGET="$2"
      shift 2
      ;;
    --dir)
      [[ $# -ge 2 ]] || fail "--dir requires a directory"
      DIR="$2"
      shift 2
      ;;
    --proot-tool)
      [[ $# -ge 2 ]] || fail "--proot-tool requires a path"
      PROOT_TOOL="$2"
      shift 2
      ;;
    --no-web-probe)
      WEB_PROBE=0
      shift
      ;;
    --emul)
      EMUL_PREF="force"
      shift
      ;;
    --no-emul)
      EMUL_PREF="off"
      shift
      ;;
    *)
      fail "unknown argument: $1"
      ;;
  esac
done

[[ -n "${TARGET}" ]] || fail "--target <id> is required"
[[ -n "${DIR}" ]] || fail "--dir <artifact-dir> is required"
DIR="$(cd "${DIR}" && pwd)" || fail "artifact dir not found: ${DIR}"

for tool in node zstd tar sha256sum curl setsid file readelf grep; do
  command -v "${tool}" >/dev/null 2>&1 || fail "required host tool not found: ${tool}"
done

[[ -f "${DIR}/runtime.json" ]] || fail "missing ${DIR}/runtime.json"
[[ -f "${DIR}/rootfs.tar.zst" ]] || fail "missing ${DIR}/rootfs.tar.zst"

# --- read runtime.json + engine.json into shell variables -------------------
declare -A R=()
while IFS='=' read -r line; do
  [[ -z "${line}" ]] && continue
  R["${line%%=*}"]="${line#*=}"
done < <(node -e '
const fs = require("fs");
const rt = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const engine = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const t = (engine.targets || []).find((entry) => entry.id === process.argv[3]);
if (!t) { console.error(`probe-runtime: error: unknown target ${process.argv[3]}`); process.exit(1); }
const v = {
  engine_version: engine.engine.version,
  pnpm_version: engine.pnpm.version,
  node_version: engine.node.version,
  node_arch: t.node.arch,
  rootfs_sha256: rt.rootfs.sha256,
  rootfs_arch: t.rootfs.arch,
  rootfs_image: rt.rootfs?.image ?? t.rootfs.image,
  rootfs_distribution: t.rootfs.distribution,
  global_node_modules: rt.layout?.globalNodeModules ?? "/usr/local/lib/node_modules",
  zstd_version: rt.zstd?.version ?? engine.zstd?.version ?? "",
  proot_flavor: rt.proot?.flavor ?? engine.proot?.flavor ?? "",
  proot_version: rt.proot?.version ?? engine.proot?.version ?? "",
  proot_arch: rt.proot?.arch ?? t.proot?.arch ?? "",
  proot_loader: rt.proot?.loader ?? engine.proot?.loader ?? "libproot-loader.so",
  proot_libraries: (rt.proot?.libraries ?? engine.proot?.libraries ?? []).join(","),
  zstd_file: rt.zstd?.file ?? "libzstd.so",
  host_proot_version: engine.hostTools?.proot?.version ?? "",
  host_proot_url: engine.hostTools?.proot?.url ?? "",
  host_proot_sha256: engine.hostTools?.proot?.sha256 ?? "",
};
for (const [k, val] of Object.entries(v)) console.log(`${k}=${val}`);
' "${DIR}/runtime.json" "${ENGINE_JSON}" "${TARGET}")

[[ -n "${R[node_arch]:-}" && -n "${R[engine_version]:-}" ]] || fail "could not read runtime.json/engine.json"

# --- host arch + probe mode -------------------------------------------------
HOST_MACHINE="$(uname -m)"
case "${HOST_MACHINE}" in
  x86_64) HOST_ROOTFS_ARCH="amd64" ;;
  aarch64|arm64) HOST_ROOTFS_ARCH="arm64" ;;
  *) HOST_ROOTFS_ARCH="${HOST_MACHINE}" ;;
esac

if [[ "${R[rootfs_arch]}" == "${HOST_ROOTFS_ARCH}" && "${EMUL_PREF}" != "force" ]]; then
  PROBE_MODE="host"
else
  PROBE_MODE="emulated"
fi

if [[ "${PROBE_MODE}" == "emulated" && "${EMUL_PREF}" == "off" ]]; then
  fail "target ${TARGET} rootfs arch ${R[rootfs_arch]} != host arch ${HOST_ROOTFS_ARCH} and emulated probing is disabled (--no-emul); this host cannot execute the target rootfs natively"
fi

EMUL_IMAGE="${DSH_RUNTIME_EMUL_IMAGE:-${R[rootfs_image]:-ubuntu:24.04}}"
EMUL_PLATFORM="linux/${R[rootfs_arch]}"
# Guest-side writable state is a tmpfs, never the host tree: the emulated guest
# runs as uid 0 and root-owned files inside apps/ break the repo lint walk.
EMUL_TMPFS=(
  --tmpfs "/rt/rootfs/tmp:rw,exec,size=1g,mode=1777"
  --tmpfs "/rt/rootfs/root:rw,exec,size=64m"
)

if [[ "${PROBE_MODE}" == "emulated" ]]; then
  command -v docker >/dev/null 2>&1 \
    || fail "emulated probe needs docker (target rootfs arch ${R[rootfs_arch]} != host arch ${HOST_ROOTFS_ARCH})"
  docker info >/dev/null 2>&1 || fail "emulated probe needs a reachable docker daemon"
  info "checking ${EMUL_PLATFORM} execution (binfmt/qemu) for the emulated probe"
  docker run --rm --platform "${EMUL_PLATFORM}" "${EMUL_IMAGE}" true >/dev/null 2>&1 \
    || fail "cannot execute ${EMUL_PLATFORM} on this ${HOST_MACHINE} host (no binfmt/qemu for ${R[rootfs_arch]}); install it (e.g. 'docker run --privileged --rm tonistiigi/binfmt --install arm64') or probe on an ${R[rootfs_arch]} host. Refusing to report a cross-arch rootfs as verified."
  if [[ -n "${PROOT_TOOL}" ]]; then
    info "ignoring --proot-tool ${PROOT_TOOL}: an emulated probe uses a ${EMUL_PLATFORM} chroot, not a host proot"
  fi
  info "emulated probe: ${EMUL_PLATFORM} container (${EMUL_IMAGE}) + chroot of the extracted rootfs"
fi

if [[ "${PROBE_MODE}" == "host" ]]; then
  # Host-only glibc proot: explicit --proot-tool, else engine.json hostTools.
  if [[ -z "${PROOT_TOOL}" ]]; then
    [[ -n "${R[host_proot_url]:-}" && -n "${R[host_proot_sha256]:-}" ]] \
      || fail "engine.json hostTools.proot is missing; the shipped proot is Android bionic and cannot verify the rootfs on this host"
    mkdir -p "${CACHE_DIR}/hostTools"
    PROOT_TOOL="${CACHE_DIR}/hostTools/proot-${R[host_proot_version]}"
    if [[ ! -x "${PROOT_TOOL}" ]] || ! (echo "${R[host_proot_sha256]}  ${PROOT_TOOL}" | sha256sum -c - >/dev/null 2>&1); then
      info "fetching host-only glibc proot ${R[host_proot_version]} for the rootfs probe"
      rm -f "${PROOT_TOOL}.tmp"
      curl -fsSL --retry 3 -o "${PROOT_TOOL}.tmp" "${R[host_proot_url]}"
      echo "${R[host_proot_sha256]}  ${PROOT_TOOL}.tmp" | sha256sum -c - >/dev/null || {
        rm -f "${PROOT_TOOL}.tmp"
        fail "host probe proot sha256 mismatch: engine.json pin ${R[host_proot_sha256]}"
      }
      chmod 0755 "${PROOT_TOOL}.tmp"
      mv -f "${PROOT_TOOL}.tmp" "${PROOT_TOOL}"
    fi
  fi
  [[ -x "${PROOT_TOOL}" ]] || fail "host proot tool is not executable: ${PROOT_TOOL}"
fi

# Work dir (extracted rootfs + probe logs) lives outside the repository: an
# emulated docker-chroot guest runs as uid 0, and root-owned scratch files
# inside apps/ break the repo's eslint walk. Override with DSH_RUNTIME_PROBE_DIR.
PROBE_ROOT="${DSH_RUNTIME_PROBE_DIR:-${TMPDIR:-/tmp}/dsh-runtime-probe}"
WORK_DIR="${PROBE_ROOT}/${TARGET}"
PROBE_LOG="${WORK_DIR}/probe.log"
ROOTFS_DIR="${WORK_DIR}/rootfs"
SHA_MARKER="${WORK_DIR}/rootfs.sha256"
mkdir -p "${WORK_DIR}"
: > "${PROBE_LOG}"

pass() {
  echo "probe-runtime: PASS  $*" | tee -a "${PROBE_LOG}"
}

PROBE_RESULT="ok"

# ===========================================================================
# A. rootfs verification (host proot, or emulated chroot for cross-arch)
# ===========================================================================
if [[ ! -f "${SHA_MARKER}" || "$(cat "${SHA_MARKER}")" != "${R[rootfs_sha256]}" || ! -d "${ROOTFS_DIR}/usr" ]]; then
  info "extracting rootfs to ${ROOTFS_DIR} (cache)"
  rm -rf "${ROOTFS_DIR}"
  mkdir -p "${ROOTFS_DIR}"
  zstd -dc "${DIR}/rootfs.tar.zst" | tar -xf - -C "${ROOTFS_DIR}" --no-same-owner \
    --exclude='dev/*' --exclude='proc/*' --exclude='sys/*'
  mkdir -p "${ROOTFS_DIR}/proc" "${ROOTFS_DIR}/dev" "${ROOTFS_DIR}/sys" "${ROOTFS_DIR}/tmp"
  chmod 1777 "${ROOTFS_DIR}/tmp"
  printf '%s\n' "${R[rootfs_sha256]}" > "${SHA_MARKER}"
else
  info "reusing cached rootfs extraction at ${ROOTFS_DIR}"
fi

# Runs the given command list inside the extracted rootfs. Both modes take the
# exact same arguments: an `env -i ... <cmd>` vector, so the assertions below
# never branch on the mode.
if [[ "${PROBE_MODE}" == "host" ]]; then
  run_in_root() {
    "${PROOT_TOOL}" -0 -r "${ROOTFS_DIR}" -b /proc -b /dev -b /sys -w / "$@"
  }
else
  # A ${ROOTFS_ARCH} userland container provides chroot/sh, the bind-mounted
  # rootfs provides the binaries; --privileged is only for the proc/dev mounts.
  run_in_root() {
    docker run --rm --platform "${EMUL_PLATFORM}" --privileged \
      -v "${ROOTFS_DIR}:/rt/rootfs" \
      "${EMUL_TMPFS[@]}" \
      "${EMUL_IMAGE}" /bin/sh -c '
        set -eu
        mount -t proc proc /rt/rootfs/proc 2>/dev/null || true
        mount -t sysfs sys /rt/rootfs/sys 2>/dev/null || true
        mount --bind /dev /rt/rootfs/dev 2>/dev/null || true
        exec chroot /rt/rootfs "$@"
      ' probe \
      "$@"
  }
fi

ROOT_ENV=(/usr/bin/env -i
  HOME=/root
  TERM=dumb
  LANG=C.UTF-8
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  DSH_HOME=/tmp/dsh-home-probe)

NODE_V="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/node -v 2>>"${PROBE_LOG}")" || fail "node -v failed inside the runtime (see ${PROBE_LOG})"
[[ "${NODE_V}" == "v${R[node_version]}" ]] || fail "node -v mismatch: expected v${R[node_version]}, got ${NODE_V}"
pass "rootfs node -v -> ${NODE_V}"

# The authoritative architecture proof: process.arch comes from the executable.
NODE_ARCH="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/node -p process.arch 2>>"${PROBE_LOG}")" || fail "node -p process.arch failed (see ${PROBE_LOG})"
[[ "${NODE_ARCH}" == "${R[node_arch]}" ]] \
  || fail "node reports process.arch=${NODE_ARCH}, expected ${R[node_arch]} for target ${TARGET} (not a real ${R[node_arch]} runtime)"
pass "rootfs node process.arch -> ${NODE_ARCH} (${PROBE_MODE} mode, expected ${R[node_arch]})"

UNAME_M="$(run_in_root "${ROOT_ENV[@]}" /usr/bin/uname -m 2>>"${PROBE_LOG}" || true)"
info "rootfs uname -m -> ${UNAME_M:-unknown} (kernel view; node process.arch=${NODE_ARCH} is the architecture proof)"

DSH_V="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/dsh --version 2>>"${PROBE_LOG}")" || fail "dsh --version failed inside the runtime (see ${PROBE_LOG})"
if [[ "${DSH_V}" != "${R[engine_version]}" && "${DSH_V}" != *"${R[engine_version]}"* ]]; then
  fail "dsh --version mismatch: expected ${R[engine_version]}, got ${DSH_V}"
fi
pass "rootfs dsh --version -> ${DSH_V}"

PNPM_V="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/pnpm --version 2>>"${PROBE_LOG}")" || fail "pnpm --version failed inside the runtime (see ${PROBE_LOG})"
[[ "${PNPM_V}" == "${R[pnpm_version]}" ]] || fail "pnpm --version mismatch: expected ${R[pnpm_version]}, got ${PNPM_V}"
pass "rootfs pnpm --version -> ${PNPM_V}"

PY_V="$(run_in_root "${ROOT_ENV[@]}" /usr/bin/python3 --version 2>>"${PROBE_LOG}")" || fail "python3 --version failed inside the runtime (see ${PROBE_LOG})"
pass "rootfs python3 --version -> ${PY_V}"

GIT_V="$(run_in_root "${ROOT_ENV[@]}" /usr/bin/git --version 2>>"${PROBE_LOG}")" || fail "git --version failed inside the runtime (see ${PROBE_LOG})"
pass "rootfs git --version -> ${GIT_V}"

# --- native modules shipped inside the rootfs ------------------------------
GLOBAL_MODULES="${R[global_node_modules]}"
DSH_DIR="${GLOBAL_MODULES}/@deepseek-ai/dsh"
[[ -d "${ROOTFS_DIR}${DSH_DIR}" ]] || fail "dsh package not found at ${DSH_DIR}"

NODE_PTY_DIR="${DSH_DIR}/node_modules/node-pty"
NODE_PTY_PREBUILD="${NODE_PTY_DIR}/prebuilds/linux-${R[node_arch]}"
if [[ ! -d "${ROOTFS_DIR}${NODE_PTY_PREBUILD}" ]]; then
  fail "node-pty prebuild missing for linux-${R[node_arch]}: ${NODE_PTY_PREBUILD} (available: $(ls "${ROOTFS_DIR}${NODE_PTY_DIR}/prebuilds" 2>/dev/null | tr '\n' ' '))"
fi
pass "node-pty prebuilds/linux-${R[node_arch]} present: $(ls "${ROOTFS_DIR}${NODE_PTY_PREBUILD}" | tr '\n' ' ')"

KOFFI_NATIVE="${DSH_DIR}/node_modules/@koromix/koffi-linux-${R[node_arch]}"
if [[ ! -d "${ROOTFS_DIR}${KOFFI_NATIVE}" ]]; then
  fail "koffi native package missing for linux-${R[node_arch]}: ${KOFFI_NATIVE} (present: $(ls "${ROOTFS_DIR}${DSH_DIR}/node_modules/@koromix" 2>/dev/null | tr '\n' ' '))"
fi
pass "koffi native package @koromix/koffi-linux-${R[node_arch]} present: $(ls "${ROOTFS_DIR}${KOFFI_NATIVE}" | tr '\n' ' ')"

KOFFI_JS="const k=require('${DSH_DIR}/node_modules/koffi'); console.log('koffi', k.version)"
KOFFI_V="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/node -e "${KOFFI_JS}" 2>>"${PROBE_LOG}")" || fail "koffi failed to load inside the runtime (see ${PROBE_LOG})"
pass "require('koffi') -> ${KOFFI_V}"

PTY_JS="const p=require('${DSH_DIR}/node_modules/node-pty'); console.log(typeof p.spawn)"
PTY_S="$(run_in_root "${ROOT_ENV[@]}" /usr/local/bin/node -e "${PTY_JS}" 2>>"${PROBE_LOG}")" || fail "node-pty failed to load inside the runtime (see ${PROBE_LOG})"
[[ "${PTY_S}" == "function" ]] || fail "node-pty loaded but spawn is not a function (got ${PTY_S})"
pass "require('node-pty') -> spawn is ${PTY_S}"

# ===========================================================================
# B. shipped Android bionic binaries (static validation, they cannot run here)
# ===========================================================================
PROOT_LIB="${DIR}/libproot.so"
LOADER_LIB="${DIR}/${R[proot_loader]}"
ZSTD_LIB="${DIR}/${R[zstd_file]}"
[[ -f "${PROOT_LIB}" ]] || fail "missing ${PROOT_LIB} (Termux bionic proot)"
[[ -f "${LOADER_LIB}" ]] || fail "missing ${LOADER_LIB} (proot loader)"
[[ -f "${ZSTD_LIB}" ]] || fail "missing ${ZSTD_LIB} (bionic-static zstd)"

file "${PROOT_LIB}" | grep -q "for Android" ||
  fail "libproot.so is not an Android ELF: $(file "${PROOT_LIB}")"
readelf -l "${PROOT_LIB}" | grep -q "/system/bin/linker64" ||
  fail "libproot.so is not a bionic PIE (no /system/bin/linker64 interpreter)"
IFS=',' read -r -a PROOT_LIBS <<< "${R[proot_libraries]}"
for lib in "${PROOT_LIBS[@]}"; do
  readelf -d "${PROOT_LIB}" | grep -q "${lib}" ||
    fail "libproot.so NEEDED does not include ${lib}"
  file "${DIR}/${lib}" | grep -q "for Android" ||
    fail "${lib} is not an Android ELF: $(file "${DIR}/${lib}")"
done
if readelf -d "${PROOT_LIB}" | grep -q "libtalloc.so.2"; then
  fail "libproot.so still NEEDs the Termux soname libtalloc.so.2 (patchelf not applied)"
fi
readelf -d "${PROOT_LIB}" | grep -q 'RUNPATH.*[$]ORIGIN' ||
  fail "libproot.so RUNPATH is not \$ORIGIN (it would not resolve libs from nativeLibraryDir)"
pass "libproot.so: Android bionic PIE ${R[proot_flavor]}/${R[proot_version]}, NEEDED [${PROOT_LIBS[*]}], RUNPATH=\$ORIGIN"

# The proot bundle must be built for the target arch, not for the build host.
PROOT_MACHINE="$(file -b "${PROOT_LIB}")"
case "${R[proot_arch]}" in
  aarch64) PROOT_MACHINE_RE="ARM aarch64|AArch64" ;;
  x86_64) PROOT_MACHINE_RE="x86-64|x86_64" ;;
  *) PROOT_MACHINE_RE="${R[proot_arch]}" ;;
esac
echo "${PROOT_MACHINE}" | grep -Eq "${PROOT_MACHINE_RE}" \
  || fail "libproot.so is not a ${R[proot_arch]} ELF: ${PROOT_MACHINE}"
pass "libproot.so arch is ${R[proot_arch]}: ${PROOT_MACHINE}"

file "${LOADER_LIB}" | grep -q "statically linked" ||
  fail "${R[proot_loader]} is not a static ELF: $(file "${LOADER_LIB}")"
pass "${R[proot_loader]}: static ELF ($(file -b "${LOADER_LIB}"))"

file "${ZSTD_LIB}" | grep -q "statically linked" ||
  fail "${R[zstd_file]} is not statically linked: $(file "${ZSTD_LIB}")"
file "${ZSTD_LIB}" | grep -q "for Android" ||
  fail "${R[zstd_file]} is not an Android ELF: $(file "${ZSTD_LIB}")"
case "${R[node_arch]}" in
  arm64) ZSTD_MACHINE_RE="ARM aarch64|AArch64" ;;
  x64) ZSTD_MACHINE_RE="x86-64|x86_64" ;;
  *) ZSTD_MACHINE_RE="${R[node_arch]}" ;;
esac
file -b "${ZSTD_LIB}" | grep -Eq "${ZSTD_MACHINE_RE}" \
  || fail "${R[zstd_file]} is not a ${R[node_arch]} ELF: $(file -b "${ZSTD_LIB}")"

# A static Android ELF runs on Linux too (kernel binfmt/qemu when the machine
# differs), so `--version` proves both the arch and the pin.
ZSTD_V="$("${ZSTD_LIB}" --version 2>&1 | head -n 1 || true)"
if [[ -z "${ZSTD_V}" ]]; then
  if [[ "${PROBE_MODE}" == "emulated" ]] && command -v docker >/dev/null 2>&1; then
    info "host refused to execute ${R[zstd_file]}; running it in the ${EMUL_PLATFORM} container instead"
    ZSTD_V="$(docker run --rm --platform "${EMUL_PLATFORM}" -v "${DIR}:/rt/artifact:ro" \
      "${EMUL_IMAGE}" "/rt/artifact/${R[zstd_file]}" --version 2>&1 | head -n 1 || true)"
  fi
fi
[[ -n "${ZSTD_V}" ]] || fail "${R[zstd_file]} is not runnable (no binfmt for ${R[node_arch]} on this host and no emulated fallback)"
[[ "${ZSTD_V}" == *"v${R[zstd_version]}"* ]] || fail "zstd --version mismatch: expected v${R[zstd_version]}, got ${ZSTD_V}"
pass "${R[zstd_file]}: Android static ${R[node_arch]} ELF -> ${ZSTD_V}"

# ===========================================================================
# C. best effort: dsh web inside the runtime
# ===========================================================================
WEB_URL=""
if [[ "${WEB_PROBE}" == "1" ]]; then
  WEB_LOG="${WORK_DIR}/web-probe.log"
  : > "${WEB_LOG}"
  if [[ "${PROBE_MODE}" == "host" ]]; then
    setsid "${PROOT_TOOL}" -0 -r "${ROOTFS_DIR}" -b /proc -b /dev -b /sys -w / \
      /usr/bin/env -i \
      HOME=/root TERM=dumb LANG=C.UTF-8 \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      DSH_HOME=/tmp/dsh-home-probe \
      /usr/local/bin/dsh web --no-open --host 127.0.0.1 --port 0 > "${WEB_LOG}" 2>&1 &
    WEB_PID=$!
    WEB_WAIT=60
    for _ in $(seq 1 "${WEB_WAIT}"); do
      if ! kill -0 "${WEB_PID}" 2>/dev/null; then break; fi
      WEB_URL="$(grep -oE 'http://127\.0\.0\.1:[0-9]+/?\?token=[A-Za-z0-9._~-]+' "${WEB_LOG}" | head -n 1 || true)"
      [[ -n "${WEB_URL}" ]] && break
      sleep 1
    done
    if [[ -n "${WEB_URL}" ]]; then
      HTTP_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "${WEB_URL}" 2>>"${PROBE_LOG}" || true)"
      pass "dsh web URL captured and answered HTTP ${HTTP_CODE}: ${WEB_URL%%\?*}"
    else
      PROBE_RESULT="web-probe-failed"
      echo "probe-runtime: WARN  dsh web did not print a URL within ${WEB_WAIT}s (see ${WEB_LOG})" | tee -a "${PROBE_LOG}"
    fi
    kill -TERM -- "-${WEB_PID}" 2>/dev/null || kill -TERM "${WEB_PID}" 2>/dev/null || true
    sleep 1
    kill -KILL -- "-${WEB_PID}" 2>/dev/null || true
    wait "${WEB_PID}" 2>/dev/null || true
  else
    # Emulated mode: a detached container holds the chroot alive; the URL is
    # fetched from inside the same container (the guest's 127.0.0.1 is not routable
    # from the host and no port is published).
    EMUL_NAME="dsh-runtime-probe-${TARGET}-$$"
    docker rm -f "${EMUL_NAME}" >/dev/null 2>&1 || true
    docker run -d --rm --name "${EMUL_NAME}" --platform "${EMUL_PLATFORM}" --privileged \
      -v "${ROOTFS_DIR}:/rt/rootfs" \
      "${EMUL_TMPFS[@]}" \
      "${EMUL_IMAGE}" /bin/sh -c '
        set -eu
        mount -t proc proc /rt/rootfs/proc 2>/dev/null || true
        mount -t sysfs sys /rt/rootfs/sys 2>/dev/null || true
        mount --bind /dev /rt/rootfs/dev 2>/dev/null || true
        exec chroot /rt/rootfs /usr/bin/env -i \
          HOME=/root TERM=dumb LANG=C.UTF-8 \
          PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
          DSH_HOME=/tmp/dsh-home-probe \
          /usr/local/bin/dsh web --no-open --host 127.0.0.1 --port 0
      ' >/dev/null
    WEB_WAIT="${DSH_RUNTIME_EMUL_WEB_WAIT:-240}"
    for _ in $(seq 1 "${WEB_WAIT}"); do
      if ! docker inspect -f '{{.State.Running}}' "${EMUL_NAME}" 2>/dev/null | grep -q true; then
        docker logs "${EMUL_NAME}" > "${WEB_LOG}" 2>&1 || true
        break
      fi
      docker logs "${EMUL_NAME}" > "${WEB_LOG}" 2>&1 || true
      WEB_URL="$(grep -oE 'http://127\.0\.0\.1:[0-9]+/?\?token=[A-Za-z0-9._~-]+' "${WEB_LOG}" | head -n 1 || true)"
      [[ -n "${WEB_URL}" ]] && break
      sleep 1
    done
    if [[ -n "${WEB_URL}" ]]; then
      HTTP_CODE="$(docker exec "${EMUL_NAME}" chroot /rt/rootfs /usr/local/bin/node -e '
const url = process.argv[1];
fetch(url, { redirect: "manual" })
  .then((r) => { console.log(r.status); process.exit(0); })
  .catch((e) => { console.error(e.message); process.exit(3); });
' "${WEB_URL}" 2>>"${PROBE_LOG}" || true)"
      pass "dsh web URL captured and answered HTTP ${HTTP_CODE:-?} (fetch from inside the ${EMUL_PLATFORM} guest): ${WEB_URL%%\?*}"
    else
      PROBE_RESULT="web-probe-failed"
      echo "probe-runtime: WARN  dsh web did not print a URL within ${WEB_WAIT}s (see ${WEB_LOG})" | tee -a "${PROBE_LOG}"
    fi
    docker rm -f "${EMUL_NAME}" >/dev/null 2>&1 || true
  fi
fi

# `node -e` puts the first user argument at argv[1].
PROBE_MODE="${PROBE_MODE}" PROOT_FLAVOR="${R[proot_flavor]}" node -e '
const fs = require("fs");
const [, target, result, nodeV, dshV, pnpmV, webUrl, outFile, mode, nodeArch, unameM] = process.argv;
const report = {
  target,
  result,
  mode,
  node: nodeV,
  nodeArch,
  unameMachine: unameM,
  dsh: dshV,
  pnpm: pnpmV,
  prootFlavor: process.env.PROOT_FLAVOR || null,
  webUrlCaptured: webUrl !== "",
  webUrlHost: webUrl ? webUrl.replace(/\?.*$/, "") : null,
  probedAt: new Date().toISOString(),
};
fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
' "${TARGET}" "${PROBE_RESULT}" "${NODE_V}" "${DSH_V}" "${PNPM_V}" "${WEB_URL}" "${WORK_DIR}/probe.json" \
  "${PROBE_MODE}" "${NODE_ARCH}" "${UNAME_M:-unknown}"

info "probe ${PROBE_RESULT} for ${TARGET} in ${PROBE_MODE} mode (log: ${PROBE_LOG})"
[[ "${PROBE_RESULT}" == "ok" ]] || info "web probe was best-effort and did not complete; version + arch + bionic + prebuild probes passed"
