#!/usr/bin/env node
// CT1 反向验证（验收 6）：把冻结面改坏 → 对应测试必须红；还原 → 必须绿。
//
// 三次变异（每次都是「改一行 → 跑模块测试 → 记录红 → 还原 → 再跑确认绿」）：
//   M1 存储键：`$DSH_HOME/context-domains` 目录名改掉（paths.ts）→ 数据目录/落盘测试红；
//   M2 响应字段：`/health` 的 `plugin` 字段值改掉（http/catalog.ts）→ 响应信封测试红；
//   M3 鉴权级别：路由 `auth: 'required'` 改成 `'anonymous'`（http/router.ts）→ 鉴权测试红。
//
// 还原用 `git checkout -- <file>`（工作树先提交过才成立；脚本会核对还原后 git diff 为空）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../../..')
const MODULE = 'modules/context-domains'

const mutations = [
  {
    id: 'M1',
    label: '存储键：$DSH_HOME/context-domains 目录名',
    file: `${MODULE}/src/host/paths.ts`,
    from: "return path.join(dshHome(env), 'context-domains')",
    to: "return path.join(dshHome(env), 'context-domainz')",
    expectFail: ['state.json', '数据目录冻结', '冻结面'],
  },
  {
    id: 'M2',
    label: '响应字段：/health 的 plugin',
    file: `${MODULE}/src/host/http/catalog.ts`,
    from: "plugin: 'context-domains',",
    to: "plugin: 'ctx-short',",
    expectFail: ['响应信封', '鉴权', '行形状'],
  },
  {
    id: 'M3',
    label: '鉴权级别：路由 auth required → anonymous',
    file: `${MODULE}/src/host/http/router.ts`,
    from: "auth: 'required', handler: dispatch",
    to: "auth: 'anonymous', handler: dispatch",
    expectFail: ['路由冻结面', '鉴权'],
  },
]

function run(args, options = {}) {
  const result = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8', ...options })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function runTests() {
  const result = run(['--test', `${MODULE}/test`])
  const text = `${result.stdout}\n${result.stderr}`
  const tests = /^ℹ tests (\d+)/m.exec(text)?.[1] ?? '?'
  const pass = /^ℹ pass (\d+)/m.exec(text)?.[1] ?? '?'
  const fail = /^ℹ fail (\d+)/m.exec(text)?.[1] ?? '?'
  const failedNames = [...text.matchAll(/^✖ (.+?) \(/gm)].map((match) => match[1])
  return { status: result.status, tests, pass, fail, failedNames: [...new Set(failedNames)], text }
}

function git(args) {
  const result = spawnSync('git', args, { cwd: REPO, encoding: 'utf8' })
  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

if (git(['diff', '--name-only']).stdout.trim() !== '') {
  console.log('!! 工作树有未提交改动，反向验证会混进无关差异：先提交再跑')
  console.log(git(['diff', '--name-only']).stdout)
  process.exit(2)
}

const isClean = () => git(['diff', '--name-only']).stdout.trim() === ''

console.log('== 基线（未变异）：模块测试应全绿')
const baseline = runTests()
console.log(`baseline: exit=${baseline.status} tests=${baseline.tests} pass=${baseline.pass} fail=${baseline.fail}`)
if (baseline.status !== 0 || baseline.fail !== '0') {
  console.log('!! 基线不绿，反向验证没有意义')
  process.exit(1)
}

const results = []
for (const mutation of mutations) {
  const abs = path.join(REPO, mutation.file)
  const original = fs.readFileSync(abs, 'utf8')
  if (!original.includes(mutation.from)) {
    console.log(`!! ${mutation.id} 找不到要改的那一行（${mutation.file}）：${mutation.from}`)
    process.exit(1)
  }
  console.log(`\n== ${mutation.id} ${mutation.label}`)
  console.log(`   改 ${mutation.file}: ${mutation.from.trim()} → ${mutation.to.trim()}`)
  fs.writeFileSync(abs, original.replace(mutation.from, mutation.to))
  const red = runTests()
  fs.writeFileSync(abs, original)
  if (!isClean()) {
    console.log(`!! ${mutation.id} 还原后 git diff 不为空，停下`)
    console.log(git(['diff', '--name-only']).stdout)
    process.exit(1)
  }
  const green = runTests()
  const hit = red.failedNames.filter((name) => mutation.expectFail.some((needle) => name.includes(needle)))
  console.log(`   red  : exit=${red.status} tests=${red.tests} pass=${red.pass} fail=${red.fail}`)
  for (const name of red.failedNames) console.log(`          ✖ ${name}`)
  console.log(`   green: exit=${green.status} tests=${green.tests} pass=${green.pass} fail=${green.fail}`)
  const ok = red.status !== 0 && Number(red.fail) > 0 && hit.length > 0 && green.status === 0 && green.fail === '0'
  console.log(`   ${ok ? 'PASS' : 'FAIL'} 反向验证：变异后红（命中 ${hit.length} 条预期用例），还原后绿，工作树干净=${isClean()}`)
  results.push({ id: mutation.id, ok, red, green, hit })
}

console.log('\n== 汇总')
let failed = 0
for (const item of results) {
  console.log(`   ${item.ok ? 'PASS' : 'FAIL'} ${item.id}: 红=${item.red.fail} 失败（命中 ${item.hit.length} 条）/ 绿=${item.green.fail} 失败`)
  if (!item.ok) failed += 1
}
if (failed > 0) process.exit(1)
console.log('反向验证全部通过（红 → 绿）')
