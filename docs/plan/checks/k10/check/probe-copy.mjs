// 反向验证 / 分类 / 守卫强度探测。全部在临时副本里改文件，不动工作树。
// 用法：node probe-copy.mjs <copy-root> <worktree-root>
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const COPY = path.resolve(process.argv[2])
const ROOT = path.resolve(process.argv[3])
const failures = []
let passed = 0

function check() {
  return spawnSync(process.execPath, ['tools/contract-guard/check.mjs'], {
    cwd: COPY,
    encoding: 'utf8',
  })
}
const outOf = (res) => `${res.stdout ?? ''}${res.stderr ?? ''}`
function excerpt(res, re, max = 6) {
  return outOf(res)
    .split('\n')
    .filter((line) => re.test(line))
    .slice(0, max)
    .join('\n')
}
function read(rel) {
  return fs.readFileSync(path.join(COPY, rel), 'utf8')
}
function write(rel, text) {
  fs.writeFileSync(path.join(COPY, rel), text)
}
function restore(rels) {
  for (const rel of rels) fs.copyFileSync(path.join(ROOT, rel), path.join(COPY, rel))
}
function replaceLine(rel, lineNo, from, to) {
  const lines = read(rel).split('\n')
  if (!lines[lineNo - 1].includes(from)) {
    throw new Error(`probe 前置条件不成立: ${rel}:${lineNo} 不含 ${JSON.stringify(from)}`)
  }
  lines[lineNo - 1] = lines[lineNo - 1].replace(from, to)
  write(rel, lines.join('\n'))
}
function replaceAllIn(rel, from, to) {
  const text = read(rel)
  if (!text.includes(from)) throw new Error(`probe 前置条件不成立: ${rel} 不含 ${JSON.stringify(from)}`)
  write(rel, text.split(from).join(to))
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
function expectGreenAfterRestore(name, rels) {
  restore(rels)
  const res = check()
  expect(`${name} -> 还原后 exit=0`, res.status === 0, `exit=${res.status}`)
  return res
}

// ---- R1 / R1b：改声明字面量 → 必须红 ----
console.log('### R1 改 packages/dsh-horon/index.js:34 的 /dsh-horon -> /dsh-horon-v2')
{
  const rels = ['packages/dsh-horon/index.js']
  replaceLine('packages/dsh-horon/index.js', 34, "/dsh-horon'", "/dsh-horon-v2'")
  console.log('  改后行: ' + read('packages/dsh-horon/index.js').split('\n')[33])
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /FAIL route\.horon\.prefix|声明行 .*不含|全仓源码扫描|MISSING route\.horon\.prefix/))
  expect('改 /dsh-horon 字面量 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('失败输出含 MISSING route.horon.prefix', outOf(res).includes('MISSING route.horon.prefix'))
  // 注释（index.js:9 与 client.js 里的 /dsh-horon/_dsh）仍在，故扫描半仍命中；
  // 断言失败原因只来自声明行，证明注释不能救声明。
  expect('只靠声明行失败（注释仍在，不出「0 处匹配」）', !outOf(res).includes('全仓源码扫描 0 处匹配'))
  expectGreenAfterRestore('R1', rels)
}

console.log('\n### R1b 复现开发的反向验证：archify protocol.ts:19 改 /dsh-archify-projects -> -v2')
{
  const rels = ['packages/dsh-archify-projects/src/shared/protocol.ts']
  replaceLine(
    'packages/dsh-archify-projects/src/shared/protocol.ts',
    19,
    '/dsh-archify-projects',
    '/dsh-archify-projects-v2',
  )
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /FAIL route\.archify\.prefix|MISSING route\.archify\.prefix|全仓源码扫描/))
  expect('改 archify 前缀 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('失败输出含 MISSING route.archify.prefix', outOf(res).includes('MISSING route.archify.prefix'))
  expectGreenAfterRestore('R1b', rels)
}

// ---- R2a/R2b：删掉一条标识的全部出现处 → 必须红 ----
console.log('\n### R2 删掉 /api/left-panel/state 全部出现处')
{
  const codeRels = [
    'packages/dsh-leftpanel/index.js',
    'packages/dsh-leftpanel/client/client.js',
    'packages/dsh-leftpanel/cordis.patch.yml',
  ]
  // R2a：只改代码两处，保留 cordis.patch.yml 注释
  replaceAllIn('packages/dsh-leftpanel/index.js', '/api/left-panel/state', '/api/left-panel/state-v2')
  replaceAllIn(
    'packages/dsh-leftpanel/client/client.js',
    '/api/left-panel/state',
    '/api/left-panel/state-v2',
  )
  let res = check()
  console.log(`  [R2a 只改代码，保留 yml 注释] exit=${res.status}`)
  console.log(excerpt(res, /FAIL route\.left-panel\.state|声明行 .*不含|全仓源码扫描|MISSING route\.left-panel\.state/))
  expect('R2a 只改代码 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('R2a yml 注释被当作扫描命中（无「0 处匹配」）', !outOf(res).includes('全仓源码扫描 0 处匹配'))

  // R2b：连 yml 注释一起改掉 → 声明行 + 全仓扫描都为 0
  replaceAllIn('packages/dsh-leftpanel/cordis.patch.yml', '/api/left-panel/state', '/api/left-panel/state-v2')
  res = check()
  console.log(`  [R2b 再改 yml 注释（全部出现处）] exit=${res.status}`)
  console.log(excerpt(res, /FAIL route\.left-panel\.state|声明行 .*不含|全仓源码扫描|MISSING route\.left-panel\.state/))
  expect('R2b 删光全部出现处 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('R2b 输出含「全仓源码扫描 0 处匹配」', outOf(res).includes('全仓源码扫描 0 处匹配'))
  restore(codeRels)
  res = check()
  expect('R2 还原 -> exit=0', res.status === 0, `exit=${res.status}`)
}

// ---- R3：只改注释/文档 → 必须绿 ----
console.log('\n### R3 只改注释与文档里的同名文字')
{
  const rels = ['packages/dsh-horon/index.js', 'packages/dsh-archify-projects/README.md']
  replaceLine('packages/dsh-horon/index.js', 9, '/dsh-horon/_dsh/', '/dsh-horon-v2/_dsh/')
  replaceAllIn('packages/dsh-archify-projects/README.md', '/dsh-archify-projects', '/dsh-archify-projects-v2')
  console.log('  改后注释行: ' + read('packages/dsh-horon/index.js').split('\n')[8].trim())
  const res = check()
  console.log(`  exit=${res.status}  ${outOf(res).trim().split('\n').slice(-1)[0]}`)
  expect('只改注释/文档 -> exit=0', res.status === 0, `exit=${res.status}`)
  expectGreenAfterRestore('R3', rels)
}

// ---- R5：允许变更组不参与失败判定 ----
console.log('\n### R5 改允许变更组（dsh-cockpit 包名）')
{
  const rels = ['packages/dsh-cockpit/package.json']
  replaceLine('packages/dsh-cockpit/package.json', 2, '"dsh-cockpit"', '"dsh-cockpit-x"')
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /MUTABLE package\.dsh-cockpit/))
  expect('改允许变更包名 -> exit=0', res.status === 0, `exit=${res.status}`)
  expect(
    '输出标记「允许变更/来源已移动」',
    outOf(res).includes('允许变更/来源已移动'),
  )
  expectGreenAfterRestore('R5', rels)
}

// ---- R6：行号漂移 → 必须红 ----
console.log('\n### R6 在 packages/dsh-leftpanel/index.js 顶部插一行（行号漂移）')
{
  const rels = ['packages/dsh-leftpanel/index.js']
  write('packages/dsh-leftpanel/index.js', `// probe shift\n${read('packages/dsh-leftpanel/index.js')}`)
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /FAIL route\.left-panel\.state|FAIL data\.left-panel\.file|声明行 /))
  expect('行号漂移 -> exit=1', res.status === 1, `exit=${res.status}`)
  expect('输出指出声明行不含匹配', outOf(res).includes('声明行'))
  expectGreenAfterRestore('R6', rels)
}

// ---- V1/V2/V4：声明值变了但守卫仍绿（弱点，如实记录）----
console.log('\n### V1 把 left-panel.json 的目录基址从 $DSH_HOME 改成 /tmp（值的 $DSH_HOME/ 部分变了）')
{
  const rels = ['packages/dsh-leftpanel/index.js']
  replaceLine('packages/dsh-leftpanel/index.js', 128, "join(homeDir, 'left-panel.json')", "join('/tmp', 'left-panel.json')")
  console.log('  改后行: ' + read('packages/dsh-leftpanel/index.js').split('\n')[127].trim())
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /OK   data\.left-panel\.file|PASS/))
  expect('数据路径只校验文件名，基址变了仍绿（已记录为弱点）', res.status === 0, `exit=${res.status}`)
  expectGreenAfterRestore('V1', rels)
}

console.log('\n### V2 把 ~/.horon 的 home 从 os.homedir() 换成 os.tmpdir()')
{
  const rels = ['packages/dsh-horon/paths.js']
  replaceLine('packages/dsh-horon/paths.js', 18, 'os.homedir()', 'os.tmpdir()')
  console.log('  改后行: ' + read('packages/dsh-horon/paths.js').split('\n')[17].trim())
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /OK   data\.horon\.dir|PASS/))
  expect('~/.horon 的 home 变了仍绿（已记录为弱点）', res.status === 0, `exit=${res.status}`)
  expectGreenAfterRestore('V2', rels)
}

console.log('\n### V4 把 credentials 的 5 条 credentials 子路由改到别的前缀（STATE_PATH 等仍在原前缀）')
{
  const rels = [
    'packages/dsh-credentials-vaultwarden/lib/http.js',
    'packages/dsh-credentials-vaultwarden/client/client.js',
  ]
  replaceAllIn(
    'packages/dsh-credentials-vaultwarden/lib/http.js',
    '/api/credentials-vaultwarden/credentials',
    '/api/other-cv/credentials',
  )
  replaceAllIn(
    'packages/dsh-credentials-vaultwarden/client/client.js',
    '/api/credentials-vaultwarden/credentials',
    '/api/other-cv/credentials',
  )
  console.log(excerpt({ stdout: read('packages/dsh-credentials-vaultwarden/lib/http.js').split('\n').slice(24, 29).join('\n') }, /.*/, 5))
  const res = check()
  console.log(`  exit=${res.status}`)
  console.log(excerpt(res, /OK   route\.credentials|PASS/))
  expect('前缀守卫不核对所有子路由是否仍挂在 prefixes 下（已记录为弱点）', res.status === 0, `exit=${res.status}`)
  expectGreenAfterRestore('V4', rels)
}

// ---- 收尾 ----
const finalRes = check()
console.log(`\nprobe-copy: 断言通过 ${passed}，未通过 ${failures.length}；副本收尾 check exit=${finalRes.status}`)
if (failures.length > 0) {
  console.log('未通过断言:')
  for (const f of failures) console.log(' - ' + f)
}
process.exit(failures.length === 0 && finalRes.status === 0 ? 0 : 1)
