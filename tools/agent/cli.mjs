#!/usr/bin/env node
// agent 三条入口命令的统一 CLI。
//
//   node tools/agent/cli.mjs context <路径> [--json] [--depth N] [--no-gitnexus]
//   node tools/agent/cli.mjs impact  <路径或符号> [--json] [--depth N] [--direction upstream] [--no-gitnexus]
//   node tools/agent/cli.mjs verify  [--json] [--affected --base=<sha> --head=<sha>] [--all-projects]
//
// 退出码：0 = ok；1 = 失败（errors 非空）；2 = 用法错误。
import { writeFileSync } from 'node:fs'
import { addError, createResult, finalize, printResult } from './lib/result.mjs'
import { runContext } from './lib/context.mjs'
import { runImpact } from './lib/impact.mjs'
import { runVerify } from './lib/verify.mjs'

const USAGE = `用法：
  pnpm agent:context <路径>            这个文件/目录的上下文（项目、测试、import 方、对外标识、文档、GitNexus）
  pnpm agent:impact  <路径或符号>      改这里会影响什么（影响面、受影响项目/测试、模块边界）
  pnpm agent:verify                    跑全部门禁（工作区工具 + contract-guard + 每包测试数基线）

选项：
  --json              只打印 JSON（{ ok, summary, items, errors }）
  --depth <n>         影响面反向扩散层数（默认 3）
  --direction <dir>   GitNexus impact 方向（upstream / downstream，默认 upstream）
  --no-gitnexus       跳过 GitNexus（查不到时本来就会写 null）
  --affected          仅 verify：只跑 nx affected 命中的项目
  --base <sha>        --affected 的基线提交
  --head <sha>        校验实际检出提交；--affected 也以它作为目标提交
  --all-projects      仅 verify：范围包含所有带 verify target 的项目（默认按基线登记）
  --out <文件>        把 JSON 另存一份
`

function parseArgs(argv) {
  const flags = {}
  const positional = []
  const takeValue = (index, arg) => {
    if (arg.includes('=')) return [arg.slice(arg.indexOf('=') + 1), index]
    return [argv[index + 1], index + 1]
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') flags.json = true
    else if (arg === '--no-gitnexus') flags.noGitnexus = true
    else if (arg === '--all-projects') flags.allProjects = true
    else if (arg === '--affected') flags.affected = true
    else if (arg === '--help' || arg === '-h') flags.help = true
    else if (arg === '--depth' || arg.startsWith('--depth=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      flags.depth = Number(value)
    } else if (arg === '--direction' || arg.startsWith('--direction=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      flags.direction = value
    } else if (arg === '--base' || arg.startsWith('--base=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      flags.base = value
    } else if (arg === '--head' || arg.startsWith('--head=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      flags.head = value
    } else if (arg === '--out' || arg.startsWith('--out=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      flags.out = value
    } else if (arg === '--path' || arg.startsWith('--path=')) {
      const [value, next] = takeValue(index, arg)
      index = next
      if (value) positional.push(value)
    } else if (arg === '--') continue
    else if (arg.startsWith('--')) {
      flags.unknown = arg
    } else positional.push(arg)
  }
  return { flags, positional }
}

async function main() {
  const argv = process.argv.slice(2)
  const command = argv[0]
  const { flags, positional } = parseArgs(argv.slice(1))

  if (!command || command === 'help' || flags.help) {
    process.stdout.write(USAGE)
    return 0
  }
  if (flags.unknown) {
    const result = createResult(command)
    addError(result, 'usage', `未知选项 ${flags.unknown}\n${USAGE}`)
    printResult(finalize(result, '用法错误'), flags)
    return 2
  }

  let result
  if (command === 'context') {
    result = runContext(positional[0], flags)
  } else if (command === 'impact') {
    result = await runImpact(positional[0], flags)
  } else if (command === 'verify') {
    result = runVerify(flags)
  } else {
    const failed = createResult(command)
    addError(failed, 'usage', `未知命令 ${command}\n${USAGE}`)
    printResult(finalize(failed, '用法错误'), flags)
    return 2
  }

  if (flags.out) {
    writeFileSync(flags.out, `${JSON.stringify(result, null, 2)}\n`)
  }
  printResult(result, flags)
  return result.ok ? 0 : 1
}

try {
  process.exitCode = await main()
} catch (error) {
  const result = createResult(process.argv[2] ?? 'unknown')
  addError(result, 'internal-error', error?.stack ?? String(error))
  printResult(finalize(result, '内部错误'), { json: process.argv.includes('--json') })
  process.exitCode = 1
}
