#!/usr/bin/env node
// 发版标签校验：本仓库只发 `dsh-harness` 一个包，标签只认 `dsh-harness-v<version>`。
//
// 校验三件事：
//   1. 标签形式 = `dsh-harness-v<semver>`（其它包级标签 / `mobile-app-v*` / `*-latest` 一律拒绝）；
//   2. 标签里的 version 与 `packages/dsh-harness/package.json` 的 version **完全一致**；
//   3. 包声明了 `dsh.bundle.patch`（可安装的 DSH bundle），并有 `files` 覆盖 `lib`（模块资产随包走）。
//
// 输出 GitHub Actions 的 key=value 行（由 workflow 追加到 $GITHUB_OUTPUT），
// 同时打印一行人类可读摘要。用法：`node tools/release/check-tag.mjs dsh-harness-v0.1.0`。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DIR = 'dsh-harness'
const PKG_DIR = path.join(ROOT, 'packages', DIR)

function fail(message) {
  console.error(`check-tag: ${message}`)
  process.exit(1)
}

const tag = process.argv[2]
if (!tag) fail('用法：node tools/release/check-tag.mjs dsh-harness-v<version>')
if (tag === '--help' || tag === '-h') {
  console.log('用法：node tools/release/check-tag.mjs dsh-harness-v<version>')
  process.exit(0)
}

const pattern = new RegExp(`^${DIR}-v(\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?)$`)
const match = pattern.exec(tag)
if (match === null) {
  fail(`标签 ${tag} 不是 ${DIR}-v<version> 形式（只发 ${DIR} 的版本化标签；例：${DIR}-v0.1.0）`)
}
const version = match[1]

const pkgPath = path.join(PKG_DIR, 'package.json')
if (!fs.existsSync(pkgPath)) fail(`找不到 ${path.relative(ROOT, pkgPath)}`)
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
if (pkg.name !== DIR) fail(`packages/${DIR}/package.json 的 name 应是 ${DIR}，实际 ${String(pkg.name)}`)
if (pkg.version !== version) {
  fail(`标签版本 ${version} 与 packages/${DIR}/package.json 的 ${String(pkg.version)} 不一致`)
}
if (!pkg.dsh?.bundle?.patch) fail(`packages/${DIR}/package.json 没有声明 dsh.bundle.patch，不是可安装的 DSH 插件`)
if (!Array.isArray(pkg.files) || !pkg.files.includes('lib')) {
  fail(`packages/${DIR}/package.json 的 files 没有包含 lib（模块资产 lib/modules/<id>/assets 会进不了 tarball）`)
}

console.log(`dir=${DIR}`)
console.log(`version=${version}`)
console.log(`name=${pkg.name}`)
console.log(`pack=${pkg.name.split('/').pop()}`)
console.log(`tag=${tag}`)
console.error(`check-tag ok: ${tag} → packages/${DIR}/package.json ${pkg.version}`)
