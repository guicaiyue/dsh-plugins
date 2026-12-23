// K4 检查·探测：跨进程并发写同一个 JSON 文件（in-process Promise.all 之外的另一种并发形态）
// 用法：K4_ROOT=<工作树> K4_WORK=<临时目录> node probe-atomic-xproc.ts
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const { readJsonFile } = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/atomic-json.ts')).href)

const dir = await mkdtemp(join(tmpdir(), 'k4-check-xproc-'))
const file = join(dir, 'shared.json')
const child = join(dir, 'child.ts')
await writeFile(
  child,
  [
    `import { writeJsonFile } from ${JSON.stringify(pathToFileURL(join(ROOT, 'libs/kernel/src/atomic-json.ts')).href)}`,
    'const [file, id] = process.argv.slice(2)',
    'const payload = { writer: Number(id), items: Array.from({ length: 200 }, (_, i) => ({ i, t: `p${id}-${i}` })) }',
    'await writeJsonFile(file!, payload)',
  ].join('\n'),
  'utf8',
)

const N = 24
const codes = await Promise.all(
  Array.from(
    { length: N },
    (_, id) =>
      new Promise<number>((resolve) => {
        const proc = spawn(process.execPath, [child, file, String(id)], { stdio: 'ignore' })
        proc.on('exit', (code) => resolve(code ?? -1))
      }),
  ),
)
const bad = codes.filter((c) => c !== 0).length
let final: { writer: number; items: unknown[] } | null = null
let err: string | null = null
try {
  final = await readJsonFile(file)
} catch (error) {
  err = String(error)
}
const leftovers = (await readdir(dir)).filter((n) => n.endsWith('.tmp'))
console.log(
  `跨进程 ${N} 写：非零退出 ${bad} 个；解析错误=${err}；最终 writer=${final?.writer} items=${final?.items.length}；.tmp 残留=${JSON.stringify(leftovers)}`,
)
const ok = bad === 0 && err === null && final !== null && final.items.length === 200 && leftovers.length === 0
console.log(ok ? 'PASS 跨进程并发写不损坏、无残留' : 'FAIL 跨进程并发写')
await rm(dir, { recursive: true, force: true })
process.exitCode = ok ? 0 : 1
