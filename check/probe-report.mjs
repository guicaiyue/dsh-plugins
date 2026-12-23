// 报告一致性探测：report.mjs --check 必须能发现 md 被手改 / md 与响应清单不同步。
// 全部在临时副本里操作。用法：node probe-report.mjs <copy-root> <worktree-root>
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const COPY = path.resolve(process.argv[2])
const ROOT = path.resolve(process.argv[3])
const failures = []
let passed = 0

const MD_REL = 'docs/contracts/external-identifiers.md'
const MAN_REL = 'tools/contract-guard/identifiers.json'

function runReport(args) {
  return spawnSync(process.execPath, ['tools/contract-guard/report.mjs', ...args], {
    cwd: COPY,
    encoding: 'utf8',
  })
}
function restore(rels) {
  for (const rel of rels) fs.copyFileSync(path.join(ROOT, rel), path.join(COPY, rel))
}
function expect(name, cond, detail = '') {
  if (cond) {
    passed += 1
    console.log(`  [PASS] ${name}`)
  } else {
    failures.push(`${name}${detail ? ` :: ${detail}` : ''}`)
    console.log(`  [FAIL] ${name}${detail ? ` :: ${detail}` : ''}`)
  }
}

try {
  console.log('### P1 手改 md 末尾一行，report.mjs --check 必须失败')
  const mdPath = path.join(COPY, MD_REL)
  fs.appendFileSync(mdPath, '\n<!-- hand edit -->\n')
  let res = runReport(['--check'])
  console.log(`  exit=${res.status}  ${(res.stderr ?? '').trim()}`)
  expect('P1 手改 md -> --check exit=1', res.status === 1, `exit=${res.status}`)
  expect('P1 报错指出与 identifiers.json 不一致', (res.stderr ?? '').includes('不一致'))

  console.log('\n### P2 还原 md 后 --check 必须通过')
  restore([MD_REL])
  res = runReport(['--check'])
  console.log(`  exit=${res.status}  ${(res.stdout ?? '').trim()}`)
  expect('P2 还原 md -> --check exit=0', res.status === 0, `exit=${res.status}`)

  console.log('\n### P3 改 identifiers.json（改一条 why）但不重新生成，--check 必须失败')
  const manPath = path.join(COPY, MAN_REL)
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'))
  man.immutable[0].why += ' (probe)'
  fs.writeFileSync(manPath, `${JSON.stringify(man, null, 2)}\n`)
  res = runReport(['--check'])
  console.log(`  exit=${res.status}  ${(res.stderr ?? '').trim()}`)
  expect('P3 改清单未重生成 -> --check exit=1', res.status === 1, `exit=${res.status}`)

  console.log('\n### P4 运行 report.mjs 重新生成后 --check 必须通过，且条数一致')
  res = runReport([])
  console.log(`  gen exit=${res.status}  ${(res.stdout ?? '').trim()}`)
  expect('P4 report.mjs 生成 exit=0', res.status === 0, `exit=${res.status}`)
  res = runReport(['--check'])
  console.log(`  check exit=${res.status}  ${(res.stdout ?? '').trim()}`)
  expect('P4 生成后 --check exit=0', res.status === 0, `exit=${res.status}`)
  const md = fs.readFileSync(mdPath, 'utf8')
  const rows = md.split('\n').filter((line) => /^\| \d+ \|/.test(line)).length
  const current = JSON.parse(fs.readFileSync(manPath, 'utf8'))
  const expected = current.immutable.length + current.mutable.length
  console.log(`  表格行数=${rows}  清单条数=${current.immutable.length}+${current.mutable.length}=${expected}`)
  expect('P4 报告行数 = 清单条数', rows === expected, `rows=${rows} expected=${expected}`)

  console.log('\n### P5 --stdout 输出 Markdown 且不写文件')
  const before = fs.readFileSync(mdPath, 'utf8')
  res = runReport(['--stdout'])
  const wroteNothing = fs.readFileSync(mdPath, 'utf8') === before
  expect('P5 --stdout exit=0', res.status === 0, `exit=${res.status}`)
  expect('P5 --stdout 输出以报告标题开头', (res.stdout ?? '').startsWith('# 对外标识契约清单'))
  expect('P5 --stdout 不改 md 文件', wroteNothing)
} finally {
  restore([MD_REL, MAN_REL])
}

const finalRes = runReport(['--check'])
console.log(`\n### 收尾还原后 --check exit=${finalRes.status}`)
console.log(`  ${(finalRes.stdout ?? '').trim()}`)
expect('收尾还原后 --check exit=0', finalRes.status === 0, `exit=${finalRes.status}`)

console.log(`\nprobe-report: 断言通过 ${passed}，未通过 ${failures.length}`)
if (failures.length > 0) for (const f of failures) console.log(' - ' + f)
process.exit(failures.length === 0 ? 0 : 1)
