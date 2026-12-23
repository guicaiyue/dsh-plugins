#!/usr/bin/env node
/**
 * ME1 检查轮 · 反向验证（检查方自写，不复用开发的两段）。
 *
 * 4 处模块级变异 + 1 处路由前缀变异（全部与开发的两段不同）：
 *   M1 tool.ts          NORMAL_SET_PROPS 去掉 when_to_read      → tool.test.mjs 红
 *   M2 local-files.ts   horon.lock.json 解析置空                → runtime.test.mjs / routes-status-config.test.mjs 红
 *   M3 local-uv.ts      去掉 syncTagPlugins（本地运行时装配）    → runtime.test.mjs 红
 *   M4 paths.ts         默认数据目录 .horon → .horonx            → isolation.test.mjs 红
 *   M5 console.ts       ROUTE /dsh-horon → /dsh-horon-chk        → routes-auth.test.mjs 红
 * 每处变异后都在干净副本上重跑同一文件，必须绿。
 *
 * K6 分流必要性双向反证：
 *   A. 删掉 `typeof ctx.inject !== 'function'` 的最小夹具分支（永远走真实分支）→ kernel.test.mjs 红；
 *   B. 真实分支里只注册 K6 匿名 info 路由（不注册 /dsh-horon prefix）→ routes-auth.test.mjs 红；
 *   干净 stage 上 kernel.test.mjs 与 360 条都是绿。
 *
 * 依赖：$CHK/src/modules/memory（干净副本）、$CHK/iso/stage/harness-root（iso-check 构建好）。
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const CHK = '/home/xirizhi/work/tmp/2026-12-23/chk-me1'
const CLEAN = path.join(CHK, 'src/modules/memory')
const STAGE = path.join(CHK, 'iso/stage/harness-root')
const REV = path.join(CHK, 'rev')

const results = []
function record(label, ok, detail = '') {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`[reverse] ${ok ? 'PASS' : 'FAIL'} ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function note(label, detail = '') {
  console.log(`[reverse] .. ${label}${detail === '' ? '' : ` —— ${detail}`}`)
}
function section(title) {
  console.log(`\n[reverse] == ${title}`)
}

const runNode = (args, cwd = CHK) => spawnSync(process.execPath, args, { cwd, env: process.env, encoding: 'utf8', timeout: 180_000 })
function summarize(out) {
  const text = String(out ?? '')
  const tests = /ℹ tests (\d+)/.exec(text)
  const pass = /ℹ pass (\d+)/.exec(text)
  const fail = /ℹ fail (\d+)/.exec(text)
  const firstFail = text.split('\n').find((line) => /^\s*✖/.test(line)) ?? ''
  return { tests: tests?.[1] ?? '?', pass: pass?.[1] ?? '?', fail: fail?.[1] ?? '?', firstFail: firstFail.trim().slice(0, 110) }
}

function freshCopy(name) {
  const dest = path.join(REV, name)
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(path.dirname(dest), { recursive: true })
  cpSync(CLEAN, path.join(dest, 'memory'), { recursive: true })
  return dest
}

function mutate(dir, file, from, to) {
  const target = path.join(dir, 'memory', file)
  const source = readFileSync(target, 'utf8')
  if (!source.includes(from)) throw new Error(`变异锚点不存在：${file} :: ${from.slice(0, 80)}`)
  writeFileSync(target, source.replace(from, to), 'utf8')
}

function runTests(dir, files) {
  return runNode(['--test', ...files.map((f) => `memory/test/${f}`)], dir)
}
// 干净副本在 $CHK/src/modules/memory，测试路径相对 $CHK/src。
function runCleanTests(files) {
  return runNode(['--test', ...files.map((f) => `modules/memory/test/${f}`)], path.join(CHK, 'src'))
}

section('模块级反向验证（红 → 绿）')
const mutations = [
  {
    name: 'M1-tool-whitelist',
    file: 'src/host/tool.ts',
    from: "const NORMAL_SET_PROPS = new Set(['name', 'when_to_read'])",
    to: "const NORMAL_SET_PROPS = new Set(['name'])",
    tests: ['tool.test.mjs'],
    what: '工具参数白名单去掉 when_to_read',
  },
  {
    name: 'M2-lock-parse',
    file: 'src/host/local-files.ts',
    from: "const lock = readJson(moduleFile('horon.lock.json')) ?? {}",
    to: 'const lock = {}',
    tests: ['runtime.test.mjs', 'routes-status-config.test.mjs'],
    what: 'horon.lock.json 解析置空（commit 变空）',
  },
  {
    name: 'M3-local-assembly',
    file: 'src/host/local-uv.ts',
    from: '  await syncTagPlugins(s, log)\n',
    to: '  // removed for check\n',
    tests: ['runtime.test.mjs'],
    what: '本地运行时装配去掉 tag 插件镜像',
  },
  {
    name: 'M4-default-datadir',
    file: 'src/host/paths.ts',
    from: "path.join(os.homedir(), '.horon')",
    to: "path.join(os.homedir(), '.horonx')",
    tests: ['isolation.test.mjs'],
    what: '默认数据目录 .horon 改名',
  },
  {
    name: 'M5-route-prefix',
    file: 'src/host/console.ts',
    from: "const ROUTE = '/dsh-horon'",
    to: "const ROUTE = '/dsh-horon-chk'",
    tests: ['routes-auth.test.mjs'],
    what: '路由前缀 /dsh-horon 改名',
  },
]
for (const mutation of mutations) {
  const dir = freshCopy(mutation.name)
  mutate(dir, mutation.file, mutation.from, mutation.to)
  const red = runTests(dir, mutation.tests)
  const redSummary = summarize(red.stdout + red.stderr)
  record(`${mutation.name} ${mutation.what} → 测试红`, red.status !== 0,
    `exit=${red.status} tests=${redSummary.tests} pass=${redSummary.pass} fail=${redSummary.fail} ${redSummary.firstFail}`)

  const green = runCleanTests(mutation.tests)
  const greenSummary = summarize(green.stdout + green.stderr)
  record(`${mutation.name} 还原干净副本 → 同一文件绿`, green.status === 0,
    `exit=${green.status} tests=${greenSummary.tests} pass=${greenSummary.pass} fail=${greenSummary.fail}`)
}

section('K6 分流必要性：两个只能靠 ctx 形状区分的冻结测试')
if (!existsSync(path.join(STAGE, 'packages/dsh-harness/test/kernel.test.mjs'))) {
  record('存在 iso-check 构建的 stage（K6 变体 A 需要）', false, STAGE)
} else {
  const cleanKernel = runNode(['--test', 'packages/dsh-harness/test/kernel.test.mjs'], STAGE)
  const cleanSummary = summarize(cleanKernel.stdout + cleanKernel.stderr)
  record('干净 stage 上 kernel.test.mjs 绿', cleanKernel.status === 0,
    `exit=${cleanKernel.status} tests=${cleanSummary.tests} pass=${cleanSummary.pass} fail=${cleanSummary.fail}`)

  const mutA = path.join(REV, 'K6-A')
  rmSync(mutA, { recursive: true, force: true })
  cpSync(STAGE, mutA, { recursive: true })
  const indexA = path.join(mutA, 'modules/memory/src/host/index.ts')
  const sourceA = readFileSync(indexA, 'utf8')
  const branch = `  if (typeof ctx.inject !== 'function') {\n    registerInfoRoute(ctx)\n    return\n  }\n`
  if (!sourceA.includes(branch)) throw new Error('K6-A 锚点不存在')
  writeFileSync(indexA, sourceA.replace(branch, '  // K6-A MUTATION: always take the real-host branch\n'), 'utf8')
  const buildA = runNode([path.join(mutA, 'tools/harness-manifest/build.mjs')], mutA)
  if (buildA.status !== 0) throw new Error(`K6-A 构建失败：${buildA.stderr.slice(-500)}`)
  const kernelA = runNode(['--test', 'packages/dsh-harness/test/kernel.test.mjs'], mutA)
  const kernelASummary = summarize(kernelA.stdout + kernelA.stderr)
  record('K6-A 去掉最小夹具分支（永远走真实分支）→ kernel.test.mjs 红', kernelA.status !== 0,
    `exit=${kernelA.status} tests=${kernelASummary.tests} pass=${kernelASummary.pass} fail=${kernelASummary.fail} ${kernelASummary.firstFail}`)

  const mutB = freshCopy('K6-B')
  mutate(mutB, 'src/host/index.ts', '  registerApiRoute(ctx, config, s)\n', '  registerInfoRoute(ctx)\n')
  const routesB = runTests(mutB, ['routes-auth.test.mjs'])
  const routesBSummary = summarize(routesB.stdout + routesB.stderr)
  record('K6-B 只注册 K6 匿名 info 路由（不注册 /dsh-horon prefix）→ routes-auth.test.mjs 红', routesB.status !== 0,
    `exit=${routesB.status} tests=${routesBSummary.tests} pass=${routesBSummary.pass} fail=${routesBSummary.fail} ${routesBSummary.firstFail}`)
  const detailB = String(routesB.stdout + routesB.stderr)
    .split('\n')
    .find((line) => line.includes('AssertionError'))
  note('K6-B 具体断言', detailB?.trim().slice(0, 140) ?? '(未捕获到 AssertionError 行)')
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[reverse] ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAIL`}（${results.length - failed.length}/${results.length}）`)
for (const item of failed) console.log(`  FAIL ${item.label} —— ${item.detail}`)
if (failed.length > 0) process.exitCode = 1
