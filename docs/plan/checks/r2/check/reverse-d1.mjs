#!/usr/bin/env node
// 检查子代理的独立反向验证：不复用开发的 --reverse <key>。
// 用迁移演练保留下来的隔离 profile（new DSH，tarball 0.1.0），自己把 left-panel.json 挪走 →
// 新模块的 D1 读数必须变（相应断言会红）；还原 → 必须回到种子值（绿）。
import fs from 'node:fs'
import path from 'node:path'

import { spawn } from 'node:child_process'
import {
  DEFAULT_DSH_BIN,
  childEnv,
  httpJson,
  portInUse,
  startDsh,
  stopGroup,
  tail,
  tokenCookie,
  waitPortFree,
} from '/home/xirizhi/work/worktrees/dsh-plugins/r2/tools/release/lib/drill.mjs'

const WORKTREE = '/home/xirizhi/work/worktrees/dsh-plugins/r2'
const ISO = process.argv[2] ?? '/home/xirizhi/work/tmp/2026-12-23/chk-r2/iso/migration'
const PORT = 13250
const DSH_HOME = path.join(ISO, 'home')
const USER_HOME = path.join(ISO, 'home-user')

if (!DSH_HOME.startsWith('/home/xirizhi/work/tmp/')) throw new Error('拒绝运行：DSH_HOME 非隔离目录')
if (!USER_HOME.startsWith('/home/xirizhi/work/tmp/')) throw new Error('拒绝运行：HOME 非隔离目录')
if (process.env.DSH_HOME !== DSH_HOME || process.env.HOME !== USER_HOME) {
  throw new Error(`拒绝运行：调用方必须 export DSH_HOME/HOME 到隔离目录（实际 ${process.env.DSH_HOME} / ${process.env.HOME}）`)
}

const ROOT = '/home/xirizhi/work/worktrees/dsh-plugins/r2'
const env = childEnv({ dshHome: DSH_HOME, userHome: USER_HOME })
const leftFile = path.join(DSH_HOME, 'left-panel.json')
const backup = `${leftFile}.chk-bak`

// 起一个假 Vaultwarden（新 mock 里没有旧凭证，但 DSH 至少能起来）；把隔离 profile 的
// harness-credentials 行指向这个 mock（与迁移演练同一套测试装配）。
async function startMockVault() {
  const child = spawn(process.execPath, [
    path.join(ROOT, 'packages/dsh-harness/tests/pages/mock-vaultwarden.mjs'),
    '--mock-module', path.join(ROOT, 'modules/credentials/test/mock-vault.mjs'),
    '--cert-dir', path.join(ISO, 'certs'),
  ], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (c) => { out += c })
  child.stderr.on('data', (c) => { err += c })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`假 Vaultwarden 60 秒内没有就绪\n${tail(err)}`)), 60_000)
    child.stdout.on('data', () => {
      const line = out.split('\n').find((entry) => entry.startsWith('MOCK_READY '))
      if (line !== undefined) { clearTimeout(timer); resolve(JSON.parse(line.slice('MOCK_READY '.length))) }
    })
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`假 Vaultwarden 提前退出（${code}）`)) })
  })
  return { ...ready, async stop() { return stopGroup(child, '假 Vaultwarden') } }
}

let mock = null
try {
mock = await startMockVault()
const patchFile = path.join(DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
const patchText = fs.readFileSync(patchFile, 'utf8')
fs.writeFileSync(patchFile, patchText
  .replace(/^    serverUrl: .*$/m, `    serverUrl: ${mock.url}`)
  .replace(/^    account: .*$/m, `    account: ${mock.account}`)
  .replace(/^    password: .*$/m, `    password: ${mock.password}`), 'utf8')
process.env.NODE_EXTRA_CA_CERTS = mock.certPath

async function cycle(label) {
  if (await portInUse(PORT)) throw new Error(`端口 ${PORT} 被占用`)
  const dsh = await startDsh({
    dshBin: DEFAULT_DSH_BIN,
    port: PORT,
    env,
    label,
    extraEnv: { NODE_EXTRA_CA_CERTS: mock.certPath },
    logPath: path.join('/home/xirizhi/work/tmp/2026-12-23/chk-r2/out/check/evidence', `${label}.log`),
  })
  try {
    const cookie = await tokenCookie(dsh.tokenUrl)
    const read = async (p) => httpJson(PORT, cookie, p)
    const left = await read('/api/left-panel/state')
    const presets = await read('/context-domains/api/presets')
    const projects = await read('/dsh-archify-projects/projects')
    const cred = await read('/api/credentials-vaultwarden/state')
    return {
      leftStatus: left.status,
      leftValue: left.json?.value ?? left.json,
      presetCount: presets.json?.value?.presets?.length ?? null,
      presetIds: (presets.json?.value?.presets ?? []).map((x) => x.id),
      projectIds: (projects.json?.value?.projects ?? []).map((x) => x.id),
      credBackend: (cred.json?.value ?? {}).backend ?? null,
      credState: (cred.json?.value ?? {}).state ?? null,
    }
  } finally {
    await dsh.stop()
    await waitPortFree(PORT)
  }
}

const results = {}
results.before = await cycle('chk-reverse-before')
if (!fs.existsSync(leftFile)) throw new Error('left-panel.json 不存在，无法做反向')
if (fs.existsSync(backup)) throw new Error(`备份文件已存在：${backup}`)
try {
  fs.renameSync(leftFile, backup)
  results.removed = await cycle('chk-reverse-removed')
} finally {
  if (fs.existsSync(backup)) fs.renameSync(backup, leftFile)
}
results.restored = await cycle('chk-reverse-restored')

console.log(JSON.stringify(results, null, 2))
const seed = (r) => Array.isArray(r.leftValue?.hidden) && r.leftValue.hidden.includes('migration-demo-panel') && r.leftValue?.collection?.selectedId === 'cockpit'
const d1RedWhenRemoved = !seed(results.removed)
const d1GreenWhenRestored = seed(results.restored) && seed(results.before)
console.log(`反向（自己挪走 left-panel.json）：删除后 D1 口径 ${d1RedWhenRemoved ? '红（预期）' : '仍绿（反向失败）'}`)
console.log(`还原后 D1 口径：${d1GreenWhenRestored ? '绿（预期）' : '不绿（还原失败）'}`)
const sample = {
  D2: results.restored.presetIds.includes('preset-migration'),
  D3: results.restored.projectIds.includes('proj-migration-1'),
  D5: results.restored.credBackend === 'vaultwarden' && results.restored.credState === 'ready',
}
console.log(`抽样（HTTP）：${JSON.stringify(sample)}`)
await mock.stop()
mock = null
process.exit(d1RedWhenRemoved && d1GreenWhenRestored && sample.D2 && sample.D3 ? 0 : 1)
} finally {
  if (mock !== null) await mock.stop().catch(() => {})
}
