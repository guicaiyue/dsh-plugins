// K4 检查·反向验证：在**自己的临时目录**里复制 libs/kernel、改坏一处、看 51 条测试是否变红。
// 不动工作树里的任何文件。
// 用法：K4_ROOT=<工作树> K4_WORK=<临时目录> node probe-breaks.ts
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = process.env.K4_ROOT ?? ''
const WORK = process.env.K4_WORK ?? ''
if (ROOT === '' || WORK === '') {
  console.error('K4_ROOT / K4_WORK 未设置：请由 run-check.sh 传入')
  process.exit(2)
}
if (WORK.includes('/worktrees/') || WORK === ROOT) {
  console.error(`K4_WORK 必须是独立临时目录，拒绝在 ${WORK} 里改副本`)
  process.exit(2)
}

interface Break {
  readonly name: string
  /** 期望：改坏后测试应当变红（true），还是已知覆盖不到（false，记录为缺口） */
  readonly expectRed: boolean
  readonly file: string
  readonly find: string
  readonly replace: string
}

const BREAKS: readonly Break[] = [
  {
    name: 'A 匿名白名单改成大小写不敏感（安全相关）',
    expectRed: false,
    file: 'src/http-auth.ts',
    find: "  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)\n  return path",
    replace:
      "  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)\n  return path.toLowerCase() // CHK-BREAK-A",
  },
  {
    name: 'B resolveDshHome 对空白串不 trim（直接用错值）',
    expectRed: true,
    file: 'src/data-dir.ts',
    find: "    const trimmed = raw.trim()\n    if (trimmed !== '') return normalize(expandHome(trimmed, home))",
    replace: "    if (raw !== '') return normalize(expandHome(raw, home)) // CHK-BREAK-B",
  },
  {
    name: 'C isRowDisabled 去掉 options.disabled 回退',
    expectRed: true,
    file: 'src/registry.ts',
    find: "  if (typeof row.options?.disabled === 'boolean') return row.options.disabled\n",
    replace: '  // CHK-BREAK-C：去掉 options.disabled 回退\n',
  },
  {
    name: 'D 原子写默认权限从 0600 放宽到 0644',
    expectRed: true,
    file: 'src/atomic-json.ts',
    find: '  const mode = options.mode ?? 0o600',
    replace: '  const mode = options.mode ?? 0o644 // CHK-BREAK-D',
  },
  {
    name: 'E loader.entries() 抛错不再吞（改成往外抛）',
    expectRed: true,
    file: 'src/registry.ts',
    find: '  try {\n    return { entries: Array.from(loader.entries()), available: true }\n  } catch {\n    return { entries: [], available: false }\n  }',
    replace: '  return { entries: Array.from(loader.entries()), available: true } // CHK-BREAK-E',
  },
  {
    name: 'F peer 准入只看真值（falsy peer 不算准入）',
    expectRed: false,
    file: 'src/http-auth.ts',
    find: "    if (admission.peer !== undefined) return { allowed: true, reason: 'peer' }",
    replace: "    if (admission.peer) return { allowed: true, reason: 'peer' } // CHK-BREAK-F",
  },
  {
    name: 'G 模块列表路由不拦非 GET',
    expectRed: true,
    file: 'src/registry.ts',
    find: "      if (String(request.method ?? 'GET').toUpperCase() !== 'GET') {",
    replace: '      if (false as boolean) { // CHK-BREAK-G',
  },
  {
    name: 'H Bearer 校验只看 scheme 不看 token',
    expectRed: true,
    file: 'src/http-auth.ts',
    find: '    return provided.length === expected.length && timingSafeEqual(provided, expected)',
    replace: '    return true // CHK-BREAK-H',
  },
  {
    name: 'I requestRejection 语义反转（返回码当放行）',
    expectRed: true,
    file: 'src/http-auth.ts',
    find: "      if (status === undefined) return { allowed: true, reason: 'request-rejection' }\n      return { allowed: false, status: toDenialStatus(status), reason: 'rejected' }",
    replace:
      "      if (status === undefined) return { allowed: false, status: 401, reason: 'missing-credential' } // CHK-BREAK-I\n      return { allowed: true, reason: 'request-rejection' }",
  },
  {
    name: 'J wrapFetch 缺省 admission 变成已准入',
    expectRed: true,
    file: 'src/http-auth.ts',
    find: "      let resolved: GateAdmission = {}\n      if (typeof admission === 'function') resolved = await admission(request)",
    replace:
      "      let resolved: GateAdmission = { peer: { id: 'default-allowed' } } // CHK-BREAK-J\n      if (typeof admission === 'function') resolved = await admission(request)",
  },
  {
    name: 'K 被拒请求仍然调用 handler',
    expectRed: true,
    file: 'src/http-auth.ts',
    find: '      if (!decision.allowed) {\n        writeNodeText(res, decision.status, STATUS_TEXT[decision.status])\n        return\n      }',
    replace:
      '      if (!decision.allowed) {\n        writeNodeText(res, decision.status, STATUS_TEXT[decision.status])\n        await handler(req, res, peer) // CHK-BREAK-K\n        return\n      }',
  },
]

function runTests(dir: string): { code: number; tests: number; fail: number; failedNames: string[] } {
  const result = spawnSync(process.execPath, ['--test', 'test/*.test.ts'], { cwd: dir, encoding: 'utf8' })
  const out = `${result.stdout}\n${result.stderr}`
  const num = (label: string): number => {
    const m = new RegExp(`^ℹ ${label} (\\d+)`, 'm').exec(out)
    return m === null ? -1 : Number(m[1])
  }
  const failedNames = [...out.matchAll(/^✖ (.+?) \(/gm)].map((m) => m[1]!).filter((n) => n !== 'failing tests')
  return { code: result.status ?? -1, tests: num('tests'), fail: num('fail'), failedNames }
}

const baselineDir = join(WORK, 'kernel-copy')
rmSync(baselineDir, { recursive: true, force: true })
cpSync(join(ROOT, 'libs/kernel'), baselineDir, { recursive: true })
const base = runTests(baselineDir)
console.log(`===== 基线（未改动的副本）：exit=${base.code} tests=${base.tests} fail=${base.fail} =====`)
let unexpected = 0
if (base.code !== 0 || base.fail !== 0 || base.tests === 0) {
  unexpected += 1
  console.log('FAIL 基线副本就跑不过：后续反向验证无意义')
}

console.log('\n===== 11 组破坏：改坏 → 看测试是否变红 =====')
for (const brk of BREAKS) {
  const dir = join(WORK, `kernel-break-${brk.name[0]}`)
  rmSync(dir, { recursive: true, force: true })
  cpSync(join(ROOT, 'libs/kernel'), dir, { recursive: true })
  const file = join(dir, brk.file)
  const before = readFileSync(file, 'utf8')
  if (!before.includes(brk.find)) {
    console.log(`PATCH-FAIL ${brk.name}：找不到要改坏的片段（被测代码变了？）`)
    unexpected += 1
    continue
  }
  writeFileSync(file, before.replace(brk.find, brk.replace), 'utf8')
  const r = runTests(dir)
  const red = r.code !== 0 && r.fail > 0
  const verdict = red === brk.expectRed ? 'OK' : 'UNEXPECTED'
  if (verdict === 'UNEXPECTED') unexpected += 1
  console.log(
    `${verdict} ${brk.name}  →  ${red ? `RED（${r.fail} 条失败）` : 'GREEN（测试没抓到）'}  exit=${r.code} tests=${r.tests} fail=${r.fail}`,
  )
  for (const n of r.failedNames.slice(0, 3)) console.log(`      红：${n}`)
  if (!red) console.log(`      （期望${brk.expectRed ? '红' : '不红：已知覆盖缺口'}）`)
  rmSync(dir, { recursive: true, force: true })
}
rmSync(baselineDir, { recursive: true, force: true })

console.log(`\n===== 汇总：与期望不符 ${unexpected} 组 =====`)
process.exitCode = unexpected === 0 ? 0 : 1
