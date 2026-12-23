// 逐条核对 identifiers.json 的 source.file:line：该行必须存在且匹配该条的 match。
// 只读，不修改任何文件。用法：node verify-sources.mjs <worktree-root>
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? '.')
const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tools/contract-guard/identifiers.json'), 'utf8'),
)

let bad = 0
let total = 0
for (const group of ['immutable', 'mutable']) {
  console.log(`\n===== ${group} (${manifest[group].length}) =====`)
  for (const entry of manifest[group]) {
    total += 1
    const abs = path.join(ROOT, entry.source.file)
    let text = '<文件不存在>'
    let lineCount = 0
    if (fs.existsSync(abs)) {
      const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
      lineCount = lines.length
      text = lines[entry.source.line - 1] ?? '<行超出文件>'
    }
    const ok = new RegExp(entry.match).test(text)
    if (!ok) bad += 1
    console.log(
      `[${ok ? 'OK' : 'MISMATCH'}] ${entry.id} | ${entry.value} | ${entry.source.file}:${entry.source.line} (file lines=${lineCount})`,
    )
    console.log(`    match=/${entry.match}/`)
    console.log(`    line: ${text.trim().slice(0, 220)}`)
  }
}
console.log(`\nverify-sources: 共 ${total} 条，声明行不匹配 ${bad} 条`)
process.exit(bad === 0 ? 0 : 1)
