// 用户级 skill 开关 = 搬目录：要保证只动用户根下的直接子目录、能原样搬回、名字不能越界。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  disableUserSkill,
  enableUserSkill,
  locateUserSkill,
  listDisabledOnDisk,
  userSkillRoots,
} from '../src/host/lib/skills.mjs'

function makeHome() {
  const home = mkdtempSync(path.join(tmpdir(), 'cdx-skill-'))
  const env = { DSH_HOME: home }
  const root = path.join(home, 'skills', 'foo')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'SKILL.md'), '---\nname: foo\n---\n')
  return { home, env, dir: root, file: path.join(root, 'SKILL.md') }
}

test('从 SKILL.md 路径反推根与名字', () => {
  const dsh = userSkillRoots({ DSH_HOME: '/tmp/dsh-home' }).find((root) => root.key === 'dsh')
  assert.deepEqual(locateUserSkill(path.join(dsh.dir, 'foo', 'SKILL.md'), { DSH_HOME: '/tmp/dsh-home' }), {
    root: 'dsh',
    name: 'foo',
  })
  assert.equal(locateUserSkill('/etc/passwd', { DSH_HOME: '/tmp/dsh-home' }), undefined)
})

test('关闭搬到 disabled 目录，开启搬回原处', async () => {
  const { home, env, dir, file } = makeHome()
  await disableUserSkill({ root: 'dsh', name: 'foo' }, env)
  assert.equal(existsSync(dir), false)
  const parked = path.join(home, 'context-domains', 'disabled', 'dsh', 'foo', 'SKILL.md')
  assert.equal(existsSync(parked), true)
  assert.deepEqual(await listDisabledOnDisk(env), [{ root: 'dsh', name: 'foo' }])

  await enableUserSkill({ root: 'dsh', name: 'foo' }, env)
  assert.equal(existsSync(file), true)
  assert.equal(existsSync(parked), false)
})

test('名字越界与不存在的目录都拒绝', async () => {
  const { env } = makeHome()
  await assert.rejects(() => disableUserSkill({ root: 'dsh', name: '../evil' }, env), /非法/)
  await assert.rejects(() => disableUserSkill({ root: 'dsh', name: 'nope' }, env), /不在根下/)
  await assert.rejects(() => enableUserSkill({ root: 'dsh', name: 'nope' }, env), /没有/)
  await assert.rejects(() => disableUserSkill({ root: 'other', name: 'foo' }, env), /未知的 skill 根/)
})
