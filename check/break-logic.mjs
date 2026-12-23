/**
 * K12a 检查用「改坏被测逻辑」脚本（只改传进来的副本文件，绝不改工作树）。
 *
 * 用法：node break-logic.mjs <case> <file>
 *   cockpit    → packages/dsh-cockpit 副本的 client.js：去掉「key 必须非空」过滤
 *   leftpanel  → packages/dsh-leftpanel 副本的 client/client.js：去掉 projectPanels 的重复 id 跳过
 *   design     → packages/dsh-design-system 副本的 src/client.js：去掉 readDesignId 的合法 id 白名单校验
 *   keyed      → packages/dsh-cockpit 副本的 test/pages.test.mjs：把桩的 keyedProjection 关掉
 */
import fs from 'node:fs'

const [caseName, file] = process.argv.slice(2)
if (!caseName || !file) {
  console.error('usage: node break-logic.mjs <cockpit|leftpanel|design|keyed> <file>')
  process.exit(2)
}

const cases = {
  cockpit: [
    "      .filter((entry) => typeof entry?.options?.key === 'string' && entry.options.key !== '')",
    "      .filter((entry) => typeof entry?.options?.key === 'string')",
  ],
  leftpanel: ["\t\t\t\tif (id === '' || seen.has(id)) continue", "\t\t\t\tif (id === '') continue"],
  design: [
    'if (stored && META.designs.some((d) => d.id === stored)) return stored',
    'if (stored) return stored',
  ],
  keyed: ['    keyedProjection: true,', '    keyedProjection: false,'],
}

const entry = cases[caseName]
if (entry === undefined) {
  console.error(`unknown case: ${caseName}`)
  process.exit(2)
}
const [from, to] = entry
let source = fs.readFileSync(file, 'utf8')
if (!source.includes(from)) {
  console.error(`break pattern not found in ${file}; the code moved, update check/break-logic.mjs`)
  process.exit(2)
}
source = source.replace(from, to)
fs.writeFileSync(file, source)
console.log(`broken (${caseName}): ${file}`)
