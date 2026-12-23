#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKIP = new Set(['node_modules', '.git', 'coverage', 'dist'])

function collect(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) collect(full, out)
    else if (/\.(?:js|mjs|cjs)$/.test(entry)) out.push(full)
  }
  return out
}

const files = collect(root)
let failed = 0
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
  } catch (error) {
    failed += 1
    console.error(`✗ ${path.relative(root, file)}`)
    console.error(String(error.stderr ?? error.message).trim())
  }
}
if (failed > 0) {
  console.error(`\n语法检查失败：${failed}/${files.length} 个文件无法解析`)
  process.exit(1)
}
console.log(`语法检查通过：${files.length} 个文件`)
