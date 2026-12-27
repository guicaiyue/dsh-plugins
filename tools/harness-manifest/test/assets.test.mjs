// 模块资产清单（tools/harness-manifest/assets.mjs）的源码契约：
//   - 清单与仓库现状一致（每个资产源都存在）；
//   - memory / archify / shell 三模块的发布所需资产都在清单里；
//   - 清单列了不存在的模块 / 资产时校验报错（反向）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadManifestsStrict } from '../lib.mjs'
import { isReleaseOnlyAsset, MODULE_ASSETS, listAssetFiles, validateAssetManifest } from '../assets.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

test('资产清单与仓库一致，且覆盖 memory 10 项（含发布生成物 horon-src / skills、G1 网关包装 dsh_gateway.py）/ archify skills / shell dsh-design + design-library（不收 locale：安装形态不可达）', () => {
  assert.deepEqual(validateAssetManifest(root, loadManifestsStrict(root)), [])
  for (const rel of [
    'console_api.py',
    'graph.py',
    'dsh_gateway.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins',
    'horon-project',
    'horon-src',
    'skills',
  ]) {
    assert.ok(MODULE_ASSETS.memory.includes(rel), `memory 资产清单缺 ${rel}`)
  }
  // 旧静态控制台已删（H1）：`web/` 不在清单里。
  assert.equal(MODULE_ASSETS.memory.includes('web'), false)
  assert.ok(MODULE_ASSETS.archify.includes('skills/archify'))
  assert.ok(MODULE_ASSETS.shell.includes('skills/dsh-design'))
  assert.ok(MODULE_ASSETS.shell.includes('design-library'))
  // locale/{en,zh}.json 是旧包形态的包级元数据：安装形态下按包 exports 读不到
  // （ERR_PACKAGE_PATH_NOT_EXPORTED），运行文案在构建内联字典里，所以不进资产清单。
  assert.equal(MODULE_ASSETS.memory.includes('locale'), false)
  assert.equal(MODULE_ASSETS.archify.includes('locale'), false)
  // `horon-src` / `skills` 是发布生成物（assemble-horon.mjs，`.gitignore`）：源码 checkout 里可能没有。
  // 仓库内资产固定 1094 个（memory 8 + archify skills 106 + shell 980：skills 1 + design-library 979）；
  // 发布生成物有就必须落在 assets/ 下。
  const files = listAssetFiles(root)
  const releaseOnly = files.filter((file) => isReleaseOnlyAsset(file.moduleId, file.rel))
  assert.equal(files.length - releaseOnly.length, 1094, 'memory 8 + archify skills 106 + shell 980')
  if (releaseOnly.length > 0) assert.ok(releaseOnly.length >= 72, `发布生成物应有 72 个文件（实际 ${releaseOnly.length}）`)
  for (const file of files) {
    assert.ok(
      file.target.includes(`${path.sep}lib${path.sep}modules${path.sep}`) &&
        file.target.includes(`${path.sep}assets${path.sep}`),
      `资产目标应是 lib/modules/<id>/assets/...：${file.target}`,
    )
  }
})

test('反向：清单缺资产 / 列了模块清单里没有的模块时真报错（不是空转）', () => {
  // 1) 资产源不存在：listAssetFiles 直接抛（带模块与相对路径）。
  assert.throws(() => listAssetFiles(root, { memory: ['no-such-asset'] }), /modules\/memory\/no-such-asset 不存在/)
  // 2) 资产清单里的模块不在传入的模块清单里：三个模块逐个报（真命中，不是「返回空数组」）。
  const problems = validateAssetManifest(root, [{ id: 'ghost' }])
  assert.deepEqual(problems, [
    '资产清单列了不存在的模块 memory',
    '资产清单列了不存在的模块 archify',
    '资产清单列了不存在的模块 shell',
  ])
  // 3) 反过来：模块清单里多一个没有资产的模块是合法的（context-domains / credentials / distribution 就这样），
  //    不报错——这条把「ghost 用例为什么不是空转」钉住：它验的是「清单 vs 模块清单」的对齐，不是模块必须带资产。
  assert.deepEqual(validateAssetManifest(root, loadManifestsStrict(root).concat([{ id: 'ghost' }])), [])
})
