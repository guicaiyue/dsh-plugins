#!/usr/bin/env bash
# ============================================================================
# make-proot-libs.sh — Termux packages -> Android executables for jniLibs.
#
# Android app seccomp kills glibc/musl-static proot with SIGSYS, so the runtime
# ships Termux's bionic proot instead. This script:
#   1. downloads the pinned Termux deb packages (proot / libtalloc /
#      libandroid-shmem) and verifies their sha256 against engine.json;
#   2. unpacks them with `ar` + `tar` (no dpkg-deb);
#   3. copies proot + its loader + the two shared libs into --out under the
#      jniLibs names (libproot.so, libproot-loader.so, libtalloc.so,
#      libandroid-shmem.so);
#   4. rewrites proot's NEEDED/RUNPATH with patchelf so it loads its libraries
#      from the same directory ($ORIGIN);
#   5. asserts the result is an Android bionic PIE executable and that the
#      loader/libraries are Android ELFs.
#
# Usage:
#   bash make-proot-libs.sh --target <id> --out <artifact-dir>
#                           [--engine <engine.json>] [--cache <dir>]
# ============================================================================
set -euo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENGINE_JSON="${RUNTIME_DIR}/engine.json"
CACHE_DIR="${DSH_RUNTIME_CACHE:-${SCRIPT_DIR}/.cache}"

fail() {
  echo "make-proot-libs: error: $*" >&2
  exit 1
}

info() {
  echo "make-proot-libs: $*"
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

for tool in node curl ar tar sha256sum patchelf readelf file install find; do
  command -v "${tool}" >/dev/null 2>&1 || fail "required host tool not found: ${tool}"
done

# --- the pinned package list + jniLibs names, straight from engine.json -----
PACKAGES_TSV="$(node -e '
const fs = require("node:fs");
const engine = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const target = (engine.targets || []).find((entry) => entry.id === process.argv[2]);
if (!target) { console.error(`unknown target ${process.argv[2]}`); process.exit(1); }
const packages = target.proot?.packages ?? [];
if (packages.length === 0) {
  console.error(`target ${process.argv[2]} has no pinned proot packages (planned target)`);
  process.exit(1);
}
for (const pkg of packages) {
  console.log([pkg.name, pkg.file, pkg.url, pkg.sha256].join("\t"));
}
' "${ENGINE_JSON}" "${TARGET}")" || fail "could not read proot packages from ${ENGINE_JSON}"

LIBS_JSON="$(node -e '
const fs = require("node:fs");
const engine = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
console.log(JSON.stringify({
  loader: engine.proot?.loader ?? "libproot-loader.so",
  libraries: engine.proot?.libraries ?? ["libtalloc.so", "libandroid-shmem.so"],
}, null, 1));
' "${ENGINE_JSON}")"

loader="$(printf '%s' "${LIBS_JSON}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).loader))')"
mapfile -t libraries < <(printf '%s' "${LIBS_JSON}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for (const lib of JSON.parse(s).libraries) console.log(lib)})')

info "target=${TARGET} proot=${loader} + ${libraries[*]}"

# --- unpack + install each package -----------------------------------------
proot_src=""
loader_src=""
declare -A lib_src=()

while IFS=$'\t' read -r pkg_name pkg_file pkg_url pkg_sha; do
  [[ -n "${pkg_name}" ]] || continue
  pkg_cache="${CACHE_DIR}/termux-pkgs/${TARGET}/${pkg_name}"
  mkdir -p "${pkg_cache}"
  deb="${pkg_cache}/${pkg_file}"

  if [[ ! -f "${deb}" ]] || ! (echo "${pkg_sha}  ${deb}" | sha256sum -c - >/dev/null 2>&1); then
    info "download ${pkg_file} (${pkg_name})"
    rm -f "${deb}" "${deb}.tmp"
    curl -fsSL --retry 3 -o "${deb}.tmp" "${pkg_url}"
    echo "${pkg_sha}  ${deb}.tmp" | sha256sum -c - >/dev/null || {
      rm -f "${deb}.tmp"
      fail "sha256 mismatch for ${pkg_file}: engine.json pin ${pkg_sha}"
    }
    mv -f "${deb}.tmp" "${deb}"
  else
    info "using cached ${pkg_file}"
  fi

  extract="${pkg_cache}/extract"
  if [[ ! -f "${extract}/.done" ]]; then
    rm -rf "${extract}"
    mkdir -p "${extract}"
    (cd "${extract}" && ar x "${deb}")
    data_tar="$(find "${extract}" -maxdepth 1 -name 'data.tar.*' | head -n 1)"
    [[ -n "${data_tar}" ]] || fail "${pkg_file}: no data.tar.* inside the deb"
    tar -xf "${data_tar}" -C "${extract}"
    touch "${extract}/.done"
  fi
  termux_usr="${extract}/data/data/com.termux/files/usr"
  [[ -d "${termux_usr}" ]] || fail "${pkg_file}: unexpected layout (no ${termux_usr})"

  case "${pkg_name}" in
    proot)
      proot_src="${termux_usr}/bin/proot"
      loader_src="${termux_usr}/libexec/proot/loader"
      [[ -f "${proot_src}" ]] || fail "${pkg_file}: missing usr/bin/proot"
      [[ -f "${loader_src}" ]] || fail "${pkg_file}: missing usr/libexec/proot/loader"
      ;;
    libtalloc)
      lib_src["libtalloc.so"]="${termux_usr}/lib/libtalloc.so"
      [[ -e "${lib_src["libtalloc.so"]}" ]] || fail "${pkg_file}: missing usr/lib/libtalloc.so"
      ;;
    libandroid-shmem)
      lib_src["libandroid-shmem.so"]="${termux_usr}/lib/libandroid-shmem.so"
      [[ -f "${lib_src["libandroid-shmem.so"]}" ]] || fail "${pkg_file}: missing usr/lib/libandroid-shmem.so"
      ;;
    *)
      fail "unknown proot package: ${pkg_name} (expected proot, libtalloc, libandroid-shmem)"
      ;;
  esac
done <<< "${PACKAGES_TSV}"

[[ -n "${proot_src}" ]] || fail "package list did not include proot"
[[ -n "${loader_src}" ]] || fail "package list did not include the proot loader"

# --- install the files under their jniLibs names ---------------------------
install -m 0755 "${loader_src}" "${OUT}/${loader}"
for lib in "${libraries[@]}"; do
  [[ -n "${lib_src[${lib}]:-}" ]] || fail "package list did not include ${lib}"
  # libtalloc.so is a symlink chain; copy -L follows it to the real bytes.
  cp -L "${lib_src[${lib}]}" "${OUT}/${lib}.tmp"
  chmod 0755 "${OUT}/${lib}.tmp"
  mv -f "${OUT}/${lib}.tmp" "${OUT}/${lib}"
done

install -m 0755 "${proot_src}" "${OUT}/libproot.so.tmp"
patchelf --replace-needed libtalloc.so.2 libtalloc.so --set-rpath '$ORIGIN' "${OUT}/libproot.so.tmp"
mv -f "${OUT}/libproot.so.tmp" "${OUT}/libproot.so"

# --- assertions: Android bionic ELFs, libraries resolved via $ORIGIN -------
file "${OUT}/libproot.so" | grep -q "for Android" ||
  fail "libproot.so is not an Android ELF: $(file "${OUT}/libproot.so")"
readelf -l "${OUT}/libproot.so" | grep -q "/system/bin/linker64" ||
  fail "libproot.so is not a bionic PIE (no /system/bin/linker64 interpreter)"
readelf -d "${OUT}/libproot.so" | grep -q "libtalloc.so" ||
  fail "libproot.so NEEDED does not include libtalloc.so"
if readelf -d "${OUT}/libproot.so" | grep -q "libtalloc.so.2"; then
  fail "libproot.so still NEEDs the Termux soname libtalloc.so.2 (patchelf replace-needed failed)"
fi
for lib in "${libraries[@]}"; do
  readelf -d "${OUT}/libproot.so" | grep -q "${lib}" ||
    fail "libproot.so NEEDED does not include ${lib}"
  file "${OUT}/${lib}" | grep -q "for Android" ||
    fail "${lib} is not an Android ELF: $(file "${OUT}/${lib}")"
done
readelf -d "${OUT}/libproot.so" | grep -q 'RUNPATH.*\$ORIGIN' ||
  fail "libproot.so RUNPATH is not \$ORIGIN (libs would not resolve from nativeLibraryDir)"
file "${OUT}/${loader}" | grep -q "statically linked" ||
  fail "${loader} is not a static ELF: $(file "${OUT}/${loader}")"

info "proot bundle ok: ${loader} + ${libraries[*]} (bionic, RUNPATH=\$ORIGIN)"
