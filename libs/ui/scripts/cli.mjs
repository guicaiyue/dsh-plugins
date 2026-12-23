#!/usr/bin/env node
// dsh-design-system 的规范工具入口：validate / gen / lint / baseline / codegen。
// 用法：node scripts/cli.mjs spec <子命令> [--root <dir>] ...
import { SPEC_HELP, cmdSpec } from './spec.mjs'

async function main() {
  const argv = process.argv.slice(2)
  const [sub, ...rest] = argv
  if (sub !== 'spec') {
    process.stderr.write('用法: node scripts/cli.mjs spec <子命令> [选项]\n')
    process.exit(2)
  }
  const result = await cmdSpec(rest)
  if (result === null) {
    process.stdout.write(`${SPEC_HELP}\n`)
    return
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

main().catch((err) => {
  process.stderr.write(`错误: ${err?.message || String(err)}\n`)
  process.exit(1)
})
