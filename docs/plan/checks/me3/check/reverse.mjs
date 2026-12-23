#!/usr/bin/env node
// ME3 检查轮 · 反向验证：在检查方自己的副本里改坏 4 处（不复用开发的 3 段），
// 每次「改坏 → 重建 → 跑测试必须红 → 还原 → 重建 → 测试绿」。
//
// 只改 --repo 指向的副本（run-check 从 me3 工作树拷出来的），工作树一个字节不动。
//
// 用法：node reverse.mjs --repo=<built copy>
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = Object.fromEntries(
  process.argv.slice(2).map((item) => {
    const i = item.indexOf('=')
    return i < 0 ? [item.replace(/^--/, ''), '1'] : [item.slice(2, i), item.slice(i + 1)]
  }),
)
const REPO = args.repo
if (!REPO) {
  console.error('用法：node reverse.mjs --repo=<copy>')
  process.exit(2)
}

let pass = 0
let fail = 0
function check(label, condition, detail = '') {
  if (condition) {
    pass += 1
    console.log(`  PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    fail += 1
    console.log(`  FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}
const run = (cmd, cmdArgs, cwd = REPO) => {
  const r = spawnSync(cmd, cmdArgs, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 300_000 })
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}
const build = () => run(process.execPath, [path.join(REPO, 'tools/harness-manifest/build.mjs')])
const testPage = () => run(process.execPath, ['--test', 'modules/memory/test/pages-review-dissection.test.mjs'])
const testContract = () => run(process.execPath, ['--test', 'modules/memory/test/pages-contract.test.mjs'])
const manifestCheck = () => run(process.execPath, ['tools/harness-manifest/generate.mjs', '--check'])
const counts = (out) => {
  const line = (name) => {
    const m = new RegExp(`^ℹ ${name} (\\d+)`, 'm').exec(out)
    return m === null ? '?' : m[1]
  }
  return `tests ${line('tests')} fail ${line('fail')} pass ${line('pass')}`
}
const redLine = (out) => {
  const lines = out.split('\n').filter((l) => /✖|AssertionError|unexpected POST|FAIL|Error:/.test(l))
  return lines.slice(0, 4).join(' | ')
}

function mutate(label, file, from, to, runners, { buildExpect = 'ok' } = {}) {
  console.log(`\n== ${label}`)
  const full = path.join(REPO, file)
  const original = fs.readFileSync(full, 'utf8')
  if (!original.includes(from)) {
    check(`${label}：变异锚点在 ${file} 里存在`, false, from)
    return
  }
  fs.writeFileSync(full, original.replace(from, to))
  try {
    if (buildExpect === 'ok') {
      const built = build()
      check(`${label}：改坏后重建 exit 0`, built.status === 0, built.out.trim().split('\n').slice(-2).join(' / '))
    } else if (buildExpect === 'fail') {
      const built = build()
      check(`${label}：改坏后重建必须红（清单与生成物不一致）`, built.status !== 0, `exit=${built.status}`)
      if (built.status !== 0) console.log(`      红证据：${built.out.split('\n').find((l) => l.includes('不一致')) ?? built.out.trim().split('\n').pop()}`)
    }
    for (const [name, runner, expectRed] of runners) {
      const r = runner()
      check(`${label}：${name} 必须红`, expectRed ? r.status !== 0 : r.status === 0, `exit=${r.status} ${counts(r.out)}`)
      if (expectRed && r.status !== 0) console.log(`      红证据：${redLine(r.out)}`)
    }
  } finally {
    fs.writeFileSync(full, original)
  }
  const rebuilt = build()
  check(`${label}：还原后重建 exit 0`, rebuilt.status === 0)
  for (const [name, runner] of runners) {
    const r = runner()
    check(`${label}：还原后 ${name} 绿`, r.status === 0, `exit=${r.status} ${counts(r.out)}`)
  }
}

// 0. 干净基线（run-check 已跑过一次全量，这里再确认两个测试文件是绿的）。
console.log('== 0. 干净副本基线')
{
  const r1 = testPage()
  const r2 = testContract()
  const r3 = manifestCheck()
  check('干净副本 pages-review-dissection 9 条全绿', r1.status === 0, `exit=${r1.status} ${counts(r1.out)}`)
  check('干净副本 pages-contract 5 条全绿', r2.status === 0, `exit=${r2.status} ${counts(r2.out)}`)
  check('干净副本 manifest:check exit 0', r3.status === 0, `exit=${r3.status}`)
}

// M1：解剖搜索参数名写错（q → query）。假 fetch 只看 pathname，所以请求仍"成功"，
// 只有断言真实 query 串的测试能抓住它 —— 这正是搜索参数回归的防线。
mutate(
  'M1 解剖搜索参数 q → query（console-api.ts）',
  'modules/memory/src/client/kit/console-api.ts',
  'concepts/search?q=${encodeURIComponent(q)}',
  'concepts/search?query=${encodeURIComponent(q)}',
  [['pages-review-dissection', testPage, true]],
)

// M2：审核「回滚」路由写错（rollback → rollbacks）。
mutate(
  'M2 审核回滚路由 /rollback → /rollbacks（console-api.ts）',
  'modules/memory/src/client/kit/console-api.ts',
  '/rollback`, { method: \'POST\' })',
  '/rollbacks`, { method: \'POST\' })',
  [['pages-review-dissection', testPage, true]],
)

// M3：页面清单标签写错（审核 → 审核改）且不重生成：契约测试 + manifest:check 都要红。
mutate(
  'M3 页面标签「审核」→「审核改」（module.json，不重生成）',
  'modules/memory/module.json',
  '"label": "审核",',
  '"label": "审核改",',
  [
    ['pages-contract', testContract, true],
    ['manifest:check', manifestCheck, true],
  ],
  { buildExpect: 'fail' },
)

// M4：解剖文案表改坏（权重 {weight} → 权重值 {weight}）：产物测试的权重断言必须红。
mutate(
  'M4 解剖权重文案改了（messages-zh.ts）',
  'modules/memory/src/client/kit/messages-zh.ts',
  "dissWeight: '权重 {weight}',",
  "dissWeight: '权重值 {weight}',",
  [['pages-review-dissection', testPage, true]],
)

console.log(`\nreverse: ${pass} PASS / ${fail} FAIL`)
if (fail > 0) process.exit(1)
