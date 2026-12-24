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

test('源码树里 7 项仓库内资产全部解析到 modules/memory（不依赖仓库外路径）', () => {
  const rels = [
    'console_api.py',
    'graph.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins/记忆入库.py',
    'horon-project/SKILL.md',
  ]
  for (const rel of rels) {
    const resolved = moduleFile(rel)
    assert.ok(resolved.startsWith(`${moduleDir}${path.sep}`), `${rel} 应落在模块目录内，实际 ${resolved}`)
    assert.ok(fs.existsSync(resolved), `${rel} 不存在：${resolved}`)
  }
  // 旧静态控制台已删（H1）：`web/` 不在清单里，也不该被解析到存在的文件。
  assert.equal(fs.existsSync(path.join(moduleDir, 'web')), false, 'modules/memory/web/ 应已删除')
  assert.equal(fs.existsSync(moduleFile('web/index.html')), false)
})

// 发布生成物（`assemble-horon.mjs` 组装的 `horon-src/` 与 `skills/`，.gitignore）：有就必须落在模块内。
// 源码 checkout 里可能没有（CI 不 checkout 上游 Horon），所以只做条件断言，不把「没有」当失败。
test('发布生成物在时解析到 modules/memory（horon-src / skills）', () => {
  for (const rel of ['horon-src/frontend/cli.py', 'horon-src/run_gateway.py', 'skills/horon-cli/SKILL.md']) {
    const resolved = moduleFile(rel)
    if (!fs.existsSync(resolved)) continue
    assert.ok(resolved.startsWith(`${moduleDir}${path.sep}`), `${rel} 应落在模块目录内，实际 ${resolved}`)
  }
})
