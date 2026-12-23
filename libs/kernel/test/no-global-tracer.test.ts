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
  assert.match(result.stdout, /OK（扫了 2 个源文件/u)
})

void test('check-no-global-tracer：坏样例各种写法都被抓出来（含 .mjs、别名、跨行、方括号）', () => {
  const result = runGuard(['--root', `${FIXTURES}bad`])
  assert.equal(result.status, 1)
  for (const file of [
    'registers-global\.ts',
    'calls-provider-register\.ts',
    'calls-register-global\.mjs',
    'alias-register\.ts',
    'multiline-register\.ts',
    'bracket-register\.ts',
    'diag-set-logger\.ts',
    'set-global-context-manager\.ts',
  ]) {
    assert.match(result.stderr, new RegExp(`${file}:\\d+`, 'u'), `漏检了 ${file}：\n${result.stderr}`)
  }
})

void test('check-no-global-tracer：注释与字符串里提到禁词不报（管的是调用点）', () => {
  // 坏样例里每个文件都只有 1 处真实调用（其余是注释），命中数必须等于文件数 8。
  const bad = runGuard(['--root', `${FIXTURES}bad`])
  const hitLines = bad.stderr.split('\n').filter((line) => /^\s{2}\S+:\d+:\d+\s{2}/u.test(line))
  assert.equal(hitLines.length, 8, `只该命中 8 行真实调用，实际：\n${bad.stderr}`)

  // 好样例的字符串/模板/正则里全是禁词：一处都不许报（第一版逐行匹配会误报，F5）
  const good = runGuard(['--root', `${FIXTURES}good`])
  assert.equal(good.status, 0, `字符串里的禁词被误报了：\n${good.stderr}`)
  assert.equal(good.stderr.includes('setGlobalTracerProvider'), false)
})

void test('check-no-global-tracer：本仓库现在是干净的（CI 门禁本身就是这条断言）', () => {
  const result = runGuard([])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /0 处「注册全局」的调用/u)
})

void test('check-no-global-tracer：用法错误退出码 2，不静默当通过', () => {
  assert.equal(runGuard(['--root']).status, 2)
  assert.equal(runGuard(['--nope']).status, 2)
  assert.equal(runGuard(['--root', '/definitely/not/a/dir']).status, 2)
})
