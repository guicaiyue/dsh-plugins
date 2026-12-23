// 装配产物的重生成：交给既有单一入口，不在这里重写第二份逻辑。
//
// `pnpm -s nx run dsh-harness:manifest:write` 等价于 `node tools/harness-manifest/generate.mjs`，
// 它按 modules/*/module.json 重写三份可提交产物。生成器在 Nx 落盘之后（generator 的
// `callback` 时机）调它，`--dry-run` 时不会执行（Nx 在 dry-run 下根本不跑 callback）。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { ROOT } from './repo.mjs'

/** 会被重生成的三份产物（dry-run 提示与文档共用）。 */
export const MANIFEST_OUTPUTS = [
  'packages/dsh-harness/cordis.patch.yml',
  'packages/dsh-harness/package.json（exports + files）',
  'packages/dsh-harness/src/generated/modules.ts',
]

/** 同步跑清单生成器；失败就抛（让 `nx g` 以非 0 退出，别留半成品）。 */
export function writeManifest(root = ROOT) {
  const script = path.join(root, 'tools/harness-manifest/generate.mjs')
  const result = spawnSync(process.execPath, [script], { cwd: root, stdio: 'inherit', env: process.env })
  if (result.error) throw new Error(`清单生成器启动失败：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `清单生成器退出码 ${String(result.status)}：先修 modules/*/module.json，再运行 `
        + '`pnpm -s nx run dsh-harness:manifest:write`',
    )
  }
}

/**
 * 说明「装配产物接下来会被重生成」：生成器把这件事交给 callback，Nx 只在真实写入时执行它，
 * `--dry-run` 下既不改模块文件也不改这三份产物（所以这段文字两种模式都成立）。
 */
export function printManifestNote({ verb = '重写' } = {}) {
  const lines = [
    '',
    `[生成器] 落盘后会${verb}这三份装配产物（dry-run 下不执行）：`,
    ...MANIFEST_OUTPUTS.map((item) => `  - ${item}`),
  ]
  console.log(lines.join('\n'))
}
