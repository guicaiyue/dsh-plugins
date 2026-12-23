// CR1 检查用的反向验证（独立于开发 reverse-verify.mjs）：在 chk-cr1/mut 的副本里改坏源码，
// 看模块测试是否变红；还原后变绿。不碰开发工作树的任何文件。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = process.env.CHK_REPO ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')
const CHK_ROOT = process.env.CHK_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/chk-cr1'
const MUT = process.env.CHK_MUT ?? path.join(CHK_ROOT, 'mut')
const HOST = path.join(MUT, 'modules/credentials/src/host')
const TEST = path.join(MUT, 'modules/credentials/test')

const MUTATIONS = [
  {
    label: '门面漏转发 listRecords',
    file: 'facade.ts',
    find: '  for (const method of CREDENTIAL_METHODS) {',
    replace: "  for (const method of CREDENTIAL_METHODS.filter((name) => name !== 'listRecords')) {",
    test: 'credentials.facade.test.mjs',
  },
  {
    label: 'password 字段不再是 .volatile()（改密码会重启门面行）',
    file: 'index.ts',
    find: "  password: z.string().role('secret').default('').volatile(),",
    replace: "  password: z.string().role('secret').default(''),",
    test: 'credentials.facade.test.mjs',
  },
  {
    label: '写方法不走串行队列（切换会撞上在途写）',
    file: 'facade.ts',
    find: '    if (CREDENTIAL_WRITE_METHODS.includes(method)) {',
    replace: '    if (false) {',
    test: 'credentials.facade.test.mjs',
  },
  {
    label: '本地后端不挂 ctx.isolate(\'credentials\')',
    file: 'backends.ts',
    find: "  const iso = deps.ctx.isolate('credentials')",
    replace: '  const iso = deps.ctx',
    test: 'credentials.backends.test.mjs',
  },
  {
    label: '自检的 abstract 方法正则失效（读不出 DSH 的抽象面）',
    file: 'self-check.ts',
    find: 'source.matchAll(/^\\s*abstract\\s+([A-Za-z_$][\\w$]*)\\s*\\(/gm)',
    replace: 'source.matchAll(/^\\s*abstract\\s+([A-Za-z_$][\\w$]*)\\s*\\{/gm)',
    test: 'credentials.self-check.test.mjs',
  },
  {
    label: 'apply 不 await 后端初始化（行先 ACTIVE，后端还没就绪）',
    file: 'index.ts',
    find: '  await facade.ready()',
    replace: '  void facade.ready()',
    test: 'credentials.facade.test.mjs',
  },
  {
    label: '本地后端不 await 子 fiber 初始化',
    file: 'backends.ts',
    find: '  try {\n    await fiber\n  } catch (error) {',
    replace: '  try {\n    void fiber\n  } catch (error) {',
    test: 'credentials.backends.test.mjs',
  },
]

function runTests(file) {
  const result = spawnSync(process.execPath, ['--test', path.join(TEST, file)], {
    cwd: MUT,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  })
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const fail = Number(/^ℹ fail (\d+)/m.exec(text)?.[1] ?? '-1')
  const pass = Number(/^ℹ pass (\d+)/m.exec(text)?.[1] ?? '-1')
  return { status: result.status ?? -1, fail, pass, tail: text.trim().split('\n').slice(-12).join('\n') }
}

const results = []
let passCount = 0
const check = (label, ok, detail = '') => {
  if (ok) passCount += 1
  results.push({ label, ok, detail })
  console.log(`   ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}

const base = runTests('credentials.facade.test.mjs')
check('起点 facade 测试全绿', base.status === 0 && base.fail === 0, `exit=${base.status} pass=${base.pass} fail=${base.fail}`)

for (const m of MUTATIONS) {
  const fp = path.join(HOST, m.file)
  const original = fs.readFileSync(fp, 'utf8')
  console.log(`\n== ${m.label}（${m.file}）`)
  if (!original.includes(m.find)) {
    check(`${m.label}：改坏点存在`, false, `没找到片段：${m.find.slice(0, 70)}`)
    continue
  }
  fs.writeFileSync(fp, original.replace(m.find, m.replace))
  const red = runTests(m.test)
  fs.writeFileSync(fp, original)
  const green = runTests(m.test)
  check(`${m.label}：改坏后测试变红`, red.status !== 0 && red.fail > 0, `${m.test} exit=${red.status} fail=${red.fail} pass=${red.pass}`)
  check(`${m.label}：还原后测试变绿`, green.status === 0 && green.fail === 0, `${m.test} exit=${green.status} fail=${green.fail} pass=${green.pass}`)
}

console.log('\n== 收尾：副本整包测试')
const whole = runTests('.')
check('副本整包测试全绿（124 条）', whole.status === 0 && whole.fail === 0, `exit=${whole.status} pass=${whole.pass} fail=${whole.fail}`)

const dirty = spawnSync('git', ['status', '--porcelain', '--', 'modules', 'packages', 'libs', 'tools'], { cwd: REPO, encoding: 'utf8' })
check('开发源码没有被反向验证改动（modules/packages/libs/tools 干净）', (dirty.stdout ?? '').trim() === '', (dirty.stdout ?? '').trim().slice(0, 200))

console.log(`\nSUMMARY: ${passCount} 通过 / ${results.filter((r) => !r.ok).length} 失败`)
if (results.some((r) => !r.ok)) process.exit(1)
console.log('SUMMARY: 反向验证全部符合预期')
