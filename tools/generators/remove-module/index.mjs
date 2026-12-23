// remove-module：删掉一个模块（add-module 的逆操作）。
//
//   pnpm nx g tools:remove-module <id>
//   pnpm nx g tools:remove-module <id> --dry-run
//
// 只做两件事：删 modules/<id>/ 整个目录；跑清单生成器把装配产物恢复成「没有这个模块」的状态。
// 为什么不手删：手删目录后 cordis.patch.yml / package.json exports / src/generated/modules.ts
// 还留着旧行，`manifest:check` 与 `dsh-harness:build` 会红，仓库就不是干净状态了。
import { printManifestNote, writeInventory, writeManifest } from '../lib/harness.mjs'
import { assertId } from '../lib/naming.mjs'
import { ROOT } from '../lib/repo.mjs'
import { fail } from '../lib/tree.mjs'

const GENERATOR = 'remove-module'
/** M1 的两个示例模块（modules/shell、modules/memory）由人工维护，删除要显式 --force。 */
const PROTECTED_IDS = new Set(['shell', 'memory'])

export default async function removeModule(tree, options) {
  let id
  try {
    id = assertId(options.id, 'id')
  } catch (error) {
    fail(GENERATOR, error instanceof Error ? error.message : String(error), [
      '例子：pnpm nx g tools:remove-module probe',
    ])
  }

  const dirRel = `modules/${id}`
  if (!tree.exists(`${dirRel}/module.json`)) {
    fail(GENERATOR, `${dirRel}/module.json 不存在（没这个模块）`, [
      '只删 add-module 建出来的模块；手工建的目录请自己确认后删',
    ])
  }
  if (PROTECTED_IDS.has(id) && options.force !== true) {
    fail(GENERATOR, `${id} 是 M1 的示例模块，默认不删`, [`确实要删就加 --force：pnpm nx g tools:remove-module ${id} --force`])
  }

  tree.delete(dirRel)

  console.log(
    [
      '',
      `[生成器] 删除 ${dirRel}（含 module.json / 宿主行 / 页面 / 测试 / AGENTS.md）`,
    ].join('\n'),
  )
  printManifestNote({ verb: '恢复' })

  return {
    callback: () => {
      writeManifest(ROOT)
      writeInventory(ROOT)
      console.log(
        [
          `[生成器] ${id} 已删除。接着跑：`,
          '  pnpm -s nx run dsh-harness:manifest:check',
          '  pnpm -s nx run dsh-harness:build',
          '  pnpm -s nx run dsh-harness:test',
          '  pnpm -s nx run dsh-api:verify',
          '  pnpm agent:verify',
          '',
          '另需人工确认（不在生成器地界，生成器不代写）：',
          '  - 测试数基线 tools/baseline/verify-baseline.json（若曾把这个模块录进去）；',
          '  - 整包页面基线 packages/dsh-harness/tests/pages/baseline.json（若页面进过驾驶舱基线）。',
        ].join('\n'),
      )
    },
  }
}
