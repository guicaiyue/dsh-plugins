// 模块资产清单（tools/harness-manifest/assets.mjs）的源码契约：
//   - 清单与仓库现状一致（每个资产源都存在）；
//   - memory / archify / shell 三模块的发布所需资产都在清单里；
//   - 清单列了不存在的模块 / 资产时校验报错（反向）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadManifestsStrict } from '../lib.mjs'
import { MODULE_ASSETS, listAssetFiles, validateAssetManifest } from '../assets.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

test('资产清单与仓库一致，且覆盖 memory 8 项 + locale / archify skills+locale / shell dsh-design', () => {
  assert.deepEqual(validateAssetManifest(root, loadManifestsStrict(root)), [])
  for (const rel of [
    'console_api.py',
    'graph.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins',
    'horon-project',
    'web',
    'locale',
  ]) {
    assert.ok(MODULE_ASSETS.memory.includes(rel), `memory 资产清单缺 ${rel}`)
  }
  assert.ok(MODULE_ASSETS.archify.includes('skills/archify'))
  assert.ok(MODULE_ASSETS.archify.includes('locale'))
  assert.ok(MODULE_ASSETS.shell.includes('skills/dsh-design'))
  const files = listAssetFiles(root)
  assert.ok(files.length > 100, `资产应展开成上百个文件，实际 ${files.length}`)
  for (const file of files) {
    assert.ok(
      file.target.includes(`${path.sep}lib${path.sep}modules${path.sep}`) &&
        file.target.includes(`${path.sep}assets${path.sep}`),
      `资产目标应是 lib/modules/<id>/assets/...：${file.target}`,
    )
  }
})

test('反向：清单列了不存在的资产或模块时报错', () => {
  assert.throws(() => listAssetFiles(root, { memory: ['no-such-asset'] }), /不存在/)
  const problems = validateAssetManifest(root, [{ id: 'ghost' }])
  assert.ok(problems.some((item) => item.includes('资产清单列了不存在的模块')), JSON.stringify(problems))
})
