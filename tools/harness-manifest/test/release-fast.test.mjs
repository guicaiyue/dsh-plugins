import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { HORON_REQUIRED_ASSETS } from '../assets.mjs'
import { missingRequiredAssets } from '../../release/lib/tarball.mjs'
import { checkHoronTarball } from '../../release/check-horon-assets.mjs'
import { checkGitState } from '../../release/preflight.mjs'
import {
  assertReleaseUrl,
  releaseUrlForVersion,
  rewriteProfileSpecToUrl,
} from '../../release/lib/profile-install.mjs'
import {
  assertProfileLink,
  extractClientScriptPath,
  inspectDevContainer,
} from '../../dev/sync-3080.mjs'

const URL = 'https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.7/dsh-harness-0.1.7.tgz'

test('missingRequiredAssets 只返回缺失的完整路径', () => {
  const entries = HORON_REQUIRED_ASSETS
    .map((rel) => `package/lib/modules/memory/assets/${rel}`)
    .filter((p) => !p.endsWith('.agents/skills/horon-cli/SKILL.md'))
  const missing = missingRequiredAssets(entries)
  assert.deepEqual(missing, ['package/lib/modules/memory/assets/horon-src/.agents/skills/horon-cli/SKILL.md'])
  assert.deepEqual(missingRequiredAssets([...entries, 'package/lib/modules/memory/assets/horon-src/.agents/skills/horon-cli/SKILL.md']), [])
})

test('checkHoronTarball 在真实 tar 包上不误报（覆盖 CI 的 SIGPIPE 场景）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horon-assets-test-'))
  try {
    const stage = path.join(tmp, 'package/lib/modules/memory/assets')
    for (const rel of HORON_REQUIRED_ASSETS) {
      const dest = path.join(stage, rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, '# fixture\n')
    }
    // 凑够体量，模拟 tarball 清单超过管道缓冲
    for (let i = 0; i < 800; i += 1) {
      const filler = path.join(stage, `filler-dir-${String(i).padStart(4, '0')}`, 'some-file.txt')
      fs.mkdirSync(path.dirname(filler), { recursive: true })
      fs.writeFileSync(filler, 'x'.repeat(200))
    }
    const tgz = path.join(tmp, 'dsh-harness-test.tgz')
    const packed = spawnSync('tar', ['-czf', tgz, '-C', tmp, 'package'])
    assert.equal(packed.status, 0)

    const ok = checkHoronTarball(tgz)
    assert.equal(ok.ok, true)
    assert.equal(ok.missing.length, 0)

    // 删掉 .agents/skills/horon-cli/SKILL.md 重新打，必须准确指出这一条
    fs.rmSync(path.join(stage, 'horon-src/.agents/skills/horon-cli/SKILL.md'))
    assert.equal(spawnSync('tar', ['-czf', tgz, '-C', tmp, 'package']).status, 0)
    const bad = checkHoronTarball(tgz)
    assert.equal(bad.ok, false)
    assert.deepEqual(bad.missing, ['package/lib/modules/memory/assets/horon-src/.agents/skills/horon-cli/SKILL.md'])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('assertReleaseUrl：只接受 .tgz 结尾的 http(s)，并核对版本号', () => {
  assert.equal(assertReleaseUrl(releaseUrlForVersion('0.1.7'), '0.1.7'), true)
  assert.equal(assertReleaseUrl('http://127.0.0.1:9000/dsh-harness-0.1.7.tgz', '0.1.7'), true)
  assert.throws(() => assertReleaseUrl('file:///tmp/dsh-harness-0.1.7.tgz', '0.1.7'), /http/)
  assert.throws(() => assertReleaseUrl('https://github.com/a/b/releases/download/v1/notes.html', '1'), /tgz/)
  assert.throws(() => assertReleaseUrl(URL, '0.1.8'), /0\.1\.8/)
})

test('rewriteProfileSpecToUrl：file: 安装改写为 Release URL，integrity 与邻居包不动', () => {
  const pkgJson = JSON.stringify(
    { name: 'profile', private: true, dependencies: { 'dsh-harness': 'file:/tmp/dsh-harness-0.1.7.tgz', 'other-pkg': '1.0.0' } },
    null,
    2,
  ) + '\n'
  const rel = 'file:../../dsh-harness-0.1.7.tgz'
  const lock = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      dsh-harness:
        specifier: file:/tmp/dsh-harness-0.1.7.tgz
        version: ${rel}
      other-pkg:
        specifier: 1.0.0
        version: 1.0.0

packages:

  dsh-harness@${rel}:
    resolution: {integrity: sha512-AAA==, tarball: ${rel}}
    version: 0.1.7

  other-pkg@1.0.0:
    resolution: {integrity: sha512-BBB==}

snapshots:

  dsh-harness@${rel}: {}

  other-pkg@1.0.0: {}
`
  const result = rewriteProfileSpecToUrl({
    packageJsonText: pkgJson,
    lockfileText: lock,
    pkgName: 'dsh-harness',
    url: URL,
  })
  assert.equal(JSON.parse(result.packageJsonText).dependencies['dsh-harness'], URL)
  assert.match(result.lockfileText, /      dsh-harness:\n        specifier: https:\/\/github\.com\/guicaiyue\/dsh-plugins\/releases\/download\/dsh-harness-v0\.1\.7\/dsh-harness-0\.1\.7\.tgz\n        version: https:\/\/github\.com/)
  assert.ok(result.lockfileText.includes(`  dsh-harness@${URL}:\n    resolution: {integrity: sha512-AAA==, tarball: ${URL}}\n    version: 0.1.7`))
  assert.ok(result.lockfileText.includes(`  dsh-harness@${URL}: {}`))
  assert.ok(!result.lockfileText.includes(rel), '不应残留旧的相对 file: 引用')
  assert.ok(result.lockfileText.includes('      other-pkg:\n        specifier: 1.0.0\n        version: 1.0.0'))
  assert.ok(result.lockfileText.includes('  other-pkg@1.0.0:\n    resolution: {integrity: sha512-BBB==}'))

  assert.throws(
    () =>
      rewriteProfileSpecToUrl({
        packageJsonText: JSON.stringify({ dependencies: {} }),
        lockfileText: lock,
        pkgName: 'dsh-harness',
        url: URL,
      }),
    /dependencies 里没有/,
  )
})

test('checkGitState：--allow-dirty 在当前仓库返回结构化结果', () => {
  const state = checkGitState({ tag: 'dsh-harness-v0.0.0-nonexistent-tag', allowDirty: true })
  assert.equal(state.ok, true)
  assert.equal(state.tagExistsLocally, false)
  assert.match(state.head, /^[0-9a-f]{40}$/)
})

test('dev:3080 inspectDevContainer：校验运行状态、主检出挂载与端口推导', () => {
  const repoDir = fs.realpathSync(os.tmpdir())
  const good = [
    {
      Name: '/dsh-dev',
      State: { Running: true },
      Mounts: [{ Source: repoDir, Destination: '/workspace/dsh-plugins' }],
      Config: { Labels: { 'com.docker.compose.project.working_dir': '/compose/dir' }, Env: ['DSH_HOME=/data/dsh'] },
      NetworkSettings: { Ports: { '3080/tcp': [{ HostPort: '3080' }] } },
    },
  ]
  const info = inspectDevContainer(good, repoDir)
  assert.equal(info.hostPort, 3080)
  assert.equal(info.dshHome, '/data/dsh')
  assert.equal(info.composeDir, '/compose/dir')

  assert.throws(() => inspectDevContainer([{ ...good[0], State: { Running: false } }], repoDir), /没在运行/)
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-other-'))
  try {
    assert.throws(
      () => inspectDevContainer([{ ...good[0], Mounts: [{ Source: otherDir, Destination: '/workspace/dsh-plugins' }] }], repoDir),
      /只跟 main 主检出/,
    )
  } finally {
    fs.rmSync(otherDir, { recursive: true, force: true })
  }
})

test('dev:3080 assertProfileLink 与 extractClientScriptPath', () => {
  assert.equal(
    assertProfileLink(JSON.stringify({ dependencies: { 'dsh-harness': 'link:/workspace/dsh-plugins/packages/dsh-harness' } }), '/data/dsh').spec,
    'link:/workspace/dsh-plugins/packages/dsh-harness',
  )
  assert.throws(() => assertProfileLink(JSON.stringify({ dependencies: { 'dsh-harness': '0.1.6' } }), '/data/dsh'), /不是挂载源码 link/)
  assert.equal(extractClientScriptPath('<script src="plugins/??dsh-harness/client.js&amp;rev=abc"></script>'), 'plugins/??dsh-harness/client.js&rev=abc')
  assert.equal(
    extractClientScriptPath('window.__DSH_BOOT__={"entries":["plugins/??a/client.js,dsh-harness/client.js",{"id":"dsh-harness","url":"plugins/??dsh-harness/client.js&rev=xyz"}]}'),
    'plugins/??dsh-harness/client.js&rev=xyz',
  )
  assert.equal(extractClientScriptPath('<html>none</html>'), null)
})
