// 装配产物与接口清单的重生成：交给既有单一入口，不在这里重写第二份逻辑。
//
// 生成器落盘后有两件事必须跟着做，否则仓库会「红」：
//   1. 三份装配产物（`node tools/harness-manifest/generate.mjs`）——
//      清单 → cordis.patch.yml / package.json 的 exports+files / src/generated/modules.ts；
//   2. 接口清单（`node libs/dsh-api/scripts/inventory.mjs --write`）——
//      生成出来的模块会带 `export const inject = ['webServer']` 这类使用处，
//      `dsh-api:inventory:check` 与根 `pnpm verify` 会因此红（36→37 那种漂移）。
//
// 两件事都放在生成器的 callback 里执行：Nx 先落盘、再跑 callback（`--dry-run` 下都不跑）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './repo.mjs'

/** 会被重生成的三份装配产物（dry-run 提示与文档共用）。 */
export const MANIFEST_OUTPUTS = [
  'packages/dsh-harness/cordis.patch.yml',
  'packages/dsh-harness/package.json（exports + files）',
  'packages/dsh-harness/src/generated/modules.ts',
]

/** 接口清单的两个产物（`libs/dsh-api` 的唯一真源是源码本身）。 */
export const INVENTORY_OUTPUTS = ['libs/dsh-api/api-inventory.json', 'libs/dsh-api/dsh-api.md']

const INVENTORY_SCRIPT = 'libs/dsh-api/scripts/inventory.mjs'

function runNode(script, args, root) {
  const result = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  })
  if (result.error) throw new Error(`${script} 启动失败：${result.error.message}`)
  return result.status ?? -1
}

/** 同步跑清单生成器；失败就抛（让 `nx g` 以非 0 退出，别留半成品）。 */
export function writeManifest(root = ROOT) {
  const status = runNode('tools/harness-manifest/generate.mjs', [], root)
  if (status !== 0) {
    throw new Error(
      `清单生成器退出码 ${String(status)}：先修 modules/*/module.json，再运行 `
        + '`pnpm -s nx run dsh-harness:manifest:write`',
    )
  }
}

/** 同步跑接口清单生成器（`--write`）；脚本不在就跳过并说明（别的 checkout 可能没有 libs/dsh-api）。 */
export function writeInventory(root = ROOT) {
  if (!fs.existsSync(path.join(root, INVENTORY_SCRIPT))) {
    console.log(`[生成器] 没有 ${INVENTORY_SCRIPT}，跳过接口清单重生成`)
    return
  }
  const status = runNode(INVENTORY_SCRIPT, ['--write'], root)
  if (status !== 0) {
    throw new Error(
      `接口清单生成器退出码 ${String(status)}（node ${INVENTORY_SCRIPT} --write）：`
        + '先确认 libs/dsh-api 没坏，再重跑生成器',
    )
  }
}

/**
 * 说明「装配产物与接口清单接下来会被重生成」：两件事都交给 callback，Nx 只在真实写入时执行，
 * `--dry-run` 下既不改模块文件也不改这些产物（所以这段文字两种模式都成立）。
 */
export function printManifestNote({ verb = '重写' } = {}) {
  const lines = [
    '',
    `[生成器] 落盘后会${verb}这些生成物（dry-run 下不执行）：`,
    ...MANIFEST_OUTPUTS.map((item) => `  - ${item}`),
    ...INVENTORY_OUTPUTS.map((item) => `  - ${item}（node ${INVENTORY_SCRIPT} --write）`),
  ]
  console.log(lines.join('\n'))
}
