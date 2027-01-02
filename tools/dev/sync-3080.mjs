#!/usr/bin/env node
// 把主检出（main）构建并同步到 3080 开发容器（dsh-dev），完成健康与页面冒烟（`pnpm dev:3080`）。
//
// 约定（2027-01-01 确认）：3080 容器只跟主检出（compose 把主检出挂载到 /workspace/dsh-plugins，
// profile 里 `link:/workspace/dsh-plugins/packages/dsh-harness`），worktree 改动请先合 main 再跑本命令。
//
// 用法：
//   pnpm dev:3080                     # 构建主检出 + 重启容器 + 健康/前端冒烟（改了 host 代码必跑）
//   pnpm dev:3080 -- --no-restart     # 只构建不重启容器（纯 client 改动，跑完刷新浏览器即可）
//   pnpm dev:3080 -- --build-only     # 只构建，不重启也不探测
//   pnpm dev:3080 -- --container dsh-dev --timeout 120
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 从 `docker inspect` 结果校验主检出挂载与 profile link；返回容器宿主机工作目录与端口。 */
export function inspectDevContainer(inspectData, expectedHostRepoRoot) {
  const data = Array.isArray(inspectData) ? inspectData[0] : inspectData
  if (!data) throw new Error('docker inspect 返回为空（容器不存在？先启动 dsh-dev）')
  if (data.State?.Running !== true) {
    throw new Error(`容器 ${String(data.Name)} 没在运行（先 docker compose up -d 启动开发容器）`)
  }
  const mount = (data.Mounts ?? []).find((m) => m.Destination === '/workspace/dsh-plugins')
  if (!mount) {
    throw new Error('容器没有挂载 /workspace/dsh-plugins（检查 compose.yaml 的 volumes）')
  }
  const mountSource = fs.realpathSync(mount.Source)
  const repoReal = fs.realpathSync(expectedHostRepoRoot)
  if (mountSource !== repoReal) {
    throw new Error(
      `3080 链接的主检出是 ${mountSource}，而当前命令在 ${repoReal} 下执行。` +
        '按约定 3080 只跟 main 主检出：请先把改动合并到 main，再到主检出目录跑 pnpm dev:3080。',
    )
  }
  const labels = data.Config?.Labels ?? {}
  const composeDir = labels['com.docker.compose.project.working_dir'] || null
  const ports = data.NetworkSettings?.Ports?.['3080/tcp'] ?? []
  const hostPort = Number(ports[0]?.HostPort ?? 3080)
  const envList = data.Config?.Env ?? []
  const dshHomeEnv = envList.find((e) => e.startsWith('DSH_HOME='))
  const dshHome = dshHomeEnv ? dshHomeEnv.slice('DSH_HOME='.length) : '/data/dsh'
  return { mountSource, composeDir, hostPort, dshHome }
}

/** 检查容器 profile 里 dsh-harness 是否为指向挂载目录的 link。 */
export function assertProfileLink(containerPkgText, dshHome) {
  const pkg = JSON.parse(containerPkgText)
  const spec = String(pkg.dependencies?.['dsh-harness'] ?? '')
  if (!spec.startsWith('link:') || !spec.endsWith('packages/dsh-harness')) {
    throw new Error(
      `容器 profile 的 dsh-harness 依赖不是挂载源码 link（当前是 ${spec || '未安装'}）。` +
        `在容器里执行：dsh plugin --profile web add link:/workspace/dsh-plugins/packages/dsh-harness`,
    )
  }
  return { spec, profileDir: `${dshHome}/profiles/web` }
}

/** 从页面 HTML 里找出 dsh-harness 的 client.js 路径（优先 __DSH_BOOT__ 的 url 字段或 script src，不解跨字段拼接串）。 */
export function extractClientScriptPath(html) {
  const patterns = [
    /"url"\s*:\s*"([^"]*dsh-harness\/client\.js[^"]*)"/,
    /<script[^>]*\bsrc=["']([^"']*dsh-harness\/client\.js[^"']*)["']/,
  ]
  for (const re of patterns) {
    const match = re.exec(html)
    if (match) return match[1].replaceAll('&amp;', '&')
  }
  return null
}

function cleanEnv() {
  // 自动同步不连接可能由另一份 Node / pnpm 环境启动的 Nx daemon，保留磁盘缓存。
  const env = { ...process.env, NX_DAEMON: 'false' }
  for (const key of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'NODE_USE_ENV_PROXY']) {
    delete env[key]
  }
  env.PATH = `${path.dirname(process.execPath)}:${env.PATH ?? ''}`
  return env
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', env: cleanEnv(), timeout: 60_000, ...options })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法：pnpm dev:3080 [-- --no-restart] [-- --build-only] [--container <名>] [--timeout <秒>]')
    return
  }
  let container = 'dsh-dev'
  let timeoutSec = 120
  const noRestart = argv.includes('--no-restart')
  const buildOnly = argv.includes('--build-only')
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--container') container = argv[++i]
    else if (argv[i] === '--timeout') timeoutSec = Number(argv[++i])
  }

  const started = Date.now()
  process.stdout.write(`[dev:3080] 构建主检出 dsh-harness（${ROOT}）…\n`)
  const build = run('pnpm', ['-s', 'nx', 'run', 'dsh-harness:build'], { cwd: ROOT, timeout: 600_000, stdio: 'inherit' })
  if (build.status !== 0) throw new Error(`dsh-harness:build 失败（exit=${String(build.status)}）`)

  const inspectResult = run('docker', ['inspect', container], { timeout: 30_000 })
  if (inspectResult.status !== 0) throw new Error(`docker inspect ${container} 失败：${inspectResult.stderr.trim()}`)
  const info = inspectDevContainer(JSON.parse(inspectResult.stdout), ROOT)
  const profileCat = run('docker', ['exec', container, 'cat', `${info.dshHome}/profiles/web/package.json`], { timeout: 15_000 })
  if (profileCat.status !== 0) throw new Error(`读取容器 profile package.json 失败：${profileCat.stderr.trim()}`)
  assertProfileLink(profileCat.stdout, info.dshHome)

  if (buildOnly) {
    process.stdout.write(`[dev:3080] --build-only：构建完成（${((Date.now() - started) / 1000).toFixed(1)}s），未重启、未探测。\n`)
    return
  }

  if (!noRestart) {
    process.stdout.write(`[dev:3080] 重启容器 ${container}…\n`)
    const restart = run('docker', ['restart', container], { timeout: 120_000 })
    if (restart.status !== 0) throw new Error(`docker restart 失败：${restart.stderr.trim()}`)
  }

  const base = `http://127.0.0.1:${String(info.hostPort)}`
  const jar = path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state'), 'dsh-dev/cookies.txt')
  const devUrlScript = info.composeDir ? path.join(info.composeDir, 'dev-url.sh') : null

  const refreshCookie = () => {
    if (!devUrlScript || !fs.existsSync(devUrlScript)) return
    run('bash', [devUrlScript], {
      timeout: 30_000,
      env: { ...cleanEnv(), DSH_DEV_BASE: base },
    })
  }

  const deadline = Date.now() + timeoutSec * 1000
  let lastStatus = '还没探测'
  while (Date.now() < deadline) {
    await sleep(noRestart ? 500 : 2000)
    let res = run('curl', ['-s', '-m', '8', '-b', jar, '-w', '\n%{http_code}', `${base}/dsh-archify-projects/health`], { timeout: 15_000 })
    let code = Number(res.stdout.trim().split('\n').pop() || 0)
    if (code === 401 || code === 403 || code === 0) {
      refreshCookie()
      res = run('curl', ['-s', '-m', '8', '-b', jar, '-w', '\n%{http_code}', `${base}/dsh-archify-projects/health`], { timeout: 15_000 })
      code = Number(res.stdout.trim().split('\n').pop() || 0)
    }
    if (code !== 200) {
      lastStatus = `/dsh-archify-projects/health HTTP ${String(code)}`
      continue
    }
    const bodyText = res.stdout.split('\n').slice(0, -1).join('\n')
    let body = null
    try { body = JSON.parse(bodyText) } catch { /* 非 JSON */ }
    if (!body?.ok || body?.value?.presetId !== 'archify-projects') {
      lastStatus = `health 响应异常：${bodyText.slice(0, 160)}`
      continue
    }

    // 检查首页与 dsh-harness client bundle 可访问
    const page = run('curl', ['-s', '-m', '8', '-b', jar, '-w', '\n%{http_code}', `${base}/`], { timeout: 15_000 })
    const pageCode = Number(page.stdout.trim().split('\n').pop() || 0)
    if (pageCode !== 200) {
      lastStatus = `首页 HTTP ${String(pageCode)}`
      continue
    }
    const html = page.stdout.split('\n').slice(0, -1).join('\n')
    const scriptPath = extractClientScriptPath(html)
    if (scriptPath !== null) {
      const url = new URL(scriptPath, `${base}/`).toString()
      const js = run('curl', ['-s', '-o', '/dev/null', '-m', '8', '-b', jar, '-w', '%{http_code}', url], { timeout: 15_000 })
      if (Number(js.stdout.trim()) !== 200) {
        lastStatus = `client.js HTTP ${js.stdout.trim()}`
        continue
      }
    }

    const elapsed = ((Date.now() - started) / 1000).toFixed(1)
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8')).version
    process.stdout.write(
      [
        `[dev:3080] 通过（${elapsed}s，${noRestart ? '未重启容器' : '已重启容器'}）`,
        `  archify /health : 200（presetId=${body.value.presetId}）`,
        `  首页 /          : 200`,
        `  client.js       : ${scriptPath ? '200' : 'HTML 未内联 script 路径（已跳过）'}`,
        `  访问地址        : ${base}/`,
        `  harness 包版本  : ${version}`,
      ].join('\n') + '\n',
    )
    return
  }

  throw new Error(`3080 在 ${String(timeoutSec)}s 内未通过冒烟（最后状态：${lastStatus}）。可用 docker logs ${container} --tail 80 排查。`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`dev:3080 failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
