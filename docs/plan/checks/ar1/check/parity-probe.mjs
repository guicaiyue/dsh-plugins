#!/usr/bin/env node
/**
 * AR1 检查轮 · 搬迁保真 / 冻结面 / 依赖 / 大文件 / 地界的静态探测（检查方自写）。
 *
 * 用法：node parity-probe.mjs --worktree <ar1 工作树> [--merged <合入后副本>]
 * 只读，不写任何文件；输出 PASS / GAP / INFO 行。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback
}
const WT = path.resolve(arg('worktree', '/home/xirizhi/work/worktrees/dsh-plugins/ar1'))
const MERGED = arg('merged', '') === '' ? '' : path.resolve(arg('merged', ''))

const OLD = path.join(WT, 'packages/dsh-archify-projects')
const MOD = path.join(WT, 'modules/archify')
let pass = 0
let gap = 0
const ok = (msg) => { pass += 1; console.log(`PASS ${msg}`) }
const warn = (msg) => { gap += 1; console.log(`GAP  ${msg}`) }
const info = (msg) => console.log(`INFO ${msg}`)

const read = (file) => readFileSync(file, 'utf8')
const walk = (dir, filter, acc = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'coverage' || name === 'dist' || name === 'lib') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, filter, acc)
    else if (filter(full)) acc.push(full)
  }
  return acc
}
const rel = (dir, file) => path.relative(dir, file)

// ---------- 1. 测试保真：旧包 16 个测试文件 + 217 条用例都在模块里吗 ----------
const titleOf = (file) => {
  const src = read(file)
  const out = []
  const re = /(?:^|\n)\s*(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g
  let m
  while ((m = re.exec(src))) out.push(m[2].replace(/\\'/g, "'"))
  return out
}
const testFiles = (root) => walk(root, (f) => /\.test\.(ts|tsx)$/.test(f)).map((f) => rel(root, f)).sort()
const oldTestFiles = testFiles(path.join(OLD, 'tests'))
const newTestFiles = testFiles(path.join(MOD, 'tests'))
const missingFiles = oldTestFiles.filter((f) => !newTestFiles.includes(f))
const extraFiles = newTestFiles.filter((f) => !oldTestFiles.includes(f))
if (missingFiles.length === 0) ok(`旧包 ${oldTestFiles.length} 个测试文件全部搬进模块；新增 ${JSON.stringify(extraFiles)}`)
else warn(`模块缺少旧包测试文件：${JSON.stringify(missingFiles)}`)

let oldTitleCount = 0
let newTitleCount = 0
let lostTitles = []
for (const file of oldTestFiles) {
  const oldTitles = titleOf(path.join(OLD, 'tests', file))
  const newTitles = newTestFiles.includes(file) ? titleOf(path.join(MOD, 'tests', file)) : []
  oldTitleCount += oldTitles.length
  newTitleCount += newTitles.length
  for (const title of oldTitles) if (!newTitles.includes(title)) lostTitles.push(`${file} :: ${title}`)
}
if (lostTitles.length === 0) ok(`旧包 ${oldTitleCount} 条用例标题全部出现在模块（模块共享 16 文件 ${newTitleCount} 条）`)
else warn(`旧包有 ${lostTitles.length} 条用例在模块里找不到：${JSON.stringify(lostTitles.slice(0, 5))}`)

const presetTitles = newTestFiles.includes('unit/presets.test.ts') ? titleOf(path.join(MOD, 'tests/unit/presets.test.ts')) : []
info(`模块新增文件 ${JSON.stringify(extraFiles)}，其中用例 ${presetTitles.length} 条`)
const nodeTests = walk(path.join(MOD, 'test'), (f) => f.endsWith('.mjs'))
const nodeTestCount = nodeTests.reduce((sum, file) => sum + (read(file).match(/(?:^|\n)\s*test\s*\(/g) ?? []).length, 0)
info(`模块 node --test 文件 ${nodeTests.length} 个 / ${nodeTestCount} 条（结构契约）`)

// ---------- 2. 源码搬迁保真：与旧包逐文件 diff，列出改了哪些 ----------
const srcFiles = (root) => walk(path.join(root, 'src'), (f) => /\.(ts|tsx)$/.test(f)).map((f) => rel(path.join(root, 'src'), f)).sort()
const oldSrc = srcFiles(OLD)
const newSrc = srcFiles(MOD)
const changed = []
const missingSrc = []
for (const file of oldSrc) {
  if (!newSrc.includes(file)) { missingSrc.push(file); continue }
  if (read(path.join(OLD, 'src', file)) !== read(path.join(MOD, 'src', file))) changed.push(file)
}
const addedSrc = newSrc.filter((f) => !oldSrc.includes(f))
info(`src 改动文件：${JSON.stringify(changed)}；新增：${JSON.stringify(addedSrc)}；旧包独有（被替换）：${JSON.stringify(missingSrc)}`)
const allowedChanged = new Set([
  'client/api.ts',
  'client/locale.ts',
  'client/page.tsx',
  'client/styles.ts',
  'host/archify-skill.ts',
  'host/config.ts',
  'host/index.ts',
  'host/settings.ts',
  'host/store.ts',
])
const unexpected = changed.filter((f) => !allowedChanged.has(f))
if (unexpected.length === 0 && missingSrc.join(',') === 'client/entry.tsx') ok('src 差异只在预期的 9 个文件 + 入口替换（entry.tsx → install.ts/ArchifyPage.tsx）')
else warn(`非预期源码差异：${JSON.stringify({ unexpected, missingSrc })}`)

// 文案表逐字节一致（键 + 值）
function block(src, marker) {
  const start = src.indexOf(marker)
  if (start < 0) return null
  const bodyStart = src.indexOf('{', start)
  let depth = 0
  for (let i = bodyStart; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1
    else if (src[i] === '}') {
      depth -= 1
      if (depth === 0) return src.slice(bodyStart, i + 1)
    }
  }
  return null
}
const oldLocale = read(path.join(OLD, 'src/client/locale.ts'))
const zhSame = block(oldLocale, 'const zh: Record<string, string> =') === block(read(path.join(MOD, 'src/client/messages-zh.ts')), 'export const')
const enSame = block(oldLocale, 'const en: Record<string, string> =') === block(read(path.join(MOD, 'src/client/messages-en.ts')), 'export const')
if (zhSame && enSame) ok('locale 文案表 zh/en 与旧包逐字节一致（拆成 messages-zh/en.ts 只是搬运）')
else warn(`locale 文案表不一致：zh=${zhSame} en=${enSame}`)

// ---------- 3. 冻结面：标识逐个 grep 对照 ----------
const protocol = read(path.join(MOD, 'src/shared/protocol.ts'))
const config = read(path.join(MOD, 'src/host/config.ts'))
const locale = read(path.join(MOD, 'src/client/locale.ts'))
const presets = read(path.join(MOD, 'src/host/presets.ts'))
const moduleJson = JSON.parse(read(path.join(MOD, 'module.json')))
const frozen = [
  ['路由前缀 /dsh-archify-projects', protocol.includes("export const ROUTE_PREFIX = '/dsh-archify-projects'")],
  ['数据目录 path.join(dshHome(), \'dsh-archify-projects\')', /path\.join\(dshHome\(\),\s*'dsh-archify-projects'\)/.test(config)],
  ['locale 命名空间 dsh-archify-projects', locale.includes("LOCALE_NS = 'dsh-archify-projects'")],
  ['preset id archify-projects', presets.includes("PRESET_ID = 'archify-projects'")],
  ['preset id archify-projects-ask', presets.includes("ASK_PRESET_ID = 'archify-projects-ask'")],
  ['页面 key archify-projects', moduleJson.pages.some((p) => p.key === 'archify-projects')],
  ['页面标签 架构建模', moduleJson.pages.some((p) => p.label === '架构建模')],
  ['页面 order 16', moduleJson.pages.some((p) => p.order === 16)],
  ['skill 名 archify（SKILL.md frontmatter）', /^name:\s*archify\s*$/m.test(read(path.join(MOD, 'skills/archify/SKILL.md')))],
  ['样式 data-plugin=dsh-archify-projects', read(path.join(MOD, 'src/client/styles.ts')).includes("setAttribute('data-plugin', 'dsh-archify-projects')")],
]
for (const [label, present] of frozen) {
  if (present) ok(`冻结标识在位：${label}`)
  else warn(`冻结标识缺失：${label}`)
}

// 生成物里的模块（合入后的副本）
if (MERGED !== '') {
  const generated = read(path.join(MERGED, 'packages/dsh-harness/src/generated/modules.ts'))
  const patch = read(path.join(MERGED, 'packages/dsh-harness/cordis.patch.yml'))
  const checks = [
    ['生成物 modules.ts 有 archify 模块', generated.includes('"id":"archify"')],
    ['生成物 modules.ts 有 archify-projects 页', generated.includes('"key":"archify-projects"')],
    ['生成物 modules.ts 页标签 架构建模 / order 16', generated.includes('"label":"架构建模"') && generated.includes('"order":16')],
    ['cordis.patch.yml 有 harness-archify 行', patch.includes('- id: harness-archify') && patch.includes('name: dsh-harness/archify')],
  ]
  for (const [label, present] of checks) {
    if (present) ok(`合入后装配产物：${label}`)
    else warn(`合入后装配产物缺失：${label}`)
  }
}

// 旧包存储键（skills 模板里的 4 个 archify 键）逐个与模块模板对照
const oldTemplate = read(path.join(OLD, 'skills/archify/assets/template.html'))
const newTemplate = read(path.join(MOD, 'skills/archify/assets/template.html'))
const storageKeys = ['archify-theme', 'archify-motion', 'archify-rail-collapsed', 'archify-rail-placement']
for (const key of storageKeys) {
  const oldCount = oldTemplate.split(key).length - 1
  const newCount = newTemplate.split(key).length - 1
  if (oldCount === newCount && oldCount > 0) ok(`生成物存储键 ${key}：旧包模板 ${oldCount} 处 = 模块模板 ${newCount} 处`)
  else warn(`生成物存储键 ${key} 出现次数变了：旧 ${oldCount} / 新 ${newCount}`)
}

// skills / locale 目录逐文件一致
const dirTree = (dir) => walk(dir, () => true).map((f) => rel(dir, f)).sort()
const skillsSame = JSON.stringify(dirTree(path.join(OLD, 'skills'))) === JSON.stringify(dirTree(path.join(MOD, 'skills')))
const localeSame = JSON.stringify(dirTree(path.join(OLD, 'locale'))) === JSON.stringify(dirTree(path.join(MOD, 'locale')))
if (skillsSame) ok(`skills/ 目录结构与旧包一致（${dirTree(path.join(MOD, 'skills')).length} 个文件）`)
else warn('skills/ 目录结构与旧包不一致')
if (localeSame) ok('locale/ 包级元数据与旧包一致')
else warn('locale/ 包级元数据与旧包不一致')

// ---------- 4. 两个依赖：真的没被用吗；模块零依赖解析链 ----------
const depNames = ['@testing-library/dom', '@types/react-dom']
for (const dep of depNames) {
  const hits = walk(OLD, (f) => /\.(ts|tsx|js|mjs|json|yml|yaml)$/.test(f) && !f.includes('/node_modules/') && !f.includes('/coverage/'))
    .filter((f) => !f.endsWith('package.json'))
    .filter((f) => read(f).includes(dep))
  if (hits.length === 0) ok(`${dep} 在旧包源码/测试/配置里零引用（除 package.json 声明本身）`)
  else warn(`${dep} 仍被引用：${JSON.stringify(hits.map((f) => rel(OLD, f)))}`)
}

const modPkg = JSON.parse(read(path.join(MOD, 'package.json')))
const modDepKeys = [...Object.keys(modPkg.dependencies ?? {}), ...Object.keys(modPkg.devDependencies ?? {})]
if (modDepKeys.length === 0) ok(`模块 package.json 零依赖（name=${modPkg.name} version=${modPkg.version} private=${modPkg.private}）`)
else warn(`模块 package.json 有依赖：${JSON.stringify(modDepKeys)}`)

// 测试工具链（vitest 从根；jsdom/RTL/coverage/types 从哪来）
const workspacePkgs = [
  ...walk(path.join(WT, 'packages'), (f) => f.endsWith('package.json') && !f.includes('/node_modules/')),
  ...walk(path.join(WT, 'modules'), (f) => f.endsWith('package.json') && !f.includes('/node_modules/')),
  ...walk(path.join(WT, 'libs'), (f) => f.endsWith('package.json') && !f.includes('/node_modules/')),
  ...walk(path.join(WT, 'apps'), (f) => f.endsWith('package.json') && !f.includes('/node_modules/')),
  ...walk(path.join(WT, 'tools'), (f) => f.endsWith('package.json') && !f.includes('/node_modules/')),
  path.join(WT, 'package.json'),
]
const tooling = ['vitest', 'jsdom', '@testing-library/react', '@vitest/coverage-v8', '@types/node', '@types/react', '@types/react-dom', 'react', 'react-dom']
const declarers = new Map(tooling.map((name) => [name, []]))
for (const file of workspacePkgs) {
  const pkg = JSON.parse(read(file))
  for (const name of tooling) {
    if ((pkg.dependencies ?? {})[name] !== undefined || (pkg.devDependencies ?? {})[name] !== undefined) {
      declarers.get(name).push(rel(WT, file))
    }
  }
}
for (const name of tooling) info(`${name} 声明于：${JSON.stringify(declarers.get(name))}`)

// 哪些测试工具链依赖只在旧包声明（旧包删掉后会断）；哪些连根/模块都没声明
const modNeeds = ['jsdom', '@testing-library/react', '@vitest/coverage-v8', '@types/node', '@types/react', 'react', 'react-dom']
const onlyOld = modNeeds.filter((name) => {
  const owners = declarers.get(name)
  return owners.length > 0 && owners.every((owner) => owner.startsWith('packages/dsh-archify-projects/'))
})
if (onlyOld.length === 0) ok('模块测试所需工具链都有旧包之外的声明者')
else warn(`模块测试/类型检查所需工具链只由旧包声明：${JSON.stringify(onlyOld)}`)
const notInRootOrModule = modNeeds.filter((name) => {
  const owners = declarers.get(name)
  return !owners.some((owner) => owner === 'package.json' || owner.startsWith('modules/archify/'))
})
if (notInRootOrModule.length === 0) ok('模块测试/类型检查所需工具链都由根或模块自己声明')
else warn(`根和模块都没声明（当前靠 hoisted node_modules 解析）：${JSON.stringify(notInRootOrModule)}`)
if ((declarers.get('vitest') ?? []).includes('package.json')) ok('vitest 由根 devDependencies 声明（模块不声明也能跑）')
else warn('vitest 不在根 devDependencies')

// 模块测试实际从 node_modules 解析到哪个包（hoisted）
for (const name of ['vitest', 'jsdom', '@testing-library/react', '@vitest/coverage-v8']) {
  const link = path.join(WT, 'node_modules', ...name.split('/'))
  if (existsSync(link)) info(`node_modules/${name} 存在（hoisted，真目录）`)
  else warn(`node_modules/${name} 不存在`)
}

// ---------- 5. 大文件（>400 行）与是否纯搬移 ----------
const bigFiles = []
for (const base of ['src', 'tests']) {
  for (const file of walk(path.join(MOD, base), (f) => /\.(ts|tsx|mjs)$/.test(f))) {
    const lines = read(file).split('\n').length - 1
    if (lines > 400) {
      const oldFile = path.join(OLD, rel(MOD, file))
      const oldLines = existsSync(oldFile) ? read(oldFile).split('\n').length - 1 : null
      bigFiles.push({ file: rel(MOD, file), lines, oldLines })
    }
  }
}
for (const item of bigFiles.sort((a, b) => b.lines - a.lines)) {
  const moved = item.oldLines === item.lines ? '与旧包同长（纯搬移）' : `旧包 ${item.oldLines} 行`
  info(`大文件 ${item.file} = ${item.lines} 行（${moved}）`)
}
const bigMovedOnly = bigFiles.filter((item) => item.file.startsWith('src/')).every((item) => item.oldLines === item.lines)
if (bigMovedOnly) {
  const srcBig = bigFiles.filter((item) => item.file.startsWith('src/')).length
  ok(`${srcBig} 个 >400 行 src 文件全部与旧包逐行同长（本轮没拆；BLOCKED #5 已记）`)
} else warn('有 >400 行 src 文件行数与旧包不同：需看是否拆分')

// ---------- 6. 地界：旧包未改 / 工作树干净 / 改动了哪些文件 ----------
const git = (args) => execFileSync('git', ['-C', WT, ...args], { encoding: 'utf8' }).trim()
const base = '858f5a2'
const changedFiles = git(['diff', '--name-only', `${base}..HEAD`]).split('\n').filter(Boolean)
const outside = changedFiles.filter((f) => !/^(modules\/archify\/|docs\/plan\/worklog\/ar1\/|docs\/plan\/checks\/ar1\/|libs\/dsh-api\/|packages\/dsh-harness\/|pnpm-lock\.yaml)/.test(f))
if (outside.length === 0) ok('AR1 提交范围：modules/archify + libs/dsh-api + packages/dsh-harness(生成物/入口测试) + pnpm-lock + worklog')
else warn(`越界改动：${JSON.stringify(outside)}`)
const oldTouched = git(['diff', '--name-only', `${base}..HEAD`, '--', 'packages/dsh-archify-projects'])
if (oldTouched === '') ok('旧包 packages/dsh-archify-projects/** 一行未改')
else warn(`旧包被改：${oldTouched}`)
const status = git(['status', '--porcelain'])
if (status === '' || status.split('\n').every((line) => line.includes('docs/plan/checks/ar1/'))) ok('工作树干净（我的检查产物之外无改动）')
else warn(`工作树有其它改动：${status.split('\n').slice(0, 5).join(' | ')}`)

// 合入分支：lockfile 是否含 modules/archify importer、frozen install 是否过（由 run-check 另外跑）
if (MERGED !== '') {
  const lock = read(path.join(MERGED, 'pnpm-lock.yaml'))
  if (lock.includes('modules/archify: {}')) ok('合入后 pnpm-lock.yaml 有 modules/archify importer')
  else info('合入后 pnpm-lock.yaml 没有 modules/archify: {} importer（pnpm install --frozen-lockfile 的实测结果见 run-check 第 1 节）')
}

console.log(`\n静态探测：${pass} PASS / ${gap} GAP`)
process.exitCode = gap === 0 ? 0 : 1
