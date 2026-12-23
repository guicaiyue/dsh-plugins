// modules/memory/test/paths.test.mjs —— 模块资产定位候选（node --test）。
// 三种形态：源码树 `modules/memory` → 仓库内构建产物回退 `modules/memory` →
// npm 安装包内 `lib/modules/memory/assets/`（构建拷进去，发布包没有仓库根）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { moduleDirCandidates, moduleFile, moduleFileCandidates } from '../src/host/paths.ts'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('模块根候选顺序：源码树 → 仓库构建产物回退 → npm 安装包 assets/', () => {
  const candidates = moduleDirCandidates()
  assert.equal(candidates.length, 3)
  assert.equal(candidates[0], moduleDir)
  // 第二个候选是按「构建产物 lib/modules/memory 往上五级 = 仓库根」算的；源码树里
  // 文件在 src/host，往上五级落在工作树外，所以只钉形态（以 modules/memory 结尾）。
  assert.ok(
    candidates[1].endsWith(path.join('modules', 'memory')) && candidates[1] !== moduleDir,
    `第二个候选应是构建产物回退的 modules/memory：${candidates[1]}`,
  )
  assert.equal(
    candidates[2],
    path.join(moduleDir, 'src', 'host', 'assets'),
    '第三个候选是安装包内 lib/modules/memory/assets（构建产物在源码树里对应 src/host/assets）',
  )
  assert.deepEqual(
    moduleFileCandidates('web/index.html'),
    candidates.map((dir) => path.join(dir, 'web', 'index.html')),
  )
})

test('源码树里 9 项资产全部解析到 modules/memory（不依赖仓库外路径）', () => {
  const rels = [
    'console_api.py',
    'graph.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins/记忆入库.py',
    'horon-project/SKILL.md',
    'web/index.html',
    'locale/zh.json',
  ]
  for (const rel of rels) {
    const resolved = moduleFile(rel)
    assert.ok(resolved.startsWith(`${moduleDir}${path.sep}`), `${rel} 应落在模块目录内，实际 ${resolved}`)
    assert.ok(fs.existsSync(resolved), `${rel} 不存在：${resolved}`)
  }
})
