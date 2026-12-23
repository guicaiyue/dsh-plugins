#!/usr/bin/env node
// tarball 真实装进全新隔离 DSH（R1 验收 3 / G2 的一半）。
//
// 流程：`release:pack`（或 --tgz 指定已有 tarball）→ 用 `tools/harness-manifest/check-isolated.mjs`
// 的 tarball 模式把 `dsh-harness-<version>.tgz` 用真实 `dsh plugin --profile web add <tgz>`
// 装进全新隔离 profile，起隔离 DSH 核验：8 行 ACTIVE、activeModules 6 个模块、驾驶舱 12 页、
// 六页 Horon（含审核/解剖）降级态、`/health.version` = 版本、`/api/plugin-updater/state` 报
// installedVersion = 版本、控制台 0 error；跑完收端口/进程/隔离目录。
//
// 坐标（可用环境变量覆盖，默认值固定）：
//   HARNESS_CHECK_PORT=13233
//   HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r1
// 隔离：环境 DSH_HOME 与 HOME 由 check-isolated 无条件钉到隔离目录；本脚本只传路径。
//
// 用法：node tools/release/check-tarball-install.mjs [--tgz <tarball>] [--keep-iso] [--skip-pack]
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = process.env.HARNESS_CHECK_PORT ?? '13233'
const ISO_ROOT = process.env.HARNESS_CHECK_ISO_ROOT ?? '/home/xirizhi/work/tmp/2026-12-23/iso-r1'
const args = process.argv.slice(2)
const keepIso = args.includes('--keep-iso')
const skipPack = args.includes('--skip-pack')
let tgzArg = null
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--tgz') {
    tgzArg = args[i + 1] ?? null
    i += 1
  } else if (args[i].startsWith('--tgz=')) tgzArg = args[i].slice('--tgz='.length)
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/release/check-tarball-install.mjs [--tgz <tarball>] [--keep-iso] [--skip-pack]')
  process.exit(0)
}

function fail(message) {
  console.error(`check-tarball-install failed: ${message}`)
  process.exit(1)
}

if (!/^\/home\/xirizhi\/work\/tmp\//.test(ISO_ROOT)) {
  fail(`隔离根必须在 /home/xirizhi/work/tmp/ 下（实际 ${ISO_ROOT}）`)
}
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'dsh-harness', 'package.json'), 'utf8'))
const version = pkg.version
let tgz = tgzArg === null ? path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`) : path.resolve(tgzArg)

if (tgzArg === null && !skipPack) {
  console.log('== 打包（tools/release/pack.mjs）')
  const pack = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'release', 'pack.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 64 * 1024 * 1024,
  })
  process.stdout.write(pack.stdout ?? '')
  process.stderr.write(pack.stderr ?? '')
  if (pack.status !== 0) fail(`release:pack 退出码 ${String(pack.status)}`)
}
if (!fs.existsSync(tgz)) fail(`找不到 tarball ${tgz}（先跑 pnpm -s release:pack）`)
console.log(`== 安装源 tarball：${tgz}`)

const check = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'harness-manifest', 'check-isolated.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    HARNESS_CHECK_TARBALL: tgz,
    HARNESS_CHECK_PORT: PORT,
    HARNESS_CHECK_ISO_ROOT: ISO_ROOT,
  },
  encoding: 'utf8',
  timeout: 1_800_000,
  maxBuffer: 128 * 1024 * 1024,
})
process.stdout.write(check.stdout ?? '')
process.stderr.write(check.stderr ?? '')

// 收尾核对：端口空、进程无（check-isolated 已杀自己的进程组）
const portFree = spawnSync('ss', ['-ltn'], { encoding: 'utf8' }).stdout ?? ''
const listening = portFree.split('\n').some((line) => line.includes(`:${PORT} `))
const leftover = spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], {
  encoding: 'utf8',
}).stdout.trim()
console.log(`\n== tarball 安装验收收尾`)
console.log(`   端口 ${PORT} 已释放：${!listening}`)
console.log(`   残留进程（${PORT}）：${leftover || '无'}`)

// 证据留档到 build/release/tarball-evidence/（build/ 与 *.tgz 都 gitignore），再清隔离目录
const evidenceDir = path.join(ISO_ROOT, 'evidence')
const keepDir = path.join(ROOT, 'build', 'release', 'tarball-evidence')
if (fs.existsSync(evidenceDir)) {
  fs.rmSync(keepDir, { recursive: true, force: true })
  fs.mkdirSync(keepDir, { recursive: true })
  fs.cpSync(evidenceDir, keepDir, { recursive: true })
  console.log(`   证据留档：${keepDir}`)
}
if (!keepIso) {
  fs.rmSync(ISO_ROOT, { recursive: true, force: true })
  console.log(`   隔离目录已清理：${ISO_ROOT}（${fs.existsSync(ISO_ROOT) ? '仍存在！' : '已删除'}）`)
} else {
  console.log(`   保留隔离目录：${ISO_ROOT}`)
}

const summary = /结果：(\d+) PASS \/ (\d+) FAIL/.exec(check.stdout ?? '')
if (summary !== null) console.log(`   汇总：${summary[1]} PASS / ${summary[2]} FAIL`)
if (check.status !== 0) fail(`check-isolated（tarball 模式）退出码 ${String(check.status)}`)
if (listening) fail(`端口 ${PORT} 仍被占用`)
if (leftover !== '') fail(`仍有残留 DSH 进程：${leftover}`)
console.log('tarball 隔离安装验收通过')
