// add-page：给已有模块加一个页面。
//
//   pnpm nx g tools:add-page <module> <page-id> [--label <标签>] [--order <数字>]
//   pnpm nx g tools:add-page <module> <page-id> --dry-run
//
// 产出：
//   modules/<module>/src/client/<PageId>Panel.tsx   页面组件（基名全仓唯一，故用 Panel 后缀）
//   modules/<module>/test/<page-id>.page.test.mjs   页面登记与装配产物的契约测试
//   modules/<module>/module.json                    追加 pages[] 条目
// 落盘后由 callback 重生成三份装配产物。
import { printManifestNote, writeInventory, writeManifest } from '../lib/harness.mjs'
import { assertId, pascal, rowId, titleCase } from '../lib/naming.mjs'
import { collectUsage, ROOT } from '../lib/repo.mjs'
import * as templates from '../lib/templates.mjs'
import { fail, readJson } from '../lib/tree.mjs'

const GENERATOR = 'add-page'

export default async function addPage(tree, options) {
  const moduleId = String(options.module ?? '')
  let pageId
  try {
    assertId(moduleId, 'module')
    pageId = assertId(options.pageId, 'page-id')
  } catch (error) {
    fail(GENERATOR, error instanceof Error ? error.message : String(error), [
      '例子：pnpm nx g tools:add-page cockpit settings',
    ])
  }

  const manifestPath = `modules/${moduleId}/module.json`
  if (!tree.exists(manifestPath)) {
    fail(GENERATOR, `模块 ${moduleId} 不存在（找不到 ${manifestPath}）`, [
      '先用 `pnpm nx g tools:add-module <id>` 建模块，或检查 module 名是否写错',
    ])
  }
  // 走 tree 读：真实运行就是磁盘上的文件，自测时是内存里的假 tree（测试不碰真实工作树）。
  const manifest = readJson(tree, manifestPath)
  if (manifest === null) fail(GENERATOR, `${manifestPath} 读不懂（不是合法 JSON）`)

  const pageKey = rowId(pageId)
  const componentBase = `${pascal(pageId)}Panel`
  const component = `src/client/${componentBase}.tsx`
  const exportName = componentBase
  const label = (options.label ?? titleCase(pageId)).trim()
  if (label === '') fail(GENERATOR, 'label 不能为空')

  // 撞名对照的真实清单来自仓库（`collectUsage` 只读真实 `modules/*/module.json`）。
  // 现役 12 个页面 key 都是冻结的旧 key（`dsh-horon` / `design-system` / …），新页 key 恒为
  // `harness-<page-id>`，所以「页面 key 撞车」这一支在真实清单上构造不出来；自测可用
  // `options.usage` 注入一份同形状的 usage 把它钉住（见 add-page/index.mjs 的测试与 README）。
  const usage = options.usage ?? collectUsage({ root: ROOT })
  const clashes = []
  if (usage.pageKeys.has(pageKey)) clashes.push(`页面 key ${pageKey} 已被占用`)
  if (usage.componentBases.has(componentBase)) {
    clashes.push(`页面组件基名 ${componentBase} 已被占用（浏览器块按它命名，全仓必须唯一）`)
  }
  if (tree.exists(`modules/${moduleId}/${component}`)) clashes.push(`组件文件 ${component} 已存在`)
  if (clashes.length > 0) {
    fail(GENERATOR, `名字撞车：${clashes.join('；')}`, [
      '页面 key 与组件文件名（不含扩展名）都要求全仓唯一；换一个 page-id',
    ])
  }

  const order = typeof options.order === 'number' ? options.order : usage.maxOrder + 1
  const title = `${label}（生成器骨架）`

  // ── 组件 + 测试 + 清单登记 ────────────────────────────────────────────────
  tree.write(
    `modules/${moduleId}/${component}`,
    templates.renderPageComponent({ moduleId, pageKey, componentName: exportName, title }),
  )
  tree.write(
    `modules/${moduleId}/test/${pageId}.page.test.mjs`,
    templates.renderPageTest({ moduleId, pageKey, component, exportName, title: label }),
  )

  const pages = Array.isArray(manifest.pages) ? manifest.pages : []
  pages.push({ key: pageKey, label, order, component, export: exportName })
  manifest.pages = pages
  tree.write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

  console.log(
    [
      '',
      `[生成器] 模块 ${moduleId} 加了页面：`,
      `  页面 key   ${pageKey}        （cockpit.page 插槽 key）`,
      `  组件       modules/${moduleId}/${component}（导出 ${exportName}）`,
      `  标签       ${label}（order ${order}）`,
      `  测试       modules/${moduleId}/test/${pageId}.page.test.mjs`,
    ].join('\n'),
  )
  printManifestNote()

  return {
    callback: () => {
      writeManifest(ROOT)
      writeInventory(ROOT)
      console.log(
        [
          `[生成器] 页面 ${pageKey} 就绪。接着跑：`,
          `  pnpm -s nx run dsh-harness:manifest:check`,
          `  pnpm -s nx run mod-${moduleId}:verify`,
          '  pnpm -s nx run dsh-harness:build',
          '  pnpm -s nx run dsh-harness:test',
          '  pnpm -s nx run dsh-api:verify',
          '  pnpm agent:verify',
          '',
          '注意（基线口径）：',
          `  - tools/baseline/verify-baseline.json 登记的是 10 个包（八旧包 902 + kernel 104 + dsh-harness 15），`,
          `    新模块 mod-${moduleId} 不在其中 —— 加页面不会改变 agent:verify 的测试数，只让 mod-${moduleId}:verify 的用例数变多；`,
          '  - K13 页面基线 packages/dsh-harness/tests/pages/ 只装八个旧包、page-catalog.mjs 要手写条目，',
          '    所以新页面不在那套基线里，现在也录不到（等 M2 把模块真正装进驾驶舱）。',
          '  生成器不代写基线：它们是实测录出来的，不是拼出来的。',
        ].join('\n'),
      )
    },
  }
}
