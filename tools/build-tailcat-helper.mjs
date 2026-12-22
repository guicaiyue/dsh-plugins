#!/usr/bin/env node
/**
 * 从 `tailcat-host/` 的 Go 源码编译隧道助手二进制，并记下源码指纹。
 *
 * 用法：
 *   node tools/build-tailcat-helper.mjs [platform ...] [--all] [--native]
 *
 * platform 取值：darwin-arm64 / darwin-x64 / linux-x64 / linux-arm64 / win32-x64 / win32-arm64；
 * 不传时默认当前平台。产物写到仓库根的
 * `build/tailcat-runtime/<platform>/dsh-tailcat-host[.exe]`，旁边的
 * `.source-fingerprint` 供 reload-dev 的漂移检查比对；同时刷新提交物
 * `tailcat-host/source.sha256`，让 `check:tailcat` 能发现「源码改了没重编」。
 *
 * `--native`：把编出来的二进制按平台放进主包
 * `packages/dsh-mobile-plugin/native/<platform>/dsh-tailcat-host[.exe]`，并写
 * `native/manifest.json`（版本、源码指纹、各平台 sha256）。发布打包用 `--all --native`，
 * 这样 npm 安装的形态不再依赖上游旧版平台包。`native/` 在 .gitignore 里，只在打包时生成。
 *
 * 纯 Go（CGO_ENABLED=0）交叉编译；Windows 产物带 `.exe`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sourceFingerprint } from '../packages/dsh-mobile-plugin/scripts/lib/native-drift.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE = path.resolve(HERE, '..')
const SOURCE_DIR = path.join(WORKSPACE, 'tailcat-host')
const RUNTIME_DIR = path.join(WORKSPACE, 'build', 'tailcat-runtime')
const VERSION_FILE = path.join(SOURCE_DIR, 'runtime-version.json')
const SOURCE_HASH_FILE = path.join(SOURCE_DIR, 'source.sha256')
const NATIVE_DIR = path.join(WORKSPACE, 'packages', 'dsh-mobile-plugin', 'native')
const NATIVE_MANIFEST = path.join(NATIVE_DIR, 'manifest.json')

const PLATFORMS = {
  'darwin-arm64': { goos: 'darwin', goarch: 'arm64' },
  'darwin-x64': { goos: 'darwin', goarch: 'amd64' },
  'linux-x64': { goos: 'linux', goarch: 'amd64' },
  'linux-arm64': { goos: 'linux', goarch: 'arm64' },
  'win32-x64': { goos: 'windows', goarch: 'amd64' },
  'win32-arm64': { goos: 'windows', goarch: 'arm64' },
}

function hostPlatform() {
  const os = process.platform === 'win32' ? 'win32' : process.platform
  const arch = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : process.arch
  return `${os}-${arch}`
}

function binaryName(platform) {
  return platform.startsWith('win32-') ? 'dsh-tailcat-host.exe' : 'dsh-tailcat-host'
}

function readVersion() {
  try {
    const parsed = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'))
    return typeof parsed?.version === 'string' ? parsed.version : ''
  } catch {
    return ''
  }
}

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function main() {
  const args = process.argv.slice(2)
  const all = args.includes('--all')
  const native = args.includes('--native')
  const requested = args.filter(arg => !arg.startsWith('-'))
  const platforms = all ? Object.keys(PLATFORMS) : (requested.length ? requested : [hostPlatform()])
  for (const platform of platforms) {
    if (!PLATFORMS[platform]) {
      console.error(`未知平台：${platform}（可选：${Object.keys(PLATFORMS).join(' / ')}）`)
      process.exit(2)
    }
  }
  if (!fs.existsSync(path.join(SOURCE_DIR, 'go.mod'))) {
    console.error(`找不到 tailcat-host/go.mod：${SOURCE_DIR}`)
    process.exit(1)
  }

  const fingerprint = sourceFingerprint(SOURCE_DIR)
  const version = readVersion()
  const nativeFiles = {}
  if (native) {
    // 旧的 native 产物是另一份源码/版本时不能混着发；整目录重建，免得留下错平台的旧二进制。
    let previous = null
    try {
      previous = JSON.parse(fs.readFileSync(NATIVE_MANIFEST, 'utf8'))
    } catch {
      /* 没有清单或读不出来：按全新生成处理 */
    }
    const reusable = previous
      && previous.version === version
      && previous.sourceFingerprint === fingerprint.hash
      && previous.files && typeof previous.files === 'object'
    if (reusable) {
      Object.assign(nativeFiles, previous.files)
    } else {
      fs.rmSync(NATIVE_DIR, { recursive: true, force: true })
    }
  }

  for (const platform of platforms) {
    const { goos, goarch } = PLATFORMS[platform]
    const outDir = path.join(RUNTIME_DIR, platform)
    const out = path.join(outDir, binaryName(platform))
    fs.mkdirSync(outDir, { recursive: true })
    console.log(`[tailcat] go build ${goos}/${goarch} -> ${path.relative(WORKSPACE, out)}`)
    execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', out, '.'], {
      cwd: SOURCE_DIR,
      env: { ...process.env, CGO_ENABLED: '0', GOOS: goos, GOARCH: goarch },
      stdio: 'inherit',
    })
    fs.chmodSync(out, 0o755)
    fs.writeFileSync(path.join(outDir, '.source-fingerprint'), `${fingerprint.hash}\n`)
    if (native) {
      const destDir = path.join(NATIVE_DIR, platform)
      const dest = path.join(destDir, binaryName(platform))
      fs.mkdirSync(destDir, { recursive: true })
      fs.copyFileSync(out, dest)
      fs.chmodSync(dest, 0o755)
      nativeFiles[platform] = {
        path: `native/${platform}/${binaryName(platform)}`,
        sha256: sha256File(dest),
      }
    }
  }
  fs.writeFileSync(SOURCE_HASH_FILE, `${fingerprint.hash}\n`)
  if (native) {
    fs.mkdirSync(NATIVE_DIR, { recursive: true })
    const manifest = {
      helper: 'dsh-tailcat-host',
      version,
      sourceFingerprint: fingerprint.hash,
      files: nativeFiles,
    }
    fs.writeFileSync(NATIVE_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
    console.log(`[tailcat] 已写入 ${path.relative(WORKSPACE, NATIVE_MANIFEST)}：${Object.keys(nativeFiles).sort().join(', ') || '无'}`)
  }
  console.log(`[tailcat] 源码指纹 ${fingerprint.hash}（version ${version || '未声明'}）`)
  console.log('[tailcat] 已写入 tailcat-host/source.sha256；若助手协议/命令有变化，请同步抬 tailcat-host/runtime-version.json 并重运行构建。')
}

main()
