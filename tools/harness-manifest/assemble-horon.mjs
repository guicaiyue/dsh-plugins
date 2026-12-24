#!/usr/bin/env node
// 组装 Horon 运行时源码与手册（发布生成物，不入库）：
//
//   node tools/harness-manifest/assemble-horon.mjs [--repo <本地 Horon clone>]
//
// 读 `modules/memory/horon.lock.json`（上游 Dataojitori/horon 的锁定 commit），把那一份源码里
// 本地运行时需要的部分拷进 `modules/memory/horon-src/`，把三份手册另拷一份到
// `modules/memory/skills/`（`skills.ts` 的模块内兜底路径）。两处都是 `.gitignore` 的生成物：
//   - 发布流水线（.github/workflows/release.yml）在 pack 前 checkout 锁定 commit 到 `.horon-src`
//     再跑本脚本；
//   - 本机默认从 `~/work/upstream/horon` 取（或用 `--repo` 指到任意 checkout）。
//
// 拷什么（与旧 `packages/dsh-horon/scripts/assemble.mjs --source --skills` 同口径）：
//   - `frontend/`（`cli.py` 等入口）；
//   - `backend/`，但排除 `backend/harness/dsh-plugin/`（旧 DSH 插件，不属于本地运行时）与
//     `backend/tag_plugins/`（用户自带的 tag 插件不进包；只带系统插件 state/action/result/exit）；
//   - `run_gateway.py`、`requirements.lock.txt`、`LICENSE`、`NOTICE`（存在才拷）；
//   - `.agents/skills/{horon-cli,horon-circuit,horon-plugin}/SKILL.md`。
//
// 校验：仓库 HEAD 必须等于锁定 commit，且没有改过的跟踪文件；否则直接失败（不静默用错版本）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MODULE_DIR = path.join(ROOT, 'modules', 'memory')
const LOCK_FILE = path.join(MODULE_DIR, 'horon.lock.json')
const SOURCE_OUT = path.join(MODULE_DIR, 'horon-src')
const SKILLS_OUT = path.join(MODULE_DIR, 'skills')

const SKILLS = ['horon-cli', 'horon-circuit', 'horon-plugin']
const SYSTEM_TAG_PLUGINS = ['state.py', 'action.py', 'result.py', 'exit.py']
const TOP_FILES = ['run_gateway.py', 'requirements.lock.txt', 'LICENSE', 'NOTICE']
const SKIP_NAMES = new Set(['__pycache__', 'node_modules', '.env', '.horon-local', 'dist', '.venv', 'vendor'])
const SKIP_SUFFIXES = ['.pyc', '.pyo', '.db', '.db-wal', '.db-shm', '.db-journal']
const ENV_JUNK = /^\.env\.(?:bak|tmp|migrating)(?:\.|$)/

function fail(message) {
  console.error(`assemble-horon: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const args = { repo: path.join(os.homedir(), 'work', 'upstream', 'horon') }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--repo') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) fail('--repo 需要一个目录参数')
      args.repo = path.resolve(value)
      i += 1
    } else if (argv[i].startsWith('--repo=')) {
      args.repo = path.resolve(argv[i].slice('--repo='.length))
    } else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('用法：node tools/harness-manifest/assemble-horon.mjs [--repo <Horon clone>]')
      process.exit(0)
    } else {
      fail(`unknown argument ${argv[i]}`)
    }
  }
  return args
}

function git(repo, args) {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
  if (result.error) fail(`git 启动失败：${result.error.message}`)
  if (result.status !== 0) fail(`git ${args.join(' ')} 退出码 ${String(result.status)}：${(result.stderr ?? '').trim()}`)
  return (result.stdout ?? '').trim()
}

function keep(source) {
  const base = path.basename(source)
  return (
    !SKIP_NAMES.has(base) && !ENV_JUNK.test(base) && !SKIP_SUFFIXES.some((suffix) => base.endsWith(suffix))
  )
}

function copyDir(from, to, filter) {
  if (!fs.existsSync(from)) fail(`missing ${from}`)
  fs.cpSync(from, to, { recursive: true, filter: (source) => filter(source) })
}

function reset(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

function requireFile(rel, label) {
  const abs = path.join(SOURCE_OUT, ...rel.split('/'))
  if (!fs.existsSync(abs)) fail(`${label} 不存在：${path.relative(ROOT, abs)}`)
  return abs
}

const args = parseArgs(process.argv.slice(2))
const REPO = args.repo
const lock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'))
const pinned = lock?.horon?.commit
if (typeof pinned !== 'string' || !/^[0-9a-f]{40}$/.test(pinned)) {
  fail(`horon.lock.json 的 horon.commit 不是 40 位 commit：${String(pinned)}`)
}
if (!fs.existsSync(path.join(REPO, '.git')) && !fs.existsSync(path.join(REPO, 'HEAD'))) {
  fail(`${REPO} 不是 git 仓库（找不到 .git）；用 --repo 指到 Horon 的 clone`)
}

const head = git(REPO, ['rev-parse', 'HEAD'])
if (head !== pinned) {
  fail(
    `${REPO} 的 HEAD 是 ${head}，不是 horon.lock.json 锁定的 ${pinned}；` +
      `先 git -C ${REPO} checkout ${pinned}（或 --repo 指到该 commit 的干净 checkout）`,
  )
}
const dirty = git(REPO, ['status', '--porcelain', '--untracked-files=no'])
if (dirty !== '') {
  fail(`${REPO} 有改过的跟踪文件，拒绝把脏工作区打进包：\n${dirty}`)
}
if (!fs.existsSync(path.join(REPO, 'frontend', 'cli.py'))) {
  fail(`${REPO} 看起来不是 Horon 仓库（没有 frontend/cli.py）`)
}

// 1) horon-src/：运行时源码
reset(SOURCE_OUT)
const backendSrc = path.join(REPO, 'backend')
const legacyPlugin = path.join(backendSrc, 'harness', 'dsh-plugin')
const tagPluginsSrc = path.join(backendSrc, 'tag_plugins')
// `backend/` 是 Python 运行时；`backend/harness/` 里给别的 harness 用的 JS/TS 入口（opencode-plugin.js、
// pi-extension.ts）不是本地运行时的输入，而且会被仓库的 eslint / 类型检查扫到（`modules/**` 是扫描范围），
// 所以按扩展名剔掉，只带 Python 与数据文件。
const NON_RUNTIME_EXT = /\.(?:js|mjs|cjs|jsx|ts|tsx)$/
const backendFilter = (source) =>
  keep(source) &&
  !NON_RUNTIME_EXT.test(source) &&
  ![legacyPlugin, tagPluginsSrc].some((dir) => source === dir || source.startsWith(dir + path.sep))
copyDir(backendSrc, path.join(SOURCE_OUT, 'backend'), backendFilter)
// 系统 tag 插件（tag_sandbox 从 backend/tag_plugins/<tag>.py 加载）；用户自带的那些不进包。
fs.mkdirSync(path.join(SOURCE_OUT, 'backend', 'tag_plugins'), { recursive: true })
for (const file of SYSTEM_TAG_PLUGINS) {
  const source = path.join(tagPluginsSrc, file)
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(SOURCE_OUT, 'backend', 'tag_plugins', file))
  }
}
copyDir(path.join(REPO, 'frontend'), path.join(SOURCE_OUT, 'frontend'), keep)
for (const file of TOP_FILES) {
  const source = path.join(REPO, file)
  if (fs.existsSync(source)) fs.copyFileSync(source, path.join(SOURCE_OUT, file))
}
for (const skill of SKILLS) {
  const source = path.join(REPO, '.agents', 'skills', skill, 'SKILL.md')
  if (!fs.existsSync(source)) fail(`missing ${source}`)
  const target = path.join(SOURCE_OUT, '.agents', 'skills', skill, 'SKILL.md')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(source, target)
}

// 2) skills/：模块内兜底手册（skills.ts 的 moduleFile('skills/horon-cli/SKILL.md')）
reset(SKILLS_OUT)
for (const skill of SKILLS) {
  const target = path.join(SKILLS_OUT, skill, 'SKILL.md')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(path.join(REPO, '.agents', 'skills', skill, 'SKILL.md'), target)
}

// 3) 断言关键文件都在（缺一个就不算组装成功）
for (const rel of [
  'frontend/cli.py',
  'backend/llm.py',
  'backend/web_api.py',
  'run_gateway.py',
  'requirements.lock.txt',
  'LICENSE',
  ...SKILLS.map((skill) => `.agents/skills/${skill}/SKILL.md`),
]) {
  requireFile(rel, 'horon-src 关键文件')
}
for (const skill of SKILLS) {
  const abs = path.join(SKILLS_OUT, skill, 'SKILL.md')
  if (!fs.existsSync(abs)) fail(`skills 关键文件不存在：${path.relative(ROOT, abs)}`)
}
if (fs.existsSync(path.join(SOURCE_OUT, 'backend', 'harness', 'dsh-plugin'))) {
  fail('horon-src 不该带 backend/harness/dsh-plugin（旧 DSH 插件）')
}

console.log(`assemble-horon ok: ${pinned.slice(0, 12)}`)
console.log(`  horon-src: ${path.relative(ROOT, SOURCE_OUT)}`)
console.log(`  skills   : ${path.relative(ROOT, SKILLS_OUT)}（${SKILLS.join(', ')}）`)
