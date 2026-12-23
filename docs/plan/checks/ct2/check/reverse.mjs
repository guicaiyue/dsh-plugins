#!/usr/bin/env node
// CT2 独立反向验证（不复用开发 reverse-verify.mjs 的三组）：
//   R1 改坏 module.json 的页面 order（35→34，不重生成）→ module.test 与 manifest:check 必须红；
//   R2 改坏阈值单位显示（×10万→×1万）→ pages.test 必须红；
//   R3 改坏套件卸载清理（publishKit(null)→no-op）→ 预期测试红，实际结果若绿则是覆盖缺口（FINDING）。
// 所有改动都在 CHK_TMP 的副本里；每步结束恢复并复核绿。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const repo = path.resolve(process.argv[2] ?? '')
if (!repo.startsWith('/home/xirizhi/work/tmp/2026-12-23/chk-ct2/')) {
  console.error(`REFUSE: 反向验证只许改 chk-ct2 下的副本，收到 ${repo}`)
  process.exit(2)
}
const run = (command, args, opts = {}) => {
  const r = spawnSync(command, args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NX_DAEMON: 'false', NX_SOCKET_DIR: path.join(path.dirname(repo), 'nx-socket') }, ...opts })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  return { code: r.status ?? -1, out }
}
const summary = (out) => out.split('\n').filter((l) => /^ℹ (tests|pass|fail|skipped|todo)/.test(l.trim()) || /^✖ /.test(l.trim()) || /harness-manifest:check failed|不一致/.test(l)).slice(0, 8).join('\n')
const build = () => run('pnpm', ['-s', 'nx', 'run', 'dsh-harness:build', '--skip-nx-cache'])
const moduleTests = (file) => run('node', ['--test', file ?? 'modules/context-domains/test'])
const manifestCheck = () => run('node', ['tools/harness-manifest/generate.mjs', '--check'])
const pass = (label, detail = '') => console.log(`PASS  ${label}${detail ? ` —— ${detail}` : ''}`)
const fail = (label, detail = '') => { console.log(`FAIL  ${label}${detail ? ` —— ${detail}` : ''}`); process.exitCode = 1 }
let failures = 0
const expect = (cond, label, detail = '') => { if (cond) pass(label, detail); else { failures += 1; fail(label, detail) } }

function backup(file) {
  const full = path.join(repo, file)
  fs.copyFileSync(full, `${full}.chk-bak`)
  return () => fs.copyFileSync(`${full}.chk-bak`, full)
}
function mutate(file, from, to) {
  const full = path.join(repo, file)
  const before = fs.readFileSync(full, 'utf8')
  if (!before.includes(from)) throw new Error(`${file} 里找不到片段：${from.slice(0, 50)}`)
  fs.writeFileSync(full, before.replace(from, to))
}

console.log(`CT2 反向验证（副本 ${repo}）`)
const start = moduleTests()
console.log('baseline:', summary(start.out).replace(/\n/g, ' | '))
expect(start.code === 0, '起点 134/0/0')

// ── R1 module.json order 35→34 ───────────────────────────────────────────
{
  const restore = backup('modules/context-domains/module.json')
  try {
    mutate('modules/context-domains/module.json', '"order": 35,', '"order": 34,')
    const mod = moduleTests('modules/context-domains/test/context-domains.module.test.mjs')
    const man = manifestCheck()
    console.log('--- R1 module.test:', summary(mod.out).replace(/\n/g, ' | '))
    console.log('--- R1 manifest:check:', summary(man.out).replace(/\n/g, ' | ') || man.out.trim().split('\n').slice(-3).join(' | '))
    expect(mod.code !== 0, 'R1 改坏页面 order → module.test 红')
    expect(man.code !== 0, 'R1 改坏页面 order（不重生成）→ manifest:check 红')
  } finally { restore() }
  const back = moduleTests('modules/context-domains/test/context-domains.module.test.mjs')
  const manBack = manifestCheck()
  expect(back.code === 0 && manBack.code === 0, 'R1 还原后绿', `module=${back.code} manifest=${manBack.code}`)
}

// ── R2 阈值单位 ×10万→×1万 ──────────────────────────────────────────────
{
  const restore = backup('modules/context-domains/src/client/skills-controls.tsx')
  try {
    mutate('modules/context-domains/src/client/skills-controls.tsx', '×10万', '×1万')
    const b = build()
    expect(b.code === 0, 'R2 改坏后重建成功', `build=${b.code}`)
    const pg = moduleTests('modules/context-domains/test/context-domains.pages.test.mjs')
    console.log('--- R2 pages.test:', summary(pg.out).replace(/\n/g, ' | '))
    expect(pg.code !== 0, 'R2 改坏阈值单位 → pages.test 红')
  } finally { restore() }
  const b2 = build()
  const pg2 = moduleTests('modules/context-domains/test/context-domains.pages.test.mjs')
  expect(b2.code === 0 && pg2.code === 0, 'R2 还原并重建后绿', `build=${b2.code} pages=${pg2.code}`)
}

// ── R3 套件卸载清理 publishKit(null)→no-op ──────────────────────────────
{
  const restore = backup('modules/context-domains/src/client/install.ts')
  try {
    mutate('modules/context-domains/src/client/install.ts', 'return () => publishKit(null)', 'return () => {}')
    const b = build()
    expect(b.code === 0, 'R3 改坏后重建成功', `build=${b.code}`)
    const all = moduleTests()
    console.log('--- R3 改坏卸载清理:', summary(all.out).replace(/\n/g, ' | '))
    if (all.code === 0) {
      console.log('FINDING R3 套件卸载清理改坏后测试仍全绿（134/134）——没有测试断言 globalThis.__dshContextDomainsKit 在 dispose 后被摘掉')
    } else {
      pass('R3 改坏套件卸载清理 → 测试红')
    }
  } finally { restore() }
  const b2 = build()
  const all2 = moduleTests()
  expect(b2.code === 0 && all2.code === 0, 'R3 还原并重建后绿', `build=${b2.code} tests=${all2.code}`)
}

const end = moduleTests()
expect(end.code === 0, '收尾 134/0/0', summary(end.out).replace(/\n/g, ' | '))
console.log(`\nREVERSE: ${failures === 0 ? '所有预期红/绿都成立（另见 R3 FINDING）' : `${failures} 条预期不成立`}`)
process.exit(process.exitCode ?? 0)
