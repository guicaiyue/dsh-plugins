import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { packageRootOf, resolvePackageFile } from '../src/package-files.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const KERNEL_ROOT = resolve(HERE, '..')
const FIXTURE_ROOT = join(HERE, 'fixtures', 'sample-pkg')
const FIXTURE_MODULE_URL = new URL('./fixtures/sample-pkg/src/deep/module.ts', import.meta.url).href

void test('packageRootOf：从模块 URL 向上找到最近的 package.json（内核自己的包根）', () => {
  assert.equal(packageRootOf(import.meta.url), KERNEL_ROOT)
  assert.equal(packageRootOf(pathToFileURL(join(KERNEL_ROOT, 'src', 'index.ts')).href), KERNEL_ROOT)
})

void test('packageRootOf：夹具包的模块 URL（嵌套目录）定位到夹具包根', () => {
  assert.equal(packageRootOf(FIXTURE_MODULE_URL), FIXTURE_ROOT)
})

void test('resolvePackageFile：默认按内核包根定位；可传调用方 import.meta.url 定位到它自己的包', async () => {
  const own = resolvePackageFile('package.json')
  assert.equal(own, join(KERNEL_ROOT, 'package.json'))
  assert.equal(JSON.parse(await readFile(own, 'utf8')).name, '@dsh-harness/kernel')

  const skill = resolvePackageFile('skills/demo.md', { moduleUrl: FIXTURE_MODULE_URL })
  assert.equal(skill, join(FIXTURE_ROOT, 'skills', 'demo.md'))
  assert.ok((await readFile(skill, 'utf8')).includes('import.meta.url'))
})

void test('resolvePackageFile：不依赖 cwd', async () => {
  const before = process.cwd()
  const fromHere = resolvePackageFile('skills/demo.md', { moduleUrl: FIXTURE_MODULE_URL })
  try {
    process.chdir(tmpdir())
    assert.equal(resolvePackageFile('skills/demo.md', { moduleUrl: FIXTURE_MODULE_URL }), fromHere)
    assert.equal(resolvePackageFile('package.json'), join(KERNEL_ROOT, 'package.json'))
  } finally {
    process.chdir(before)
  }
})

void test('resolvePackageFile：绝对路径 / .. 越界 / 空串 / NUL 都拒绝', () => {
  assert.throws(() => resolvePackageFile('/etc/passwd'), /must be relative/)
  assert.throws(() => resolvePackageFile(''), /non-empty string/)
  assert.throws(() => resolvePackageFile('   '), /non-empty string/)
  assert.throws(() => resolvePackageFile('a\0b'), /NUL/)
  assert.throws(
    () => resolvePackageFile('../outside.txt', { moduleUrl: FIXTURE_MODULE_URL }),
    /escapes the package root/,
  )
  assert.throws(
    () => resolvePackageFile('skills/../../outside.txt', { moduleUrl: FIXTURE_MODULE_URL }),
    /escapes the package root/,
  )
})

void test('packageRootOf / resolvePackageFile：非 file: URL、坏 URL、目录上没有 package.json 给明确错误', async () => {
  assert.throws(() => packageRootOf('https://example.com/mod.js'), /file: URL/)
  assert.throws(() => packageRootOf('not a url'), /not a valid URL/)
  assert.throws(() => packageRootOf(''), /non-empty file: URL/)

  const dir = await mkdtemp(join(tmpdir(), 'kernel-pkg-'))
  try {
    const orphanUrl = pathToFileURL(join(dir, 'src', 'mod.ts')).href
    assert.throws(() => packageRootOf(orphanUrl), /no package\.json found above/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
