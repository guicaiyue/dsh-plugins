// add-module：给 dsh-harness 加一个业务模块。
//
//   pnpm nx g tools:add-module <id> [--name <展示名>] [--label <标签>] [--order <数字>]
//   pnpm nx g tools:add-module <id> --dry-run      # 只列将创建的文件，不落盘
//
// 产出（形状对齐 modules/shell、modules/memory）：
//   modules/<id>/{module.json,project.json,tsconfig.json,README.md,AGENTS.md}
//   modules/<id>/src/host/index.ts            宿主行入口
//   modules/<id>/src/client/<Name>Page.tsx    页面组件
//   modules/<id>/test/<id>.{module,host}.test.mjs
// 落盘后由 callback 跑 tools/harness-manifest/generate.mjs 重生成三份装配产物。
import { printManifestNote, writeInventory, writeManifest } from '../lib/harness.mjs'
import { assertId, infoPath, pascal, rowId, rowName } from '../lib/naming.mjs'
import {
  hasModulesWorkspacePattern,
  nextPageOrder,
  ROOT,
  WORKSPACE_FILE,
  collectUsage,
} from '../lib/repo.mjs'
import * as templates from '../lib/templates.mjs'
import { fail } from '../lib/tree.mjs'

const GENERATOR = 'add-module'

export default async function addModule(tree, options) {
  let id
  try {
    id = assertId(options.id, 'id')
  } catch (error) {
    fail(GENERATOR, error instanceof Error ? error.message : String(error), [
      '例子：pnpm nx g tools:add-module cockpit',
    ])
  }

  const dirRel = `modules/${id}`
  if (tree.exists(dirRel)) {
    fail(GENERATOR, `${dirRel} 已存在（有目录就算撞车，避免覆盖别人的模块）`, [
      `换一个 id，或先删掉 ${dirRel}`,
    ])
  }

  const name = (options.name ?? pascal(id)).trim()
  if (name === '') fail(GENERATOR, 'name 不能为空')
  const label = (options.label ?? name).trim()
  if (label === '') fail(GENERATOR, 'label 不能为空')
  const description =
    (options.description ?? `${name} 模块（生成器骨架）：一行宿主 + 一个页面；真实内容在后续工作包迁入。`).trim()

  const pageKey = rowId(id)
  const componentBase = `${pascal(id)}Page`
  const component = `src/client/${componentBase}.tsx`
  const exportName = componentBase

  const usage = collectUsage({ root: ROOT })
  const clashes = []
  if (usage.rowIds.has(rowId(id))) clashes.push(`行 id ${rowId(id)} 已被占用`)
  if (usage.subpaths.has(id)) clashes.push(`subpath ${id} 已被占用（${rowName(id)} 会撞车）`)
  if (usage.pageKeys.has(pageKey)) clashes.push(`页面 key ${pageKey} 已被占用`)
  if (usage.componentBases.has(componentBase)) {
    clashes.push(`页面组件基名 ${componentBase} 已被占用（浏览器块按它命名，全仓必须唯一）`)
  }
  if (clashes.length > 0) {
    fail(GENERATOR, `名字撞车：${clashes.join('；')}`, ['清单里的 id / subpath / 页面 key / 组件文件名都要求全仓唯一'])
  }

  const order = typeof options.order === 'number' ? options.order : nextPageOrder(ROOT)

  // ── 写模块目录 ────────────────────────────────────────────────────────────
  tree.write(
    `${dirRel}/module.json`,
    templates.renderModuleManifest({ id, name, description, label, order, component, exportName }),
  )
  tree.write(`${dirRel}/project.json`, templates.renderProjectJson({ id }))
  tree.write(`${dirRel}/tsconfig.json`, templates.renderTsconfig())
  tree.write(`${dirRel}/src/host/index.ts`, templates.renderHostEntry({ id }))
  tree.write(`${dirRel}/src/client/${componentBase}.tsx`, templates.renderPageComponent({
    moduleId: id,
    pageKey,
    componentName: exportName,
    title: `${label}（M1 生成器骨架）`,
  }))
  tree.write(`${dirRel}/test/${id}.module.test.mjs`, templates.renderModuleTest({ id }))
  tree.write(`${dirRel}/test/${id}.host.test.mjs`, templates.renderHostTest({ id }))
  tree.write(
    `${dirRel}/README.md`,
    templates.renderModuleReadme({
      id,
      name,
      description,
      label,
      component,
      exportName,
    }),
  )
  tree.write(`${dirRel}/AGENTS.md`, templates.renderModuleAgents({ id, name, pageKeys: [pageKey] }))

  // ── pnpm workspace（模块必须被 pnpm 认成 workspace 包，Nx 才建项目）──────────
  const workspaceText = tree.read(WORKSPACE_FILE, 'utf-8')
  if (workspaceText === null || workspaceText === undefined) {
    fail(GENERATOR, `读不到 ${WORKSPACE_FILE}`, ['模块是按 workspace 包被 Nx 发现的，这个文件不能缺'])
  } else if (!hasModulesWorkspacePattern(workspaceText)) {
    tree.write(WORKSPACE_FILE, workspaceText.replace(/^packages:\n/m, 'packages:\n  - modules/*\n'))
    console.log(`[生成器] ${WORKSPACE_FILE} 里补上 \`- modules/*\``)
  } else {
    console.log(`[生成器] ${WORKSPACE_FILE} 已包含 \`- modules/*\`，无需改动`)
  }

  console.log(
    [
      '',
      `[生成器] 模块 ${id} 的对外标识：`,
      `  行 id      ${rowId(id)}        （module.json hostRows[0].id，用户按它单行开关）`,
      `  行名       ${rowName(id)}`,
      `  页面 key   ${pageKey}        （cockpit.page 插槽 key）`,
      `  信息路由   ${infoPath(id)}`,
      `  Nx 项目    mod-${id}`,
      `  数据目录   $DSH_HOME/dsh-harness/modules/${id}/（用 @dsh-harness/kernel 的 resolveModuleDataDir('${id}')）`,
    ].join('\n'),
  )
  printManifestNote()

  return {
    callback: () => {
      writeManifest(ROOT)
      writeInventory(ROOT)
      console.log(
        [
          `[生成器] ${id} 就绪。接着跑：`,
          '  pnpm -s nx run dsh-harness:manifest:check',
          `  pnpm -s nx run mod-${id}:verify`,
          '  pnpm -s nx run dsh-harness:build',
          '  pnpm -s nx run dsh-harness:test',
          '  pnpm -s nx run dsh-api:verify',
          '  pnpm agent:verify',
        ].join('\n'),
      )
    },
  }
}
