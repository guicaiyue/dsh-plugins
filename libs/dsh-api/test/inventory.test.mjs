// inventory.mjs 的行号 / 语义分离自测（F3）。
//
// 用临时仓库根（`--root`）跑真 CLI，不碰本工作树的清单与源码：
//   - 仅行号漂移（插注释/空行）→ 绿 + 一行 `line-drift` 提示；`--strict-lines` 才红；
//   - 语义变化（新增 / 改名 / 换文件 / 删除 service）→ 红并点名条目；
//   - `--write` 幂等（连写两次字节相同）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'inventory.mjs')
const SOURCE = "export function apply(ctx: any) {\n  return ctx.get('alpha')\n}\n"

function makeRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-api-inventory-'))
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  return root
}

function fixture() {
  return makeRoot({
    'libs/dsh-api/package.json': `${JSON.stringify({ name: 'dsh-api', devDependencies: {} }, null, 2)}\n`,
    'packages/foo/src/a.ts': SOURCE,
  })
}

function run(root, args) {
  return spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { encoding: 'utf8' })
}

function write(root) {
  const result = run(root, ['--write'])
  assert.equal(result.status, 0, `--write 应成功：${result.stderr}`)
  return result
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')

test('write 幂等：连写两次字节相同，随后 --check 绿', () => {
  const root = fixture()
  write(root)
  const json = read(root, 'libs/dsh-api/api-inventory.json')
  const md = read(root, 'libs/dsh-api/dsh-api.md')
  write(root)
  assert.equal(read(root, 'libs/dsh-api/api-inventory.json'), json, '第二次 --write 不该改 JSON')
  assert.equal(read(root, 'libs/dsh-api/dsh-api.md'), md, '第二次 --write 不该改 md')
  const check = run(root, ['--check'])
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /inventory:check ok/)
})

test('仅行号漂移：--check 绿 + 一行 line-drift 提示；--strict-lines 红', () => {
  const root = fixture()
  write(root)
  // 在 usage 之前插一行注释：接口没变，行号 2 → 3。
  fs.writeFileSync(path.join(root, 'packages/foo/src/a.ts'), `// 只为制造行号漂移\n${SOURCE}`)

  const check = run(root, ['--check'])
  assert.equal(check.status, 0, `仅行号漂移应放行：${check.stderr}`)
  assert.match(check.stdout, /inventory:check: line-drift: 2 处（api-inventory\.json 1 处、dsh-api\.md 1 处），--write 可刷新/)
  assert.match(check.stdout, /inventory:check ok/)

  const strict = run(root, ['--check', '--strict-lines'])
  assert.equal(strict.status, 1, '--strict-lines 下行号漂移必须红')
  assert.match(strict.stderr, /line-drift: 2 处/)
  assert.match(strict.stderr, /--strict-lines/)

  // --write 刷新行号后，严格模式也绿。
  write(root)
  const strictAfter = run(root, ['--check', '--strict-lines'])
  assert.equal(strictAfter.status, 0, strictAfter.stderr)
})

test('真实新增 service：--check 红并点名新增条目与计数', () => {
  const root = fixture()
  write(root)
  fs.appendFileSync(
    path.join(root, 'packages/foo/src/a.ts'),
    "\nexport function extra(ctx: any) {\n  return ctx.get('beta')\n}\n",
  )
  const check = run(root, ['--check'])
  assert.equal(check.status, 1, '新增接口必须红')
  assert.match(check.stderr, /语义变化（不是行号漂移）/)
  assert.match(check.stderr, /新增: service "beta"（packages\/foo\/src\/a\.ts:6）/)
  assert.match(check.stderr, /uses 1 → 2/)
  assert.match(check.stderr, /names 1 → 2/)
  // --write 之后恢复绿
  write(root)
  assert.equal(run(root, ['--check']).status, 0)
})

test('改名 / 换文件 / 删除都会红并点名', () => {
  // 改名
  const renamed = fixture()
  write(renamed)
  fs.writeFileSync(
    path.join(renamed, 'packages/foo/src/a.ts'),
    "export function apply(ctx: any) {\n  return ctx.get('gamma')\n}\n",
  )
  const renameCheck = run(renamed, ['--check'])
  assert.equal(renameCheck.status, 1)
  assert.match(renameCheck.stderr, /改名: service "alpha" → "gamma"（packages\/foo\/src\/a\.ts:2 → packages\/foo\/src\/a\.ts:2）/)

  // 换文件
  const moved = fixture()
  write(moved)
  fs.renameSync(path.join(moved, 'packages/foo/src/a.ts'), path.join(moved, 'packages/foo/src/b.ts'))
  const moveCheck = run(moved, ['--check'])
  assert.equal(moveCheck.status, 1)
  assert.match(moveCheck.stderr, /换文件: service "alpha"（packages\/foo\/src\/a\.ts:2 → packages\/foo\/src\/b\.ts:2）/)

  // 删除
  const removed = fixture()
  write(removed)
  fs.rmSync(path.join(removed, 'packages/foo/src/a.ts'))
  const removeCheck = run(removed, ['--check'])
  assert.equal(removeCheck.status, 1)
  assert.match(removeCheck.stderr, /删除: service "alpha"（packages\/foo\/src\/a\.ts:2）/)
})

test('md 被手改（非行号）：红并指出语义不一致', () => {
  const root = fixture()
  write(root)
  const mdPath = path.join(root, 'libs/dsh-api/dsh-api.md')
  fs.writeFileSync(mdPath, read(root, 'libs/dsh-api/dsh-api.md').replace('## 概览', '## 手改的标题'))
  const check = run(root, ['--check'])
  assert.equal(check.status, 1)
  assert.match(check.stderr, /dsh-api\.md: 语义不一致（去掉行号后仍不同）/)
  assert.match(check.stderr, /手改的标题/)
})
