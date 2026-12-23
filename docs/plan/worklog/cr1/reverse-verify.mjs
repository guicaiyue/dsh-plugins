#!/usr/bin/env node
// CR1 反向验证：把门面的关键行为各改坏一处，模块测试必须变红；还原后必须变绿。
//
// 只改 `modules/credentials/src/host/**` 里的源码（跑完逐字节还原），不碰测试、不改验收脚本。
// 每处改坏都只跑相关的测试文件（快），最后跑一次整包（全绿）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const HOST = path.join(REPO, 'modules', 'credentials', 'src', 'host')
const TEST = path.join(REPO, 'modules', 'credentials', 'test')

const MUTATIONS = [
  {
    label: '门面漏转发一个方法（deleteRecord 不转发）',
    file: 'facade.ts',
    find: "  for (const method of CREDENTIAL_METHODS) {",
    replace: "  for (const method of CREDENTIAL_METHODS.filter((name) => name !== 'deleteRecord')) {",
    test: 'credentials.facade.test.mjs',
  },
  {
    label: "行配置的 backend 不再是 .volatile()（改配置会重启门面行）",
    file: 'index.ts',
    find: "backend: z.string().default(DEFAULT_BACKEND).volatile(),",
    replace: "backend: z.string().default(DEFAULT_BACKEND),",
    test: 'credentials.facade.test.mjs',
  },
  {
    label: '写方法不走串行队列（切换会撞上在途写）',
    file: 'facade.ts',
    find: "      ;(service as any)[method] = (...args: unknown[]) => enqueue(() => forward(method, args))",
    replace: "      ;(service as any)[method] = async (...args: unknown[]) => forward(method, args)",
    test: 'credentials.facade.test.mjs',
  },
  {
    label: '本地后端不挂隔离作用域（与门面抢 credentials 服务名）',
    file: 'backends.ts',
    find: "  const iso = deps.ctx.isolate('credentials')",
    replace: '  const iso = deps.ctx',
    test: 'credentials.backends.test.mjs',
  },
  {
    label: '接口面自检退回 8 个方法（DSH 的抽象面被漏掉一个）',
    file: 'types.ts',
    find: "  'modifyRecord',\n  'deleteRecord',\n] as const",
    replace: "  'modifyRecord',\n] as const",
    test: 'credentials.self-check.test.mjs',
  },
]

function runTests(file) {
  const result = spawnSync(process.execPath, ['--test', path.join(TEST, file)], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  })
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const fail = Number(/^ℹ fail (\d+)/m.exec(text)?.[1] ?? '-1')
  const pass = Number(/^ℹ pass (\d+)/m.exec(text)?.[1] ?? '-1')
  return { status: result.status ?? -1, fail, pass }
}

const failures = []
let passCount = 0
const check = (label, ok, detail = '') => {
  if (ok) {
    passCount += 1
    console.log(`   PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`   FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}

console.log(`== 0. 起点：还原后必须是绿的`)
const baseline = runTests('credentials.facade.test.mjs')
check('起点 facade 测试全绿', baseline.status === 0 && baseline.fail === 0, JSON.stringify(baseline))

for (const mutation of MUTATIONS) {
  const filePath = path.join(HOST, mutation.file)
  const original = fs.readFileSync(filePath, 'utf8')
  console.log(`\n== ${mutation.label}（${mutation.file}）`)
  if (!original.includes(mutation.find)) {
    check(`${mutation.label}：改坏点还在源码里`, false, `没找到片段：${mutation.find.slice(0, 60)}`)
    continue
  }
  fs.writeFileSync(filePath, original.replace(mutation.find, mutation.replace))
  const red = runTests(mutation.test)
  check('改坏后测试变红', red.status !== 0 && red.fail > 0, `${mutation.test} exit=${red.status} fail=${red.fail} pass=${red.pass}`)
  fs.writeFileSync(filePath, original)
  const green = runTests(mutation.test)
  check('还原后测试变绿', green.status === 0 && green.fail === 0, `${mutation.test} exit=${green.status} fail=${green.fail} pass=${green.pass}`)
}

console.log('\n== 收尾：整包测试')
const whole = runTests('.')
check('整包测试全绿（124 条）', whole.status === 0 && whole.fail === 0, `exit=${whole.status} pass=${whole.pass} fail=${whole.fail}`)

const dirty = spawnSync('git', ['status', '--porcelain', '--', 'modules/credentials/src'], { cwd: REPO, encoding: 'utf8' })
check('反向验证没有留下源码改动', (dirty.stdout ?? '').trim() === '', (dirty.stdout ?? '').trim().slice(0, 200))

console.log(`\nSUMMARY: ${passCount} 通过 / ${failures.length} 失败`)
if (failures.length > 0) {
  for (const label of failures) console.log(`  FAILED: ${label}`)
  process.exit(1)
}
console.log('SUMMARY: 反向验证全部通过（5 处改坏都红、还原都绿）')
