// 独立反向验证：在隔离镜像里复制 modules/context-domains，改坏逻辑 → 跑测试必须红 → 还原必须绿。
// 不复用开发脚本的 3 个变异（存储键 / health plugin 字段 / auth required→anonymous）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const REPO = process.env.CHK_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ct1'
const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const HERE = path.join(CHK_TMP, 'reverse', 'mod')
const MIRROR = path.join(HERE, 'repo')
fs.mkdirSync(HERE, { recursive: true })
const modDir = path.join(MIRROR, 'modules/context-domains')
// 镜像：复制模块 + 软链 packages/node_modules（只读用）
fs.rmSync(MIRROR, { recursive: true, force: true })
fs.mkdirSync(path.join(MIRROR, 'modules'), { recursive: true })
fs.cpSync(path.join(REPO, 'modules/context-domains'), modDir, { recursive: true })
fs.symlinkSync(path.join(REPO, 'packages'), path.join(MIRROR, 'packages'))
fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(MIRROR, 'node_modules'))

function runTests(label) {
  const r = spawnSync(process.execPath, ['--test', 'modules/context-domains/test'], {
    cwd: MIRROR, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
  const pick = (re) => { const m = out.match(re); return m ? Number(m[1]) : -1 }
  return {
    label, exit: r.status ?? -1,
    tests: pick(/^ℹ tests (\d+)/m), pass: pick(/^ℹ pass (\d+)/m), fail: pick(/^ℹ fail (\d+)/m),
    failed: [...out.matchAll(/^✖ (.+?)(?: \(|$)/gm)].map((m) => m[1]),
    out,
  }
}
const mutations = [
  {
    name: 'R1 去掉了 hidden→keep 兼容读',
    file: 'src/host/store.ts',
    from: 'const source = Array.isArray(item.keep) ? item.keep : Array.isArray(item.hidden) ? item.hidden : []',
    to: 'const source = Array.isArray(item.keep) ? item.keep : []',
  },
  {
    name: 'R2 去掉了 >v7 只读标记',
    file: 'src/host/store.ts',
    from: '  if (Number.isFinite(raw.version) && (raw.version as number) > VERSION) doc.readOnly = true\n',
    to: '',
  },
  {
    name: 'R3 断开了 connection.requestRejection（0.2 兼容路径）',
    file: 'src/host/http/router.ts',
    from: '  const { routes } = createGuardedRoutes(\n    [{ kind: \'prefix\', path: PREFIX, auth: \'required\', handler: dispatch }],\n    requestRejection === undefined\n      ? {}\n      : { requestRejection: (request) => requestRejection.call(connection, request) },\n  )',
    to: '  const { routes } = createGuardedRoutes(\n    [{ kind: \'prefix\', path: PREFIX, auth: \'required\', handler: dispatch }],\n    {},\n  )',
  },
  {
    name: 'R4 disabled 目录改成 disabled2（落盘格式冻结面）',
    file: 'src/host/skills.ts',
    from: "return path.join(dataDir(env), 'disabled', rootKey)",
    to: "return path.join(dataDir(env), 'disabled2', rootKey)",
  },
  {
    name: 'R5 路由 auth required→anonymous（自己重做一次鉴权红线）',
    file: 'src/host/http/router.ts',
    from: "auth: 'required', handler: dispatch",
    to: "auth: 'anonymous', handler: dispatch",
  },
]

const baseline = runTests('baseline')
console.log(`baseline: exit=${baseline.exit} tests=${baseline.tests} pass=${baseline.pass} fail=${baseline.fail}`)
let bad = baseline.exit !== 0 || baseline.tests <= 0 || baseline.fail !== 0
const summary = []
for (const m of mutations) {
  const file = path.join(modDir, m.file)
  const original = fs.readFileSync(file, 'utf8')
  if (!original.includes(m.from)) {
    console.log(`${m.name}: !! 变异锚点没找到（${m.file}）`)
    bad = true
    continue
  }
  fs.writeFileSync(file, original.replace(m.from, m.to))
  const red = runTests('red')
  fs.writeFileSync(file, original)
  const green = runTests('green')
  const ok = red.exit !== 0 && red.fail > 0 && green.exit === 0 && green.fail === 0
  if (!ok) bad = true
  console.log(`${m.name}: red exit=${red.exit} pass=${red.pass} fail=${red.fail} | green exit=${green.exit} pass=${green.pass} fail=${green.fail} -> ${ok ? 'PASS' : 'FAIL'}`)
  console.log(`    红掉的用例: ${red.failed.join(' / ')}`)
  if (red.exit === 0) console.log(red.out.split('\n').slice(-30).join('\n'))
  summary.push({ name: m.name, redFail: red.fail, redExit: red.exit, greenFail: green.fail, greenExit: green.exit, ok, failed: red.failed })
}
fs.writeFileSync(path.join(HERE, 'reverse-modules.json'), JSON.stringify({ baseline: { ...baseline, out: undefined }, summary, bad }, null, 2))
console.log(bad ? '\n反向验证：有变异没有变红 → FAIL' : '\n反向验证：全部红→绿 → PASS')
process.exit(bad ? 1 : 0)
