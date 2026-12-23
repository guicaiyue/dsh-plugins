// 核算清单数字口径，并核对生成的 md 表格行数。
// 用法：node probe-counts.mjs <worktree-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? '.')
const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tools/contract-guard/identifiers.json'), 'utf8'),
)
const byKind = {}
for (const entry of manifest.immutable) byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1
const pages = manifest.immutable.filter((e) => e.kind === 'cockpit-page-key').length
const nonPage = manifest.immutable.length - pages

console.log(`immutable=${manifest.immutable.length} mutable=${manifest.mutable.length}`)
console.log(`immutable 按种类: ${JSON.stringify(byKind)}`)
console.log(`cockpit-page-key=${pages} 非页面不可变=${nonPage}`)
console.log(
  `K10 任务书「已知的标识」逐项数: 路由 6 + 数据 5 + localStorage 4 + 侧栏 1 + skill 4 + 工具 2 + preset 2 = ${6 + 5 + 4 + 1 + 4 + 2 + 2}`,
)
console.log(
  `转述说法「33 个已知值 + 10 个 cockpit.page key」=> ${33 + 10}；实际不可变=${manifest.immutable.length}（其中页面 key=${pages}，非页面=${nonPage}）`,
)
const claimHolds = 33 === nonPage && 33 + 10 === manifest.immutable.length
console.log(`「33+10」与清单一致: ${claimHolds ? 'YES' : 'NO'}`)

const mdPath = path.join(ROOT, 'docs/contracts/external-identifiers.md')
const md = fs.readFileSync(mdPath, 'utf8')
const rows = md.split('\n').filter((l) => /^\| \d+ \|/.test(l)).length
console.log(`报告 md 表格行数=${rows}（不可变+允许变更=${manifest.immutable.length + manifest.mutable.length}）`)
console.log(
  `报告头计数: 不可变=${/不可变标识：\*\*(\d+)\*\*/.exec(md)?.[1]} 允许变更=${/允许变更标识：\*\*(\d+)\*\*/.exec(md)?.[1]} 合计=${/合计：\*\*(\d+)\*\*/.exec(md)?.[1]}`,
)

const ok =
  rows === manifest.immutable.length + manifest.mutable.length &&
  /不可变标识：\*\*(\d+)\*\*/.exec(md)?.[1] === String(manifest.immutable.length) &&
  /允许变更标识：\*\*(\d+)\*\*/.exec(md)?.[1] === String(manifest.mutable.length)
console.log(`md 与 identifiers.json 条数一致: ${ok ? 'YES' : 'NO'}`)

// 复刻 check.mjs 的扫描语料，按顶两层目录统计文件数。
const scan = manifest.scan
const exts = new Set(scan.extensions)
const exDirs = new Set(scan.excludeDirs)
const exFiles = new Set(scan.excludeFiles)
const corpus = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (exDirs.has(entry.name)) continue
      walk(abs)
      continue
    }
    if (!entry.isFile()) continue
    const rel = path.relative(ROOT, abs).split(path.sep).join('/')
    if (exFiles.has(rel)) continue
    if (exts.has(path.extname(entry.name)) || entry.name === 'SKILL.md') corpus.push(rel)
  }
}
for (const root of scan.roots) {
  const abs = path.join(ROOT, root)
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs)
}
const perTop = {}
for (const rel of corpus) {
  const key = rel.split('/').slice(0, 2).join('/')
  perTop[key] = (perTop[key] ?? 0) + 1
}
console.log(`\n扫描语料 ${corpus.length} 个文件，按目录:`)
for (const [k, v] of Object.entries(perTop).sort((a, b) => b[1] - a[1])) console.log(`  ${v}\t${k}`)
process.exit(ok ? 0 : 1)
