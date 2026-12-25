#!/usr/bin/env node
// Render docs/contracts/external-identifiers.md from identifiers.json.
// `--check` compares the generated text with the committed report instead of
// writing it, so `contract-guard:verify` fails when the two drift apart.

import fs from 'node:fs'
import path from 'node:path'
import { ROOT, REPORT_PATH, loadManifest, escapeCell } from './lib.mjs'

const args = new Set(process.argv.slice(2))
const manifest = loadManifest()

function render() {
  const immutable = manifest.immutable
  const mutable = manifest.mutable
  const m4Relocate = manifest.m4Relocate
  const total = immutable.length + mutable.length + m4Relocate.length
  const lines = []

  lines.push('# 对外标识契约清单')
  lines.push('')
  lines.push('> 本文件由 `tools/contract-guard/report.mjs` 从 `tools/contract-guard/identifiers.json` 生成，请勿手改。')
  lines.push('>')
  lines.push('> 重新生成：`node tools/contract-guard/report.mjs`；校验：`pnpm -s nx run contract-guard:verify`。')
  lines.push('')
  lines.push(`- 不可变标识：**${immutable.length}** 条`)
  lines.push(`- 允许变更标识：**${mutable.length}** 条`)
  lines.push(`- 随 M4 搬走（仅记录）：**${m4Relocate.length}** 条`)
  lines.push(`- 合计：**${total}** 条`)
  lines.push('')
  lines.push('## 不可变标识')
  lines.push('')
  lines.push(
    '`tools/contract-guard/check.mjs` 会逐条校验：声明源码行必须包含该标识，且全仓源码扫描至少命中一处；缺失或声明位置不符即非 0 退出。',
  )
  lines.push('')
  lines.push('| # | 标识 | 种类 | 来源 | 为什么不能变 | 验证方式 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  immutable.forEach((entry, index) => {
    const source = `${entry.source.file}:${entry.source.line}`
    lines.push(
      `| ${index + 1} | \`${escapeCell(entry.value)}\` | ${escapeCell(entry.kind)} | \`${source}\` | ${escapeCell(entry.why)} | ${escapeCell(entry.verification)} |`,
    )
  })
  lines.push('')
  lines.push('## 允许变更标识')
  lines.push('')
  lines.push('这些标识允许在合包/重构中改变，不参与失败判定；`check.mjs` 仍会列出它们的来源位置。')
  lines.push('')
  lines.push('| # | 标识 | 种类 | 来源 | 为什么允许变 | 验证方式 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  mutable.forEach((entry, index) => {
    const source = `${entry.source.file}:${entry.source.line}`
    lines.push(
      `| ${index + 1} | \`${escapeCell(entry.value)}\` | ${escapeCell(entry.kind)} | \`${source}\` | ${escapeCell(entry.why)} | ${escapeCell(entry.verification)} |`,
    )
  })
  lines.push('')
  lines.push('## 随 M4 搬走（仅记录）')
  lines.push('')
  lines.push('这些是随 M4 搬出本仓的标识；`check.mjs` 只报告来源位置，扫描不到也不参与失败判定。M4 已完成（移动端已从本仓移出；旧仓停在 870edc60 合并前快照；M4 迁移分支 m4/mobile-back 未推 origin、2026-12-26 已删），当前为空。')
  lines.push('')
  lines.push('| # | 标识 | 种类 | 来源 | 为什么随 M4 搬走 | 验证方式 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  m4Relocate.forEach((entry, index) => {
    const source = `${entry.source.file}:${entry.source.line}`
    lines.push(
      `| ${index + 1} | \`${escapeCell(entry.value)}\` | ${escapeCell(entry.kind)} | \`${source}\` | ${escapeCell(entry.why)} | ${escapeCell(entry.verification)} |`,
    )
  })
  lines.push('')
  lines.push('## 维护规则')
  lines.push('')
  lines.push('- 不可变标识只有在确认用户数据/页面书签/skill 名/工具名可以断开并写明迁移方式时才能移除。')
  lines.push('- 随 M4 搬走的条目只作记录；M4 已把移动端 8 条 `mobile.*` 随移动端移出本仓并从本清单清空。以后若再搬出标识，照此只作记录。')
  lines.push('- 源码搬移或行号变化后，更新 `identifiers.json` 的 `source.file` / `source.line`，再运行 `node tools/contract-guard/report.mjs` 重新生成本文件。')
  lines.push('- 新增对外标识时先加到 `identifiers.json`，再重新生成报告；不要直接手改本文件。')
  lines.push('')
  return lines.join('\n')
}

const content = render()
const immutableCount = manifest.immutable.length
const mutableCount = manifest.mutable.length
const m4RelocateCount = manifest.m4Relocate.length
const total = immutableCount + mutableCount + m4RelocateCount
const reportRel = path.relative(ROOT, REPORT_PATH).split(path.sep).join('/')

if (args.has('--stdout')) {
  process.stdout.write(content)
  process.exit(0)
}

if (args.has('--check')) {
  if (!fs.existsSync(REPORT_PATH)) {
    console.error(`report.mjs: 缺少 ${reportRel}，请运行 node tools/contract-guard/report.mjs`)
    process.exit(1)
  }
  const current = fs.readFileSync(REPORT_PATH, 'utf8')
  if (current !== content) {
    console.error(`report.mjs: ${reportRel} 与 identifiers.json 不一致，请重新运行 node tools/contract-guard/report.mjs`)
    process.exit(1)
  }
  console.log(
    `report.mjs: ${reportRel} 已同步（不可变 ${immutableCount} + 允许变更 ${mutableCount} + 随 M4 搬走 ${m4RelocateCount} = ${total} 条）`,
  )
  process.exit(0)
}

fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true })
fs.writeFileSync(REPORT_PATH, content)
console.log(
  `report.mjs: wrote ${reportRel}（不可变 ${immutableCount} + 允许变更 ${mutableCount} + 随 M4 搬走 ${m4RelocateCount} = ${total} 条）`,
)
