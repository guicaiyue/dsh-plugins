// K4 检查·探测：原子 JSON 写（libs/kernel/src/atomic-json.ts）（只读，不改任何文件）
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const { JsonFileError, readJsonFile, writeJsonFile, writeTextAtomic } = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/atomic-json.ts')).href)

let fails = 0
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}  actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`)
}

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'chk-k4-atomic-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const tmps = async (dir: string): Promise<string[]> => (await readdir(dir)).filter((n) => n.endsWith('.tmp'))

console.log('===== 并发写（独立 50 / 100 写者）=====')
for (const n of [50, 100]) {
  await withDir(async (dir) => {
    const file = join(dir, 'shared.json')
    const payloads = Array.from({ length: n }, (_, w) => ({
      writer: w,
      items: Array.from({ length: 80 }, (_, i) => ({ i, t: `w${w}-${i}` })),
    }))
    const results = await Promise.allSettled(payloads.map((p) => writeJsonFile(file, p)))
    const rejected = results.filter((r) => r.status === 'rejected').length
    let final: unknown = null
    let parseErr: string | null = null
    try {
      final = await readJsonFile(file)
    } catch (error) {
      parseErr = String(error)
    }
    const f = final as { writer: number; items: { t: string }[] } | null
    check(`并发 ${n}：全部写入成功`, rejected, 0)
    check(`并发 ${n}：最终文件可解析`, parseErr, null)
    check(`并发 ${n}：最终内容完整（items 80 条、等于某一次完整 payload）`,
      f !== null && f.items.length === 80 && JSON.stringify(f) === JSON.stringify(payloads[f.writer]),
      true)
    check(`并发 ${n}：无 .tmp 残留`, await tmps(dir), [])
  })
}

console.log('===== 失败路径：旧文件保留 + 临时文件清理 =====')
await withDir(async (dir) => {
  const file = join(dir, 'guarded.json')
  await writeJsonFile(file, { version: 1, keep: 'old' })

  // 1) beforeRename 抛错
  try {
    await writeJsonFile(file, { version: 2 }, { beforeRename: async () => { throw new Error('disk full') } })
  } catch { /* expected */ }
  check('失败 1（beforeRename 抛错）：旧文件仍在', (await readJsonFile<{ version: number }>(file)).version, 1)
  check('失败 1：无 .tmp 残留', await tmps(dir), [])

  // 2) 写入阶段失败：目标路径是只读目录（js 里模拟不了 write 失败，改用 rename 目标为目录）
  const asDirFile = join(dir, 'target-is-dir')
  await mkdir(asDirFile)
  let threw = 'no-throw'
  try {
    await writeJsonFile(asDirFile, { a: 1 })
  } catch (error) {
    threw = 'threw'
    console.log(`    （rename 到目录时的报错：${String(error).slice(0, 120)}）`)
  }
  check('失败 2（rename 到目录）：抛错而不是静默', threw, 'threw')
  check('失败 2：无 .tmp 残留', await tmps(dir), [])

  // 3) 序列化失败不碰旧文件
  try { await writeJsonFile(file, { bad: 1n }) } catch { /* expected */ }
  check('失败 3（BigInt 序列化）：旧文件仍在', (await readJsonFile<{ version: number }>(file)).version, 1)
  check('失败 3：无 .tmp 残留', await tmps(dir), [])

  // 4) 并发里混入一个失败者：不应损坏别人的成果、也不应留 tmp
  const file2 = join(dir, 'mixed.json')
  await Promise.allSettled([
    writeJsonFile(file2, { who: 'a' }),
    writeJsonFile(file2, { who: 'b' }, { beforeRename: () => { throw new Error('boom') } }),
    writeJsonFile(file2, { who: 'c' }),
  ])
  const mixed = await readJsonFile<{ who: string }>(file2)
  check('失败 4（并发中一个失败）：最终仍是完整文档', ['a', 'c'].includes(mixed.who), true)
  check('失败 4：无 .tmp 残留', await tmps(dir), [])
})

console.log('===== 权限 0600 落盘（stat，含覆盖已存在 0644）=====')
await withDir(async (dir) => {
  const file = join(dir, 'perm.json')
  await writeJsonFile(file, { a: 1 })
  check('新文件权限', (await stat(file)).mode & 0o777, 0o600)
  // 注：writeFile 的 mode 只在创建时生效，已存在的文件要用 chmod 才改得动
  const { chmod } = await import('node:fs/promises')
  await chmod(file, 0o644)
  check('先把旧文件改成 0644', (await stat(file)).mode & 0o777, 0o644)
  await writeJsonFile(file, { a: 2 })
  check('覆盖后权限收紧到 0600', (await stat(file)).mode & 0o777, 0o600)
  const txt = join(dir, 'perm.txt')
  await writeTextAtomic(txt, 'hello')
  check('writeTextAtomic 权限', (await stat(txt)).mode & 0o777, 0o600)
})

console.log('===== readJsonFile 三种错误区分 =====')
await withDir(async (dir) => {
  const code = async (fn: () => Promise<unknown>): Promise<string> => {
    try {
      await fn()
      return 'no-error'
    } catch (error) {
      if (error instanceof JsonFileError) return `${error.code}|cause=${error.cause === undefined ? 'none' : 'yes'}`
      return `other:${String(error)}`
    }
  }
  check('缺失 → not-found + cause', await code(() => readJsonFile(join(dir, 'nope.json'))), 'not-found|cause=yes')
  const corrupt = join(dir, 'corrupt.json')
  await writeFile(corrupt, '{"broken": ')
  check('坏 JSON → invalid-json + cause', await code(() => readJsonFile(corrupt)), 'invalid-json|cause=yes')
  const empty = join(dir, 'empty.json')
  await writeFile(empty, '')
  check('空文件 → invalid-json', await code(() => readJsonFile(empty)), 'invalid-json|cause=yes')
  const d = join(dir, 'adir')
  await mkdir(d)
  check('目录当文件 → unreadable + cause', await code(() => readJsonFile(d)), 'unreadable|cause=yes')
  const noPerm = join(dir, 'noperm.json')
  await writeFile(noPerm, '{"a":1}', { mode: 0o000 })
  check('权限 000 的文件 → unreadable（root 跑会读到，非 root 才符合）', await code(() => readJsonFile(noPerm)), 'unreadable|cause=yes')
  const big = join(dir, 'big.json')
  await writeFile(big, `{"a":"${'x'.repeat(200)}"}`)
  check('超过 maxBytes → unreadable', await code(() => readJsonFile(big, { maxBytes: 10 })), 'unreadable|cause=yes')
  // 合法但不是对象/数组的 JSON
  const scalar = join(dir, 'scalar.json')
  await writeFile(scalar, '42')
  check('标量 JSON 照常返回（不校验形状）', await readJsonFile(scalar), 42)
})

console.log('===== 临时文件命名可观测性 =====')
await withDir(async (dir) => {
  const seen: string[] = []
  const file = join(dir, 'x.json')
  await writeJsonFile(file, { a: 1 }, { beforeRename: (t) => { seen.push(t) } })
  check('临时文件与目标同目录且后缀 .tmp',
    seen.length === 1 && seen[0]!.startsWith(dir) && seen[0]!.endsWith('.tmp'), true)
  console.log(`    临时文件名示例：${seen[0]?.replace(dir, '<dir>')}`)
})

console.log(`\n===== 汇总：fails=${fails} =====`)
process.exitCode = fails === 0 ? 0 : 1
