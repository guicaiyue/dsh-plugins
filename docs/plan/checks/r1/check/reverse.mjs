// 独立反向验证（不复用开发的证据）：
//   A) tarball 缺一个资产（console_api.py）→ npm 布局探针必红；
//   B) 编译产物里删掉 memory 的第 3 个路径候选 → 探针必红（9 项资产 + 候选数）；
//   C) 删掉 archify / shell 的第 3 个候选 → 探针必红；
//   还原原始 tarball → 23 PASS 绿。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? null : args[i + 1]
}
const TGZ = opt('--tgz') === null ? null : path.resolve(opt('--tgz'))
const WORK = opt('--work') === null ? null : path.resolve(opt('--work'))
const PROBE = opt('--probe') === null ? null : path.resolve(opt('--probe'))
if (!TGZ || !WORK || !PROBE) {
  console.error('用法：node reverse.mjs --tgz <tarball> --work <临时目录> --probe <npm-layout-probe.mjs>')
  process.exit(2)
}
if (!path.resolve(WORK).startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-r1/')) {
  console.error(`REFUSE: 临时目录必须在 chk-r1 下：${WORK}`)
  process.exit(2)
}

const run = (cmd, argv, options = {}) =>
  spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
const extract = (dir) => {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const result = run('tar', ['-xzf', TGZ, '-C', dir])
  if (result.status !== 0) throw new Error(`tar 解包失败：${result.stderr}`)
}
const repack = (dir, out) => {
  fs.rmSync(out, { force: true })
  const result = run('tar', ['-czf', out, '-C', dir, 'package'])
  if (result.status !== 0) throw new Error(`tar 打包失败：${result.stderr}`)
  return out
}
const probe = (tgz) => run(process.execPath, [PROBE, '--tgz', tgz], { cwd: path.dirname(PROBE) })
const expect = (label, result, needles) => {
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const missing = needles.filter((needle) => !text.includes(needle))
  if (result.status === 0 || missing.length > 0) {
    console.error(`FAIL ${label}：exit=${result.status} 缺 ${JSON.stringify(missing)}`)
    console.error(text.slice(-1200))
    return false
  }
  console.log(`PASS ${label}（exit=${result.status}，命中 ${needles.length} 条失败断言）`)
  return true
}

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
let ok = true

// A：tarball 缺一个资产
const dirA = path.join(WORK, 'revA')
extract(dirA)
fs.rmSync(path.join(dirA, 'package/lib/modules/memory/assets/console_api.py'))
const tgzA = repack(dirA, path.join(WORK, 'revA.tgz'))
ok = expect('反向 A：tarball 缺 console_api.py → 探针红', probe(tgzA), [
  'FAIL 安装包里 129 个模块资产文件一个不少',
  'FAIL memory console_api.py',
]) && ok

// B：删 memory 第 3 个候选
const dirB = path.join(WORK, 'revB')
extract(dirB)
const memoryJs = path.join(dirB, 'package/lib/modules/memory/memory.js')
const memoryOld = `function moduleDirCandidates() {
\treturn [
\t\tSOURCE_MODULE_DIR,
\t\tBUILT_MODULE_DIR,
\t\tpath.join(HERE, "assets")
\t];
}`
const memoryNew = `function moduleDirCandidates() {
\treturn [
\t\tSOURCE_MODULE_DIR,
\t\tBUILT_MODULE_DIR
\t];
}`
const memoryText = fs.readFileSync(memoryJs, 'utf8')
if (!memoryText.includes(memoryOld)) throw new Error('memory.js 候选代码形状变了，反向 B 需要更新')
fs.writeFileSync(memoryJs, memoryText.replace(memoryOld, memoryNew))
const tgzB = repack(dirB, path.join(WORK, 'revB.tgz'))
ok = expect('反向 B：删 memory 第 3 候选 → 探针红', probe(tgzB), [
  'FAIL memory 安装包候选（第 3 个）',
  '结果：13 PASS / 10 FAIL',
]) && ok

// C：删 archify / shell 第 3 候选
const dirC = path.join(WORK, 'revC')
extract(dirC)
const archifyJs = path.join(dirC, 'package/lib/modules/archify/archify.js')
const archifyOld = `\treturn [
\t\tpath.resolve(here, "..", "..", "skills"),
\t\tpath.resolve(here, "..", "..", "..", "..", "..", "modules", "archify", "skills"),
\t\tpath.resolve(here, "assets", "skills")
\t];`
const archifyNew = `\treturn [
\t\tpath.resolve(here, "..", "..", "skills"),
\t\tpath.resolve(here, "..", "..", "..", "..", "..", "modules", "archify", "skills")
\t];`
const shellJs = path.join(dirC, 'package/lib/modules/shell/shell.js')
const shellOld = `\treturn [
\t\tSOURCE_CANDIDATE,
\t\tBUILT_CANDIDATE,
\t\tPACKAGE_CANDIDATE
\t];`
const shellNew = `\treturn [
\t\tSOURCE_CANDIDATE,
\t\tBUILT_CANDIDATE
\t];`
for (const [file, oldText, newText] of [
  [archifyJs, archifyOld, archifyNew],
  [shellJs, shellOld, shellNew],
]) {
  const text = fs.readFileSync(file, 'utf8')
  if (!text.includes(oldText)) throw new Error(`${path.basename(file)} 候选代码形状变了，反向 C 需要更新`)
  fs.writeFileSync(file, text.replace(oldText, newText))
}
const tgzC = repack(dirC, path.join(WORK, 'revC.tgz'))
ok = expect('反向 C：删 archify/shell 第 3 候选 → 探针红', probe(tgzC), [
  'FAIL archify resolveBundledSkillRoot()',
  'FAIL shell resolveSkillFile()',
  '结果：18 PASS / 5 FAIL',
]) && ok

// 还原绿
const green = probe(TGZ)
const greenText = `${green.stdout ?? ''}${green.stderr ?? ''}`
if (green.status === 0 && greenText.includes('结果：23 PASS / 0 FAIL')) {
  console.log('PASS 还原原始 tarball → 23 PASS / 0 FAIL（绿）')
} else {
  console.error(`FAIL 还原后仍不绿：exit=${green.status}`)
  console.error(greenText.slice(-1200))
  ok = false
}

fs.rmSync(WORK, { recursive: true, force: true })
process.exit(ok ? 0 : 1)
