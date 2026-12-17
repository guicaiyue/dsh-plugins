#!/usr/bin/env node
// DSH 插件市场按 git 子目录安装插件，运行时依赖里的 workspace: 协议无法解析。
// 只允许 devDependencies 使用 workspace:（给未来的共享开发工具用）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = path.join(ROOT, 'packages')
const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']

const violations = []
let checked = 0

for (const entry of fs.readdirSync(PACKAGES, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const manifest = path.join(PACKAGES, entry.name, 'package.json')
  if (!fs.existsSync(manifest)) continue
  checked += 1
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  for (const field of RUNTIME_FIELDS) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (typeof spec === 'string' && spec.startsWith('workspace:')) {
        violations.push(`${entry.name}: ${field}.${name} = ${spec}`)
      }
    }
  }
}

if (violations.length > 0) {
  console.error('workspace: protocol is not allowed in runtime dependencies:')
  for (const violation of violations) console.error(`  - ${violation}`)
  process.exit(1)
}

console.log(`workspace protocol check ok: ${checked} packages`)
