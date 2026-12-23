// skill 发现的自测：`skills/` 与 `.dsh/skills/` 都要认，`.dsh` 下其它目录不扫。
import test from 'node:test'
import assert from 'node:assert/strict'
import { findSkillFiles } from '../lib/docs.mjs'

const FIXTURE = 'tools/agent/test/fixtures/skill-project'

test('findSkillFiles：skills/ 与 .dsh/skills/ 都列出来', () => {
  const found = findSkillFiles(FIXTURE)
  assert.deepEqual(found, [
    `${FIXTURE}/.dsh/skills/beta/SKILL.md`,
    `${FIXTURE}/skills/alpha/SKILL.md`,
  ])
})

test('findSkillFiles：.dsh 下非 skills 目录不扫（避免扫到用户数据）', () => {
  const found = findSkillFiles(FIXTURE)
  assert.ok(
    !found.some((file) => file.includes('/.dsh/state/')),
    '`.dsh/state/` 里的 SKILL.md 不该被发现',
  )
})
