// SH1 检查：静态一致性 —— 模块清单 ↔ K13 页面基线 ↔ K10 契约守卫 ↔ 装配产物 ↔ schema。
// 用法：CHK_WORKTREE=<sh1 worktree> node consistency.mjs
import fs from 'node:fs'
import path from 'node:path'

const WORKTREE = process.env.CHK_WORKTREE ?? '/home/xirizhi/work/worktrees/dsh-plugins/sh1'
const read = (rel) => fs.readFileSync(path.join(WORKTREE, rel), 'utf8')
const readJson = (rel) => JSON.parse(read(rel))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
  if (!ok) failures += 1
}

const manifest = readJson('modules/shell/module.json')
const page = manifest.pages[0]
const baseline = readJson('packages/dsh-harness/tests/pages/baseline.json')
const designSystem = baseline.cockpit.pages.find((p) => p.key === 'design-system')
const identifiers = readJson('tools/contract-guard/identifiers.json')
const keyEntry = identifiers.immutable.find((e) => e.id === 'cockpit.page.design-system')
const storageEntry = identifiers.immutable.find((e) => e.id === 'storage.design-system.design')
const skillEntry = identifiers.immutable.find((e) => e.id === 'skill.dsh-design')
const patch = read('packages/dsh-harness/cordis.patch.yml')
const harnessPkg = readJson('packages/dsh-harness/package.json')
const generated = read('packages/dsh-harness/src/generated/modules.ts')
const schema = readJson('tools/harness-manifest/module.schema.json')
const pageSource = read(path.join('modules/shell', page.component))
const skillText = read('modules/shell/skills/dsh-design/SKILL.md')
const storeText = read('libs/ui/src/store.ts')

check('页面 key 三处一致（module.json / baseline / identifiers）',
  page.key === 'design-system' && designSystem?.key === 'design-system' && keyEntry?.value === 'design-system',
  `module=${page.key} baseline=${designSystem?.key} identifiers=${keyEntry?.value}`)
check('页面标签与顺序（module.json ↔ baseline）',
  page.label === '设计系统' && page.order === 5 && designSystem?.label === page.label && designSystem?.declaredOrder === page.order,
  `module.label=${page.label} module.order=${page.order} baseline.label=${designSystem?.label} baseline.declaredOrder=${designSystem?.declaredOrder} baseline.position=${designSystem?.position}`)
check('K13 选择器仍是页面根的真实属性', designSystem?.selector === '.dsg-root[data-dsh-design-system]' && pageSource.includes('className="dsh-ds dsg-root"') && pageSource.includes('data-dsh-design-system=""'),
  `${designSystem?.selector} / source ok=${pageSource.includes('className="dsh-ds dsg-root"') && pageSource.includes('data-dsh-design-system=""')}`)
check('宿主行 id / 行名不变（module.json ↔ cordis.patch.yml）',
  manifest.hostRows[0].id === 'harness-shell' && manifest.hostRows[0].subpath === 'shell' && patch.includes('- id: harness-shell') && patch.includes('name: dsh-harness/shell'),
  `row=${manifest.hostRows[0].id} subpath=${manifest.hostRows[0].subpath}`)
check('存储键对外契约不变且由 libs/ui 持有', storageEntry?.value === 'dsh-design-system:design' && storeText.includes(storageEntry.value), storageEntry?.value)
check('skill 名对外契约不变', skillEntry?.value === 'dsh-design' && /^name:\s*dsh-design\s*$/m.test(skillText), skillEntry?.value)
check('装配产物：modules.ts 有 shell 页、无旧页面 key harness-shell',
  generated.includes('"key":"design-system"') && generated.includes('"label":"设计系统"') && !generated.includes('"key":"harness-shell"'))
check('装配产物：包 exports ./shell 指向 lib/modules/shell/shell.js', harnessPkg.exports['./shell'] === './lib/modules/shell/shell.js', harnessPkg.exports['./shell'])
check('清单 schema：additionalProperties=false 且没有 skills 字段（skill 只能靠宿主行代码注册）',
  schema.additionalProperties === false && !Object.hasOwn(schema.properties, 'skills') && !Object.hasOwn(manifest, 'skills'),
  `properties=${Object.keys(schema.properties).join(',')}`)
check('发布包 files 不含 modules/*/skills（M3 前必须补，见 CHECK.md）',
  !harnessPkg.files.some((f) => String(f).includes('skills')),
  JSON.stringify(harnessPkg.files))
check('libs/ui 零运行时依赖（package.json 无 dependencies）', !readJson('libs/ui/package.json').dependencies && !readJson('libs/ui/package.json').peerDependencies)
check('页面只 import react 与 @dsh-harness/ui', (() => {
  const imports = [...pageSource.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort()
  return JSON.stringify(imports) === JSON.stringify(['@dsh-harness/ui', 'react'])
})())
check('页面不自己碰 localStorage（走 store）', !pageSource.includes('localStorage'))
check('K10 契约守卫声明行与仓库现状一致（仍指旧包，旧包还在）',
  ['cockpit.page.design-system', 'storage.design-system.design', 'skill.dsh-design'].every((id) => {
    const entry = identifiers.immutable.find((e) => e.id === id)
    return entry && fs.existsSync(path.join(WORKTREE, entry.source.file))
  }),
  `cockpit.page.design-system -> ${keyEntry?.source?.file}:${keyEntry?.source?.line}`)
console.log('NOTE K10 的 3 条 design-system 声明行仍指向 packages/dsh-design-system/**；SH5 删旧包前必须把 source.file:line 迁到 libs/ui 与 modules/shell（否则 contract-guard:verify 会红）。')

console.log(`SUMMARY fail=${failures}`)
process.exit(failures === 0 ? 0 : 1)
