#!/usr/bin/env node
/**
 * 隧道助手（tailcat-host）源码 / 版本 / 本地构建产物的一致性门禁。
 *
 * 背景：助手是单独发版的 Go 二进制（npm 平台包 / 本机构建），插件源码是 JS。
 * 2026-12-20 的 tsnet 命令加进了 tailcat-host 源码，但 runtime-version.json 没抬版本、
 * 本机装着的平台包又是旧二进制，于是插件发 `tsnetStart` 时旧助手回 `invalid-command`。
 * 这个脚本在 verify / quality 里把三类错位当场拦住：
 *
 *   1. 若 package.json 仍声明了旧的 `dsh-mobile-tailcat-<平台>` optionalDependencies（兼容老形态），
 *      runtime-version.json 的 version 必须与其版本一致；已改用 native/ 随包分发时这里可为空；
 *   2. 源码指纹必须等于 tailcat-host/source.sha256（改了源码/版本文件就必须重跑
 *      `node tools/build-tailcat-helper.mjs`，更新指纹并重编）；
 *   3. 若本机存在 build/tailcat-runtime/<平台> 产物，其 .source-fingerprint 必须与当前源码指纹一致
 *      （否则运行时会拉起旧助手）；
 *   4. 若主包里带 `native/` 助手（发布形态 `--all --native`），manifest 的版本/指纹必须匹配，
 *      各平台文件 sha256 与 manifest 一致，且没有未登记的孤儿二进制。
 *
 * 用法：node scripts/check-tailcat-runtime.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { repoPaths } from '@dsh-mobile/devtools/repo-root'
import { sourceFingerprint } from './lib/native-drift.mjs'

const { workspaceRoot, pluginRoot } = repoPaths()
const sourceDir = path.join(workspaceRoot, 'tailcat-host')
const versionFile = path.join(sourceDir, 'runtime-version.json')
const sourceHashFile = path.join(sourceDir, 'source.sha256')
const packageFile = path.join(pluginRoot, 'package.json')
const NATIVE_DIR = path.join(pluginRoot, 'native')
const NATIVE_MANIFEST = path.join(NATIVE_DIR, 'manifest.json')
const PLATFORM_NAMES = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64']

const errors = []
const sha256File = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const binaryName = (platform) => (platform.startsWith('win32-') ? 'dsh-tailcat-host.exe' : 'dsh-tailcat-host')
const readJson = (file, label) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    errors.push(`${label} 读不出来（${file}）：${error?.message || error}`)
    return null
  }
}

if (!fs.existsSync(sourceDir)) {
  console.error(`[tailcat] 找不到 tailcat-host 源码目录：${sourceDir}`)
  process.exit(1)
}

const manifest = readJson(versionFile, 'tailcat-host/runtime-version.json')
const version = typeof manifest?.version === 'string' ? manifest.version.trim() : ''
if (!version) errors.push('tailcat-host/runtime-version.json 缺少 version 字符串')

const pluginPkg = readJson(packageFile, 'packages/dsh-mobile-plugin/package.json')
const optional = pluginPkg?.optionalDependencies && typeof pluginPkg.optionalDependencies === 'object'
  ? pluginPkg.optionalDependencies
  : {}
const platformPins = Object.entries(optional)
  .filter(([name]) => name.startsWith('dsh-mobile-tailcat-'))
for (const [name, pinned] of platformPins) {
  if (version && String(pinned) !== version) {
    errors.push(`版本不一致：tailcat-host/runtime-version.json=${version}，而 package.json 里 ${name}=${pinned}`)
  }
}

const current = sourceFingerprint(sourceDir)
let recorded = ''
try {
  recorded = fs.readFileSync(sourceHashFile, 'utf8').trim()
} catch {
  /* 下面统一报错 */
}
if (!recorded) {
  errors.push('缺少 tailcat-host/source.sha256：先跑 node tools/build-tailcat-helper.mjs <platform> 并提交它')
} else if (recorded !== current.hash) {
  errors.push(
    `tailcat-host 源码或 runtime-version.json 已变化（指纹 ${current.hash}，记录的是 ${recorded}）：\n`
    + '  - 若改了助手协议/命令：抬 tailcat-host/runtime-version.json（如有旧平台包声明也一并抬）；\n'
    + '  - 然后跑 node tools/build-tailcat-helper.mjs --all --native（刷新 source.sha256、本机构建与 native/ 随包助手）。',
  )
}

const runtimeDir = path.join(workspaceRoot, 'build', 'tailcat-runtime')
let platformDirs = []
try {
  platformDirs = fs.readdirSync(runtimeDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
} catch {
  /* 没有本机构建不算错：正式安装走平台包 */
}
for (const platform of platformDirs.sort()) {
  const name = binaryName(platform)
  const artifact = path.join(runtimeDir, platform, name)
  if (!fs.existsSync(artifact)) continue
  let stamp = ''
  try {
    stamp = fs.readFileSync(path.join(runtimeDir, platform, '.source-fingerprint'), 'utf8').trim()
  } catch {
    /* 缺指纹当旧产物 */
  }
  if (!stamp || stamp !== current.hash) {
    errors.push(
      `本机构建的 ${platform} 助手产物与当前源码不一致（${artifact}）：`
      + `先跑 node tools/build-tailcat-helper.mjs ${platform} 再验证。`,
    )
  }
}

// 打包进主包的原生助手（发布形态）：有 manifest 就要与当前源码指纹/版本一致，
// 每个文件哈希匹配、不留未登记的孤儿二进制；没有 manifest 时只接受与当前本机构建一致的那份
// （reload-dev 的开发包会写 native/<平台>/，但不写 manifest）。
const nativeBinaries = []
try {
  for (const platform of PLATFORM_NAMES) {
    const file = path.join(NATIVE_DIR, platform, binaryName(platform))
    if (fs.existsSync(file)) nativeBinaries.push({ platform, file })
  }
} catch {
  /* 没有 native 目录 */
}
if (fs.existsSync(NATIVE_MANIFEST)) {
  const manifest = readJson(NATIVE_MANIFEST, 'packages/dsh-mobile-plugin/native/manifest.json')
  if (manifest) {
    if (manifest.version !== version) {
      errors.push(`native/manifest.json 版本（${manifest.version || '空'}）与 runtime-version.json（${version}）不一致`)
    }
    if (manifest.sourceFingerprint !== current.hash) {
      errors.push(
        `native/manifest.json 的源码指纹（${manifest.sourceFingerprint || '空'}）与当前源码（${current.hash}）不一致：`
        + '重跑 node tools/build-tailcat-helper.mjs --all --native',
      )
    }
    const files = manifest.files && typeof manifest.files === 'object' ? manifest.files : {}
    const listed = new Set()
    for (const [platform, entry] of Object.entries(files)) {
      const rel = entry && typeof entry.path === 'string' ? entry.path : ''
      if (!rel) {
        errors.push(`native/manifest.json 的 ${platform} 缺少 path`)
        continue
      }
      const absolute = path.join(pluginRoot, rel)
      listed.add(path.resolve(absolute))
      if (!fs.existsSync(absolute)) {
        errors.push(`native/manifest.json 登记的 ${rel} 不存在`)
        continue
      }
      if (sha256File(absolute) !== entry.sha256) {
        errors.push(`native/${platform} 的二进制哈希与 manifest 不一致（${rel}）`)
      }
    }
    for (const { platform, file } of nativeBinaries) {
      if (!listed.has(path.resolve(file))) {
        errors.push(`native/${platform} 有未登记在 manifest.json 里的助手二进制：${file}`)
      }
    }
  }
} else if (nativeBinaries.length > 0) {
  for (const { platform, file } of nativeBinaries) {
    const built = path.join(runtimeDir, platform, binaryName(platform))
    if (!fs.existsSync(built) || sha256File(built) !== sha256File(file)) {
      errors.push(`native/${platform} 的助手没有 manifest，也不等于当前本机构建：重跑 node tools/build-tailcat-helper.mjs ${platform} --native`)
    }
  }
}

if (errors.length > 0) {
  for (const line of errors) console.error(`✖ [tailcat] ${line}`)
  process.exit(1)
}
console.log(`[tailcat] 助手一致性检查通过：version=${version}，源码指纹=${current.hash}`)
