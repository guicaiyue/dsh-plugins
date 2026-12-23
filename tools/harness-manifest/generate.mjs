#!/usr/bin/env node
// dsh-harness 清单生成器。
//
//   node tools/harness-manifest/generate.mjs            依据 modules/*/module.json 重写三份生成物
//   node tools/harness-manifest/generate.mjs --check    只比对，不一致就退出 1 并指出文件
//   --root <dir>                                       指定仓库根（测试用；默认取本脚本的 ../..）
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ManifestError, syncOutputs } from './lib.mjs'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function parseArgs(argv) {
  const options = { check: false, root: DEFAULT_ROOT }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--check') options.check = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--root') {
      options.root = path.resolve(argv[index + 1] ?? '')
      index += 1
    } else if (arg.startsWith('--root=')) {
      options.root = path.resolve(arg.slice('--root='.length))
    } else {
      console.error(`harness-manifest: 未知参数 ${arg}`)
      process.exit(2)
    }
  }
  return options
}

const options = parseArgs(process.argv.slice(2))
if (options.help) {
  console.log('用法：node tools/harness-manifest/generate.mjs [--check] [--root <dir>]')
  process.exit(0)
}

let result
try {
  result = syncOutputs(options.root, { check: options.check })
} catch (error) {
  if (error instanceof ManifestError) {
    console.error(`harness-manifest: 模块清单校验失败（${error.issues.length} 处）`)
    for (const issue of error.issues) console.error(`  - ${issue}`)
    process.exit(1)
  }
  throw error
}

if (options.check) {
  if (result.differing.length === 0) {
    console.log('harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）')
    process.exit(0)
  }
  console.error('harness-manifest:check failed —— 以下生成物与模块清单不一致，请运行 `pnpm -s nx run dsh-harness:manifest:write`：')
  for (const item of result.differing) console.error(`  - ${item.path}: ${item.reason}`)
  process.exit(1)
}

if (result.written.length === 0) {
  console.log('harness-manifest: 生成物已是最新，无需改写')
} else {
  console.log(`harness-manifest: 已重写 ${result.written.length} 个文件`)
  for (const item of result.written) console.log(`  - ${item}`)
}
