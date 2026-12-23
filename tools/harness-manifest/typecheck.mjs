#!/usr/bin/env node
// dsh-harness 与所有模块的 typecheck：每个模块用自己目录下的 tsconfig.json。
//   node tools/harness-manifest/typecheck.mjs
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HARNESS_DIR, loadManifestsStrict } from './lib.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tscBin = path.join(root, 'node_modules', '.bin', 'tsc')

function fail(message) {
  console.error(`harness typecheck: ${message}`)
  process.exit(1)
}

if (!fs.existsSync(tscBin)) fail(`找不到 tsc（${tscBin}）；先运行 pnpm install`)

const projects = [path.join(HARNESS_DIR, 'tsconfig.json')]
for (const module of loadManifestsStrict(root)) {
  const tsconfig = path.join(module.dirRel, 'tsconfig.json')
  if (!fs.existsSync(path.join(root, tsconfig))) fail(`模块 ${module.id} 缺少 tsconfig.json（${tsconfig}）`)
  projects.push(tsconfig)
}

for (const project of projects) {
  const result = spawnSync(tscBin, ['-p', project], { cwd: root, stdio: 'inherit', env: process.env })
  if (result.error) fail(`tsc 启动失败：${result.error.message}`)
  if (result.status !== 0) fail(`tsc -p ${project} 退出码 ${String(result.status)}`)
  console.log(`harness typecheck ok: ${project}`)
}
