#!/usr/bin/env node
// 检查子代理：验证迁移文档「回退办法」真的能回去。
// 在迁移演练保留的隔离目录副本（iso/rollback）上：
//   remove dsh-harness → 装回旧八包（旧源码来自同一副本的 old-src）→ 用户层补丁改回旧行 →
//   起旧 DSH，断言旧服务/10 页/旧数据仍能读（数据同路径不丢）。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

import {
  COCKPIT_ENTRY,
  DEFAULT_DSH_BIN,
  childEnv,
  httpJson,
  openBrowser,
  openCockpit,
  portInUse,
  readTabs,
  run,
  startDsh,
  stopGroup,
  tail,
  tokenCookie,
} from '/home/xirizhi/work/worktrees/dsh-plugins/r2/tools/release/lib/drill.mjs'

const ROOT = '/home/xirizhi/work/worktrees/dsh-plugins/r2'
const ISO = process.argv[2] ?? '/home/xirizhi/work/tmp/2026-12-23/chk-r2/iso/rollback'
const PORT = 13250
const DSH_HOME = path.join(ISO, 'home')
const USER_HOME = path.join(ISO, 'home-user')
const OLD_SRC = path.join(ISO, 'old-src')
const CERTS = path.join(ISO, 'certs')

if (!DSH_HOME.startsWith('/home/xirizhi/work/tmp/')) throw new Error('拒绝运行：非隔离 DSH_HOME')
if (!USER_HOME.startsWith('/home/xirizhi/work/tmp/')) throw new Error('拒绝运行：非隔离 HOME')
if (process.env.DSH_HOME !== DSH_HOME || process.env.HOME !== USER_HOME) {
  throw new Error(`拒绝运行：调用方必须 export DSH_HOME/HOME 到隔离目录（实际 ${process.env.DSH_HOME} / ${process.env.HOME}）`)
}

const OLD = [
  { dir: 'dsh-cockpit', name: 'dsh-cockpit' },
  { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel' },
  { dir: 'dsh-design-system', name: 'dsh-design-system' },
  { dir: 'dsh-context-domains', name: 'dsh-context-domains' },
  { dir: 'dsh-archify-projects', name: 'dsh-archify-projects' },
  { dir: 'dsh-plugin-updater', name: '@xirizhi/dsh-plugin-updater' },
  { dir: 'dsh-horon', name: 'dsh-horon' },
  { dir: 'dsh-credentials-vaultwarden', name: '@xirizhi/dsh-credentials-vaultwarden' },
]

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

async function startMockVault() {
  const env = childEnv({ dshHome: DSH_HOME, userHome: USER_HOME })
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, 'packages/dsh-harness/tests/pages/mock-vaultwarden.mjs'),
      '--mock-module', path.join(ROOT, 'modules/credentials/test/mock-vault.mjs'),
      '--cert-dir', CERTS,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => { out += chunk })
  child.stderr.on('data', (chunk) => { err += chunk })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`假 Vaultwarden 60 秒内没有就绪\n${tail(err)}`)), 60_000)
    child.stdout.on('data', () => {
      const line = out.split('\n').find((entry) => entry.startsWith('MOCK_READY '))
      if (line !== undefined) { clearTimeout(timer); resolve(JSON.parse(line.slice('MOCK_READY '.length))) }
    })
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`假 Vaultwarden 提前退出（${code}）\n${tail(err)}`)) })
  })
  return {
    ...ready,
    child,
    async stop() { return stopGroup(child, '假 Vaultwarden') },
  }
}

if (await portInUse(PORT)) throw new Error(`端口 ${PORT} 被占用`)
const env = childEnv({ dshHome: DSH_HOME, userHome: USER_HOME })
const profileDir = path.join(DSH_HOME, 'profiles', 'web')

// 1) 卸掉装配包
const removed = await run(process.execPath, [DEFAULT_DSH_BIN, 'plugin', '--profile', 'web', 'remove', 'dsh-harness'], {
  env, cwd: ISO, timeout: 240_000, label: 'remove dsh-harness',
})
check('回退 1：remove dsh-harness 退出码 0', removed.code === 0, tail(`${removed.stdout}\n${removed.stderr}`, 3))
const afterRemove = JSON.parse(await fsp.readFile(path.join(profileDir, 'package.json'), 'utf8'))
check('回退 2：profile dependencies 为空、bundles 只剩 base+web-app',
  Object.keys(afterRemove.dependencies ?? {}).length === 0 && (afterRemove.dsh?.profile?.bundles ?? []).length === 2,
  `deps=${Object.keys(afterRemove.dependencies ?? {}).length} bundles=${(afterRemove.dsh?.profile?.bundles ?? []).length}`)

// 2) 装回旧八包（来自 old-src）
const mock = await startMockVault()
let oldDsh = null
try {
  let allAdded = true
  for (const pkg of OLD) {
    const add = await run(process.execPath, [DEFAULT_DSH_BIN, 'plugin', '--profile', 'web', 'add', path.join(OLD_SRC, pkg.dir)], {
      env, cwd: ISO, timeout: 240_000, label: `装回 ${pkg.dir}`,
    })
    if (add.code !== 0) { allAdded = false; console.error(tail(`${add.stdout}\n${add.stderr}`, 15)) }
  }
  check('回退 3：旧八包全部装回（退出码 0）', allAdded)
  const profile = JSON.parse(await fsp.readFile(path.join(profileDir, 'package.json'), 'utf8'))
  const bundles = profile.dsh?.profile?.bundles ?? []
  check('回退 4：profile bundles 启用旧八包',
    OLD.every((p) => bundles.includes(p.name)) && Object.keys(profile.dependencies ?? {}).length === 8,
    `bundles=${bundles.length} deps=${Object.keys(profile.dependencies ?? {}).length}`)

  // 3) 用户层补丁改回旧行（文档步骤 3）
  const patch = [
    '# 回退：旧行 credentials-vaultwarden + dsh-plugin-updater（apiBase 钉本地关闭端口，测试装配）。',
    '- id: credentials-vaultwarden',
    "  name: '@xirizhi/dsh-credentials-vaultwarden'",
    '  config:',
    `    serverUrl: ${mock.url}`,
    `    account: ${mock.account}`,
    `    password: ${mock.password}`,
    '- id: dsh-plugin-updater',
    "  name: '@xirizhi/dsh-plugin-updater'",
    '  config:',
    '    apiBase: http://127.0.0.1:9',
    '',
  ].join('\n')
  await fsp.writeFile(path.join(profileDir, 'cordis.patch.yml'), patch, 'utf8')

  // 4) 起旧 DSH
  oldDsh = await startDsh({
    dshBin: DEFAULT_DSH_BIN,
    port: PORT,
    env,
    extraEnv: { NODE_EXTRA_CA_CERTS: mock.certPath },
    logPath: path.join(ISO, 'artifacts', 'rollback-old-web.log'),
    label: '回退后的旧 DSH',
  })
  const cookie = await tokenCookie(oldDsh.tokenUrl)
  const left = await httpJson(PORT, cookie, '/api/left-panel/state')
  const leftValue = left.json?.value ?? left.json
  check('回退 5：旧 /api/left-panel/state 读到迁移前的种子值',
    left.status === 200 && Array.isArray(leftValue?.hidden) && leftValue.hidden.includes('migration-demo-panel') && leftValue?.collection?.selectedId === 'cockpit',
    JSON.stringify(leftValue))
  const presets = await httpJson(PORT, cookie, '/context-domains/api/presets')
  check('回退 6：旧 /context-domains/api/presets 读到预设 preset-migration',
    presets.status === 200 && (presets.json?.value?.presets ?? []).some((x) => x.id === 'preset-migration'),
    `presets=${(presets.json?.value?.presets ?? []).length}`)
  const arch = await httpJson(PORT, cookie, '/dsh-archify-projects/projects')
  check('回退 7：旧 /dsh-archify-projects/projects 读到项目 proj-migration-1',
    arch.status === 200 && (arch.json?.value?.projects ?? []).some((x) => x.id === 'proj-migration-1'),
    `projects=${(arch.json?.value?.projects ?? []).length}`)
  const horon = await httpJson(PORT, cookie, '/dsh-horon/_dsh/status')
  check('回退 8：旧 /dsh-horon/_dsh/status 仍指向隔离 ~/.horon 且 horon.db 在',
    horon.status === 200 && horon.text.includes(path.join(USER_HOME, '.horon')) && fs.existsSync(path.join(USER_HOME, '.horon', 'horon.db')),
    `status=${horon.status}`)
  check('回退 9：旧文件都还在原路径（left-panel.json / state.json / projects.json / state dir / legacy yaml）',
    ['left-panel.json', 'context-domains/state.json', 'dsh-archify-projects/projects.json', 'state/credentials-vaultwarden/state.json', '.credentials.yaml']
      .every((rel) => fs.existsSync(path.join(DSH_HOME, rel))))
  const cred = await httpJson(PORT, cookie, '/api/credentials-vaultwarden/state')
  const credValue = cred.json?.value ?? {}
  check('回退 10：旧凭证服务 200（state 可读；新 mock 为空，计数可能 0）',
    cred.status === 200, `state=${String(credValue.state)} counts=${JSON.stringify(credValue.counts)}`)

  const browser = await openBrowser()
  try {
    await openCockpit(browser.page, oldDsh.tokenUrl)
    const tabs = await readTabs(browser.page)
    check('回退 11：旧驾驶舱 10 页回来了', tabs.length === 10, JSON.stringify(tabs))
  } finally {
    await browser.close()
  }
} finally {
  if (oldDsh !== null) await oldDsh.stop()
  await mock.stop()
}
const busy = await portInUse(PORT)
check('回退 12：旧 DSH 已停、端口释放', !busy, `port ${PORT}`)

const failed = results.filter((r) => !r.ok)
console.log(`\n回退探测：${results.length - failed.length} PASS / ${failed.length} FAIL`)
process.exit(failed.length === 0 ? 0 : 1)
