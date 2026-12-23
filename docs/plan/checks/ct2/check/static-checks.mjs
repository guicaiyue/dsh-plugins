#!/usr/bin/env node
// CT2 静态契约核对（只读源码）：页面清单 / 页面标记 / 块导出 / 生成物 / 项目测试依赖 /
// 套件全局键 / 自动化测试覆盖缺口 / 报告数字。硬错误 exit 1，发现（FINDING）只打印不判失败。
import fs from 'node:fs'
import path from 'node:path'

const repo = path.resolve(process.argv[2] ?? path.resolve(import.meta.dirname, '../../../../..'))
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8')
const readJson = (rel) => JSON.parse(read(rel))
let failed = 0
const pass = (label, detail = '') => console.log(`PASS  ${label}${detail ? ` —— ${detail}` : ''}`)
const fail = (label, detail = '') => { failed += 1; console.log(`FAIL  ${label}${detail ? ` —— ${detail}` : ''}`) }
const find = (label, detail = '') => console.log(`FINDING ${label}${detail ? ` —— ${detail}` : ''}`)
const ok = (cond, label, detail = '') => (cond ? pass(label, detail) : fail(label, detail))

const moduleJson = readJson('modules/context-domains/module.json')
const expectedPages = [
  ['context-domains', '技能', 35, 'SkillsPage', 'src/client/SkillsPage.tsx'],
  ['context-domains-presets', '技能预设', 36, 'SkillPresetManagerPage', 'src/client/SkillPresetManagerPage.tsx'],
]
const pages = moduleJson.pages ?? []
ok(pages.length === 2, 'module.json 有两个页面')
for (let i = 0; i < expectedPages.length; i += 1) {
  const [key, label, order, exp, comp] = expectedPages[i]
  const p = pages[i] ?? {}
  ok(p.key === key && p.label === label && p.order === order && p.export === exp && p.component === comp,
    `页面 ${key}（标签/order/export/component 冻结）`, JSON.stringify([p.key, p.label, p.order, p.export, p.component]))
  ok(fs.existsSync(path.join(repo, 'modules/context-domains', comp)), `页面组件存在 ${comp}`)
}
ok(moduleJson.client?.slot === 'cockpit.page' && JSON.stringify(moduleJson.client?.inject) === JSON.stringify(['slots']),
  'module.json client.slot/inject 正确', JSON.stringify(moduleJson.client))
ok(moduleJson.hostRows?.[0]?.id === 'harness-context', '宿主行仍只有 harness-context')

// 页面根标记与导出
for (const [key, , , exp, comp] of expectedPages) {
  const src = read(path.join('modules/context-domains', comp))
  ok(src.includes(`data-harness-page="context-domains:${key}"`), `${path.basename(comp)} 带页面根标记 context-domains:${key}`)
  ok(new RegExp(`export function ${exp}\\b`).test(src), `${path.basename(comp)} 导出 ${exp}`)
}
const clientFiles = fs.readdirSync(path.join(repo, 'modules/context-domains/src/client'), { recursive: true })
  .filter((name) => /\.(ts|tsx)$/.test(String(name)))
const totalLines = clientFiles.reduce((n, name) => n + read(path.join('modules/context-domains/src/client', String(name))).split('\n').length - 1, 0)
const maxLines = clientFiles.map((name) => ({ name, lines: read(path.join('modules/context-domains/src/client', String(name))).split('\n').length - 1 }))
  .sort((a, b) => b.lines - a.lines)[0]
console.log(`INFO  client 文件数=${clientFiles.length} 行数合计=${totalLines} 最大=${maxLines.name}:${maxLines.lines}`)
find('报告数字偏差（RESULT.md）', `RESULT 写「22 个文件，2714 行」；实际 ${clientFiles.length} 个文件，${totalLines} 行（行数一致、文件数多报 3）`)

// 测试数
const testFiles = ['context-domains.client.test.mjs', 'context-domains.pages.test.mjs', 'context-domains.entry.test.mjs', 'context-domains.module.test.mjs']
const testCounts = {}
for (const file of testFiles) {
  const text = read(`modules/context-domains/test/${file}`)
  testCounts[file] = (text.match(/^test\(/gm) ?? []).length
}
console.log(`INFO  新测试文件条数=${JSON.stringify(testCounts)}`)
ok(testCounts['context-domains.client.test.mjs'] === 15, 'client.test 15 条')
find('报告数字偏差（RESULT.md）', 'RESULT 写 client.test 14 条；实际 15 条（总 +40 仍对：15+18+7）')
ok(testCounts['context-domains.pages.test.mjs'] === 18 && testCounts['context-domains.entry.test.mjs'] === 7 && testCounts['context-domains.module.test.mjs'] === 4,
  'pages.test 18 / entry.test 7 / module.test 4')

// 全局套件键：唯一、与 archify 键不同
const kitHits = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git' || entry.name === '.nx') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (/\.(ts|tsx|mjs|js|cjs)$/.test(entry.name)) {
      const text = fs.readFileSync(full, 'utf8')
      if (/__dsh[A-Za-z]+Kit|__dshArchifyTranslate/.test(text)) kitHits.push(path.relative(repo, full))
    }
  }
}
walk(path.join(repo, 'modules'))
walk(path.join(repo, 'packages/dsh-harness/src'))
const keys = new Set()
for (const file of kitHits) {
  const text = read(file)
  for (const m of text.matchAll(/__dsh[A-Za-z]+(?:Kit|Translate)/g)) keys.add(m[0])
}
ok([...keys].sort().join(',') === '__dshArchifyTranslate,__dshContextDomainsKit', '全局键只有两个且不同名', [...keys].sort().join(', '))
const clientTest = read('modules/context-domains/test/context-domains.client.test.mjs')
const entryTest = read('modules/context-domains/test/context-domains.entry.test.mjs')
ok(clientTest.includes('__dshContextDomainsKit'), 'client.test 提到套件键（seedKit）')
if (!entryTest.includes('__dshContextDomainsKit') && !entryTest.includes('publishKit')) {
  find('套件卸载清理无自动化断言', 'entry.test 不检查 globalThis.__dshContextDomainsKit 卸载后被摘掉；把 publishKit(null) 改成 no-op 仍 134/134 绿（见反向验证 R3）')
}
ok(read('modules/context-domains/src/client/install.ts').includes('return () => publishKit(null)'), 'install.ts 代码上确实在 effect 清理里摘掉套件')

// 项目测试依赖：dist 是测试输入，但 test target 没依赖 build、inputs 也没 dist
const project = readJson('modules/context-domains/project.json')
const testTarget = project.targets?.test ?? {}
const deps = testTarget.dependsOn ?? []
const inputs = testTarget.inputs ?? []
const hasBuildDep = Array.isArray(deps) && deps.some((d) => String(d).includes('dsh-harness:build'))
const hasDistInput = inputs.some((i) => String(i).includes('packages/dsh-harness/dist'))
if (!hasBuildDep || !hasDistInput) {
  find('F1 测试依赖未声明', `mod-context-domains:test dependsOn=${JSON.stringify(deps)}、inputs 无 dist；但测试读 packages/dsh-harness/dist/*.js（与 mod-shell / mod-distribution 的 dependsOn:["dsh-harness:build"] + dist inputs 不一致）。干净检出直接 verify 会红（见 run-check §5）。`)
} else {
  pass('test target 声明了 dsh-harness:build 与 dist inputs')
}
const shellProject = readJson('modules/shell/project.json')
ok((shellProject.targets.test.dependsOn ?? []).includes('dsh-harness:build'), '对照：mod-shell test 声明 dependsOn dsh-harness:build')
const distributionProject = readJson('modules/distribution/project.json')
ok((distributionProject.targets.test.dependsOn ?? []).includes('dsh-harness:build'), '对照：mod-distribution test 声明 dependsOn dsh-harness:build')

// 生成物与清单
const generated = read('packages/dsh-harness/src/generated/modules.ts')
ok(generated.includes('"key":"context-domains","label":"技能","order":35'), 'modules.ts 生成物含技能页 key/label/order')
ok(generated.includes('"key":"context-domains-presets","label":"技能预设","order":36'), 'modules.ts 生成物含技能预设页 key/label/order')

console.log(failed === 0 ? '\nSTATIC: 硬断言全部 PASS（FINDING 见上）' : `\nSTATIC: ${failed} 条硬断言 FAIL`)
process.exit(failed === 0 ? 0 : 1)
