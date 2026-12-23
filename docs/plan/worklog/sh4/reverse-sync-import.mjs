#!/usr/bin/env node
// SH4 反向验证 A（红 → 绿）：把页面改成同步 import（在副本里），bundle.test 必须红。
//
// 做法：
//   1. 抄一份 `packages/dsh-harness/tsdown.client.config.mjs`（临时文件，跑完删掉），
//      只改两处：outDir 指向临时目录；`virtualPages` 的虚拟模块从「动态 import() 拆块」
//      改成「静态 import 进入口」（= 页面代码被打进入口，没有 require.async）。
//   2. 用 tsdown 构建这份副本，产物进临时目录（不动工作树的 dist）。
//   3. 搭一个最小临时仓库骨架（bundle.test 的 root 推导：tools/harness-manifest/{lib.mjs,test/bundle.test.mjs}
//      + modules/*/module.json + packages/dsh-harness/{package.json,dist}），把「同步 import」
//      产物放进去跑 `tools/harness-manifest/test/bundle.test.mjs` → 必须红。
//   4. 把工作树的真实 dist 拷进同一个骨架再跑 → 必须绿。
//
// 全程只读工作树源码；临时文件都在 /home/xirizhi/work/tmp/2026-12-23/iso-sh4/reverse-sync/
// 与工作树里一个跑完即删的 `.sh4-reverse-sync.config.mjs`。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const WORK = '/home/xirizhi/work/tmp/2026-12-23/iso-sh4/reverse-sync'
const HARNESS_DIR = path.join(REPO, 'packages', 'dsh-harness')
const TSDOWN_BIN = path.join(REPO, 'node_modules', '.bin', 'tsdown')
const TEMP_CONFIG = path.join(HARNESS_DIR, '.sh4-reverse-sync.config.mjs')

let passCount = 0
const failures = []
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`   PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`   FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}

function copyDir(source, target) {
  fs.mkdirSync(target, { recursive: true })
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    if (entry.isDirectory()) copyDir(from, to)
    else fs.copyFileSync(from, to)
  }
}

/** 搭最小临时仓库骨架：bundle.test 只读 module.json / package.json / dist。 */
function makeSkeleton(root, distDir) {
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'tools', 'harness-manifest', 'test'), { recursive: true })
  fs.copyFileSync(
    path.join(REPO, 'tools', 'harness-manifest', 'lib.mjs'),
    path.join(root, 'tools', 'harness-manifest', 'lib.mjs'),
  )
  fs.copyFileSync(
    path.join(REPO, 'tools', 'harness-manifest', 'test', 'bundle.test.mjs'),
    path.join(root, 'tools', 'harness-manifest', 'test', 'bundle.test.mjs'),
  )
  // 清单校验会读被引用文件（hostRows[].entry / pages[].component）是否存在，所以整棵 modules/ 抄过去。
  fs.cpSync(path.join(REPO, 'modules'), path.join(root, 'modules'), { recursive: true })
  fs.mkdirSync(path.join(root, 'packages', 'dsh-harness', 'dist'), { recursive: true })
  fs.copyFileSync(
    path.join(HARNESS_DIR, 'package.json'),
    path.join(root, 'packages', 'dsh-harness', 'package.json'),
  )
  for (const name of fs.readdirSync(distDir)) {
    if (!name.endsWith('.js')) continue
    fs.copyFileSync(path.join(distDir, name), path.join(root, 'packages', 'dsh-harness', 'dist', name))
  }
  return path.join(root, 'tools', 'harness-manifest', 'test', 'bundle.test.mjs')
}

function runBundleTest(testFile) {
  const result = spawnSync(process.execPath, ['--test', testFile], { cwd: path.dirname(testFile), encoding: 'utf8' })
  return { status: result.status ?? -1, output: `${result.stdout ?? ''}\n${result.stderr ?? ''}` }
}

// ── 1. 写「同步 import」副本配置并构建 ────────────────────────────────────────
const workDist = path.join(WORK, 'dist-sync')
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(workDist, { recursive: true })

let config = fs.readFileSync(path.join(HARNESS_DIR, 'tsdown.client.config.mjs'), 'utf8')
const outDirLine = "  outDir: path.join(pkgDir, 'dist'),"
if (!config.includes(outDirLine)) throw new Error('没找到 outDir 行，配置模板变了')
config = config.replace(outDirLine, `  outDir: ${JSON.stringify(workDist)},`)

const dynamicLine = `          lines.push(\`  \${JSON.stringify(\`\${manifest.id}:\${page.key}\`)}: () => import(\${JSON.stringify(abs)}),\`)`
if (!config.includes(dynamicLine)) throw new Error('没找到 virtualPages 的动态 import 行，配置模板变了')
// 静态 import：页面代码打进入口（= 同步 import），没有 require.async、也没有页面块。
const staticBlock = `          lines.push(\`  \${JSON.stringify(\`\${manifest.id}:\${page.key}\`)}: () => Promise.resolve(pageLoader\${staticCount}),\`)
          staticImports.push(\`import * as pageLoader\${staticCount} from \${JSON.stringify(abs)}\`)
          staticCount += 1`
config = config.replace(
  "      const lines = ['export const pageLoaders = {']",
  "      const lines = ['export const pageLoaders = {']\n      const staticImports = []\n      let staticCount = 0",
)
config = config.replace(dynamicLine, staticBlock)
config = config.replace(
  "      lines.push('}', '')\n      return lines.join('\\n')",
  "      lines.push('}', '')\n      return [...staticImports, ...lines].join('\\n')",
)
fs.writeFileSync(TEMP_CONFIG, config)
console.log('== 1. 用「同步 import」副本配置构建（产物进临时目录）')
const build = spawnSync(TSDOWN_BIN, ['-c', path.basename(TEMP_CONFIG)], {
  cwd: HARNESS_DIR,
  encoding: 'utf8',
  env: { ...process.env },
})
fs.rmSync(TEMP_CONFIG, { force: true })
console.log(`${build.stdout ?? ''}${build.stderr ?? ''}`.slice(-1200))
check('同步 import 副本构建成功（副本产物在临时目录）', build.status === 0, `exit=${String(build.status)}`)
const syncFiles = fs.readdirSync(workDist).filter((name) => name.endsWith('.js'))
console.log(`    .. 副本产物：${JSON.stringify(syncFiles)}`)
const syncEntry = fs.readFileSync(path.join(workDist, 'client.js'), 'utf8')
check(
  '副本产物确实是同步 import：入口没有 require.async 调用，也没有页面块',
  !syncEntry.includes('require.async("./') && syncFiles.length === 1,
  `files=${JSON.stringify(syncFiles)}`,
)

// ── 2. 红：同步 import 副本 → bundle.test 必须红 ──────────────────────────────
console.log('\n== 2. 红：把副本产物交给 bundle.test')
const redSkeleton = makeSkeleton(path.join(WORK, 'repo-red'), workDist)
const red = runBundleTest(redSkeleton)
console.log(red.output.split('\n').filter((line) => /^(✔|✖|ℹ (tests|pass|fail))/.test(line)).join('\n'))
check('同步 import 副本 → bundle.test 红（退出码非 0）', red.status !== 0, `exit=${String(red.status)}`)
check(
  '红的理由指向「缺少页面块 / 没有 require.async」（不是别的原因）',
  /缺少页面块|入口没有 require\.async|入口仍有同步 require/.test(red.output),
)
fs.writeFileSync(path.join(WORK, 'red-bundle-test.out'), red.output)

// ── 3. 绿：真实产物（动态 import → require.async）→ bundle.test 必须绿 ───────
console.log('\n== 3. 绿：把工作树真实产物交给同一个 bundle.test')
const greenSkeleton = makeSkeleton(path.join(WORK, 'repo-green'), path.join(HARNESS_DIR, 'dist'))
const green = runBundleTest(greenSkeleton)
console.log(green.output.split('\n').filter((line) => /^(✔|✖|ℹ (tests|pass|fail))/.test(line)).join('\n'))
check('真实产物 → bundle.test 绿（退出码 0）', green.status === 0, `exit=${String(green.status)}`)
fs.writeFileSync(path.join(WORK, 'green-bundle-test.out'), green.output)

console.log(`\nSH4 reverse-sync-import: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.log(`FAILURES: ${JSON.stringify(failures)}`)
  process.exit(1)
}
