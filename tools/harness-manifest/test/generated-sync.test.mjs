import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const repo = path.resolve(import.meta.dirname, '../../..')
const cli = 'tools/verification/generated.mjs'
const api = 'libs/dsh-api/scripts/inventory.mjs'
const identifiers = 'tools/contract-guard/identifiers.json'
const report = 'docs/contracts/external-identifiers.md'
const source = 'modules/demo/presets.ts'
const declaration = "export const PRESET_ID = 'demo'"

// CLI、guard 和报告生成器在临时根中运行；不要让子进程的写入路径指回真实工作树。
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'generated-sync-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const put = (file, text) => {
    const name = path.join(root, file)
    fs.mkdirSync(path.dirname(name), { recursive: true })
    fs.writeFileSync(name, text)
  }
  const run = (script, ...args) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root, encoding: 'utf8', env: { ...process.env, NODE_PATH: path.join(repo, 'node_modules') },
    })
    assert.ifError(result.error)
    return { status: result.status, log: result.stdout + result.stderr }
  }
  for (const file of [cli, 'tools/contract-guard/lib.mjs', 'tools/contract-guard/check.mjs', 'tools/contract-guard/report.mjs']) {
    put(file, fs.readFileSync(path.join(repo, file)))
  }
  put('tools/harness-manifest/generate.mjs', `
    import fs from 'node:fs'
    if (!process.argv.includes('--check')) fs.writeFileSync('assembly', 'ok')
    if (fs.readFileSync('assembly', 'utf8') !== 'ok') { console.error('assembly stale'); process.exitCode = 1 }
  `)
  put('tools/design/system/inventory.mjs', `
    import fs from 'node:fs'
    const results = ['usage', 'catalog'].map(kind => {
      const i = process.argv.indexOf('--write-' + kind)
      if (i !== -1) {
        if (process.argv[i + 1] !== 'modules/shell/src/client/generated/' + kind + '.ts') throw Error('wrong destination')
        fs.writeFileSync(kind, 'ok')
      }
      return {kind, ok: fs.readFileSync(kind, 'utf8').startsWith('ok')}
    })
    console.log(JSON.stringify({results}))
    if (results.some(item => !item.ok)) process.exitCode = 1
  `)
  put('assembly', 'ok')
  put('usage', 'ok')
  put('catalog', 'ok: unchanged metadata')
  put(api, '')
  put(source, `${declaration}\n`)
  const baseline = {
    schemaVersion: 1,
    scan: { roots: ['modules'], extensions: ['.ts', '.json'], excludeDirs: [], excludeFiles: [] },
    immutable: [{
      id: 'preset.demo', value: 'demo', kind: 'agent-preset-id', match: `['"]demo['"]`,
      source: { file: source, line: 1 }, immutable: true, why: 'fixture', verification: 'fixture',
    }],
    mutable: [], m4Relocate: [],
  }
  const save = () => put(identifiers, JSON.stringify(baseline, null, 2) + '\n')
  save()
  return { put, read, run, baseline, save }
}

test('默认只读且一次列出多处过期；写入只改过期库存、唯一声明行号及报告，再跑全套检查', t => {
  const { put, read, run, baseline } = fixture(t)
  put(source, `// heading\n${declaration}\n`)
  put('assembly', 'old')
  put('usage', 'old')
  put(report, 'old')
  const before = read(identifiers)
  const check = run(cli)
  assert.equal(check.status, 1, check.log)
  for (const name of ['装配 manifest', '设计库存', '契约标识', '契约报告']) assert.ok(check.log.includes(`FAIL ${name}`), check.log)
  assert.equal(read(identifiers), before)
  for (const name of ['assembly', 'usage', report]) assert.equal(read(name), 'old')

  const result = run(cli, '--write')
  assert.equal(result.status, 0, result.log)
  assert.match(result.log, /OK 契约报告/)
  baseline.immutable[0].source.line = 2
  assert.deepEqual(JSON.parse(read(identifiers)), baseline)
  assert.match(read(report), /modules\/demo\/presets\.ts:2/)
  assert.equal(read('usage'), 'ok')
  assert.equal(read('catalog'), 'ok: unchanged metadata')
  assert.equal(read('assembly'), 'ok')
  assert.equal(run(cli).status, 0)
})

test('页面 key 只跟随 key 声明，不改指向同名模块 id', t => {
  const { put, read, run, baseline, save } = fixture(t)
  const file = 'modules/demo/module.json'
  put(file, '{\n  "id": "demo",\n  "pages": [\n    {"key": "demo"}\n  ]\n}\n')
  baseline.immutable[0].kind = 'cockpit-page-key'
  baseline.immutable[0].source = { file, line: 3 }
  save()
  const result = run(cli, '--write')
  assert.equal(result.status, 0, result.log)
  assert.equal(JSON.parse(read(identifiers)).immutable[0].source.line, 4)
})

test('未知参数不触发写入；生成器返回成功也必须按检查结果判定', t => {
  const { put, read, run } = fixture(t)
  put('assembly', 'old')
  assert.equal(run(cli, '--write', '--unknown').status, 2)
  assert.equal(read('assembly'), 'old')
  put('tools/harness-manifest/generate.mjs', `
    if (process.argv.includes('--check')) { console.error('still stale'); process.exitCode = 1 }
  `)
  const result = run(cli, '--write')
  assert.equal(result.status, 1, result.log)
  assert.match(result.log, /still stale/)
  assert.match(result.log, /OK 契约报告/)
})

test('歧义、注释、调用、宽松正则命中改值均不得重定位，也不部分写入安全项', t => {
  const { put, read, run, baseline, save } = fixture(t)
  const examples = [
    `${declaration}\nconst SECOND = 'demo'`,
    `/*\n${declaration}\n*/`,
    `use('demo')`,
    `export const PRESET_ID = 'demo-2'`,
  ]
  for (const [i, example] of examples.entries()) {
    const file = `modules/demo/unsafe-${i}.ts`
    put(file, `\n${example}\n`)
    baseline.immutable.push({ ...baseline.immutable[0], id: `unsafe-${i}`, source: { file, line: 1 }, match: `['"]demo.*['"]` })
  }
  save()
  put(source, `\n${declaration}\n`)
  put(report, 'old')
  const before = read(identifiers)
  const result = run(cli, '--write')
  assert.equal(result.status, 1, result.log)
  assert.match(result.log, /人工复核声明/)
  for (const i of examples.keys()) assert.match(result.log, new RegExp(`unsafe-${i} @ .*匹配 ${i === 0 ? 2 : 0} 处`))
  assert.equal(read(identifiers), before)
  assert.equal(read(report), 'old')
})

test('真实 dsh-api 生成器：只修复行号漂移；接口改名时两份基线都保留并提示人工复核', t => {
  const { put, read, run } = fixture(t)
  const generator = new URL('../../../libs/dsh-api/scripts/inventory.mjs', import.meta.url)
  put(api, `process.argv.push('--root', process.cwd()); await import(${JSON.stringify(generator.href)})`)
  put('libs/dsh-api/package.json', '{}')
  const file = 'modules/demo/host.ts'
  const inventory = 'libs/dsh-api/api-inventory.json'
  const doc = 'libs/dsh-api/dsh-api.md'
  put(file, `ctx.get('tools')\n`)
  const initial = run(api, '--write')
  assert.equal(initial.status, 0, initial.log)
  put(file, `\nctx.get('tools')\n`)
  assert.equal(run('tools/contract-guard/report.mjs').status, 0)
  const check = run(cli)
  assert.equal(check.status, 0, check.log)
  assert.match(check.log, /line-drift/)
  assert.equal(JSON.parse(read(inventory)).entries[0].line, 1)
  const sync = run(cli, '--write')
  assert.equal(sync.status, 0, sync.log)
  assert.equal(JSON.parse(read(inventory)).entries[0].line, 2)
  const before = [read(inventory), read(doc)]
  put(file, `ctx.get('other')\n`)
  const refused = run(cli, '--write')
  assert.equal(refused.status, 1, refused.log)
  assert.match(refused.log, /语义变化/)
  assert.match(refused.log, /人工复核接口/)
  assert.deepEqual([read(inventory), read(doc)], before)
})
