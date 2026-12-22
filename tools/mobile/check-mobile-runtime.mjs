#!/usr/bin/env node
/**
 * check-mobile-runtime.mjs — fast, deterministic gate for the mobile runtime truth sources.
 *
 * Keeps the repo honest about the local DSH engine that will run inside the APK:
 *
 *   1. apps/mobile/runtime/engine.json (schemaVersion 2) is well-formed and
 *      self-consistent: shared engine/node/pnpm/proot pins, a targets[] matrix
 *      (android-x86_64-dev + android-arm64) whose per-target arch names match
 *      the ABI, node.version inside node.range, aggregate status equal to the
 *      per-target statuses, and — for any target marked status="built" — real
 *      64-hex rootfs + per-library proot/zstd hashes plus a positive rootfs
 *      size; the Termux proot package pins (deb url + sha256) and the NDK
 *      bionic-static zstd source pin (url + sha256) are validated too, and every
 *      deb must be built for the target's proot arch (an x86_64 deb in an arm64
 *      target would ship a foreign binary);
 *   2. every publishable plugin carrier (dsh.bundle && !private) declares
 *      dsh.mobile.tier in full|partial|desktop-only, and full/partial declare a
 *      `requires` array;
 *   3. apps/mobile/runtime/plugins.json install/exclude splits the publishable set
 *      exactly: full/partial in install, desktop-only in exclude, no duplicates,
 *      no unknown names, nothing missing;
 *   4. every publishable plugin's engines.dsh accepts engine.engine.version
 *      (includePrerelease), because that is the engine the runtime ships;
 *   5. apps/mobile/package.json depends on no individual plugin package and not on
 *      @deepseek-ai/dsh — the engine is a runtime asset, not an app dependency;
 *   6. dsh-plugin-updater's DEFAULT_MANAGED covers every publishable plugin but the
 *      updater itself (read from the ESM module, never a hardcoded count);
 *   7. tools/check-dsh-compat.mjs DEFAULT_TARGETS includes engine.engine.version.
 *
 * Read-only: no network, no writes. Errors are printed as `ERROR: ...` and exit 1.
 *
 * Usage:
 *   node tools/mobile/check-mobile-runtime.mjs [--root <dir>] [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import semver from 'semver'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(HERE, '..', '..')

const TIER_VALUES = ['full', 'partial', 'desktop-only']
const INSTALL_TIERS = new Set(['full', 'partial'])
const ENGINE_PACKAGE = '@deepseek-ai/dsh'
const UPDATER_DIR = 'dsh-plugin-updater'
const SHA256_RE = /^[0-9a-f]{64}$/i
const APP_DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies']
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const TARGET_ID_RE = /^[a-z0-9][a-z0-9._-]*$/
const STATUS_VALUES = ['planned', 'partial', 'built']
const REQUIRED_DISTRIBUTION = 'ubuntu-24.04'
/** The dev runtime (x86_64 emulator) and the release runtime must both exist. */
const REQUIRED_TARGETS = ['android-x86_64-dev', 'android-arm64']
/** abi -> the arch name every layer of that target must declare. */
const ABI_TABLE = {
  x86_64: { nodeArch: 'x64', rootfsArch: 'amd64', prootArch: 'x86_64', zstdArch: 'x86_64' },
  'arm64-v8a': { nodeArch: 'arm64', rootfsArch: 'arm64', prootArch: 'aarch64', zstdArch: 'arm64' },
}
const PROOT_VERSION_RE = /^[0-9][0-9A-Za-z._-]*$/
const LIB_NAME_RE = /^lib[a-z0-9_.-]+\.so$/i
const ZSTD_BUILDS = new Set(['android-ndk-bionic-static'])
const PROOT_PACKAGES = ['proot', 'libtalloc', 'libandroid-shmem']
/** Arch tokens a Termux deb file/url may carry (used to catch a wrong-arch pin). */
const DEB_ARCH_TOKENS = ['x86_64', 'aarch64', 'i686']

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== ''
const isPositiveFinite = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0
const isStringArray = (value) =>
  Array.isArray(value) &&
  value.every((item) => typeof item === 'string' && item.trim() !== '')

/** Read + parse a JSON file, recording a labelled error instead of throwing. */
function readJson(file, errors, label) {
  if (!fs.existsSync(file)) {
    errors.push(`${label}: not found (${file})`)
    return null
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    errors.push(`${label}: invalid JSON — ${err.message}`)
    return null
  }
}

/** Every directory under packages/ with a package.json, tagged publishable or not. */
function discoverPackages(root, errors) {
  const packagesDir = path.join(root, 'packages')
  let entries
  try {
    entries = fs.readdirSync(packagesDir, { withFileTypes: true })
  } catch (err) {
    errors.push(`packages/: not readable — ${err.message}`)
    return []
  }
  const packages = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue
    const manifestPath = path.join(packagesDir, entry.name, 'package.json')
    if (!fs.existsSync(manifestPath)) continue
    const label = `packages/${entry.name}/package.json`
    const pkg = readJson(manifestPath, errors, label)
    if (pkg === null) continue
    const dsh = isObject(pkg.dsh) ? pkg.dsh : null
    packages.push({
      dir: entry.name,
      name: isNonEmptyString(pkg.name) ? pkg.name : entry.name,
      label,
      pkg,
      // A publishable plugin carrier ships a dsh.bundle and is not private.
      publishable: dsh !== null && Boolean(dsh.bundle) && pkg.private !== true,
      tier: null,
      requires: [],
    })
  }
  return packages
}

function checkEngineManifest(engine, errors, warnings) {
  const LABEL = 'apps/mobile/runtime/engine.json'
  if (!isObject(engine)) {
    errors.push(`${LABEL}: root must be an object`)
    return null
  }
  if (engine.schemaVersion !== 2) {
    errors.push(`${LABEL}: schemaVersion must be 2 (got ${JSON.stringify(engine.schemaVersion)})`)
  }
  if (!STATUS_VALUES.includes(engine.status)) {
    errors.push(
      `${LABEL}: status must be one of ${STATUS_VALUES.join('|')} (got ${JSON.stringify(engine.status)})`,
    )
  } else if (engine.status !== 'built') {
    warnings.push(`${LABEL}: status=${engine.status} — not every runtime target is built yet (allowed)`)
  }

  const spec = isObject(engine.engine) ? engine.engine : null
  if (spec === null) {
    errors.push(`${LABEL}: engine must be an object`)
  } else {
    if (!isNonEmptyString(spec.package)) {
      errors.push(`${LABEL}: engine.package must be a non-empty string`)
    } else if (spec.package !== ENGINE_PACKAGE) {
      errors.push(
        `${LABEL}: engine.package must be "${ENGINE_PACKAGE}" (got "${spec.package}")`,
      )
    }
    if (!isNonEmptyString(spec.version)) {
      errors.push(`${LABEL}: engine.version must be a non-empty string`)
    } else if (semver.valid(spec.version) === null) {
      errors.push(`${LABEL}: engine.version is not a valid semver version: ${spec.version}`)
    }
    if (!isNonEmptyString(spec.source)) {
      errors.push(`${LABEL}: engine.source must be a non-empty string`)
    }
  }

  const node = isObject(engine.node) ? engine.node : null
  if (node === null) {
    errors.push(`${LABEL}: node must be an object`)
  } else {
    const nodeVersionValid =
      isNonEmptyString(node.version) && semver.valid(node.version) !== null
    if (!nodeVersionValid) {
      errors.push(
        `${LABEL}: node.version is not a valid semver version (got ${JSON.stringify(node.version)})`,
      )
    }
    const nodeRangeValid =
      isNonEmptyString(node.range) && semver.validRange(node.range, { includePrerelease: true }) !== null
    if (!nodeRangeValid) {
      errors.push(
        `${LABEL}: node.range is not a valid semver range (got ${JSON.stringify(node.range)})`,
      )
    }
    if (nodeVersionValid && nodeRangeValid) {
      if (!semver.satisfies(node.version, node.range, { includePrerelease: true })) {
        errors.push(
          `${LABEL}: node.version ${node.version} does not satisfy node.range "${node.range}"`,
        )
      }
    }
    if (node.libc !== 'glibc') {
      errors.push(`${LABEL}: node.libc must be "glibc" (got ${JSON.stringify(node.libc)})`)
    }
  }

  const pnpm = isObject(engine.pnpm) ? engine.pnpm : null
  if (pnpm === null) {
    errors.push(`${LABEL}: pnpm must be an object`)
  } else if (!isNonEmptyString(pnpm.version) || semver.valid(pnpm.version) === null) {
    errors.push(
      `${LABEL}: pnpm.version is not a valid semver version (got ${JSON.stringify(pnpm.version)})`,
    )
  }

  const proot = isObject(engine.proot) ? engine.proot : null
  if (proot === null) {
    errors.push(`${LABEL}: proot must be an object`)
  } else {
    if (!isNonEmptyString(proot.version) || !PROOT_VERSION_RE.test(proot.version)) {
      errors.push(
        `${LABEL}: proot.version must be a version string like "5.1.107.105" (got ${JSON.stringify(proot.version)})`,
      )
    }
    if (!isNonEmptyString(proot.flavor)) {
      errors.push(`${LABEL}: proot.flavor must be a non-empty string`)
    }
    if (!isNonEmptyString(proot.loader) || !LIB_NAME_RE.test(proot.loader)) {
      errors.push(
        `${LABEL}: proot.loader must be a shared library name (got ${JSON.stringify(proot.loader)})`,
      )
    }
    if (
      !Array.isArray(proot.libraries) ||
      proot.libraries.length === 0 ||
      proot.libraries.some((lib) => !isNonEmptyString(lib) || !LIB_NAME_RE.test(lib))
    ) {
      errors.push(`${LABEL}: proot.libraries must be a non-empty array of library names`)
    }
  }

  const zstd = isObject(engine.zstd) ? engine.zstd : null
  if (zstd === null) {
    errors.push(`${LABEL}: zstd must be an object`)
  } else {
    if (!isNonEmptyString(zstd.version) || semver.valid(zstd.version) === null) {
      errors.push(
        `${LABEL}: zstd.version is not a valid semver version (got ${JSON.stringify(zstd.version)})`,
      )
    }
    if (!isNonEmptyString(zstd.file) || !LIB_NAME_RE.test(zstd.file)) {
      errors.push(`${LABEL}: zstd.file must be a shared library name (got ${JSON.stringify(zstd.file)})`)
    }
    if (!isNonEmptyString(zstd.build) || !ZSTD_BUILDS.has(zstd.build)) {
      errors.push(
        `${LABEL}: zstd.build must be one of ${[...ZSTD_BUILDS].join('|')} (got ${JSON.stringify(zstd.build)})`,
      )
    }
    if (zstd.androidApi !== undefined && !(Number.isInteger(zstd.androidApi) && zstd.androidApi > 0)) {
      errors.push(`${LABEL}: zstd.androidApi must be a positive integer when present`)
    }
    const zstdSource = isObject(zstd.source) ? zstd.source : null
    if (zstdSource === null) {
      errors.push(`${LABEL}: zstd.source must be an object`)
    } else {
      if (zstdSource.kind !== 'source-tarball') {
        errors.push(
          `${LABEL}: zstd.source.kind must be "source-tarball" (got ${JSON.stringify(zstdSource.kind)})`,
        )
      }
      if (!isNonEmptyString(zstdSource.url)) {
        errors.push(`${LABEL}: zstd.source.url must be a non-empty string`)
      }
      if (!isNonEmptyString(zstdSource.sha256) || !SHA256_RE.test(zstdSource.sha256)) {
        errors.push(`${LABEL}: zstd.source.sha256 must be a 64-character hex digest`)
      }
    }
  }

  const hostTools = isObject(engine.hostTools) ? engine.hostTools : null
  if (hostTools === null) {
    errors.push(`${LABEL}: hostTools must be an object (host-only verification tools)`)
  } else {
    const hostProot = isObject(hostTools.proot) ? hostTools.proot : null
    if (hostProot === null) {
      errors.push(`${LABEL}: hostTools.proot must be an object`)
    } else {
      if (!isNonEmptyString(hostProot.version) || !PROOT_VERSION_RE.test(hostProot.version)) {
        errors.push(`${LABEL}: hostTools.proot.version must be a version string`)
      }
      if (!isNonEmptyString(hostProot.url)) {
        errors.push(`${LABEL}: hostTools.proot.url must be a non-empty string`)
      }
      if (!isNonEmptyString(hostProot.sha256) || !SHA256_RE.test(hostProot.sha256)) {
        errors.push(`${LABEL}: hostTools.proot.sha256 must be a 64-character hex digest`)
      }
    }
  }

  if (!Array.isArray(engine.patches)) {
    errors.push(`${LABEL}: patches must be an array`)
  }

  // ---- targets[] (one entry per build variant) ----------------------------
  const targets = []
  const seenIds = new Set()
  if (!Array.isArray(engine.targets) || engine.targets.length === 0) {
    errors.push(`${LABEL}: targets must be a non-empty array`)
  } else {
    engine.targets.forEach((target, index) => {
      const label = `${LABEL}: targets[${index}]${isNonEmptyString(target?.id) ? ` (${target.id})` : ''}`
      if (!isObject(target)) {
        errors.push(`${label}: must be an object`)
        return
      }
      if (!isNonEmptyString(target.id)) {
        errors.push(`${label}: id must be a non-empty string`)
      } else if (!TARGET_ID_RE.test(target.id)) {
        errors.push(`${label}: id must match ${TARGET_ID_RE} (got ${JSON.stringify(target.id)})`)
      } else if (seenIds.has(target.id)) {
        errors.push(`${label}: id is duplicated`)
      } else {
        seenIds.add(target.id)
      }
      if (!STATUS_VALUES.includes(target.status)) {
        errors.push(
          `${label}: status must be one of ${STATUS_VALUES.join('|')} (got ${JSON.stringify(target.status)})`,
        )
      }
      const abi = ABI_TABLE[target.abi]
      if (!abi) {
        errors.push(
          `${label}: abi must be one of ${Object.keys(ABI_TABLE).join('|')} (got ${JSON.stringify(target.abi)})`,
        )
      }

      const tNode = isObject(target.node) ? target.node : null
      if (tNode === null) {
        errors.push(`${label}: node must be an object`)
      } else {
        if (abi && tNode.arch !== abi.nodeArch) {
          errors.push(
            `${label}: node.arch must be "${abi.nodeArch}" for abi ${target.abi} (got ${JSON.stringify(tNode.arch)})`,
          )
        }
        if (!isNonEmptyString(tNode.tarball)) {
          errors.push(`${label}: node.tarball must be a non-empty string`)
        }
        if (!isNonEmptyString(tNode.url)) {
          errors.push(`${label}: node.url must be a non-empty string`)
        }
        if (!isNonEmptyString(tNode.sha256) || !SHA256_RE.test(tNode.sha256)) {
          errors.push(`${label}: node.sha256 must be a 64-character hex digest`)
        }
      }

      const tRootfs = isObject(target.rootfs) ? target.rootfs : null
      if (tRootfs === null) {
        errors.push(`${label}: rootfs must be an object`)
      } else {
        if (tRootfs.distribution !== REQUIRED_DISTRIBUTION) {
          errors.push(
            `${label}: rootfs.distribution must be "${REQUIRED_DISTRIBUTION}" (got ${JSON.stringify(tRootfs.distribution)})`,
          )
        }
        if (abi && tRootfs.arch !== abi.rootfsArch) {
          errors.push(
            `${label}: rootfs.arch must be "${abi.rootfsArch}" for abi ${target.abi} (got ${JSON.stringify(tRootfs.arch)})`,
          )
        }
        if (!isNonEmptyString(tRootfs.image)) {
          errors.push(`${label}: rootfs.image must be a non-empty string`)
        }
      }

      const tProot = isObject(target.proot) ? target.proot : null
      const engineLibNames = [
        'libproot.so',
        isNonEmptyString(engine.proot?.loader) ? engine.proot.loader : 'libproot-loader.so',
        ...(Array.isArray(engine.proot?.libraries) ? engine.proot.libraries : []),
      ]
      if (tProot === null) {
        errors.push(`${label}: proot must be an object`)
      } else {
        if (abi && tProot.arch !== abi.prootArch) {
          errors.push(
            `${label}: proot.arch must be "${abi.prootArch}" for abi ${target.abi} (got ${JSON.stringify(tProot.arch)})`,
          )
        }
        if (!Array.isArray(tProot.packages)) {
          errors.push(`${label}: proot.packages must be an array`)
        } else {
          tProot.packages.forEach((pkg, pkgIndex) => {
            const pkgLabel = `${label}: proot.packages[${pkgIndex}]`
            if (!isObject(pkg)) {
              errors.push(`${pkgLabel} must be an object`)
              return
            }
            if (!isNonEmptyString(pkg.name)) errors.push(`${pkgLabel}.name must be a non-empty string`)
            if (!isNonEmptyString(pkg.file)) errors.push(`${pkgLabel}.file must be a non-empty string`)
            if (!isNonEmptyString(pkg.url)) errors.push(`${pkgLabel}.url must be a non-empty string`)
            if (!isNonEmptyString(pkg.sha256) || !SHA256_RE.test(pkg.sha256)) {
              errors.push(`${pkgLabel}.sha256 must be a 64-character hex digest`)
            }
            // A Termux deb carries its build arch in the file/url name; pinning
            // the x86_64 package into an arm64 target would ship a foreign binary.
            const expectedProotArch = isNonEmptyString(tProot.arch) ? tProot.arch : abi?.prootArch
            if (expectedProotArch) {
              for (const field of ['file', 'url']) {
                const value = pkg[field]
                if (!isNonEmptyString(value)) continue
                const found = DEB_ARCH_TOKENS.filter((token) => value.toLowerCase().includes(token))
                if (found.length > 0 && !found.includes(expectedProotArch)) {
                  errors.push(
                    `${pkgLabel}.${field} looks like a ${found.join('/')} package but the target proot arch is ${expectedProotArch}`,
                  )
                }
              }
            }
          })
          if (target.status === 'built') {
            const names = tProot.packages.map((pkg) => (isObject(pkg) ? pkg.name : null))
            for (const required of PROOT_PACKAGES) {
              if (!names.includes(required)) {
                errors.push(`${label}: proot.packages must include "${required}" when status="built"`)
              }
            }
          }
        }
        const libs = tProot.libs
        if (libs === null || libs === undefined) {
          if (target.status === 'built') {
            errors.push(`${label}: proot.libs must record every jniLibs hash when status="built"`)
          }
        } else if (!isObject(libs)) {
          errors.push(`${label}: proot.libs must be an object or null`)
        } else {
          for (const name of Object.keys(libs)) {
            if (!engineLibNames.includes(name)) {
              errors.push(
                `${label}: proot.libs has unexpected key "${name}" (expected ${engineLibNames.join(', ')})`,
              )
            }
            const sha = libs[name]
            if (sha !== null && sha !== undefined && (typeof sha !== 'string' || !SHA256_RE.test(sha))) {
              errors.push(`${label}: proot.libs["${name}"] must be a 64-character hex digest or null`)
            }
          }
          for (const name of engineLibNames) {
            if (!(name in libs)) {
              errors.push(`${label}: proot.libs is missing "${name}"`)
            } else if (target.status === 'built' && (typeof libs[name] !== 'string' || !SHA256_RE.test(libs[name]))) {
              errors.push(
                `${label}: proot.libs["${name}"] must be a 64-character hex digest when status="built"`,
              )
            }
          }
        }
      }

      const tZstd = isObject(target.zstd) ? target.zstd : null
      if (tZstd === null) {
        errors.push(`${label}: zstd must be an object`)
      } else {
        if (abi && tZstd.arch !== abi.zstdArch) {
          errors.push(
            `${label}: zstd.arch must be "${abi.zstdArch}" for abi ${target.abi} (got ${JSON.stringify(tZstd.arch)})`,
          )
        }
        if (!isNonEmptyString(tZstd.file)) {
          errors.push(`${label}: zstd.file must be a non-empty string`)
        }
        if (!isNonEmptyString(tZstd.build) || tZstd.build !== engine.zstd?.build) {
          errors.push(
            `${label}: zstd.build must match engine.json zstd.build (${JSON.stringify(engine.zstd?.build)})`,
          )
        }
        const zstdSha = tZstd.sha256
        if (
          zstdSha !== null &&
          zstdSha !== undefined &&
          (typeof zstdSha !== 'string' || !SHA256_RE.test(zstdSha))
        ) {
          errors.push(`${label}: zstd.sha256 must be a 64-character hex digest or null`)
        }
      }

      if (target.status === 'built') {
        if (tRootfs !== null) {
          if (!isNonEmptyString(tRootfs.sha256) || !SHA256_RE.test(tRootfs.sha256)) {
            errors.push(
              `${label}: rootfs.sha256 must be a 64-character hex digest when status="built"`,
            )
          }
          if (!isPositiveFinite(tRootfs.size)) {
            errors.push(
              `${label}: rootfs.size must be a positive number of bytes when status="built"`,
            )
          }
        }
        if (tZstd !== null) {
          if (!isNonEmptyString(tZstd.sha256) || !SHA256_RE.test(tZstd.sha256)) {
            errors.push(
              `${label}: zstd.sha256 must be a 64-character hex digest when status="built"`,
            )
          }
        }
      }

      if (isNonEmptyString(target.id)) {
        targets.push({ id: target.id, status: target.status ?? null, abi: target.abi ?? null })
      }
    })
  }

  if (Array.isArray(engine.targets) && engine.targets.length > 0) {
    for (const required of REQUIRED_TARGETS) {
      if (!seenIds.has(required)) {
        errors.push(`${LABEL}: targets must include "${required}" (dev + release runtime)`)
      }
    }
    const builtCount = engine.targets.filter((t) => isObject(t) && t.status === 'built').length
    const derived =
      builtCount === 0 ? 'planned' : builtCount === engine.targets.length ? 'built' : 'partial'
    if (STATUS_VALUES.includes(engine.status) && engine.status !== derived) {
      errors.push(
        `${LABEL}: status ${JSON.stringify(engine.status)} does not match the aggregate of targets[].status (${JSON.stringify(derived)})`,
      )
    }
  }

  if (!isNonEmptyString(engine.defaultTarget)) {
    errors.push(`${LABEL}: defaultTarget must be a non-empty string`)
  } else if (!seenIds.has(engine.defaultTarget)) {
    errors.push(
      `${LABEL}: defaultTarget ${JSON.stringify(engine.defaultTarget)} is not one of targets[]`,
    )
  }

  const version =
    spec !== null && isNonEmptyString(spec.version) && semver.valid(spec.version) !== null
      ? spec.version
      : null
  return {
    version,
    status: STATUS_VALUES.includes(engine.status) ? engine.status : null,
    targets,
  }
}

function checkTiers(packages, errors) {
  const counts = { full: 0, partial: 0, 'desktop-only': 0 }
  for (const pkg of packages) {
    if (!pkg.publishable) continue
    const dsh = isObject(pkg.pkg.dsh) ? pkg.pkg.dsh : {}
    const mobile = isObject(dsh.mobile) ? dsh.mobile : null
    if (mobile === null) {
      errors.push(
        `${pkg.label}: dsh.mobile is missing — publishable plugins need dsh.mobile.tier of ${TIER_VALUES.join('|')}`,
      )
      continue
    }
    if (!TIER_VALUES.includes(mobile.tier)) {
      errors.push(
        `${pkg.label}: dsh.mobile.tier must be one of ${TIER_VALUES.join('|')} (got ${JSON.stringify(mobile.tier)})`,
      )
      continue
    }
    pkg.tier = mobile.tier
    counts[mobile.tier] += 1
    if (INSTALL_TIERS.has(mobile.tier)) {
      if (!Array.isArray(mobile.requires)) {
        errors.push(
          `${pkg.label}: dsh.mobile.requires must be an array for tier "${mobile.tier}"`,
        )
      } else if (!isStringArray(mobile.requires)) {
        errors.push(
          `${pkg.label}: dsh.mobile.requires must contain only non-empty strings`,
        )
      }
    } else if (mobile.requires !== undefined && !isStringArray(mobile.requires)) {
      errors.push(`${pkg.label}: dsh.mobile.requires must be an array of non-empty strings`)
    }
    pkg.requires = isStringArray(mobile.requires) ? mobile.requires : []
  }
  return counts
}

function checkPluginEngines(engineVersion, packages, errors) {
  if (engineVersion === null) return
  for (const pkg of packages) {
    if (!pkg.publishable) continue
    const range = pkg.pkg.engines?.dsh
    if (!isNonEmptyString(range)) {
      errors.push(`${pkg.label}: engines.dsh is missing`)
      continue
    }
    if (semver.validRange(range, { includePrerelease: true }) === null) {
      errors.push(`${pkg.label}: engines.dsh is not a valid semver range: ${range}`)
      continue
    }
    if (!semver.satisfies(engineVersion, range, { includePrerelease: true })) {
      errors.push(
        `${pkg.label}: engines.dsh "${range}" does not accept the runtime engine ${engineVersion}`,
      )
    }
  }
}

function checkPluginsManifest(plugins, packages, errors) {
  if (!isObject(plugins)) {
    errors.push('apps/mobile/runtime/plugins.json: root must be an object')
    return { install: 0, exclude: 0 }
  }
  if (plugins.schemaVersion !== 1) {
    errors.push(
      `apps/mobile/runtime/plugins.json: schemaVersion must be 1 (got ${JSON.stringify(plugins.schemaVersion)})`,
    )
  }
  if (plugins.profile !== 'web') {
    errors.push(
      `apps/mobile/runtime/plugins.json: profile must be "web" (got ${JSON.stringify(plugins.profile)})`,
    )
  }
  const source = isObject(plugins.source) ? plugins.source : null
  if (source === null) {
    errors.push('apps/mobile/runtime/plugins.json: source must be an object')
  } else {
    if (source.kind !== 'github-release') {
      errors.push(
        `apps/mobile/runtime/plugins.json: source.kind must be "github-release" (got ${JSON.stringify(source.kind)})`,
      )
    }
    if (!isNonEmptyString(source.repo) || !REPO_SLUG_RE.test(source.repo)) {
      errors.push(
        `apps/mobile/runtime/plugins.json: source.repo must be an "owner/name" slug (got ${JSON.stringify(source.repo)})`,
      )
    }
  }

  const lists = {}
  for (const field of ['install', 'exclude']) {
    const value = plugins[field]
    if (!Array.isArray(value)) {
      errors.push(`apps/mobile/runtime/plugins.json: ${field} must be an array`)
      lists[field] = null
      continue
    }
    if (!isStringArray(value)) {
      errors.push(
        `apps/mobile/runtime/plugins.json: ${field} must contain only non-empty strings`,
      )
    }
    const seen = new Set()
    for (const name of value) {
      if (typeof name !== 'string') continue
      if (seen.has(name)) {
        errors.push(`apps/mobile/runtime/plugins.json: ${field} contains "${name}" twice`)
      }
      seen.add(name)
    }
    lists[field] = seen
  }

  const publishableByName = new Map(
    packages.filter((pkg) => pkg.publishable).map((pkg) => [pkg.name, pkg]),
  )
  if (lists.install !== null && lists.exclude !== null) {
    for (const name of lists.install) {
      if (!publishableByName.has(name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: install lists "${name}", which is not a publishable plugin package`,
        )
      }
    }
    for (const name of lists.exclude) {
      if (!publishableByName.has(name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: exclude lists "${name}", which is not a publishable plugin package`,
        )
      }
    }
    for (const name of lists.install) {
      if (lists.exclude.has(name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: "${name}" is in both install and exclude`,
        )
      }
    }
    for (const name of publishableByName.keys()) {
      if (!lists.install.has(name) && !lists.exclude.has(name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: publishable plugin "${name}" is in neither install nor exclude`,
        )
      }
    }
    for (const pkg of publishableByName.values()) {
      if (pkg.tier === null) continue
      if (INSTALL_TIERS.has(pkg.tier) && !lists.install.has(pkg.name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: "${pkg.name}" has tier "${pkg.tier}" but is not in install`,
        )
      }
      if (pkg.tier === 'desktop-only' && !lists.exclude.has(pkg.name)) {
        errors.push(
          `apps/mobile/runtime/plugins.json: "${pkg.name}" is desktop-only but is not in exclude`,
        )
      }
    }
  }

  return {
    install: lists.install === null ? 0 : lists.install.size,
    exclude: lists.exclude === null ? 0 : lists.exclude.size,
  }
}

function checkAppManifest(root, packages, errors) {
  const label = 'apps/mobile/package.json'
  const file = path.join(root, label)
  if (!fs.existsSync(file)) {
    errors.push(
      `${label}: not found — the RN app manifest is required to prove it depends on no plugin package`,
    )
    return
  }
  const pkg = readJson(file, errors, label)
  if (pkg === null) return
  const pluginNames = new Set(packages.filter((p) => p.publishable).map((p) => p.name))
  for (const field of APP_DEP_FIELDS) {
    const deps = pkg[field]
    if (!isObject(deps)) continue
    for (const name of Object.keys(deps)) {
      if (name === ENGINE_PACKAGE) {
        errors.push(
          `${label}: ${field}.${ENGINE_PACKAGE} must not be an app dependency — the engine ships as a runtime asset`,
        )
      } else if (pluginNames.has(name)) {
        errors.push(
          `${label}: ${field}.${name} must not be an app dependency — plugins install into the runtime, they do not ship inside the APK`,
        )
      }
    }
  }
}

/** DEFAULT_MANAGED names from the updater's ESM config, with a source-text fallback. */
async function readManagedPlugins(root, errors, warnings) {
  const configPath = path.join(root, 'packages', UPDATER_DIR, 'lib', 'config.js')
  if (!fs.existsSync(configPath)) {
    errors.push(
      `packages/${UPDATER_DIR}/lib/config.js: not found — cannot verify DEFAULT_MANAGED coverage`,
    )
    return null
  }
  let text = ''
  try {
    text = fs.readFileSync(configPath, 'utf8')
  } catch (err) {
    errors.push(`packages/${UPDATER_DIR}/lib/config.js: not readable — ${err.message}`)
    return null
  }
  try {
    const url = `${pathToFileURL(configPath).href}?cacheBust=${Date.now()}${Math.random()}`
    const mod = await import(url)
    if (Array.isArray(mod.DEFAULT_MANAGED)) {
      const names = mod.DEFAULT_MANAGED.map((entry) =>
        isObject(entry) && isNonEmptyString(entry.name) ? entry.name : null,
      ).filter((name) => name !== null)
      return new Set(names)
    }
    warnings.push(
      `packages/${UPDATER_DIR}/lib/config.js: DEFAULT_MANAGED is not an array after import; falling back to source parsing`,
    )
  } catch (err) {
    warnings.push(
      `packages/${UPDATER_DIR}/lib/config.js: import failed (${err.message}); falling back to source parsing`,
    )
  }
  const block = text.match(/DEFAULT_MANAGED\s*=\s*(?:Object\.freeze\()?\s*\[([\s\S]*?)\n\]/)
  if (block === null) {
    errors.push(
      `packages/${UPDATER_DIR}/lib/config.js: could not locate the DEFAULT_MANAGED array`,
    )
    return null
  }
  const names = [...block[1].matchAll(/\bname:\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
  if (names.length === 0) {
    errors.push(
      `packages/${UPDATER_DIR}/lib/config.js: DEFAULT_MANAGED parsed to zero entries`,
    )
    return null
  }
  return new Set(names)
}

async function checkUpdaterCoverage(root, packages, errors, warnings) {
  const managed = await readManagedPlugins(root, errors, warnings)
  if (managed === null) return null
  const updater = packages.find((pkg) => pkg.dir === UPDATER_DIR)
  const updaterName = updater?.name ?? `@xirizhi/${UPDATER_DIR}`
  const publishable = packages.filter((pkg) => pkg.publishable)
  for (const pkg of publishable) {
    if (pkg.name === updaterName) {
      if (managed.has(pkg.name)) {
        errors.push(
          `dsh-plugin-updater: DEFAULT_MANAGED must not manage the updater itself (${pkg.name})`,
        )
      }
      continue
    }
    if (!managed.has(pkg.name)) {
      errors.push(
        `dsh-plugin-updater: DEFAULT_MANAGED is missing publishable plugin "${pkg.name}"`,
      )
    }
  }
  const publishableNames = new Set(publishable.map((pkg) => pkg.name))
  for (const name of managed) {
    if (!publishableNames.has(name)) {
      warnings.push(
        `dsh-plugin-updater: DEFAULT_MANAGED lists "${name}", which is not a publishable plugin package`,
      )
    }
  }
  return managed.size
}

function checkCompatTargets(root, engineVersion, errors) {
  const label = 'tools/check-dsh-compat.mjs'
  const file = path.join(root, label)
  if (!fs.existsSync(file)) {
    errors.push(`${label}: not found — cannot verify DEFAULT_TARGETS`)
    return null
  }
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    errors.push(`${label}: not readable — ${err.message}`)
    return null
  }
  const block = text.match(/DEFAULT_TARGETS\s*=\s*\[([\s\S]*?)\]/)
  if (block === null) {
    errors.push(`${label}: could not locate the DEFAULT_TARGETS array`)
    return null
  }
  const targets = [...block[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
  if (engineVersion === null) return targets
  if (!targets.includes(engineVersion)) {
    errors.push(
      `${label}: DEFAULT_TARGETS ${JSON.stringify(targets)} does not include the runtime engine version ${engineVersion}`,
    )
  }
  return targets
}

/**
 * Run every mobile-runtime contract check against a workspace tree.
 *
 * @param {{ root?: string }} [options] workspace root containing apps/, packages/, tools/
 * @returns {Promise<{ errors: string[], warnings: string[], summary: object }>}
 */
export async function checkMobileRuntime(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT)
  const errors = []
  const warnings = []

  const packages = discoverPackages(root, errors)

  const enginePath = path.join(root, 'apps/mobile/runtime/engine.json')
  const engine = readJson(enginePath, errors, 'apps/mobile/runtime/engine.json')
  const engineInfo = checkEngineManifest(engine, errors, warnings)
  const engineVersion = engineInfo?.version ?? null

  const tierCounts = checkTiers(packages, errors)
  checkPluginEngines(engineVersion, packages, errors)

  const plugins = readJson(
    path.join(root, 'apps/mobile/runtime/plugins.json'),
    errors,
    'apps/mobile/runtime/plugins.json',
  )
  const lists = checkPluginsManifest(plugins, packages, errors)

  checkAppManifest(root, packages, errors)

  const managedCount = await checkUpdaterCoverage(root, packages, errors, warnings)

  const targets = checkCompatTargets(root, engineVersion, errors)

  const publishable = packages.filter((pkg) => pkg.publishable)
  const engineTargets = engineInfo?.targets ?? []
  const summary = {
    root,
    publishable: publishable.length,
    packages: packages.length,
    install: lists.install,
    exclude: lists.exclude,
    tiers: tierCounts,
    engineVersion,
    status: engineInfo?.status ?? null,
    targets: engineTargets,
    builtTargets: engineTargets.filter((target) => target.status === 'built').length,
    managed: managedCount,
    compatTargets: targets,
    errors: errors.length,
    warnings: warnings.length,
  }

  return { errors, warnings, summary }
}

function printResult(result) {
  for (const warning of result.warnings) console.log(`WARN: ${warning}`)
  for (const error of result.errors) console.log(`ERROR: ${error}`)
  const s = result.summary
  const label = s.errors === 0 ? 'ok' : 'FAILED'
  const targetSummary = s.targets.map((target) => `${target.id}:${target.status}`).join(', ')
  console.log(
    `mobile-runtime ${label}: engine=${s.engineVersion ?? '?'} (status=${s.status ?? '?'}) ` +
      `targets=[${targetSummary}] ` +
      `publishable=${s.publishable} install=${s.install} exclude=${s.exclude} ` +
      `tiers=full:${s.tiers.full},partial:${s.tiers.partial},desktop-only:${s.tiers['desktop-only']} ` +
      `managed=${s.managed ?? '?'} compatTargets=${s.compatTargets ? s.compatTargets.length : '?'} ` +
      `errors=${s.errors} warnings=${s.warnings}`,
  )
}

async function main(argv) {
  let root = DEFAULT_ROOT
  let json = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/mobile/check-mobile-runtime.mjs [--root <dir>] [--json]')
      return 0
    }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--root') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        console.error('ERROR: --root requires a directory path')
        return 1
      }
      root = path.resolve(value)
      i += 1
      continue
    }
    console.error(`ERROR: unknown argument: ${arg}`)
    return 1
  }

  const result = await checkMobileRuntime({ root })
  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    printResult(result)
  }
  return result.errors.length > 0 ? 1 : 0
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (invokedDirectly) {
  process.exitCode = await main(process.argv.slice(2))
}
