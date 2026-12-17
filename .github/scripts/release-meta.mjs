#!/usr/bin/env node
// 从 release 标签解析要发布的包：<package-dir>-v<version>
// 输出 GitHub Actions 的 key=value 行（由 workflow 追加到 $GITHUB_OUTPUT）。
import fs from 'node:fs'
import path from 'node:path'

const tag = process.argv[2]
if (!tag) {
  console.error('用法：node .github/scripts/release-meta.mjs <package-dir>-v<version>')
  process.exit(1)
}

const m = /^(.+)-v(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/.exec(tag)
if (!m) {
  console.error(`标签 ${tag} 不是 <package-dir>-v<version> 形式（例如 dsh-leftpanel-v0.1.5）`)
  process.exit(1)
}
const [, dir, version] = m
const root = process.cwd()
const pkgPath = path.join(root, 'packages', dir, 'package.json')
if (!fs.existsSync(pkgPath)) {
  console.error(`标签指向的 packages/${dir} 不存在`)
  process.exit(1)
}
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
if (pkg.version !== version) {
  console.error(`标签版本 ${version} 与 packages/${dir}/package.json 的 ${pkg.version} 不一致`)
  process.exit(1)
}
if (!pkg.dsh?.bundle?.patch) {
  console.error(`packages/${dir}/package.json 没有声明 dsh.bundle.patch，不是可安装的 DSH 插件`)
  process.exit(1)
}
const pack = pkg.name.split('/').pop()

console.log(`dir=${dir}`)
console.log(`version=${version}`)
console.log(`name=${pkg.name}`)
console.log(`pack=${pack}`)
console.log(`tag=${tag}`)
