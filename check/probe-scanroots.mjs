// 扫描根探测：确认 packages / modules / libs 三个根都会被扫，缺失根跳过。
// 全部在临时副本里操作。用法：node probe-scanroots.mjs <copy-root>
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const COPY = path.resolve(process.argv[2])
const MAN = path.join(COPY, 'tools/contract-guard/identifiers.json')
const ORIG = fs.readFileSync(MAN, 'utf8')
const failures = []
let passed = 0

function check() {
  return spawnSync(process.execPath, ['tools/contract-guard/check.mjs'], {
    cwd: COPY,
    encoding: 'utf8',
  })
}
const outOf = (res) => `${res.stdout ?? ''}${res.stderr ?? ''}`
function excerpt(res, re, max = 8) {
  return outOf(res)
    .split('\n')
    .filter((line) => re.test(line))
    .slice(0, max)
    .join('\n')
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
function entry(id, value, root) {
  return {
    id,
    value,
    kind: 'probe',
    source: { file: `${root}/probe.js`, line: 1 },
    match: `['"]${value}['"]`,
    immutable: true,
    why: 'scan-root probe',
    verification: 'scan-root probe',
  }
}
function writeManifest(extra) {
  const m = JSON.parse(ORIG)
  m.immutable.push(...extra)
  fs.writeFileSync(MAN, JSON.stringify(m, null, 2) + '\n')
}
function cleanup() {
  fs.writeFileSync(MAN, ORIG)
  fs.rmSync(path.join(COPY, 'modules'), { recursive: true, force: true })
  fs.rmSync(path.join(COPY, 'libs'), { recursive: true, force: true })
}

try {
  // S1: modules + libs 都存在，各放一个只在该根出现的标识
  console.log('### S1 往 modules/、libs/ 各放一个含标识的文件，并把两条临时条目加进副本清单')
  fs.mkdirSync(path.join(COPY, 'modules'), { recursive: true })
  fs.mkdirSync(path.join(COPY, 'libs'), { recursive: true })
  fs.writeFileSync(path.join(COPY, 'modules/probe.js'), "export const probe = 'modules-probe-id-9f3a'\n")
  fs.writeFileSync(path.join(COPY, 'libs/probe.js'), "export const probe = 'libs-probe-id-7c1b'\n")
  writeManifest([
    entry('probe.modules', 'modules-probe-id-9f3a', 'modules'),
    entry('probe.libs', 'libs-probe-id-7c1b', 'libs'),
  ])
  let res = check()
  console.log(excerpt(res, /扫描根|OK   probe\./))
  console.log(`  exit=${res.status}`)
  expect('S1 modules+libs 都扫到 -> exit=0', res.status === 0, `exit=${res.status}`)
  expect('S1 输出含「扫描根 packages, modules, libs」', outOf(res).includes('扫描根 packages, modules, libs'))
  expect('S1 输出含 OK probe.modules', outOf(res).includes('OK   probe.modules'))
  expect('S1 输出含 OK probe.libs', outOf(res).includes('OK   probe.libs'))

  // S2: 删掉 libs/probe.js → 必须红
  console.log('\n### S2 删掉 libs/probe.js')
  fs.rmSync(path.join(COPY, 'libs/probe.js'))
  res = check()
  console.log(excerpt(res, /FAIL probe\.libs|声明源码文件不存在|全仓源码扫描/))
  console.log(`  exit=${res.status}`)
  expect('S2 删 libs 里的唯一出现处 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('S2 输出含 FAIL probe.libs', outOf(res).includes('FAIL probe.libs'))

  // S3: 还原 libs，删掉 modules/probe.js → 必须红
  console.log('\n### S3 还原 libs，删掉 modules/probe.js')
  fs.writeFileSync(path.join(COPY, 'libs/probe.js'), "export const probe = 'libs-probe-id-7c1b'\n")
  fs.rmSync(path.join(COPY, 'modules/probe.js'))
  res = check()
  console.log(excerpt(res, /FAIL probe\.modules|声明源码文件不存在|全仓源码扫描/))
  console.log(`  exit=${res.status}`)
  expect('S3 删 modules 里的唯一出现处 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('S3 输出含 FAIL probe.modules', outOf(res).includes('FAIL probe.modules'))

  // S4: 只有 modules 根（libs 不存在），清单只留 modules 条目 → 缺失根跳过
  console.log('\n### S4 只保留 modules 根（libs 目录不存在），清单只留 probe.modules')
  fs.writeFileSync(path.join(COPY, 'modules/probe.js'), "export const probe = 'modules-probe-id-9f3a'\n")
  fs.rmSync(path.join(COPY, 'libs'), { recursive: true, force: true })
  writeManifest([entry('probe.modules', 'modules-probe-id-9f3a', 'modules')])
  res = check()
  console.log(excerpt(res, /扫描根|OK   probe\.modules|不可变 |PASS/))
  console.log(`  exit=${res.status}`)
  expect('S4 缺失的 libs 根被跳过而不是报错 -> exit=0', res.status === 0, `exit=${res.status}`)
  expect('S4 输出含「不存在的根跳过: libs」', outOf(res).includes('不存在的根跳过: libs'))
  expect('S4 modules 仍被扫描', outOf(res).includes('OK   probe.modules'))
} finally {
  cleanup()
}
const finalRes = check()
console.log('\n### 收尾（删掉临时条目与目录）')
console.log(excerpt(finalRes, /扫描根|不可变 |PASS/))
console.log(`  exit=${finalRes.status}`)
expect('收尾还原后 -> exit=0', finalRes.status === 0, `exit=${finalRes.status}`)
expect('收尾输出回到「不存在的根跳过: modules, libs」', outOf(finalRes).includes('不存在的根跳过: modules, libs'))

console.log(`\nprobe-scanroots: 断言通过 ${passed}，未通过 ${failures.length}`)
if (failures.length > 0) for (const f of failures) console.log(' - ' + f)
process.exit(failures.length === 0 ? 0 : 1)
