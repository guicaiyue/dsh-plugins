// 入口测试反向验证（镜像里改源码 → 重建 → 跑 entry.test.mjs）：
//  E1 只去掉内层 per-page try/catch（槽回调里的那个）
//  E2 去掉全部 per-page try/catch（内层 + 外层）
//  E3 关行过滤失效（selectPages 忽略 activeModules）
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const HERE = path.join(CHK_TMP, 'reverse', 'entry')
fs.mkdirSync(HERE, { recursive: true })
const REPO = process.env.CHK_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ct1'
const M = path.join(HERE, 'repo')

/** 从零建镜像：只读复制工作树的 tools/modules/packages/dsh-harness，node_modules 与 libs 软链过去。 */
function prepareMirror() {
  fs.rmSync(M, { recursive: true, force: true })
  fs.mkdirSync(path.join(M, 'packages'), { recursive: true })
  const excluded = new Set(['node_modules', 'lib', 'dist', 'coverage', '.nx'])
  const copy = (from, to) => {
    fs.mkdirSync(to, { recursive: true })
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue
      const src = path.join(from, entry.name)
      const dst = path.join(to, entry.name)
      if (entry.isDirectory()) copy(src, dst)
      else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dst)
      else fs.copyFileSync(src, dst)
    }
  }
  copy(path.join(REPO, 'tools'), path.join(M, 'tools'))
  copy(path.join(REPO, 'modules'), path.join(M, 'modules'))
  copy(path.join(REPO, 'packages', 'dsh-harness'), path.join(M, 'packages', 'dsh-harness'))
  for (const file of ['package.json', 'tsconfig.base.json', 'tsconfig.harness.json']) {
    fs.copyFileSync(path.join(REPO, file), path.join(M, file))
  }
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(M, 'node_modules'))
  fs.symlinkSync(path.join(REPO, 'libs'), path.join(M, 'libs'))
  build()
}
prepareMirror()
const applyFile = path.join(M, 'packages/dsh-harness/src/client/entry/apply.ts')
const pagesFile = path.join(M, 'packages/dsh-harness/src/client/entry/pages.ts')

function build() {
  const r = spawnSync(process.execPath, ['tools/harness-manifest/build.mjs'], { cwd: M, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`build failed: ${(r.stdout ?? '') + (r.stderr ?? '')}`)
}
function runEntry() {
  const r = spawnSync(process.execPath, ['--test', 'packages/dsh-harness/test/entry.test.mjs'], { cwd: M, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
  const pick = (re) => { const m = out.match(re); return m ? Number(m[1]) : -1 }
  return {
    exit: r.status ?? -1, tests: pick(/^ℹ tests (\d+)/m), pass: pick(/^ℹ pass (\d+)/m), fail: pick(/^ℹ fail (\d+)/m),
    failed: [...new Set([...out.matchAll(/^✖ (.+?)(?: \(|\n|$)/gm)].map((m) => m[1]))].filter((x) => x !== 'failing tests:'),
    out,
  }
}

const origApply = fs.readFileSync(applyFile, 'utf8')
const origPages = fs.readFileSync(pagesFile, 'utf8')

// E1 锚点：内层 try/catch
const innerBlock = `        try {
          return ctx.slots.register(
            {
              name: page.slot,
              key: page.key,
              order: page.order,
              label: () => labelPage(page),
            },
            function HarnessPage() {
              return createElement(PageHost, { loader, exportName: page.export })
            },
          )
        } catch (error) {
          // 槽的登记（例如并发的同 key 占用）失败只影响这一页，不中断其余页面。
          warn(ctx, \`登记页面 \${name} 失败：\${describe(error)}\`)
          return undefined
        }
`
const innerBare = `        return ctx.slots.register(
          {
            name: page.slot,
            key: page.key,
            order: page.order,
            label: () => labelPage(page),
          },
          function HarnessPage() {
            return createElement(PageHost, { loader, exportName: page.export })
          },
        )
`
// E2 锚点：整个 try { ... } catch 外层块
const outerStart = `    try {
      const dispose = ctx.slots.inject(page.slot, () => {
`
const outerEnd = `      if (typeof dispose === 'function') disposers.push(dispose as () => void)
    } catch (error) {
      warn(ctx, \`登记页面 \${name} 失败：\${describe(error)}\`)
    }
`
if (!origApply.includes(innerBlock)) throw new Error('apply.ts 内层 try/catch 锚点没找到')
if (!origApply.includes(outerStart) || !origApply.includes(outerEnd)) throw new Error('apply.ts 外层 try/catch 锚点没找到')

const mutations = [
  {
    name: 'E1 只去掉内层 per-page try/catch',
    // 预期：仍绿 —— 外层每页 catch 还在循环里，行为未变（这是测试的覆盖限度，不是回归）
    expectRed: false,
    patch() {
      fs.writeFileSync(applyFile, origApply.replace(innerBlock, innerBare))
    },
  },
  {
    name: 'E2 去掉全部 per-page try/catch（内层 + 外层）',
    expectRed: true,
    patch() {
      // 先把外层 try/ catch 去掉，再套 E1 的内层
      let text = origApply.replace(`${outerStart}`, `    {\n      const dispose = ctx.slots.inject(page.slot, () => {\n`)
      text = text.replace(outerEnd, `      if (typeof dispose === 'function') disposers.push(dispose as () => void)\n    }\n`)
      text = text.replace(innerBlock, innerBare)
      fs.writeFileSync(applyFile, text)
    },
  },
  {
    name: 'E3 关行过滤失效（selectPages 忽略 activeModules）',
    expectRed: true,
    patch() {
      const from = `    if (moduleId === '' || !active.has(moduleId)) continue`
      const to = `    if (moduleId === '') continue\n    void active`
      if (!origPages.includes(from)) throw new Error('pages.ts 锚点没找到')
      fs.writeFileSync(pagesFile, origPages.replace(from, to))
    },
  },
]

build()
const baseline = runEntry()
console.log(`baseline: exit=${baseline.exit} tests=${baseline.tests} pass=${baseline.pass} fail=${baseline.fail}`)
let bad = baseline.exit !== 0 || baseline.fail !== 0
const summary = []
for (const m of mutations) {
  fs.writeFileSync(applyFile, origApply)
  fs.writeFileSync(pagesFile, origPages)
  m.patch()
  build()
  const red = runEntry()
  fs.writeFileSync(applyFile, origApply)
  fs.writeFileSync(pagesFile, origPages)
  build()
  const green = runEntry()
  const contained = m.expectRed ? red.exit !== 0 && red.fail > 0 : red.exit === 0 && red.fail === 0
  const restored = green.exit === 0 && green.fail === 0
  const ok = contained && restored
  if (!ok) bad = true
  console.log(`${m.name}: 变异后 exit=${red.exit} pass=${red.pass} fail=${red.fail} | 还原后 exit=${green.exit} pass=${green.pass} fail=${green.fail} -> ${ok ? (m.expectRed ? 'PASS(红)' : 'PASS(按预期仍绿：单层兜底)') : 'FAIL'}`)
  console.log(`    红掉的用例: ${red.failed.join(' / ') || '（无）'}`)
  summary.push({ name: m.name, expectRed: m.expectRed, redFail: red.fail, redExit: red.exit, failed: red.failed, greenFail: green.fail, greenExit: green.exit, ok })
}
fs.writeFileSync(path.join(HERE, 'reverse-entry.json'), JSON.stringify({ baseline: { ...baseline, out: undefined }, summary, bad }, null, 2))
console.log(bad ? '\n入口测试反向验证：有变异没按预期（E2/E3 该红、E1 该仍绿）或还原不绿 → FAIL' : '\n入口测试反向验证：E2/E3 红、E1 按预期仍绿（单层 try/catch 兜底，见 CHECK.md L5）、还原全绿 → PASS')
process.exit(bad ? 1 : 0)
