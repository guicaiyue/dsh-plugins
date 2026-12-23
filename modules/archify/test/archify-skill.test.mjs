// modules/archify/test/archify-skill.test.mjs —— 自带 skill 的定位候选（node --test）。
// 发布态（npm 安装布局）没有仓库源码树：构建把 `skills/archify/**` 拷到
// `lib/modules/archify/assets/skills/archify/**`，候选表必须覆盖这一层。
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  bundledSkillRootCandidates,
  resolveArchifySkillDir,
  resolveBundledSkillRoot,
} from '../src/host/archify-skill.ts'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('skill 根候选：源码树 → 仓库构建产物 → npm 安装包 lib/modules/archify/assets/skills', () => {
  const candidates = bundledSkillRootCandidates()
  assert.equal(candidates.length, 3)
  assert.equal(candidates[0], path.join(moduleDir, 'skills'))
  assert.ok(candidates[1].endsWith(path.join('modules', 'archify', 'skills')))
  assert.equal(
    candidates[2],
    path.join(moduleDir, 'src', 'host', 'assets', 'skills'),
    '第三个候选是安装包内 lib/modules/archify/assets/skills（构建产物在源码树里对应 src/host/assets）',
  )
  assert.equal(resolveBundledSkillRoot(), path.join(moduleDir, 'skills'), '源码树命中第一个候选')
})

test('源码树里 resolveArchifySkillDir(null) 指到自带 skills/archify', async () => {
  assert.equal(await resolveArchifySkillDir(null), path.join(moduleDir, 'skills', 'archify'))
})
