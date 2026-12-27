// modules/shell/test/design-library.library.test.mjs —— 资料服务（读写/并发/持久化/升级/导入）。
//
// 全部用 mkdtemp 临时 home + 合成资产（3 条），不读不写真实 $DSH_HOME、不依赖 3080。
// 断言覆盖：读不落盘、记录文件 0600 与 revision 递增、同 revision 并发只成一个、
// 半写失败旧状态保持、损坏/未知版本记录被跳过、重启恢复、内置库升级后的合并规则、
// 旧插件数据导入（v2 designs/、v1 designs.json、deleted.json）、未审内容只给源码、
// 内置条目 detail 响应不带 demoHtml、批量删除上限与冲突、资产不可用时的 503 / status 200。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DesignLibraryError } from '../src/host/design-library/sanitize.ts'
import { createDesignLibrary } from '../src/host/design-library/library.ts'
import { PREVIEW_CSP, PREVIEW_SANDBOX } from '../src/host/design-library/constants.ts'
import {
  makeDefaultDesigns,
  makeDesign,
  metaOf,
  readRecords,
  writeAssets,
  writeLegacyStore,
} from './helpers/design-library-fixture.mjs'

async function withWorkspace(run) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dl-lib-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function makeLibrary(root, options = {}) {
  const home = join(root, 'home')
  const assets = join(root, 'assets')
  if (options.assets !== false) await writeAssets(assets)
  const warnings = []
  const library = createDesignLibrary({
    homeDir: home,
    assetsDir: options.assetsDir === undefined ? assets : options.assetsDir,
    logger: { warn: (message) => warnings.push(message) },
    ...options.libraryOptions,
  })
  return { home, assets, library, warnings }
}

function rejectsWith(check) {
  return (error) => {
    assert.ok(error instanceof DesignLibraryError, `应抛 DesignLibraryError，实际 ${String(error)}`)
    check(error)
    return true
  }
}

const RECORD_MODE = stat
  ? async (file) => (await stat(file)).mode & 0o777
  : async () => 0o600

test('读路径（list/get/preview/tags/guide/status）不创建用户目录、不写任何文件', async () => {
  await withWorkspace(async (root) => {
    const { home, library } = await makeLibrary(root)
    assert.equal(library.homeDir, home)
    assert.equal(library.userDir, join(home, 'design-library'))
    assert.equal(library.recordsDir, join(home, 'design-library', 'records'))

    const listed = await library.list()
    assert.deepEqual(listed.designs.map((item) => item.id).sort(), ['alpha', 'beta', 'gamma'])
    assert.equal(listed.total, 3)
    assert.equal(listed.libraryTotal, 3)
    assert.equal(listed.mode, 'all')
    for (const item of listed.designs) {
      assert.equal(item.origin, 'builtin')
      assert.equal(item.source, 'builtin')
      assert.equal(item.reviewStatus, 'reviewed')
      assert.equal(item.edited, false)
      assert.equal(item.revision, 0)
      assert.equal('prompt' in item, false)
      assert.equal('demoHtml' in item, false)
    }

    const detail = await library.get('alpha')
    assert.ok(detail)
    assert.equal(detail.design.id, 'alpha')
    assert.equal(detail.design.name, '列表卡片')
    assert.equal(detail.prompt, '实现列表卡片布局：纵向卡片列表。')
    assert.equal('demoHtml' in detail, false, '详情只多 prompt + related，不含 demoHtml')
    assert.equal('demoHtml' in detail.design, false)

    const preview = await library.preview('alpha')
    assert.ok(preview)
    assert.equal(preview.executable, true)
    assert.equal(preview.mode, 'sandboxed-iframe')
    assert.equal(preview.html, '<div class="list-card">列表</div><script>window.__alpha = 1</script>')
    assert.equal(preview.sourceText, null)
    assert.equal(preview.sandbox, PREVIEW_SANDBOX)
    assert.equal(PREVIEW_SANDBOX, 'allow-scripts')
    assert.equal(preview.csp, PREVIEW_CSP)
    assert.match(preview.csp, /default-src 'none'/)
    assert.equal(preview.signals.hasScript, true)
    assert.equal(preview.signals.hasForm, false)
    assert.equal(preview.bytes, Buffer.byteLength(preview.html, 'utf8'))

    const tags = await library.tags()
    assert.deepEqual(tags.map((entry) => entry.tag).sort(), ['加载', '提示', '布局', '弹窗', '列表'].sort())
    assert.equal(tags.find((entry) => entry.tag === '列表').count, 1)

    const guide = await library.guide()
    assert.equal(guide.available, true)
    assert.match(guide.text, /^# 设计规范/)

    const status = await library.status()
    assert.equal(status.visibleTotal, 3)
    assert.equal(status.builtinTotal, 3)
    assert.equal(status.userRecords, 0)
    assert.equal(status.deletions, 0)
    assert.equal(status.assetsAvailable, true)
    assert.equal(status.synonyms, 3)
    assert.equal(status.guideAvailable, true)
    assert.equal(status.importSourceAvailable, false)
    assert.equal(status.importSourcePath, join(home, 'storages', 'ui-design-pro'))
    assert.equal(status.builtinError, undefined)

    assert.equal(existsSync(join(home, 'design-library')), false, '只读不落盘')
    assert.equal(existsSync(join(home, 'storages')), false)
  })
})

test('create：显式/自动 id、字段归一、重名/重 id/非法字段、记录文件 0600 与原子写', async () => {
  await withWorkspace(async (root) => {
    const { home, library, warnings } = await makeLibrary(root)
    assert.deepEqual(warnings, [])

    const created = await library.create({
      id: 'user-one',
      name: '  新卡片  ',
      tags: '布局、列表',
      aliases: '卡片, 新卡片',
      related: 'alpha',
      summary: '  用户新建的卡片  ',
      prompt: '  实现一个用户新建的卡片  ',
      demoHtml: '<div class="user-one">新卡片</div><script>window.__user=1</script>',
      createdAt: 1, // 输入里的时间戳不被信任，由宿主决定
      bogus: 'ignored',
    })
    assert.equal(created.revision, 1)
    assert.equal(created.design.id, 'user-one')
    assert.equal(created.design.name, '新卡片', '名字 trim')
    assert.equal(created.design.origin, 'user')
    assert.equal(created.design.source, 'user')
    assert.equal(created.design.reviewStatus, 'unreviewed')
    assert.equal(created.design.edited, false)
    assert.deepEqual(created.design.tags, ['布局', '列表'])
    assert.deepEqual(created.design.aliases, ['卡片', '新卡片'])
    assert.deepEqual(created.design.related, ['alpha'])
    assert.ok(created.design.createdAt > 1, '时间戳由宿主 now() 决定，输入里的 createdAt 不被采用')
    assert.equal(created.design.createdAt, created.design.updatedAt)

    const recordFile = join(home, 'design-library', 'records', 'user-one.json')
    const record = JSON.parse(await readFile(recordFile, 'utf8'))
    assert.equal(record.version, 1)
    assert.equal(record.id, 'user-one')
    assert.equal(record.deleted, false)
    assert.equal(record.base, 'user')
    assert.equal(record.revision, 1)
    assert.equal(record.design.name, '新卡片')
    assert.equal(record.design.demoHtml, '<div class="user-one">新卡片</div><script>window.__user=1</script>')
    assert.equal(record.createdAt, record.updatedAt)
    assert.equal(await RECORD_MODE(recordFile), 0o600, '记录文件 0600')
    const names = await readdir(join(home, 'design-library', 'records'))
    assert.deepEqual(names, ['user-one.json'], '不留 tmp 之类残留文件')

    // 自动 id：不传 id 时生成合法且唯一的 id。
    const autoA = await library.create({ name: '自动一号', prompt: 'p1', demoHtml: '<div>1</div>' })
    const autoB = await library.create({ name: '自动二号', prompt: 'p2', demoHtml: '<div>2</div>' })
    assert.match(autoA.design.id, /^[A-Za-z0-9][A-Za-z0-9._-]*$/)
    assert.notEqual(autoA.design.id, autoB.design.id)
    assert.equal(autoA.revision, 1)
    assert.equal(autoB.revision, 1)

    // 列表/详情/预览：用户内容一律未审、只能看源码。
    const listed = await library.list({ limit: 50 })
    const userMeta = listed.designs.find((item) => item.id === 'user-one')
    assert.equal(userMeta.origin, 'user')
    assert.equal(userMeta.reviewStatus, 'unreviewed')
    assert.equal(userMeta.revision, 1)

    const preview = await library.preview('user-one')
    assert.equal(preview.executable, false)
    assert.equal(preview.mode, 'source')
    assert.equal(preview.html, null)
    assert.equal(preview.sourceText, '<div class="user-one">新卡片</div><script>window.__user=1</script>')
    assert.equal(preview.sandbox, null)
    assert.equal(preview.csp, null)
    assert.equal(preview.reviewStatus, 'unreviewed')
    assert.equal(preview.signals.hasScript, true)

    // 重名（大小写/空白归一后）→ duplicate-name；重 id → id-exists。
    await assert.rejects(
      () => library.create({ id: 'other', name: '列表卡片', prompt: 'p', demoHtml: '<div>x</div>' }),
      rejectsWith((error) => {
        assert.equal(error.code, 'duplicate-name')
        assert.equal(error.status, 409)
      }),
    )
    await assert.rejects(
      () => library.create({ id: 'user-one', name: '不冲突的名字', prompt: 'p', demoHtml: '<div>x</div>' }),
      rejectsWith((error) => {
        assert.equal(error.code, 'id-exists')
        assert.equal(error.status, 409)
      }),
    )
    await assert.rejects(
      () => library.create({ id: 'alpha', name: '不冲突的名字', prompt: 'p', demoHtml: '<div>x</div>' }),
      rejectsWith((error) => error.code === 'id-exists'),
    )

    // 非法字段。
    const bad = async (input, code) => {
      await assert.rejects(() => library.create(input), rejectsWith((error) => assert.equal(error.code, code)))
    }
    await bad({ name: '合法名', prompt: 'p' }, 'invalid-field') // 缺 demoHtml
    await bad({ name: '合法名', demoHtml: '<div>x</div>' }, 'invalid-field') // 缺 prompt
    await bad({ prompt: 'p', demoHtml: '<div>x</div>' }, 'invalid-field') // 缺 name
    await bad({ name: '  ', prompt: 'p', demoHtml: '<div>x</div>' }, 'invalid-field')
    await bad({ id: 'a/b', name: '合法名2', prompt: 'p', demoHtml: '<div>x</div>' }, 'invalid-id')
    await bad({ id: '../evil', name: '合法名3', prompt: 'p', demoHtml: '<div>x</div>' }, 'invalid-id')
    await bad({ id: 'x'.repeat(81), name: '合法名4', prompt: 'p', demoHtml: '<div>x</div>' }, 'invalid-id')
    await bad({ name: '合法名5', prompt: 'p', demoHtml: '<div>x</div>', tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }, 'too-many-items')
    await bad({ name: '合法名6', prompt: 'p', demoHtml: '<div>x</div>', tags: ['x'.repeat(21)] }, 'field-too-large')
    await bad({ name: 'x'.repeat(61), prompt: 'p', demoHtml: '<div>x</div>' }, 'field-too-large')
    await bad({ name: '合法名7', prompt: 'x'.repeat(32769), demoHtml: '<div>x</div>' }, 'field-too-large')
    await bad({ name: '合法名8', prompt: 'p', demoHtml: 'x'.repeat(409601) }, 'demo-too-large')
    await bad({ name: '合法名9', prompt: 'p', demoHtml: '   ' }, 'invalid-field')

    // 失败后没有留下半截记录。
    const finalNames = (await readdir(join(home, 'design-library', 'records'))).sort()
    assert.deepEqual(finalNames, ['user-one.json', `${autoA.design.id}.json`, `${autoB.design.id}.json`].sort())
  })
})

test('update：修改内置条目变未审、revision 递增、expectedRevision 冲突、related/name 校验', async () => {
  await withWorkspace(async (root) => {
    const { home, library } = await makeLibrary(root)

    // 不匹配的 revision → 409，details 带当前 revision（调和用）。
    await assert.rejects(
      () => library.update('alpha', { summary: '新说明' }, { expectedRevision: 5 }),
      rejectsWith((error) => {
        assert.equal(error.code, 'revision-conflict')
        assert.equal(error.status, 409)
        assert.equal(error.details.currentRevision, 0)
        assert.match(error.message, /当前是 0/)
      }),
    )

    // expectedRevision 传字符串数字也接受。
    const edited = await library.update('alpha', { summary: '用户改写的说明', tags: ['布局'] }, { expectedRevision: '0' })
    assert.equal(edited.revision, 1)
    assert.equal(edited.design.origin, 'builtin')
    assert.equal(edited.design.source, 'user')
    assert.equal(edited.design.reviewStatus, 'unreviewed')
    assert.equal(edited.design.edited, true)
    assert.equal(edited.design.summary, '用户改写的说明')
    assert.deepEqual(edited.design.tags, ['布局'])
    assert.equal(edited.design.name, '列表卡片', '没传的字段保留')
    assert.equal(edited.design.createdAt, 1797000000000, 'createdAt 保留内置原值')

    const recordFile = join(home, 'design-library', 'records', 'alpha.json')
    const record = JSON.parse(await readFile(recordFile, 'utf8'))
    assert.equal(record.version, 1)
    assert.equal(record.base, 'builtin')
    assert.equal(record.revision, 1)
    assert.equal(record.deleted, false)
    assert.equal(record.design.summary, '用户改写的说明')
    assert.match(record.design.prompt, /实现列表卡片布局/, 'patch 不带 prompt 时保留内置 prompt')
    assert.equal(record.design.createdAt, 1797000000000)
    assert.equal(await RECORD_MODE(recordFile), 0o600)

    // 改过的内置条目在 get 里：原 id、未审、rev 1、详情仍含内置 prompt + related 解析。
    const detail = await library.get('alpha')
    assert.equal(detail.design.reviewStatus, 'unreviewed')
    assert.equal(detail.design.revision, 1)
    assert.equal(detail.prompt, '实现列表卡片布局：纵向卡片列表。')
    assert.equal(detail.related[0].ref, 'beta')
    assert.equal(detail.related[0].resolved, true)
    assert.equal(detail.related[0].id, 'beta')

    // 改过的内置条目不能可执行：preview 退回源码。
    const preview = await library.preview('alpha')
    assert.equal(preview.executable, false)
    assert.equal(preview.html, null)
    assert.equal(preview.sourceText, '<div class="list-card">列表</div><script>window.__alpha = 1</script>')

    // 第二次修改（expectedRevision 1）。
    const editedAgain = await library.update('alpha', { hint: '换提示' }, { expectedRevision: 1 })
    assert.equal(editedAgain.revision, 2)
    assert.equal(editedAgain.design.hint, '换提示')
    assert.equal(editedAgain.design.summary, '用户改写的说明', '第二次 patch 合并到当前设计上，不丢第一次的修改')

    // 按名字也能更新（名字唯一）。
    const byName = await library.update('弹窗提示', { summary: '按名字改的说明' })
    assert.equal(byName.design.id, 'beta')
    assert.equal(byName.revision, 1)

    // 非法 patch：不能改成别人的名字；字段校验照常。
    await assert.rejects(
      () => library.update('gamma', { name: '列表卡片' }),
      rejectsWith((error) => error.code === 'duplicate-name'),
    )
    await assert.rejects(
      () => library.update('gamma', { prompt: '' }),
      rejectsWith((error) => error.code === 'invalid-field'),
    )
    await assert.rejects(
      () => library.update('不存在', { summary: 'x' }),
      rejectsWith((error) => error.code === 'not-found'),
    )
    await assert.rejects(
      () => library.update('gamma', { summary: 'x' }, { expectedRevision: 'abc' }),
      rejectsWith((error) => error.code === 'invalid-field'),
    )
    await assert.rejects(
      () => library.update('gamma', { summary: 'x' }, { expectedRevision: -1 }),
      rejectsWith((error) => error.code === 'invalid-field'),
    )
  })
})

test('并发：同 revision 只有一个成功；无 expectedRevision / 不同 id 的串行写入全部保留', async () => {
  await withWorkspace(async (root) => {
    const { library } = await makeLibrary(root)

    // 同一个 revision 的两个并发更新：一个成功、一个 409。
    const results = await Promise.allSettled([
      library.update('alpha', { summary: '并发 A' }, { expectedRevision: 0 }),
      library.update('alpha', { summary: '并发 B' }, { expectedRevision: 0 }),
    ])
    const fulfilled = results.filter((entry) => entry.status === 'fulfilled')
    const rejected = results.filter((entry) => entry.status === 'rejected')
    assert.equal(fulfilled.length, 1, '只有一个并发写成功')
    assert.equal(rejected.length, 1)
    assert.equal(rejected[0].reason.code, 'revision-conflict')
    const finalDetail = await library.get('alpha')
    assert.equal(finalDetail.design.revision, 1)
    assert.equal(finalDetail.design.summary, fulfilled[0].value.design.summary)

    // 无 expectedRevision 的 5 个并发更新：串行化后全部成功、revision 1→6，最后一次生效。
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, index) => library.update('alpha', { hint: `hint-${index}` })),
    )
    assert.deepEqual(burst.map((entry) => entry.revision), [2, 3, 4, 5, 6])
    const after = await library.get('alpha')
    assert.equal(after.design.revision, 6)
    assert.equal(after.design.hint, 'hint-4')
    const record = JSON.parse(await readFile(join(root, 'home', 'design-library', 'records', 'alpha.json'), 'utf8'))
    assert.equal(record.revision, 6)
    assert.equal(record.design.hint, 'hint-4')

    // 不同 id 并发创建：都成功，记录都在。
    const created = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        library.create({ name: `并发新建 ${index}`, prompt: 'p', demoHtml: '<div>x</div>' }),
      ),
    )
    assert.equal(new Set(created.map((entry) => entry.design.id)).size, 4)
    const records = await readRecords(join(root, 'home'))
    assert.equal(records.size, 5, 'alpha 记录 + 4 条新建记录')
  })
})

test('半写失败：旧记录保持、内存状态不变、不留 tmp；重试成功', async () => {
  await withWorkspace(async (root) => {
    const home = join(root, 'home')
    const assets = join(root, 'assets')
    await writeAssets(assets)

    // 先正常建一条用户记录（rev 1）。
    const healthy = createDesignLibrary({ homeDir: home, assetsDir: assets })
    const created = await healthy.create({
      id: 'user-half',
      name: '半写对象',
      summary: '旧说明',
      prompt: 'p0',
      demoHtml: '<div>0</div>',
    })
    assert.equal(created.revision, 1)
    const recordFile = join(home, 'design-library', 'records', 'user-half.json')
    const before = await readFile(recordFile, 'utf8')

    // 再建一个库实例：写之前 beforeRename 抛错（模拟写一半退出）。
    let failNext = true
    const failing = createDesignLibrary({
      homeDir: home,
      assetsDir: assets,
      beforeRename: () => {
        if (failNext) {
          failNext = false
          throw new Error('simulated crash before rename')
        }
      },
    })

    await assert.rejects(
      () => failing.update('user-half', { summary: '写失败的新说明' }, { expectedRevision: 1 }),
      /simulated crash before rename/,
    )
    // 旧文件原样保留；内存里也还是旧的 rev 1。
    assert.equal(await readFile(recordFile, 'utf8'), before)
    const stillOld = await failing.get('user-half')
    assert.equal(stillOld.design.revision, 1)
    assert.equal(stillOld.design.summary, '旧说明')
    assert.equal(
      (await readdir(join(home, 'design-library', 'records'))).filter((name) => name.includes('tmp')).length,
      0,
      '失败不残留 tmp 文件',
    )

    // 新建一个全新库实例：读盘恢复旧状态（说明写没落盘）。
    const reopened = createDesignLibrary({ homeDir: home, assetsDir: assets })
    const persisted = await reopened.get('user-half')
    assert.equal(persisted.design.revision, 1)
    assert.equal(persisted.design.summary, '旧说明')

    // 重试（不抛了）成功，revision 从 1 升到 2。
    const retried = await failing.update('user-half', { summary: '重试成功的说明' }, { expectedRevision: 1 })
    assert.equal(retried.revision, 2)
    const after = JSON.parse(await readFile(recordFile, 'utf8'))
    assert.equal(after.revision, 2)
    assert.equal(after.design.summary, '重试成功的说明')
  })
})

test('重启与损坏记录：新版实例恢复编辑/删除；坏 JSON、未知 version、id 不符、隐藏/临时文件都被跳过', async () => {
  await withWorkspace(async (root) => {
    const { home, assets, library, warnings } = await makeLibrary(root)
    await library.update('alpha', { summary: '重启后要还在' }, { expectedRevision: 0 })
    await library.remove('beta', { expectedRevision: 0 })
    await library.create({ id: 'mine', name: '我的设计', prompt: 'p', demoHtml: '<div>mine</div>' })
    assert.deepEqual(warnings, [])

    // 往记录目录塞坏文件：坏 JSON、未知 version、id 与文件名不符、隐藏文件、tmp 文件、id 非法。
    const recordsDir = join(home, 'design-library', 'records')
    await writeFile(join(recordsDir, 'broken.json'), '{not json')
    await writeFile(
      join(recordsDir, 'future.json'),
      JSON.stringify({ version: 99, id: 'future', deleted: false, base: 'user', revision: 1, createdAt: 1, updatedAt: 1, design: makeDesign({ id: 'future' }) }),
    )
    await writeFile(
      join(recordsDir, 'mismatch.json'),
      JSON.stringify({ version: 1, id: 'other-id', deleted: true, base: 'user', revision: 1, createdAt: 1, updatedAt: 1 }),
    )
    await writeFile(join(recordsDir, '.hidden.json'), '{}')
    await writeFile(join(recordsDir, 'mine.json.123.abc.tmp'), '{}')
    await writeFile(join(recordsDir, 'not-valid!.json'), '{}')

    const restored = createDesignLibrary({
      homeDir: home,
      assetsDir: assets,
      logger: { warn: (message) => warnings.push(message) },
    })
    const listed = await restored.list({ limit: 50 })
    assert.deepEqual(listed.designs.map((item) => item.id).sort(), ['alpha', 'gamma', 'mine'])

    const alpha = await restored.get('alpha')
    assert.equal(alpha.design.revision, 1)
    assert.equal(alpha.design.summary, '重启后要还在')
    assert.equal('beta' in Object.fromEntries(listed.designs.map((item) => [item.id, true])), false, '删除标记跨重启生效')
    assert.equal(await restored.get('beta'), null)
    assert.equal(await restored.get('弹窗提示'), null, '名字查找也不该看到已删除的')
    const mine = await restored.get('mine')
    assert.equal(mine.design.origin, 'user')
    assert.equal(mine.design.revision, 1)
    assert.equal(mine.prompt, 'p')

    const status = await restored.status()
    assert.equal(status.userRecords, 2, '只数合法且未删的记录：alpha、mine（beta 是墓碑，记在 deletions）')
    assert.equal(status.deletions, 1)

    assert.ok(warnings.length >= 4, `坏记录应被 warn：${warnings.join(' | ')}`)
    assert.ok(warnings.some((line) => /broken\.json/.test(line)))
    assert.ok(warnings.some((line) => /future\.json/.test(line)))
    assert.ok(warnings.some((line) => /mismatch\.json/.test(line)))
  })
})

test('内置库升级：用户编辑仍覆盖、删除仍墓碑、新内置出现、用户自己的记录保留', async () => {
  await withWorkspace(async (root) => {
    const { home, assets, library } = await makeLibrary(root)
    await library.update('alpha', { summary: '用户版本' }, { expectedRevision: 0 })
    await library.remove('beta', { expectedRevision: 0 })
    await library.create({ id: 'mine', name: '我的设计', prompt: 'p', demoHtml: '<div>mine</div>' })

    // 模拟上游资产升级（同一 assetsDir 重写）：alpha 改内置说明、beta 改内置说明、新增 delta、删掉 gamma。
    const [alpha, beta] = makeDefaultDesigns()
    await writeAssets(assets, {
      designs: [
        makeDesign({ ...alpha, summary: 'V2 内置说明' }),
        makeDesign({ ...beta, summary: 'V2 内置说明' }),
        makeDesign({ id: 'delta', name: '新增内置', tags: ['新增'], aliases: [], summary: 'V2 新加的设计', usage: '新场景', caution: '无', hint: '点一下', related: [], prompt: '实现 delta', demoHtml: '<div class="delta">新</div>', createdAt: 1797000001000, updatedAt: 1797000001000 }),
      ],
    })

    const upgraded = createDesignLibrary({ homeDir: home, assetsDir: assets })
    const listed = await upgraded.list({ limit: 50 })
    assert.deepEqual(listed.designs.map((item) => item.id).sort(), ['alpha', 'delta', 'mine'])
    assert.equal(listed.total, 3, 'alpha（被用户改写）+ delta（新内置）+ mine（用户自建）')
    assert.equal(listed.libraryTotal, 3, 'libraryTotal 是当前内置库总数（alpha、beta、delta）')

    // 用户编辑覆盖新版内置（仍是用户的说明，rev 1）。
    const alphaAfter = await upgraded.get('alpha')
    assert.equal(alphaAfter.design.summary, '用户版本')
    assert.equal(alphaAfter.design.revision, 1)
    assert.equal(alphaAfter.design.origin, 'builtin')
    assert.equal(alphaAfter.design.source, 'user')

    // 已删条目仍删掉（即使新版内置里还有）。
    assert.equal(await upgraded.get('beta'), null)
    assert.equal(await upgraded.get('gamma'), null, '新版内置里删掉了 gamma，但旧的墓碑记录还在也不显示')

    // 新内置条目可见、已审。
    const delta = await upgraded.get('delta')
    assert.equal(delta.design.reviewStatus, 'reviewed')
    assert.equal(delta.design.origin, 'builtin')
    assert.equal(delta.design.source, 'builtin')
    assert.equal(delta.prompt, '实现 delta')

    // 用户自建记录仍在（哪怕它不在内置库）。
    const mine = await upgraded.get('mine')
    assert.equal(mine.design.name, '我的设计')
    assert.equal(mine.design.origin, 'user')

    // delta 的名字查找/标签统计来自新内置。
    assert.ok((await upgraded.tags()).some((entry) => entry.tag === '新增'))
  })
})

test('删除与批量删除：tombstone、墓碑 id 可复用/复活、批量上限 200、missing/conflicts 汇报', async () => {
  await withWorkspace(async (root) => {
    const { home, library } = await makeLibrary(root)

    // 删内置条目：写墓碑（deleted:true、无 design），名字释放。
    const removed = await library.remove('beta', { expectedRevision: 0 })
    assert.equal(removed.id, 'beta')
    assert.equal(removed.name, '弹窗提示')
    assert.equal(removed.revision, 1)
    const tomb = JSON.parse(await readFile(join(home, 'design-library', 'records', 'beta.json'), 'utf8'))
    assert.equal(tomb.deleted, true)
    assert.equal(tomb.version, 1)
    assert.equal(tomb.revision, 1)
    assert.equal('design' in tomb, false, '墓碑不带 design')
    assert.equal('demoHtml' in tomb, false)
    assert.equal(await RECORD_MODE(join(home, 'design-library', 'records', 'beta.json')), 0o600)

    assert.equal(await library.get('beta'), null)
    assert.equal(await library.preview('beta'), null)
    assert.equal(await library.list({ q: '弹窗' }).then((r) => r.designs.some((item) => item.id === 'beta')), false)

    // 已删再删 → not-found；旧 revision 删 → 先报 409 还是 not-found？已删不在可见集 → not-found。
    await assert.rejects(() => library.remove('beta'), rejectsWith((error) => error.code === 'not-found'))

    // 墓碑 id 可复活：显式 id + 原名字；revision 从墓碑的 1 → 2。
    const revived = await library.create({
      id: 'beta',
      name: '弹窗提示',
      summary: '复活的新设计',
      prompt: 'p-beta',
      demoHtml: '<div class="revived">复活</div>',
    })
    assert.equal(revived.revision, 2)
    assert.equal(revived.design.origin, 'builtin', 'id 仍在内置库，origin 按实时内置库判定')
    assert.equal(revived.design.reviewStatus, 'unreviewed')
    assert.equal(revived.design.revision, 2)
    const revivedDetail = await library.get('beta')
    assert.equal(revivedDetail.prompt, 'p-beta')
    const revivedPreview = await library.preview('beta')
    assert.equal(revivedPreview.executable, false, '复活后是用户内容，不可执行')

    // 批量删除：冲突、缺失、正常各自汇报。
    await library.update('alpha', { summary: '先改一次' }, { expectedRevision: 0 }) // alpha rev 1
    const batch = await library.removeMany([
      { id: '加载转圈', expectedRevision: 0 }, // 名字 + 当前 revision → 正常（gamma rev 1）
      { id: 'alpha', expectedRevision: 0 }, // 旧 revision → 冲突
      { id: 'nope' }, // 缺失
      { id: 'beta' }, // 用户复活条目 → 正常（无 expectedRevision，写当前 revision）
      { id: 'gamma' }, // 本批已删过 → 当缺失处理，不重复写墓碑
    ])
    assert.deepEqual(batch.deleted.map((entry) => entry.id).sort(), ['beta', 'gamma'])
    assert.deepEqual(batch.missing, ['nope', 'gamma'])
    assert.equal(batch.conflicts.length, 1)
    assert.equal(batch.conflicts[0].id, 'alpha')
    assert.equal(batch.conflicts[0].currentRevision, 1)
    assert.equal(batch.deleted.find((entry) => entry.id === 'gamma').revision, 1)
    assert.equal(batch.deleted.find((entry) => entry.id === 'beta').revision, 3, '复活后 rev 2 → 删到 3')

    // 冲突项没有被删掉（alpha 仍是 rev 1）。
    const alphaStill = await library.get('alpha')
    assert.equal(alphaStill.design.revision, 1)
    assert.equal(alphaStill.design.summary, '先改一次')

    // 批量上限 200 与非法输入。
    await assert.rejects(
      () => library.removeMany(Array.from({ length: 201 }, (_, i) => ({ id: `x${i}` }))),
      rejectsWith((error) => error.code === 'batch-too-large' && error.status === 400),
    )
    await assert.rejects(
      () => library.removeMany([]),
      rejectsWith((error) => error.code === 'invalid-request'),
    )
    await assert.rejects(
      () => library.removeMany('alpha'),
      rejectsWith((error) => error.code === 'invalid-request'),
    )
    // 有墓碑的用户自建条目也删得掉（当前 revision 来自记录）。
    await library.create({ id: 'mine', name: '我的设计', prompt: 'p', demoHtml: '<div>m</div>' })
    const userDeleted = await library.removeMany([{ id: 'mine', expectedRevision: 1 }])
    assert.equal(userDeleted.deleted.length, 1)
    assert.equal(userDeleted.deleted[0].revision, 2)
  })
})

test('import：旧库 v2（designs/ + deleted.json）与 v1（designs.json 单文件）、跳过规则与 overwrite', async () => {
  await withWorkspace(async (root) => {
    const { home, library } = await makeLibrary(root)

    // 还没有旧库目录 → 404。
    await assert.rejects(
      () => library.importLegacy(),
      rejectsWith((error) => error.code === 'import-source-missing' && error.status === 404),
    )
    assert.equal((await library.status()).importSourceAvailable, false)

    // 先有一条用户记录（后续验证 skippedExisting / overwrite）。
    await library.create({ id: 'user-one', name: '用户自己的', summary: '原说明', prompt: 'p-u', demoHtml: '<div>u</div>' })

    // 造旧库：alpha 与内置完全相同（只差 prompt/demo 外的时间戳）、beta 被旧库改过、
    // delta 是旧库新增、user-one 在旧库被改、deleted 里删 gamma + 一个不存在的 id。
    const [alpha, beta] = makeDefaultDesigns()
    const legacyAlpha = makeDesign({ ...alpha, updatedAt: 1795000000000 })
    const legacyBeta = makeDesign({ ...beta, summary: '旧库改过的弹窗', updatedAt: 1795000000000 })
    const legacyDelta = makeDesign({
      id: 'legacy-only',
      name: '旧库新增',
      tags: ['旧库'],
      aliases: [],
      summary: '只在旧库里的设计',
      usage: '迁移',
      caution: '无',
      hint: '无',
      related: [],
      prompt: '实现旧库新增',
      demoHtml: '<div class="legacy">旧库</div>',
      createdAt: 1795000000000,
      updatedAt: 1795000000000,
    })
    const legacyUser = makeDesign({
      id: 'user-one',
      name: '用户自己的',
      summary: '旧库版本说明',
      prompt: 'p-u2',
      demoHtml: '<div>u2</div>',
      createdAt: 1795000000000,
      updatedAt: 1795000000000,
    })
    const legacyDir = await writeLegacyStore(home, {
      designs: [legacyAlpha, legacyBeta, legacyDelta, legacyUser],
      deleted: [
        { id: 'gamma', name: '加载转圈' },
        { id: 'ghost', name: '不存在的' },
      ],
    })

    // 旧库只读测试：导入前后旧库文件字节不变。
    const legacySnapshot = await readFile(join(legacyDir, 'index.json'), 'utf8')

    const imported = await library.importLegacy()
    assert.equal(imported.source, 'ui-design-pro')
    assert.equal(imported.sourcePath, legacyDir)
    assert.equal(imported.totalLegacy, 4)
    assert.equal(imported.imported, 2, 'beta + legacy-only')
    assert.equal(imported.overwritten, 0)
    assert.equal(imported.skippedIdentical, 1, 'alpha 与内置完全相同')
    assert.equal(imported.skippedExisting, 1, 'user-one 已有记录，不覆盖')
    assert.equal(imported.deleted, 1, 'gamma 写墓碑；ghost 既非内置也无记录 → 跳过')
    assert.equal(imported.skippedInvalid, 0)

    assert.equal(await readFile(join(legacyDir, 'index.json'), 'utf8'), legacySnapshot, '导入不修改旧库')
    assert.equal((await library.status()).importSourceAvailable, true)

    // alpha 仍是内置已审（identical 跳过）；beta 变成未审的用户内容（rev 1）。
    assert.equal((await library.get('alpha')).design.reviewStatus, 'reviewed')
    const betaAfter = await library.get('beta')
    assert.equal(betaAfter.design.summary, '旧库改过的弹窗')
    assert.equal(betaAfter.design.reviewStatus, 'unreviewed')
    assert.equal(betaAfter.design.revision, 1)
    // legacy-only 以用户来源进来。
    const deltaAfter = await library.get('legacy-only')
    assert.equal(deltaAfter.design.origin, 'user')
    assert.equal(deltaAfter.design.name, '旧库新增')
    assert.equal(deltaAfter.prompt, '实现旧库新增')
    // gamma 被墓碑删除。
    assert.equal(await library.get('gamma'), null)
    // user-one 保留当前版本（没被旧库覆盖）。
    const userAfter = await library.get('user-one')
    assert.equal(userAfter.design.summary, '原说明')
    assert.equal(userAfter.design.revision, 1)

    // overwrite:true：只覆盖已有且非墓碑的记录。旧库再次导入时：
    //   alpha 与内置相同 → skippedIdentical；beta / legacy-only / user-one 已有记录 → overwritten；
    //   gamma 已是墓碑 → 继续跳过（不重复计数）。
    const again = await library.importLegacy({ overwrite: true })
    assert.equal(again.skippedExisting, 0)
    assert.equal(again.skippedIdentical, 1)
    assert.equal(again.overwritten, 3)
    assert.equal(again.imported, 0)
    assert.equal(again.deleted, 0)
    const betaAgain = await library.get('beta')
    assert.equal(betaAgain.design.revision, 2)
    const userAgain = await library.get('user-one')
    assert.equal(userAgain.design.summary, '旧库版本说明')
    assert.equal(userAgain.design.revision, 2)
    assert.equal(userAgain.prompt, 'p-u2')
    assert.equal(await library.get('gamma'), null)

    // 空旧库目录（只有 deleted.json、无设计）→ import-source-empty 404。
    await writeLegacyStore(home, { designs: [], deleted: [], v1SingleFile: true })
    // v1 单文件：先清掉 v2 的 designs 目录再测。
    await rm(join(home, 'storages', 'ui-design-pro', 'designs'), { recursive: true, force: true })
    await assert.rejects(
      () => library.importLegacy(),
      rejectsWith((error) => error.code === 'import-source-empty' && error.status === 404),
    )
    await writeLegacyStore(home, {
      designs: [
        makeDesign({
          id: 'v1-one',
          name: 'v1 旧设计',
          tags: ['旧库'],
          aliases: [],
          summary: 'v1 单文件里的设计',
          usage: '迁移',
          caution: '无',
          hint: '无',
          related: [],
          prompt: '实现 v1',
          demoHtml: '<div class="v1">v1</div>',
          createdAt: 1795000000000,
          updatedAt: 1795000000000,
        }),
      ],
      deleted: [],
      v1SingleFile: true,
    })
    const v1 = await library.importLegacy()
    assert.equal(v1.imported, 1)
    assert.equal(v1.sourcePath, join(home, 'storages', 'ui-design-pro'))
    const v1Detail = await library.get('v1-one')
    assert.equal(v1Detail.design.name, 'v1 旧设计')
    assert.equal(v1Detail.design.origin, 'user')

    // 非法/损坏的旧设计条目 → skippedInvalid，不阻断其它条目。
    await rm(join(home, 'storages', 'ui-design-pro'), { recursive: true, force: true })
    await writeLegacyStore(home, {
      designs: [
        makeDesign({ id: 'bad-legacy', name: '坏条目', prompt: '', demoHtml: '<div>x</div>' }),
        makeDesign({ id: 'good-legacy', name: '好条目', summary: '合法', prompt: 'p', demoHtml: '<div>x</div>' }),
      ],
      deleted: [],
    })
    const mixed = await library.importLegacy()
    assert.equal(mixed.skippedInvalid, 1)
    assert.equal(mixed.imported, 1)
    assert.ok(await library.get('good-legacy'))
    assert.equal(await library.get('bad-legacy'), null)
  })
})

test('related 解析（id / 名字 / 解析不到）与详情形状、status 与资产不可用路径', async () => {
  await withWorkspace(async (root) => {
    const { home, library } = await makeLibrary(root)
    // beta.related = ['alpha', '不存在的引用']
    const beta = await library.get('beta')
    assert.equal(beta.related.length, 2)
    assert.deepEqual(beta.related[0], { ref: 'alpha', resolved: true, id: 'alpha', name: '列表卡片' })
    assert.deepEqual(beta.related[1], { ref: '不存在的引用', resolved: false })

    // 详情没有 demoHtml 键（JSON 层也没有）。
    assert.equal('demoHtml' in beta, false)
    assert.equal('demoHtml' in beta.design, false)
    assert.equal(JSON.stringify(beta).includes('demoHtml'), false)

    // 按名字查找（精确 + 忽略大小写）。
    const byName = await library.get('弹窗提示')
    assert.equal(byName.design.id, 'beta')
    assert.equal(await library.get('ALPHA'), null, 'id 不忽略大小写，且没有这个名字')

    // 预览：外链/内联事件信号。
    const preview = await library.preview('beta')
    assert.equal(preview.signals.hasScript, false)
    assert.equal(preview.signals.externalUrls.includes('https://example.com/x'), true)
    assert.equal(preview.executable, true)

    // 资产不可用：list/get 都 503；status 仍返回 200 式对象（带 builtinError），读不落盘。
    const broken = createDesignLibrary({ homeDir: home, assetsDir: null })
    await assert.rejects(
      () => broken.list(),
      rejectsWith((error) => error.code === 'library-unavailable' && error.status === 503),
    )
    await assert.rejects(
      () => broken.get('alpha'),
      rejectsWith((error) => error.code === 'library-unavailable' && error.status === 503),
    )
    const brokenStatus = await broken.status()
    assert.equal(brokenStatus.assetsAvailable, false)
    assert.equal(typeof brokenStatus.builtinError, 'string')
    assert.ok(brokenStatus.builtinError.length > 0)
    assert.equal(brokenStatus.visibleTotal, 0)
    assert.equal(brokenStatus.builtinTotal, 0)
    // 内置不可用时仍可读《设计规范》失败态；不抛。
    const brokenGuide = await broken.guide()
    assert.equal(brokenGuide.available, false)
    assert.equal(brokenGuide.text, '')
    // 没有任何文件被写出来。
    assert.equal(existsSync(join(home, 'design-library')), false)
  })
})

test('无资产目录（assetsDir 指向不存在的目录）与创建/更新输入的时间戳都由宿主决定', async () => {
  await withWorkspace(async (root) => {
    const home = join(root, 'home')
    const missing = join(root, 'no-such-assets')
    const library = createDesignLibrary({ homeDir: home, assetsDir: missing })
    await assert.rejects(
      () => library.list(),
      rejectsWith((error) => error.code === 'library-unavailable' && error.status === 503),
    )
    const status = await library.status()
    assert.equal(status.assetsAvailable, false)
    assert.ok(status.builtinError)
    assert.equal(status.visibleTotal, 0)
  })
})
