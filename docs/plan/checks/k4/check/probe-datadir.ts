// K4 检查·探测：数据目录解析（libs/kernel/src/data-dir.ts）（只读，不改任何文件）
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.K4_ROOT ?? ''
if (ROOT === '') {
  console.error('K4_ROOT 未设置：请由 run-check.sh 传入工作树绝对路径')
  process.exit(2)
}
const { DEFAULT_PACKAGE_DATA_DIR, resolveDshHome, resolveModuleDataDir, resolvePackageDataDir } = await import(pathToFileURL(join(ROOT, 'libs/kernel/src/data-dir.ts')).href)

let fails = 0
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}  actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`)
}
const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f]/g, '?')
function throws(name: string, fn: () => unknown): void {
  try {
    const v = fn()
    fails += 1
    console.log(`FAIL ${name}  actual=未抛错(${JSON.stringify(v)}) expected=抛错`)
  } catch (error) {
    console.log(`PASS ${name}  抛错：${clean(String((error as Error).message)).slice(0, 90)}`)
  }
}

const HOME = '/home/tester'
const env = (v: string | undefined) => ({ env: { DSH_HOME: v }, home: HOME })

console.log('===== DSH_HOME 空 / 空白 / 未设置 → ~/.dsh =====')
for (const v of ['', '   ', '\t', '\n', ' \t\n ', '\u00a0']) {
  check(`DSH_HOME=${JSON.stringify(v)} → ~/.dsh`, resolveDshHome(env(v)), join(HOME, '.dsh'))
}
check('DSH_HOME 未设置 → ~/.dsh', resolveDshHome({ env: {}, home: HOME }), join(HOME, '.dsh'))
check('DSH_HOME=undefined → ~/.dsh', resolveDshHome({ env: { DSH_HOME: undefined }, home: HOME }), join(HOME, '.dsh'))
check('不传 home 时用 os.homedir()', resolveDshHome({ env: {} }), join(homedir(), '.dsh'))
check('不传任何参数时用 process.env（本 shell 有 DSH_HOME）',
  resolveDshHome().length > 0, true)
console.log(`    本 shell 实际解析结果：${resolveDshHome()}（env DSH_HOME=${JSON.stringify(process.env.DSH_HOME)}）`)

console.log('===== 设了就用 / ~ 展开 / 规范化 =====')
check('设了就用', resolveDshHome(env('/tmp/k4-dsh-home')), '/tmp/k4-dsh-home')
check('前后空白被去掉', resolveDshHome(env('  /tmp/k4-dsh-home  ')), '/tmp/k4-dsh-home')
check('~ 展开', resolveDshHome(env('~')), HOME)
check('~/x 展开', resolveDshHome(env('~/custom-home')), join(HOME, 'custom-home'))
check('~/x/../y 规范化', resolveDshHome(env('~/x/../y')), join(HOME, 'y'))
// node:path 的 normalize 保留尾斜杠；这里记录实际行为，并验证下游 join 会消掉
check('尾斜杠被保留（normalize 既定行为）', resolveDshHome(env('/tmp/k4-dsh-home/')), '/tmp/k4-dsh-home/')
check('下游包目录不受尾斜杠影响', resolvePackageDataDir(env('/tmp/k4-dsh-home/')), '/tmp/k4-dsh-home/dsh-harness')
check('相对值原样保留（不拼 cwd）', resolveDshHome(env('relative/dir')), 'relative/dir')
console.log(`    ~user 形式：${resolveDshHome(env('~nobody/x'))}`)
check('.. 在绝对路径里被规范化', resolveDshHome(env('/tmp/a/../b')), '/tmp/b')

console.log('===== 包数据目录 / 模块子目录 =====')
check('包目录', resolvePackageDataDir(env('/tmp/h')), join('/tmp/h', DEFAULT_PACKAGE_DATA_DIR))
check('包目录默认名', DEFAULT_PACKAGE_DATA_DIR, 'dsh-harness')
check('模块子目录', resolveModuleDataDir('cockpit', env('/tmp/h')), join('/tmp/h', 'dsh-harness', 'modules', 'cockpit'))
check('packageDir 可覆盖', resolvePackageDataDir({ ...env('/tmp/h'), packageDir: 'x' }), '/tmp/h/x')
check('moduleId 前后空白被 trim', resolveModuleDataDir('  cockpit  ', env('/tmp/h')), join('/tmp/h', 'dsh-harness', 'modules', 'cockpit'))

console.log('===== 拒绝越界：moduleId =====')
for (const bad of ['../evil', 'a/b', '..', '.', '', '   ', '/abs', 'a\\b', 'a..b', '...', '.hidden', '-dash', 'a b', 'a\0b', 'a.']) {
  try {
    const v = resolveModuleDataDir(bad, env('/tmp/h'))
    console.log(`  ${JSON.stringify(bad)} → ${v}`)
  } catch (error) {
    console.log(`  拒 ${JSON.stringify(bad)}：${clean(String((error as Error).message)).slice(0, 70)}`)
  }
}
throws("moduleId='../evil'", () => resolveModuleDataDir('../evil', env('/tmp/h')))
throws("moduleId='a..b'（正则放过但 includes('..') 兜住）", () => resolveModuleDataDir('a..b', env('/tmp/h')))
throws("moduleId='/abs'", () => resolveModuleDataDir('/abs', env('/tmp/h')))
throws("moduleId=''", () => resolveModuleDataDir('', env('/tmp/h')))
throws("moduleId='.'", () => resolveModuleDataDir('.', env('/tmp/h')))
throws('packageDir=../pkg', () => resolvePackageDataDir({ ...env('/tmp/h'), packageDir: '../pkg' }))
throws('packageDir=a/b', () => resolvePackageDataDir({ ...env('/tmp/h'), packageDir: 'a/b' }))
throws('moduleId=非字符串', () => resolveModuleDataDir(42 as unknown as string, env('/tmp/h')))

console.log('===== 合法但可疑的 moduleId（记录，不判失败）=====')
for (const ok of ['a.', 'a.b', 'a-b', 'a_b', 'A9', 'x'.repeat(300)]) {
  try {
    console.log(`  接受 ${JSON.stringify(ok.slice(0, 20))} → ${resolveModuleDataDir(ok, env('/tmp/h'))}`.slice(0, 160))
  } catch (error) {
    console.log(`  拒 ${JSON.stringify(ok.slice(0, 20))}：${clean(String((error as Error).message)).slice(0, 60)}`)
  }
}

console.log(`\n===== 汇总：fails=${fails} =====`)
process.exitCode = fails === 0 ? 0 : 1
