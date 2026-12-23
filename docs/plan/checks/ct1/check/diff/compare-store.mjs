// 落盘格式对拍：旧 lib/store.js 与新 src/host/store.ts 的 normalizeDocument / emptyDocument / load 行为。
import fs from 'node:fs'
import path from 'node:path'

const REPO = process.env.CHK_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ct1'
const CHK_TMP = process.env.CHK_TMP ?? '/home/xirizhi/work/tmp/2026-12-23/chk-ct1'
const oldStore = await import(path.join(REPO, 'packages/dsh-context-domains/lib/store.js'))
const newStore = await import(path.join(REPO, 'modules/context-domains/src/host/store.ts'))

const docs = {
  null: null,
  number: 42,
  array: [1, 2],
  emptyObj: {},
  v1: { version: 1, domains: [{ id: 'old' }], sessions: { s: { domains: ['old'] } }, compaction: { budgetTokens: 300000, at: 5 } },
  v6_hidden: { version: 6, skillPresets: [{ id: 'p', name: ' 名 ', hidden: ['a', 'b'], mode: 'only', at: 3 }] },
  v7_full: {
    version: 7, compaction: { budgetTokens: 250000.5, at: 'x' },
    disabledSkills: [{ root: 'dsh', name: 'a', at: 1 }, { root: '', name: 'b' }, null, { root: 'agents', name: 'c', at: 'nan', pending: true }],
    disabledPlugins: [{ provider: 'p', entryId: 'e', moduleName: 'm', at: 2, pending: true }, { provider: '' }],
    providerPlugins: { a: 'e1', '': 'e2', b: 5 },
    hiddenPresetSkills: ['x', 'x', '', 5, 'y'],
    skillPresets: [
      { id: 'p1', name: 'N1', description: 'D', keep: ['a', 'a', ''], at: 4 },
      { id: 'p1', name: 'dup', keep: [] },
      { id: '', name: 'bad' },
      { id: 'p2', name: '  ', keep: [] },
      { id: 'p3', name: 'N3', hidden: ['h'], at: 1 },
    ],
    sessionPresets: { s1: 'p1', s2: '', '': 'p3', s3: 5 },
    updatedAt: 9,
  },
  v8_future: { version: 8, compaction: { budgetTokens: 500000 }, futureField: { x: 1 } },
}
const out = []
let bad = 0
for (const [name, doc] of Object.entries(docs)) {
  const a = JSON.stringify(oldStore.normalizeDocument(doc))
  const b = JSON.stringify(newStore.normalizeDocument(doc))
  const same = a === b
  if (!same) bad += 1
  out.push({ name, same, old: a, new: b })
}
const ea = JSON.stringify(oldStore.emptyDocument())
const eb = JSON.stringify(newStore.emptyDocument())
if (ea !== eb) bad += 1
console.log(`emptyDocument 一致: ${ea === eb}`)
for (const r of out) {
  console.log(`${r.same ? 'OK  ' : 'DIFF'} normalizeDocument(${r.name})`)
  if (!r.same) { console.log(`  old: ${r.old}`); console.log(`  new: ${r.new}`) }
}

// load 行为对拍：坏文件 / 缺失 / 未来版本 / v1
const base = path.join(CHK_TMP, 'diff', 'load')
fs.rmSync(base, { recursive: true, force: true })
for (const impl of ['old', 'new']) {
  const dir = path.join(base, impl)
  fs.mkdirSync(dir, { recursive: true })
  const mod = impl === 'old' ? oldStore : newStore
  const logger = { warn: () => {} }
  const scenarios = {}
  const fileOf = (name) => path.join(dir, `${name}.json`)
  // 坏文件
  fs.writeFileSync(fileOf('bad'), '{not json')
  const badStore = mod.createStore({ file: fileOf('bad'), now: () => 4242, logger })
  scenarios.bad = { doc: await badStore.load(), fileExists: fs.existsSync(fileOf('bad')), backup: fs.existsSync(`${fileOf('bad')}.bad-4242`), backupContent: fs.existsSync(`${fileOf('bad')}.bad-4242`) ? fs.readFileSync(`${fileOf('bad')}.bad-4242`, 'utf8') : null }
  // 缺失
  const missStore = mod.createStore({ file: fileOf('missing'), now: () => 4242, logger })
  scenarios.missing = { doc: await missStore.load(), fileExists: fs.existsSync(fileOf('missing')), files: fs.readdirSync(dir).filter((f) => f.startsWith('missing')) }
  // 未来版本：只读，mutate 抛 read-only
  fs.writeFileSync(fileOf('future'), `${JSON.stringify({ version: 8, compaction: { budgetTokens: 200000 } }, null, 2)}\n`, { mode: 0o600 })
  const futStore = mod.createStore({ file: fileOf('future'), now: () => 4242, logger })
  const futDoc = await futStore.load()
  let mutateError = null
  try { await futStore.mutate(() => {}, 'x') } catch (e) { mutateError = { code: e.code, message: e.message } }
  scenarios.future = { doc: futDoc, mutateError, fileAfter: fs.readFileSync(fileOf('future'), 'utf8') }
  // v1 老文件：读后写下新文档（字段丢弃、compaction 保留）
  fs.writeFileSync(fileOf('v1'), `${JSON.stringify(docs.v1, null, 2)}\n`, { mode: 0o600 })
  const v1Store = mod.createStore({ file: fileOf('v1'), now: () => 4242, logger })
  await v1Store.load()
  await v1Store.mutate((d) => { d.compaction = { budgetTokens: 400000, at: 7 } }, 'compaction')
  scenarios.v1 = { doc: v1Store.document(), fileAfter: fs.readFileSync(fileOf('v1'), 'utf8') }
  fs.writeFileSync(path.join(base, `${impl}.json`), JSON.stringify(scenarios, null, 2))
}
const a = JSON.parse(fs.readFileSync(path.join(base, 'old.json'), 'utf8'))
const b = JSON.parse(fs.readFileSync(path.join(base, 'new.json'), 'utf8'))
// 归一化：mutate 产生的持久化文档里的 updatedAt 固定 4242，两边应一致
const sa = JSON.stringify(a), sb = JSON.stringify(b)
console.log(`\nload 场景一致: ${sa === sb}`)
if (sa !== sb) {
  bad += 1
  for (const k of Object.keys(a)) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      console.log(`DIFF load.${k}`)
      console.log('  old:', JSON.stringify(a[k]).slice(0, 600))
      console.log('  new:', JSON.stringify(b[k]).slice(0, 600))
    }
  }
}
console.log(bad === 0 ? '\n落盘格式对拍：全部一致 → PASS' : `\n落盘格式对拍：${bad} 处差异`)
process.exit(bad === 0 ? 0 : 1)
