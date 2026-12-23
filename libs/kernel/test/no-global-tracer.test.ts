import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../scripts/check-no-global-tracer.mjs', import.meta.url))
const FIXTURES = fileURLToPath(new URL('./fixtures/no-global-tracer/', import.meta.url))
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

function runGuard(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd: REPO_ROOT })
  assert.equal(result.error, undefined)
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

void test('check-no-global-tracer：好样例（自建 provider、不注册全局）通过', () => {
  const result = runGuard(['--root', `${FIXTURES}good`])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /OK（扫了 1 个源文件/u)
})

void test('check-no-global-tracer：坏样例三种写法都被抓出来（含 .mjs）', () => {
  const result = runGuard(['--root', `${FIXTURES}bad`])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /registers-global\.ts:\d+/u)
  assert.match(result.stderr, /calls-provider-register\.ts:\d+/u)
  assert.match(result.stderr, /calls-register-global\.mjs:\d+/u)
})

void test('check-no-global-tracer：注释里提到禁词不算违规（管的是代码）', () => {
  // good 样例的注释里没有禁词，这里用坏样例的注释行反过来验证：注释被跳过，
  // 只剩真正调用的那几行被抓（3 个文件里各 1 处调用 == 命中 3 行，不是 5 行）。
  const result = runGuard(['--root', `${FIXTURES}bad`])
  const hitLines = result.stderr.split('\n').filter((line) => /^\s{2}\S+:\d+\s{2}/u.test(line))
  assert.equal(hitLines.length, 3, `只该命中 3 行真实调用，实际：\n${result.stderr}`)
})

void test('check-no-global-tracer：本仓库现在是干净的（CI 门禁本身就是这条断言）', () => {
  const result = runGuard([])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /0 处禁词/u)
})

void test('check-no-global-tracer：用法错误退出码 2，不静默当通过', () => {
  assert.equal(runGuard(['--root']).status, 2)
  assert.equal(runGuard(['--nope']).status, 2)
  assert.equal(runGuard(['--root', '/definitely/not/a/dir']).status, 2)
})
