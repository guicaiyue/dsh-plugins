// modules/shell/test/design-library.validate.test.mjs —— 内置资产内容校验（真实 974 条 + 篡改夹具）。
//
// 真实资产断言：974 条、索引与详情逐字段 0 不一致、related 解析统计、demo 隔离信号统计、
// 同义词/规范/许可/PROVENANCE（固定 commit + sha256 全对）。篡改夹具断言每类问题都会 ok:false。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { resolveLibraryAssetsDir } from '../src/host/design-library/assets.ts'
import {
  EXPECTED_DESIGN_COUNT,
  validateLibraryAssets,
} from '../src/host/design-library/validate.ts'
import { UPSTREAM_COMMIT } from '../src/host/design-library/constants.ts'
import {
  DEFAULT_GUIDE,
  DEFAULT_LICENSE,
  DEFAULT_SYNONYMS,
  makeDefaultDesigns,
  writeAssets,
} from './helpers/design-library-fixture.mjs'

const execFileAsync = promisify(execFile)
const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(TEST_DIR, '../../..')
const REAL_ASSETS = resolveLibraryAssetsDir()
assert.ok(REAL_ASSETS, '源码树里应能定位到设计资料库资产')

async function withTemp(prefix, run) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function sha256File(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

/** 给合成资产补一份 sha256 全对的 PROVENANCE（结构对齐真实文件）。 */
async function writeProvenance(assetsDir, { commit = UPSTREAM_COMMIT, designs, synonymGroups = DEFAULT_SYNONYMS.length } = {}) {
  const dataDir = join(assetsDir, 'data')
  const designsDir = join(dataDir, 'designs')
  const names = (await readdir(designsDir)).filter((name) => name.endsWith('.json')).sort()
  const aggregate = createHash('sha256')
  for (const name of names) {
    aggregate.update(name)
    aggregate.update(Buffer.from([0]))
    aggregate.update(await sha256File(join(designsDir, name)))
    aggregate.update(Buffer.from('\n'))
  }
  const provenance = {
    schemaVersion: 1,
    upstream: {
      repository: 'https://github.com/xuekele0717/dsh-ui-design-pro',
      commit,
      license: 'MIT',
      copyright: ['Copyright (c) 2025 philomelcc', 'Copyright (c) 2026 xuekele0717'],
    },
    counts: {
      designs: designs?.length ?? names.length,
      indexEntries: designs?.length ?? names.length,
      synonymGroups,
    },
    checksums: {
      algorithm: 'sha256',
      index: await sha256File(join(dataDir, 'index.json')),
      synonyms: await sha256File(join(dataDir, 'synonyms.json')),
      designGuide: await sha256File(join(assetsDir, 'design-guide.zh.md')),
      license: await sha256File(join(assetsDir, 'LICENSE')),
      designsAggregate: aggregate.digest('hex'),
    },
  }
  await writeFile(join(assetsDir, 'PROVENANCE.json'), `${JSON.stringify(provenance, null, 2)}\n`, 'utf8')
  return provenance
}

/** 建一份 3 条设计的合法夹具（含全对的 PROVENANCE）。 */
async function makeFixture(root, name = 'assets', options = {}) {
  const dir = join(root, name)
  const designs = options.designs ?? makeDefaultDesigns()
  await writeAssets(dir, { designs, ...options })
  await writeProvenance(dir, { designs, commit: options.commit ?? UPSTREAM_COMMIT })
  return dir
}

const FIXTURE_OPTIONS = { expectedDesigns: 3, expectedIndexEntries: 3 }

test('真实资产：974 条通过、0 不一致、统计与固定来源/校验和全部对上', async () => {
  const result = await validateLibraryAssets()
  assert.equal(result.ok, true, `校验失败：${result.errors.join(' | ')}`)
  assert.deepEqual(result.errors, [])
  assert.equal(EXPECTED_DESIGN_COUNT, 974)
  assert.equal(UPSTREAM_COMMIT, '3f86dcbacb64a381cac963ea01d7cd69b4ada8ad')
  assert.equal(result.stats.assetsDir, REAL_ASSETS)

  assert.equal(result.stats.indexEntries, 974)
  assert.equal(result.stats.detailFiles, 974)
  assert.equal(result.stats.designsParsed, 974)
  assert.equal(result.stats.mismatched, 0, '索引与详情逐字段一致')
  assert.equal(result.stats.tagCount, 26)
  assert.equal(result.stats.synonymGroups, 52)
  assert.equal(result.stats.guideBytes, 35444)
  assert.equal(result.stats.licenseOk, true)
  assert.equal(result.stats.provenanceCommit, UPSTREAM_COMMIT)
  assert.equal(result.stats.checksumsVerified, true)
  assert.equal(result.stats.relatedRefs, 1312)
  assert.equal(result.stats.relatedResolvedById, 606)
  assert.equal(result.stats.relatedResolvedByName, 672)
  assert.equal(result.stats.relatedUnresolved, 34)
  assert.equal(result.stats.demosWithScript, 970)
  assert.equal(result.stats.demosWithExternalUrls, 3, '排除 SVG xmlns 命名空间后只有 3 个真外链')
  assert.equal(result.stats.demosWithInlineHandler, 3)
  assert.equal(result.stats.maxNameLength, 20)
  assert.equal(result.stats.maxSummaryLength, 131)
  assert.ok(result.stats.maxPromptBytes > 0 && result.stats.maxPromptBytes < 32768)
  assert.ok(result.stats.maxDemoBytes > 0 && result.stats.maxDemoBytes < 409600)

  // 3 条 warning：related 解析不到、含 script、含外链；都不是 error。
  assert.equal(result.warnings.length, 3)
  assert.ok(result.warnings.some((line) => /34 条 related/.test(line)))
  assert.ok(result.warnings.some((line) => /970 个 demo 含 <script>/.test(line)))
  assert.ok(result.warnings.some((line) => /3 个 demo 含外链/.test(line)))
})

test('夹具：合法 3 条通过；校验和、许可、PROVENANCE 计数都参与判定', async () => {
  await withTemp('dsh-dl-val-', async (root) => {
    const dir = await makeFixture(root)
    const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
    assert.equal(result.ok, true, result.errors.join(' | '))
    assert.equal(result.stats.indexEntries, 3)
    assert.equal(result.stats.detailFiles, 3)
    assert.equal(result.stats.mismatched, 0)
    assert.equal(result.stats.tagCount, 5)
    assert.equal(result.stats.synonymGroups, 3)
    assert.equal(result.stats.checksumsVerified, true)
    assert.equal(result.stats.licenseOk, true)
    assert.equal(result.stats.relatedUnresolved, 1, 'beta.related 里有一条解析不到')
    assert.equal(result.stats.demosWithScript, 1)
    assert.equal(result.stats.demosWithExternalUrls, 1)
    assert.equal(result.stats.demosWithInlineHandler, 1)
    assert.ok(result.warnings.some((line) => /1 条 related/.test(line)))

    // 关掉校验和验证也能过（供资产打包前的快速检查）。
    const noChecksums = await validateLibraryAssets(dir, { ...FIXTURE_OPTIONS, verifyChecksums: false })
    assert.equal(noChecksums.ok, true)
    assert.equal(noChecksums.stats.checksumsVerified, false)
  })
})

test('篡改夹具：索引/详情不一致、缺详情、孤儿详情、计数不符、commit 不符、校验和不对都 ok:false', async () => {
  await withTemp('dsh-dl-val-bad-', async (root) => {
    // 1) 索引与详情不一致（只改索引）。
    {
      const dir = await makeFixture(root, 'mismatch')
      const indexFile = join(dir, 'data', 'index.json')
      const index = JSON.parse(await readFile(indexFile, 'utf8'))
      index.designs[0].summary = '被篡改的索引说明'
      await writeFile(indexFile, JSON.stringify(index), 'utf8')
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.equal(result.stats.mismatched, 1)
      assert.ok(result.errors.some((line) => /索引与详情不一致 alpha/.test(line)))
    }

    // 2) 缺详情文件。
    {
      const dir = await makeFixture(root, 'missing-detail')
      await rm(join(dir, 'data', 'designs', 'beta.json'))
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.equal(result.stats.detailFiles, 2)
      assert.ok(result.errors.some((line) => /详情文件数 2 ≠ 期望 3/.test(line)))
      assert.ok(result.errors.some((line) => /缺详情文件：data\/designs\/beta\.json/.test(line)))
    }

    // 3) 孤儿详情文件。
    {
      const dir = await makeFixture(root, 'orphan')
      await writeFile(join(dir, 'data', 'designs', 'extra.json'), JSON.stringify({ id: 'extra' }), 'utf8')
      const result = await validateLibraryAssets(dir, { expectedDesigns: 4, expectedIndexEntries: 3 })
      assert.equal(result.ok, false)
      assert.equal(result.stats.detailFiles, 4)
      assert.ok(result.errors.some((line) => /孤儿详情文件（索引里没有）：extra\.json/.test(line)))
    }

    // 4) PROVENANCE commit 不符。
    {
      const dir = await makeFixture(root, 'commit', { commit: 'f'.repeat(40) })
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.ok(result.errors.some((line) => /PROVENANCE commit/.test(line)))
      assert.equal(result.stats.provenanceCommit, 'f'.repeat(40))
    }

    // 5) 校验和不对（改 PROVENANCE 里的 index 校验和）。
    {
      const dir = await makeFixture(root, 'checksum')
      const provenanceFile = join(dir, 'PROVENANCE.json')
      const provenance = JSON.parse(await readFile(provenanceFile, 'utf8'))
      provenance.checksums.index = '0'.repeat(64)
      provenance.checksums.designsAggregate = '1'.repeat(64)
      await writeFile(provenanceFile, JSON.stringify(provenance), 'utf8')
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.equal(result.stats.checksumsVerified, false)
      assert.ok(result.errors.some((line) => /校验和不匹配 index/.test(line)))
      assert.ok(result.errors.some((line) => /聚合校验和不匹配 designsAggregate/.test(line)))
    }

    // 6) PROVENANCE 计数与实际不符。
    {
      const dir = await makeFixture(root, 'counts')
      const provenanceFile = join(dir, 'PROVENANCE.json')
      const provenance = JSON.parse(await readFile(provenanceFile, 'utf8'))
      provenance.counts.designs = 99
      provenance.counts.synonymGroups = 1
      await writeFile(provenanceFile, JSON.stringify(provenance), 'utf8')
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.ok(result.errors.some((line) => /counts\.designs 99/.test(line)))
      assert.ok(result.errors.some((line) => /counts\.synonymGroups 1/.test(line)))
    }

    // 7) 许可缺一方版权 / 规范为空 / 同义词组不合法 / 缺 PROVENANCE。
    {
      const dir = await makeFixture(root, 'docs')
      await writeFile(join(dir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2025 philomelcc\n\nPermission is hereby granted\n', 'utf8')
      await writeFile(join(dir, 'design-guide.zh.md'), '   \n', 'utf8')
      await writeFile(join(dir, 'data', 'synonyms.json'), JSON.stringify([['只有一个'], [], ['a', 1]]), 'utf8')
      await rm(join(dir, 'PROVENANCE.json'))
      const result = await validateLibraryAssets(dir, FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.equal(result.stats.licenseOk, false)
      assert.equal(result.stats.guideBytes, 4)
      assert.ok(result.errors.some((line) => /LICENSE 不是预期的 MIT 全文/.test(line)))
      assert.ok(result.errors.some((line) => /design-guide\.zh\.md 是空文件/.test(line)))
      assert.ok(result.errors.some((line) => /synonyms\.json\[0\]/.test(line)))
      assert.ok(result.errors.some((line) => /synonyms\.json\[1\]/.test(line)))
      assert.ok(result.errors.some((line) => /synonyms\.json\[2\]/.test(line)))
      assert.ok(result.errors.some((line) => /PROVENANCE\.json/.test(line)))
    }

    // 8) 详情字段不合法（prompt 为空）→ 记为错误而不是崩掉。
    {
      const dir = await makeFixture(root, 'bad-detail')
      const detailFile = join(dir, 'data', 'designs', 'gamma.json')
      const detail = JSON.parse(await readFile(detailFile, 'utf8'))
      detail.prompt = ''
      await writeFile(detailFile, JSON.stringify(detail), 'utf8')
      const result = await validateLibraryAssets(dir, { ...FIXTURE_OPTIONS, verifyChecksums: false })
      assert.equal(result.ok, false)
      assert.ok(result.errors.some((line) => /详情不合法 gamma\.json/.test(line)))
    }

    // 9) 目录不存在。
    {
      const result = await validateLibraryAssets(join(root, 'no-such-dir'), FIXTURE_OPTIONS)
      assert.equal(result.ok, false)
      assert.ok(result.errors.some((line) => /找不到资产目录/.test(line)))
    }
  })
})

test('CLI：无参数跑真实资产 exit 0；传入篡改目录 exit 1 且 stdout 是 JSON 报告', async () => {
  const script = join(REPO_ROOT, 'modules/shell/src/host/design-library/validate.ts')

  // 无参数：自动定位源码树资产（cwd 用仓库根）。
  const okRun = await execFileAsync(process.execPath, [script], { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 })
  const okReport = JSON.parse(okRun.stdout)
  assert.equal(okReport.ok, true)
  assert.equal(okReport.stats.indexEntries, 974)
  assert.equal(okReport.stats.checksumsVerified, true)

  // 篡改真实资产的副本（只改索引一条 summary）→ 退出码 1，报告里有 mismatch。
  await withTemp('dsh-dl-val-cli-', async (root) => {
    const copy = join(root, 'assets')
    await cp(REAL_ASSETS, copy, { recursive: true })
    const indexFile = join(copy, 'data', 'index.json')
    const index = JSON.parse(await readFile(indexFile, 'utf8'))
    index.designs[0].summary = '篡改过的说明'
    await writeFile(indexFile, JSON.stringify(index), 'utf8')

    let failure
    try {
      await execFileAsync(process.execPath, [script, copy], { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 })
    } catch (error) {
      failure = error
    }
    assert.ok(failure, '篡改目录应让 CLI 以非 0 退出')
    assert.equal(failure.code, 1)
    const report = JSON.parse(failure.stdout)
    assert.equal(report.ok, false)
    assert.ok(report.stats.mismatched >= 1)
    assert.ok(report.errors.some((line) => /索引与详情不一致/.test(line)))
    assert.ok(report.errors.some((line) => /校验和不匹配 index/.test(line)))
  })
})
