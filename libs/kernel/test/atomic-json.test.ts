import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  JsonFileError,
  readJsonFile,
  writeJsonFile,
  writeTextAtomic,
} from '../src/atomic-json.ts'

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-atomic-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const tempFilesIn = async (dir: string): Promise<string[]> =>
  (await readdir(dir)).filter((name) => name.endsWith('.tmp'))

void test('writeJsonFile / readJsonFile：往返、2 空格缩进 + 换行、权限 0600', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'nested', 'state.json')
    const value = { version: 1, hidden: ['a', 'b'], nested: { ok: true } }
    await writeJsonFile(file, value)
    assert.deepEqual(await readJsonFile(file), value)
    assert.equal(await readFile(file, 'utf8'), `${JSON.stringify(value, null, 2)}\n`)
    const info = await stat(file)
    assert.equal(info.mode & 0o777, 0o600)
    assert.deepEqual(await tempFilesIn(join(dir, 'nested')), [])
  })
})

void test('writeJsonFile：覆盖旧文件，并把它从 0644 收紧到 0600', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'state.json')
    await writeFile(file, '{"old":true}', { mode: 0o644 })
    assert.equal((await stat(file)).mode & 0o777, 0o644)
    await writeJsonFile(file, { old: false, next: 1 })
    assert.deepEqual(await readJsonFile(file), { old: false, next: 1 })
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    assert.deepEqual(await tempFilesIn(dir), [])
  })
})

void test('writeJsonFile：spacing / trailingNewline 可选', async () => {
  await withTempDir(async (dir) => {
    const compact = join(dir, 'compact.json')
    await writeJsonFile(compact, { a: 1 }, { spacing: 0, trailingNewline: false })
    assert.equal(await readFile(compact, 'utf8'), '{"a":1}')
    const spaced = join(dir, 'spaced.json')
    await writeJsonFile(spaced, { a: 1 }, { spacing: 4 })
    assert.equal(await readFile(spaced, 'utf8'), '{\n    "a": 1\n}\n')
  })
})

void test('readJsonFile：缺失 / 损坏 / 不可读都给明确 JsonFileError，不吞', async () => {
  await withTempDir(async (dir) => {
    const missing = join(dir, 'missing.json')
    await assert.rejects(readJsonFile(missing), (error: unknown) => {
      assert.ok(error instanceof JsonFileError)
      assert.equal(error.code, 'not-found')
      assert.equal(error.file, missing)
      assert.ok(error.message.includes(missing))
      assert.ok(error.cause instanceof Error)
      return true
    })

    const corrupt = join(dir, 'corrupt.json')
    await writeFile(corrupt, '{"broken": ')
    await assert.rejects(readJsonFile(corrupt), (error: unknown) => {
      assert.ok(error instanceof JsonFileError)
      assert.equal(error.code, 'invalid-json')
      assert.equal(error.file, corrupt)
      assert.ok(error.message.includes('is not valid JSON'))
      assert.ok(error.cause instanceof SyntaxError)
      return true
    })

    const empty = join(dir, 'empty.json')
    await writeFile(empty, '')
    await assert.rejects(readJsonFile(empty), (error: unknown) => {
      assert.ok(error instanceof JsonFileError)
      assert.equal(error.code, 'invalid-json')
      return true
    })

    const asDirectory = join(dir, 'dir-as-file')
    await writeFile(join(dir, 'placeholder.txt'), 'x')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(asDirectory)
    await assert.rejects(readJsonFile(asDirectory), (error: unknown) => {
      assert.ok(error instanceof JsonFileError)
      assert.equal(error.code, 'unreadable')
      return true
    })
  })
})

void test('并发 20 个 writeJsonFile 写同一文件：不损坏、最终内容完整合法、无临时文件残留', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'shared.json')
    const payloads = Array.from({ length: 20 }, (_, writer) => ({
      writer,
      items: Array.from({ length: 50 }, (__, index) => ({ index, text: `w${String(writer)}-${String(index)}` })),
    }))
    await Promise.all(payloads.map((payload) => writeJsonFile(file, payload)))

    const final = await readJsonFile<{ writer: number; items: { index: number; text: string }[] }>(file)
    assert.ok(Number.isInteger(final.writer))
    assert.ok(final.writer >= 0 && final.writer < 20)
    assert.equal(final.items.length, 50)
    assert.deepEqual(final, payloads[final.writer]!)
    assert.deepEqual(await tempFilesIn(dir), [])

    // 再写一轮，确认可重复
    await Promise.all(payloads.map((payload, index) => writeJsonFile(file, { ...payload, round: index })))
    const again = await readJsonFile<{ round: number }>(file)
    assert.ok(again.round >= 0 && again.round < 20)
  })
})

void test('写一半抛错（beforeRename 失败）：旧文件原样保留、临时文件被清掉', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'guarded.json')
    await writeJsonFile(file, { version: 1, keep: 'old' })

    await assert.rejects(
      writeJsonFile(file, { version: 2, keep: 'new' }, {
        beforeRename: () => {
          throw new Error('disk full')
        },
      }),
      /disk full/,
    )

    assert.deepEqual(await readJsonFile(file), { version: 1, keep: 'old' })
    assert.deepEqual(await tempFilesIn(dir), [])
  })
})

void test('序列化失败（BigInt / undefined）：不碰旧文件', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'state.json')
    await writeJsonFile(file, { version: 1 })

    await assert.rejects(writeJsonFile(file, { bad: 1n }), TypeError)
    await assert.rejects(writeJsonFile(file, undefined), /not representable as JSON/)
    await assert.rejects(writeJsonFile(file, () => undefined), /not representable as JSON/)

    assert.deepEqual(await readJsonFile(file), { version: 1 })
    assert.deepEqual(await tempFilesIn(dir), [])
  })
})

void test('writeTextAtomic：写文本、0600、原子替换；错误路径清理临时文件', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'note.txt')
    await writeTextAtomic(file, 'hello')
    assert.equal(await readFile(file, 'utf8'), 'hello')
    assert.equal((await stat(file)).mode & 0o777, 0o600)

    await assert.rejects(
      writeTextAtomic(file, 'replacement', {
        beforeRename: async () => {
          throw new Error('abort')
        },
      }),
      /abort/,
    )
    assert.equal(await readFile(file, 'utf8'), 'hello')
    assert.deepEqual(await tempFilesIn(dir), [])
  })
})

void test('抽象参数校验：空路径 / 非字符串文本拒绝', async () => {
  await assert.rejects(writeTextAtomic('', 'x'), /non-empty string/)
  await assert.rejects(writeJsonFile('', { a: 1 }), /non-empty string/)
  await assert.rejects(readJsonFile(''), /non-empty string/)
  await assert.rejects(writeTextAtomic('/tmp/kernel-unused.txt', 42 as unknown as string), /text must be a string/)
})
