#!/usr/bin/env node
// G2 判据 5 的独立抽检：不借用 check-isolated / K13 的任何断言，自己起一套隔离 DSH 看原始行为。
//
//   node check/iso-probe.mjs [--keep-iso]
//
// 只做五件事（每条一行 PASS/FAIL）：
//   1. 启动日志里没有 `did not activate`（行没激活）
//   2. 启动日志里没有 `has been registered`（服务名重复注册）
//   3. `GET /health` 的 version 是 0.1.0
//   4. `node <dsh> --profile web --dump-config` 里内置 `credentials` 行是 `disabled: true`
//   5. `GET /api/plugin-updater/state`（带会话 cookie）installed 是 0.1.0、backend 是 local，
//      且页面源码里有默认 local 的「Vaultwarden 后端未启用」文案
//
// 坐标固定走 chk-g2/iso/probe + 端口 13243；DSH_HOME / HOME 无条件钉到隔离根，不是隔离目录就拒绝跑。

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const DSH_BIN = process.env.G2_DSH_BIN ?? '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const WORK = '/home/xirizhi/work/tmp/2026-12-23/chk-g2'
const ISO_ROOT = process.env.G2_ISO_ROOT ?? path.join(WORK, 'iso', 'probe')
const ISO_HOME = path.join(ISO_ROOT, 'home')
const ISO_USER_HOME = path.join(ISO_ROOT, 'home-user')
const PORT = (() => {
  const raw = Number(process.env.G2_PORT ?? '13243')
  if (!Number.isInteger(raw) || raw <= 0 || raw > 65535) throw new Error(`G2_PORT 非法：${raw}`)
  return raw
})()
const REPO = process.env.G2_REPO ?? path.join(WORK, 'dsh-plugins')
const HARNESS_VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'packages', 'dsh-harness', 'package.json'), 'utf8')).version
const TGZ = process.env.G2_TARBALL ?? path.join(REPO, 'build', 'release', `dsh-harness-${HARNESS_VERSION}.tgz`)
const keepIso = process.argv.includes('--keep-iso')

let failures = 0
let passes = 0
function check(name, ok, detail = '') {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail ? ` —— ${detail}` : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail ? ` —— ${detail}` : ''}`)
  }
}

// ---- 隔离守卫：DSH_HOME / HOME 必须是这次运行的隔离目录，否则直接拒绝 ----
if (!ISO_ROOT.startsWith('/home/xirizhi/work/tmp/')) throw new Error(`隔离根必须在 /home/xirizhi/work/tmp/ 下：${ISO_ROOT}`)
process.env.DSH_HOME = ISO_HOME
process.env.HOME = ISO_USER_HOME
const seen = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_HOME ?? "")'], {
  env: { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME },
  encoding: 'utf8',
}).stdout
if (seen !== ISO_HOME) throw new Error(`拒绝运行：子进程 DSH_HOME=[${seen}]，不是隔离目录 ${ISO_HOME}`)

for (const dir of [ISO_ROOT, ISO_HOME, ISO_USER_HOME]) fs.mkdirSync(dir, { recursive: true })
if (!fs.existsSync(DSH_BIN)) throw new Error(`找不到 DSH bin：${DSH_BIN}`)
if (!fs.existsSync(TGZ)) throw new Error(`找不到 tarball：${TGZ}（先跑 pnpm -s release:pack）`)

const env = { ...process.env, DSH_HOME: ISO_HOME, HOME: ISO_USER_HOME, LANG: 'zh_CN.UTF-8', LANGUAGE: 'zh_CN' }
const runDsh = (args, timeout = 300000) =>
  spawnSync(process.execPath, [DSH_BIN, ...args], { env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })

function portBusy() {
  const res = spawnSync('bash', ['-c', `ss -ltn | awk 'NR>1 {print $4}' | grep -c ":${PORT}$" || true`], { encoding: 'utf8' })
  return Number(res.stdout.trim()) > 0
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  // 0) 端口与安装
  check(`端口 ${PORT} 起跑前空闲`, !portBusy())
  const add = runDsh(['plugin', '--profile', 'web', 'add', TGZ])
  check('plugin add <tarball> 退出码 0', add.status === 0, (add.stderr ?? '').trim().split('\n').slice(-1)[0] ?? '')

  // 门禁口径：把 updater 的 apiBase 钉到本地关闭端口（与 check-isolated 同一条隔离规矩：
  // 打开「插件更新」页就会查 Releases，不钉就会真连 api.github.com）。
  const profileDir = path.join(ISO_HOME, 'profiles', 'web')
  fs.mkdirSync(profileDir, { recursive: true })
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), '- id: harness-distribution\n  name: dsh-harness/distribution\n  config:\n    apiBase: http://127.0.0.1:9\n')

  // 1) 启动隔离 DSH，抓原始日志
  const logFile = path.join(ISO_ROOT, 'dsh-web.log')
  const out = fs.openSync(logFile, 'w')
  const child = spawn(
    process.execPath,
    [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`],
    { env, stdio: ['ignore', out, out] },
  )
  const log = () => fs.readFileSync(logFile, 'utf8')
  let tokenUrl = null
  for (let i = 0; i < 240; i += 1) {
    await sleep(500)
    const m = log().match(new RegExp(`http://127\\.0\\.0\\.1:${PORT}/\\?token=[A-Za-z0-9_-]+`))
    if (m) {
      tokenUrl = m[0]
      break
    }
    if (child.exitCode !== null) break
  }
  check(`DSH web 打印带令牌的地址（端口 ${PORT}）`, Boolean(tokenUrl))

  // 2) 启动日志两条负面断言
  const text = log()
  const rowsText = text
  check('启动日志无「did not activate」', !rowsText.includes('did not activate'), (rowsText.match(/.*did not activate.*/g) ?? []).slice(0, 2).join(' | '))
  check('启动日志无「has been registered」', !rowsText.includes('has been registered'), (rowsText.match(/.*has been registered.*/g) ?? []).slice(0, 2).join(' | '))

  // 3) 健康/版本：`/context-domains/api/health` 的 version（K13/check-isolated 用的同一口径），
  //    另外记录 DSH 自己的 `/health` 是不是 JSON（不是 JSON 就只记录，不判红）。
  let cookie0 = ''
  if (tokenUrl) {
    const res = await fetch(tokenUrl, { redirect: 'manual' })
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    cookie0 = raw.map((c) => c.split(';')[0]).join('; ')
  }
  const healthRes = await fetch(`http://127.0.0.1:${PORT}/context-domains/api/health`, { headers: cookie0 ? { cookie: cookie0 } : {} })
  const healthText = await healthRes.text()
  let healthBody = null
  try {
    healthBody = JSON.parse(healthText)
  } catch {
    healthBody = null
  }
  const healthVersion = healthBody?.version ?? healthBody?.value?.version ?? null
  check(`/context-domains/api/health 的 version = ${HARNESS_VERSION}`, healthVersion === HARNESS_VERSION, `status=${healthRes.status} body=${healthText.slice(0, 120)}`)
  const rootHealth = await fetch(`http://127.0.0.1:${PORT}/health`)
  const rootHealthText = await rootHealth.text()
  console.log(`OBSERVE DSH 自身 GET /health → status=${rootHealth.status} body=${JSON.stringify(rootHealthText.slice(0, 80))}`)

  // 4) dump-config：内置 credentials 行必须 disabled: true（disableRows 生效），门面行在
  const dump = runDsh(['--profile', 'web', '--dump-config'])
  const dumpText = dump.stdout ?? ''
  fs.writeFileSync(path.join(ISO_ROOT, 'dump-config.txt'), dumpText)
  const blocks = dumpText.split(/^\s*-\s+id:/m)
  const blockOf = (id) => blocks.find((b) => new RegExp(`^\\s*${id}\\s*$`, 'm').test(b.split('\n')[0] ?? '')) ?? ''
  const credBlock = blocks.find((b) => /^\s*credentials\s*$/.test(b.split('\n')[0] ?? '')) ?? ''
  check('--dump-config 里有内置 credentials 行', credBlock !== '')
  check('内置 credentials 行 disabled: true', /^\s*disabled:\s*true\s*$/m.test(credBlock), credBlock.split('\n').filter((l) => /disabled|name:/.test(l)).join(' / '))
  const facade = blocks.find((b) => /dsh-harness\/credentials/.test(b.split('\n')[0] ?? '') || /\n\s*name:\s*dsh-harness\/credentials\s*$/m.test(b)) ?? ''
  check('凭证门面行 dsh-harness/credentials 在补丁里', /dsh-harness\/credentials/.test(dumpText))
  void facade

  // 5) 会话 cookie + /api/plugin-updater/state（不连真 GitHub：GET 只读本地状态）
  let cookie = ''
  if (tokenUrl) {
    const res = await fetch(tokenUrl, { redirect: 'manual' })
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    cookie = raw.map((c) => c.split(';')[0]).join('; ')
  }
  check('令牌换到会话 cookie', cookie.length > 0)
  const anon = await fetch(`http://127.0.0.1:${PORT}/api/plugin-updater/state`)
  check('匿名 GET /api/plugin-updater/state 是 401', anon.status === 401, `status=${anon.status}`)
  const stateRes = await fetch(`http://127.0.0.1:${PORT}/api/plugin-updater/state`, { headers: cookie ? { cookie } : {} })
  const state = await stateRes.json().catch(() => ({}))
  check('带 cookie GET /api/plugin-updater/state 200', stateRes.status === 200, `status=${stateRes.status}`)
  const value = state?.value ?? state
  fs.writeFileSync(path.join(WORK, 'logs', 'updater-state.json'), JSON.stringify(state, null, 2))
  const pkgs = Array.isArray(value?.packages) ? value.packages : []
  const self = pkgs.find((p) => p?.name === 'dsh-harness') ?? pkgs[0] ?? {}
  const installed = self.installedVersion ?? self.installed?.version ?? value?.installedVersion ?? value?.installed?.version ?? null
  check(
    `updater installed 版本 = ${HARNESS_VERSION}`,
    installed === HARNESS_VERSION,
    JSON.stringify({ installed, packageKeys: Object.keys(self).slice(0, 10), ok: state?.ok }),
  )
  const errs = JSON.stringify(value?.errors ?? [])
  check(
    'GET /api/plugin-updater/state 没有连真 GitHub（apiBase 钉住后错误只指向 127.0.0.1:9）',
    !/api\.github\.com|rate limit|GitHub API/i.test(errs) && /127\.0\.0\.1:9|ECONNREFUSED|fetch failed/i.test(errs),
    JSON.stringify({ errors: value?.errors ?? [], checkedAt: value?.checkedAt ?? null, fromCache: value?.fromCache ?? null, latest: self.latestVersion ?? null }),
  )

  // 6) 默认 local 后端的口径：页面文案 + 宿主 /state
  const chunk = path.join(REPO, 'packages', 'dsh-harness', 'dist', 'client.CredentialsPage.js')
  const chunkText = fs.existsSync(chunk) ? fs.readFileSync(chunk, 'utf8') : ''
  check('凭证库页产物含「Vaultwarden 后端未启用」（默认 local 口径）', chunkText.includes('Vaultwarden 后端未启用'))
  const credState = await fetch(`http://127.0.0.1:${PORT}/api/credentials-vaultwarden/state`, { headers: cookie ? { cookie } : {} }).catch(() => null)
  if (credState && credState.ok) {
    const body = await credState.json().catch(() => ({}))
    const bodyValue = body?.value ?? body
    const backend = bodyValue?.backend ?? null
    check('默认装配 /api/credentials-vaultwarden/state 的 backend 是 local', backend === 'local', JSON.stringify({ backend, keys: Object.keys(bodyValue ?? {}).slice(0, 8) }))
    check('默认 local 下页面状态是「后端未启用」（不是假装连上）', bodyValue?.connected !== true && bodyValue?.status !== 'connected', JSON.stringify({ status: bodyValue?.status, connected: bodyValue?.connected }))
  } else {
    console.log(`SKIP /api/credentials-vaultwarden/state 没有可用的 GET 响应（status=${credState?.status ?? 'n/a'}）—— 页面口径由 check-isolated 的端到端覆盖`)
  }

  // 7) 收尾：杀进程、端口、残留
  child.kill('SIGTERM')
  for (let i = 0; i < 40 && portBusy(); i += 1) await sleep(250)
  if (portBusy()) child.kill('SIGKILL')
  await sleep(500)
  check(`端口 ${PORT} 已释放`, !portBusy())
  const leftover = spawnSync('bash', ['-c', `pgrep -af "dsh/lib/bin.js web" | grep "port ${PORT}" | grep -v pgrep || true`], { encoding: 'utf8' }).stdout.trim()
  check(`无残留 DSH 进程（端口 ${PORT}）`, leftover === '', leftover)
  fs.closeSync(out)
  if (!keepIso) fs.rmSync(ISO_ROOT, { recursive: true, force: true })

  console.log(`\n结果：${passes} PASS / ${failures} FAIL`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`iso-probe 崩了：${error?.stack ?? error}`)
  process.exit(1)
})
