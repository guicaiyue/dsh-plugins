#!/usr/bin/env node
// 发版快速预检（`pnpm release:preflight`）：把 CI 发布前会在本地秒级/分钟级确认的事项一次做完，
// 避免推到 GitHub 后才发现 tag、打包或 Horon 资产检查不过而连废几个版本号。
//
// 默认步骤（含只读生成物检查）：
//   1. check-tag：标签形式与 packages/dsh-harness/package.json version 一致；
//   2. Git 守卫：被跟踪文件必须干净、同名本地标签不能指向其它提交（发坏 bump 新版，不复用 tag）；
//   3. release:pack：构建 harness + 资产断言 + npm pack + tarball 文件清单核对 + Horon 资产核对；
//   4. release:probe：npm 安装布局探针（解到临时 node_modules 校验入口/资产/skill）；
//   5. check-horon-assets：与 CI「Verify Horon assets are packed」完全同一个脚本。
//
// 可选开关：
//   --tag <name>     指定标签名（默认 dsh-harness-v<version>）
//   --verify         与 CI 同范围跑 agent:verify --all-projects，浏览器冒烟仍由 CI 负责
//   --allow-dirty    允许工作区有未提交修改（仅本地试包，不建议用于正式发版）
//   --check-remote   额外用 git ls-remote 确认远端还没有这个标签（默认不连外网）
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fileHashes } from './lib/tarball.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function argValue(args, flag, fallback) {
  const index = args.indexOf(flag)
  return index === -1 ? fallback : args[index + 1]
}

function run(label, command, args, options = {}) {
  const started = Date.now()
  process.stdout.write(`\n[preflight] ${label} …\n`)
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ''}` },
    ...options,
  })
  const sec = ((Date.now() - started) / 1000).toFixed(1)
  if (result.status !== 0) {
    console.error(`[preflight] ${label} 失败（exit=${String(result.status)}，${sec}s）`)
    process.exit(result.status ?? 1)
  }
  process.stdout.write(`[preflight] ${label} OK（${sec}s）\n`)
}

export function checkGitState({ tag, allowDirty = false } = {}) {
  const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  const head = git(['rev-parse', 'HEAD']).stdout.trim()
  const status = git(['status', '--porcelain', '--untracked-files=no']).stdout.trim()
  if (!allowDirty && status !== '') {
    return { ok: false, head, error: `工作区有未提交的跟踪文件修改（先提交或加 --allow-dirty）：\n${status}` }
  }
  const exists = git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).status === 0
  if (exists) {
    const tagCommit = git(['rev-parse', `${tag}^{commit}`]).stdout.trim()
    if (tagCommit !== head) {
      return {
        ok: false,
        head,
        error: `本地标签 ${tag} 已指向 ${tagCommit.slice(0, 8)}（当前 HEAD 是 ${head.slice(0, 8)}）。按规则不要复用旧标签，请 bump 下一个版本。`,
      }
    }
    return { ok: true, head, tagExistsLocally: true, dirty: status !== '' }
  }
  return { ok: true, head, tagExistsLocally: false, dirty: status !== '' }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：pnpm release:preflight [--tag dsh-harness-v<version>] [--verify] [--allow-dirty] [--check-remote]')
    process.exit(0)
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8'))
  const version = pkg.version
  const tag = argValue(args, '--tag', `dsh-harness-v${version}`)

  const startedAll = Date.now()
  run('check-tag', process.execPath, [path.join(ROOT, 'tools/release/check-tag.mjs'), tag])

  const gitState = checkGitState({ tag, allowDirty: args.includes('--allow-dirty') })
  if (!gitState.ok) {
    console.error(`[preflight] Git 检查失败：${gitState.error}`)
    process.exit(1)
  }
  if (gitState.dirty) process.stdout.write('[preflight] 警告：带未提交修改打包（--allow-dirty），不要把这包当正式 Release 产物\n')

  if (args.includes('--check-remote')) {
    const remote = spawnSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000,
    })
    if (remote.status !== 0) {
      console.error(`[preflight] 查询远端标签失败（git ls-remote 超时/网络不通）`)
      process.exit(1)
    }
    if (remote.stdout.trim() !== '') {
      console.error(`[preflight] 远端已存在标签 ${tag}，不要重发同名 tag（重发不会触发 Release 或产生重复 Release）`)
      process.exit(1)
    }
    process.stdout.write(`[preflight] 远端无同名标签 ${tag}\n`)
  }

  run('check:generated', process.execPath, [path.join(ROOT, 'tools/verification/generated.mjs')])
  if (args.includes('--verify')) {
    run('agent:verify（全部项目）', 'pnpm', ['agent:verify', '--all-projects', `--head=${gitState.head}`], {
      env: { ...process.env, NODE_ENV: 'test', NX_DAEMON: 'false', PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ''}` },
    })
  }
  const tgz = path.join(ROOT, 'build', 'release', `${pkg.name}-${version}.tgz`)
  run('release:pack', process.execPath, [path.join(ROOT, 'tools/release/pack.mjs')])
  run('release:probe', process.execPath, [path.join(ROOT, 'tools/release/npm-layout-probe.mjs'), '--tgz', tgz])
  run('check-horon-assets（与 CI 同脚本）', process.execPath, [
    path.join(ROOT, 'tools/release/check-horon-assets.mjs'),
    tgz,
  ])

  const { sha256 } = fileHashes(tgz)
  const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1)
  process.stdout.write(
    [
      '',
      `preflight ok（${totalSec}s）`,
      `  version : ${version}`,
      `  tag     : ${tag}${gitState.tagExistsLocally ? '（本地已存在，指向 HEAD）' : '（待创建）'}`,
      `  tarball : ${path.relative(ROOT, tgz)}`,
      `  sha256  : ${sha256}`,
      '',
      gitState.dirty ? '试包不可发布' : `仅检查宿主重启需求：pnpm ship:host --dry-run --version ${version}`,
      '',
    ].join('\n'),
  )
}
