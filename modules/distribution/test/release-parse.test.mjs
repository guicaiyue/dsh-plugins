// 检查更新的解析：用假的 Release 清单锁住版本化 tag / stable alias / 草稿 / 预发布 /
// 资产地址兜底 / 元数据兜底，以及多插件取最新时的平局规则。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectLatestReleases, latestFromRelease } from '../src/shared/releases.ts'

const REPO = 'guicaiyue/dsh-plugins'
const ENTRY = { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' }
const HORON = { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' }

function asset(tag, name, extra = {}) {
  return {
    name,
    browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
    size: 1234,
    updated_at: '2026-12-18T00:00:00Z',
    ...extra,
  }
}

function release(tag, assets, extra = {}) {
  return {
    id: tag.length,
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
    published_at: '2026-12-18T00:00:00Z',
    assets,
    ...extra,
  }
}

test('versioned tag：优先版本化资产，候选字段完整', () => {
  const tag = 'dsh-leftpanel-v1.2.3'
  const rel = release(
    tag,
    [
      asset(tag, 'dsh-leftpanel.tgz'),
      asset(tag, 'dsh-leftpanel-1.2.3.tgz', { size: 2048, updated_at: '2026-12-19T00:00:00Z' }),
    ],
    {
      id: 77,
      published_at: '2026-12-18T01:00:00Z',
      html_url: 'https://github.com/guicaiyue/dsh-plugins/releases/tag/x',
    },
  )
  const candidate = latestFromRelease(rel, ENTRY, { repo: REPO })
  assert.equal(candidate.version, '1.2.3')
  assert.equal(candidate.prerelease, false)
  assert.equal(candidate.tag, tag)
  assert.equal(candidate.assetName, 'dsh-leftpanel-1.2.3.tgz')
  assert.equal(
    candidate.assetUrl,
    `https://github.com/${REPO}/releases/download/${tag}/dsh-leftpanel-1.2.3.tgz`,
  )
  assert.equal(candidate.assetSize, 2048)
  assert.equal(candidate.releaseUrl, 'https://github.com/guicaiyue/dsh-plugins/releases/tag/x')
  assert.equal(candidate.releaseId, 77)
  // asset.updated_at 优先于 release.published_at
  assert.equal(candidate.publishedAt, '2026-12-19T00:00:00Z')
  assert.equal(candidate.updatedAt, '2026-12-19T00:00:00Z')
  assert.equal(candidate.versionedTag, true)
})

test('versioned tag：只有稳定别名资产时兜底；没有可用资产返回 null', () => {
  const tag = 'dsh-leftpanel-v1.2.3'
  const onlyAlias = latestFromRelease(release(tag, [asset(tag, 'dsh-leftpanel.tgz')]), ENTRY)
  assert.equal(onlyAlias.assetName, 'dsh-leftpanel.tgz')
  assert.equal(onlyAlias.version, '1.2.3')
  assert.equal(latestFromRelease(release(tag, []), ENTRY), null)
  assert.equal(latestFromRelease(release(tag, [asset(tag, 'other-1.2.3.tgz')]), ENTRY), null)
})

test('versioned tag：预发布默认跳过、非法版本/草稿/别的目录都返回 null', () => {
  const preTag = 'dsh-leftpanel-v2.0.0-rc.1'
  const pre = release(preTag, [asset(preTag, 'dsh-leftpanel-2.0.0-rc.1.tgz')])
  assert.equal(latestFromRelease(pre, ENTRY), null)
  const allowed = latestFromRelease(pre, ENTRY, { allowPrerelease: true })
  assert.equal(allowed.version, '2.0.0-rc.1')
  assert.equal(allowed.prerelease, true)

  assert.equal(
    latestFromRelease(release('dsh-leftpanel-vnot-a-version', [asset('x', 'dsh-leftpanel.tgz')]), ENTRY),
    null,
  )
  assert.equal(
    latestFromRelease(
      release('dsh-leftpanel-v1.2.3', [asset('dsh-leftpanel-v1.2.3', 'dsh-leftpanel-1.2.3.tgz')], {
        draft: true,
      }),
      ENTRY,
    ),
    null,
  )
  assert.equal(
    latestFromRelease(
      release('dsh-horon-v1.0.0', [asset('dsh-horon-v1.0.0', 'dsh-horon-1.0.0.tgz')]),
      ENTRY,
    ),
    null,
  )
  assert.equal(
    latestFromRelease(
      release('dsh-leftpanel-1.2.3', [asset('dsh-leftpanel-1.2.3', 'dsh-leftpanel-1.2.3.tgz')]),
      ENTRY,
    ),
    null,
  )
  assert.equal(latestFromRelease(null, ENTRY), null)
  assert.equal(latestFromRelease('nope', ENTRY), null)
})

test('stable alias tag：从资产名里挑最高版本，跳过预发布/非 tgz/别的包', () => {
  const tag = 'dsh-leftpanel-latest'
  const rel = release(tag, [
    asset(tag, 'dsh-leftpanel-0.1.3.tgz'),
    asset(tag, 'dsh-leftpanel-0.1.5.tgz'),
    asset(tag, 'dsh-leftpanel-0.1.4.tgz'),
    asset(tag, 'dsh-leftpanel.tgz'),
    asset(tag, 'dsh-leftpanel-0.2.0-rc.1.tgz'),
    asset(tag, 'dsh-horon-9.0.0.tgz'),
    asset(tag, 'dsh-leftpanel-0.1.6.zip'),
    asset(tag, 'README.md'),
  ])
  const candidate = latestFromRelease(rel, ENTRY)
  assert.equal(candidate.version, '0.1.5')
  assert.equal(candidate.assetName, 'dsh-leftpanel-0.1.5.tgz')
  assert.equal(candidate.versionedTag, false)

  const withPre = latestFromRelease(rel, ENTRY, { allowPrerelease: true })
  assert.equal(withPre.version, '0.2.0-rc.1')

  assert.equal(
    latestFromRelease(
      release(tag, [asset(tag, 'dsh-leftpanel.tgz'), asset(tag, 'dsh-leftpanel-0.1.6.zip')]),
      ENTRY,
    ),
    null,
  )
  assert.equal(
    latestFromRelease(release(tag, [asset(tag, 'dsh-leftpanel-not-semver.tgz')]), ENTRY),
    null,
  )
  assert.equal(latestFromRelease(release(tag, []), ENTRY), null)
})

test('资产地址与元数据兜底：缺下载地址时按 tag/资产名拼，坏值回落 null', () => {
  const tag = 'dsh-leftpanel-v1.2.3'
  const bare = latestFromRelease(
    release(
      tag,
      [{ name: 'dsh-leftpanel-1.2.3.tgz', size: 'abc' }],
      {
        id: undefined,
        html_url: 'not a url',
        published_at: undefined,
        created_at: '2026-12-17T00:00:00Z',
      },
    ),
    ENTRY,
    { repo: 'custom/repo' },
  )
  assert.equal(
    bare.assetUrl,
    'https://github.com/custom/repo/releases/download/dsh-leftpanel-v1.2.3/dsh-leftpanel-1.2.3.tgz',
  )
  assert.equal(bare.assetSize, null)
  assert.equal(bare.releaseUrl, null)
  assert.equal(bare.releaseId, null)
  assert.equal(bare.publishedAt, '2026-12-17T00:00:00Z')
  assert.equal(bare.updatedAt, null)

  const ftp = latestFromRelease(
    release(tag, [
      { name: 'dsh-leftpanel-1.2.3.tgz', browser_download_url: 'ftp://x/y.tgz' },
    ]),
    ENTRY,
  )
  assert.equal(
    ftp.assetUrl,
    `https://github.com/${REPO}/releases/download/${tag}/dsh-leftpanel-1.2.3.tgz`,
  )
})

test('collectLatestReleases：多插件各取最新，同版本优先版本化 tag，忽略草稿与未知项', () => {
  const versioned = release('dsh-leftpanel-v0.1.5', [
    asset('dsh-leftpanel-v0.1.5', 'dsh-leftpanel-0.1.5.tgz'),
  ])
  const alias = release('dsh-leftpanel-latest', [
    asset('dsh-leftpanel-latest', 'dsh-leftpanel-0.1.5.tgz'),
    asset('dsh-leftpanel-latest', 'dsh-leftpanel-0.1.4.tgz'),
  ])
  const releases = [
    versioned,
    alias,
    release('dsh-leftpanel-v9.9.9', [asset('dsh-leftpanel-v9.9.9', 'dsh-leftpanel-9.9.9.tgz')], {
      draft: true,
    }),
    release('dsh-horon-v1.6.6', [asset('dsh-horon-v1.6.6', 'dsh-horon-1.6.6.tgz')]),
    release('unrelated-v1.0.0', [asset('unrelated-v1.0.0', 'unrelated-1.0.0.tgz')]),
    null,
    'junk',
  ]
  const all = collectLatestReleases(releases, [ENTRY, HORON])
  assert.deepEqual([...all.keys()].sort(), ['@xirizhi/dsh-leftpanel', 'dsh-horon'])
  assert.equal(all.get(ENTRY.name).version, '0.1.5')
  assert.equal(all.get(ENTRY.name).versionedTag, true)
  assert.equal(all.get(HORON.name).version, '1.6.6')
  assert.equal(all.get(HORON.name).versionedTag, true)

  // 列表顺序颠倒时平局仍选版本化 tag
  const aliasFirst = collectLatestReleases([alias, versioned], [ENTRY])
  assert.equal(aliasFirst.get(ENTRY.name).versionedTag, true)
  assert.equal(aliasFirst.get(ENTRY.name).tag, 'dsh-leftpanel-v0.1.5')

  assert.equal(collectLatestReleases('not array', [ENTRY]).size, 0)
  assert.equal(collectLatestReleases(releases, []).size, 0)
})
