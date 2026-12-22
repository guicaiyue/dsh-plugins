#!/usr/bin/env bash
# ============================================================================
# make-zstd-lib.sh — pinned zstd source -> Android NDK bionic static binary.
#
# Android app seccomp kills glibc/musl-static binaries, and a dynamically
# linked zstd is unusable from nativeLibraryDir. So zstd is rebuilt from the
# pinned 1.6.0 tarball with the Android NDK clang for the target ABI and linked
# statically. The result is installed as jniLibs/<abi>/libzstd.so and used on
# device as:
#   <nativeLibraryDir>/libzstd.so -d -c rootfs.tar.zst
#
# The NDK is required: there is no glibc fallback (it would produce a binary
# that Android's app seccomp kills).
#
# Usage:
#   bash make-zstd-lib.sh --target <id> --out <artifact-dir>
#                         [--engine <engine.json>] [--cache <dir>]
#
# Environment:
#   ANDROID_NDK_HOME     NDK root (default: newest under /opt/android-sdk/ndk)
#   ANDROID_SDK_ROOT     fallback SDK root for ndk/<version>
#   ANDROID_API          android API level for the clang wrapper (default: engine zstd.androidApi or 24)
# ============================================================================
set -euo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENGINE_JSON="${RUNTIME_DIR}/engine.json"
CACHE_DIR="${DSH_RUNTIME_CACHE:-${SCRIPT_DIR}/.cache}"

fail() {
  echo "make-zstd-lib: error: $*" >&2
  exit 1
}

info() {
  echo "make-zstd-lib: $*"
}

TARGET=""
OUT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      [[ $# -ge 2 ]] || fail "--target requires a target id"
      TARGET="$2"
      shift 2
      ;;
    --out)
      [[ $# -ge 2 ]] || fail "--out requires a directory"
      OUT="$2"
      shift 2
      ;;
    --engine)
      [[ $# -ge 2 ]] || fail "--engine requires a file path"
      ENGINE_JSON="$2"
      shift 2
      ;;
    --cache)
      [[ $# -ge 2 ]] || fail "--cache requires a directory"
      CACHE_DIR="$2"
      shift 2
      ;;
    *)
      fail "unknown argument: $1"
      ;;
  esac
done

[[ -n "${TARGET}" ]] || fail "--target <id> is required"
[[ -n "${OUT}" ]] || fail "--out <dir> is required"
mkdir -p "${OUT}"

for tool in node curl tar xz sha256sum make file install; do
  command -v "${tool}" >/dev/null 2>&1 || fail "required host tool not found: ${tool}"
done

# --- pins from engine.json -------------------------------------------------
declare -A Z=()
while IFS='=' read -r key value; do
  [[ -z "${key}" ]] && continue
  Z["${key}"]="${value}"
done < <(node -e '
const fs = require("node:fs");
const engine = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const target = (engine.targets || []).find((entry) => entry.id === process.argv[2]);
if (!target) { console.error(`unknown target ${process.argv[2]}`); process.exit(1); }
const v = {
  version: engine.zstd?.version ?? "",
  file: target.zstd?.file ?? engine.zstd?.file ?? "libzstd.so",
  build: target.zstd?.build ?? engine.zstd?.build ?? "",
  arch: target.zstd?.arch ?? "",
  api: engine.zstd?.androidApi ?? 24,
  url: engine.zstd?.source?.url ?? "",
  sha256: engine.zstd?.source?.sha256 ?? "",
};
for (const [k, val] of Object.entries(v)) console.log(`${k}=${val}`);
' "${ENGINE_JSON}" "${TARGET}") || fail "could not read zstd pins from ${ENGINE_JSON}"

ZSTD_VERSION="${Z[version]}"
ZSTD_FILE="${Z[file]}"
ZSTD_BUILD="${Z[build]}"
ZSTD_ARCH="${Z[arch]}"
ZSTD_SOURCE_URL="${Z[url]}"
ZSTD_SOURCE_SHA256="${Z[sha256]}"
ZSTD_API="${ANDROID_API:-${Z[api]}}"

[[ "${ZSTD_BUILD}" == "android-ndk-bionic-static" ]] \
  || fail "engine.json zstd.build must be android-ndk-bionic-static (got ${ZSTD_BUILD:-empty})"
[[ -n "${ZSTD_VERSION}" && -n "${ZSTD_SOURCE_URL}" && -n "${ZSTD_SOURCE_SHA256}" ]] \
  || fail "engine.json is missing the zstd version/source pin"

case "${ZSTD_ARCH}" in
  x86_64) NDK_TRIPLE="x86_64" ;;
  arm64|aarch64) NDK_TRIPLE="aarch64" ;;
  *) fail "unsupported zstd arch for the NDK: ${ZSTD_ARCH}" ;;
esac

# --- locate the NDK --------------------------------------------------------
NDK_HOME="${ANDROID_NDK_HOME:-}"
if [[ -z "${NDK_HOME}" ]]; then
  ndk_candidates="$(
    {
      ls -1d /opt/android-sdk/ndk/* 2>/dev/null || true
      ls -1d "${HOME}/Android/Sdk/ndk/"* 2>/dev/null || true
      ls -1d "${ANDROID_SDK_ROOT:-${HOME}/Android/Sdk}/ndk/"* 2>/dev/null || true
    } | sort -V
  )"
  NDK_HOME="$(printf '%s\n' "${ndk_candidates}" | tail -n 1)"
fi
[[ -n "${NDK_HOME}" && -d "${NDK_HOME}" ]] \
  || fail "Android NDK not found (set ANDROID_NDK_HOME or install one under /opt/android-sdk/ndk). zstd must be bionic-static; refusing to fall back to glibc."

PREBUILT_BIN="$(ls -1d "${NDK_HOME}"/toolchains/llvm/prebuilt/*/bin 2>/dev/null | head -n 1)"
[[ -d "${PREBUILT_BIN}" ]] || fail "NDK ${NDK_HOME} has no toolchains/llvm/prebuilt/*/bin"
CC="${PREBUILT_BIN}/${NDK_TRIPLE}-linux-android${ZSTD_API}-clang"
[[ -x "${CC}" ]] || fail "NDK clang not found: ${CC}"

info "target=${TARGET} zstd=${ZSTD_VERSION}/${ZSTD_ARCH} ndk=${NDK_HOME}"
info "cc=${CC}"

# --- source tarball (pinned, cached) ---------------------------------------
src_root="${CACHE_DIR}/zstd-src/${ZSTD_VERSION}"
tarball="${src_root}/zstd-${ZSTD_VERSION}.tar.gz"
if [[ ! -d "${src_root}/src" ]]; then
  mkdir -p "${src_root}"
  if [[ ! -f "${tarball}" ]] || ! (echo "${ZSTD_SOURCE_SHA256}  ${tarball}" | sha256sum -c - >/dev/null 2>&1); then
    info "download zstd-${ZSTD_VERSION}.tar.gz"
    rm -f "${tarball}" "${tarball}.tmp"
    curl -fsSL --retry 3 -o "${tarball}.tmp" "${ZSTD_SOURCE_URL}"
    echo "${ZSTD_SOURCE_SHA256}  ${tarball}.tmp" | sha256sum -c - >/dev/null || {
      rm -f "${tarball}.tmp"
      fail "zstd source sha256 mismatch: engine.json pin ${ZSTD_SOURCE_SHA256}"
    }
    mv -f "${tarball}.tmp" "${tarball}"
  else
    info "using cached zstd-${ZSTD_VERSION}.tar.gz"
  fi
  rm -rf "${src_root}/src"
  mkdir -p "${src_root}/src"
  tar -xzf "${tarball}" -C "${src_root}/src" --strip-components=1
fi

# --- build per target (own work dir so ABIs never share objects) -----------
work="${CACHE_DIR}/zstd-build/${TARGET}"
log="${work}/build.log"
rm -rf "${work}"
mkdir -p "${work}"
cp -R "${src_root}/src" "${work}/src"
info "building zstd static for ${ZSTD_ARCH} (log: ${log})"
(
  cd "${work}/src/programs"
  make -j"$(nproc 2>/dev/null || echo 2)" zstd CC="${CC}" LDFLAGS="-static" > "${log}" 2>&1
) || {
  tail -n 20 "${log}" >&2
  fail "zstd build failed for ${ZSTD_ARCH} (see ${log})"
}

install -m 0755 "${work}/src/programs/zstd" "${OUT}/.${ZSTD_FILE}.tmp"
# NDK builds carry debug_info; strip to roughly halve the shipped lib.
STRIP="${PREBUILT_BIN}/llvm-strip"
if [[ -x "${STRIP}" ]]; then
  "${STRIP}" --strip-all "${OUT}/.${ZSTD_FILE}.tmp"
fi
file "${OUT}/.${ZSTD_FILE}.tmp" | grep -q "statically linked" \
  || fail "${ZSTD_FILE} is not statically linked: $(file "${OUT}/.${ZSTD_FILE}.tmp")"
file "${OUT}/.${ZSTD_FILE}.tmp" | grep -q "for Android" \
  || fail "${ZSTD_FILE} was not built for Android: $(file "${OUT}/.${ZSTD_FILE}.tmp")"
host_zstd_arch="$(uname -m)"
case "${host_zstd_arch}" in
  aarch64|arm64) host_zstd_arch="arm64" ;;
esac
if [[ "${ZSTD_ARCH}" == "${host_zstd_arch}" ]]; then
  ZSTD_OUT="$("${OUT}/.${ZSTD_FILE}.tmp" --version 2>&1 | head -n 1)"
  [[ "${ZSTD_OUT}" == *"v${ZSTD_VERSION}"* ]] || fail "zstd --version mismatch: expected v${ZSTD_VERSION}, got ${ZSTD_OUT}"
  info "bionic-static zstd: ${ZSTD_OUT}"
fi
mv -f "${OUT}/.${ZSTD_FILE}.tmp" "${OUT}/${ZSTD_FILE}"
info "zstd lib ok: ${OUT}/${ZSTD_FILE}"
