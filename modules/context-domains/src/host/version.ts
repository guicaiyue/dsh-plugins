/**
 * 插件自报版本：只从包根 `package.json` 读，绝不手写常量。
 *
 * 之前 /health 里写死 '0.1.0'，发到 0.3.x 之后它仍报 0.1.0，排障时先被骗一次。
 * 包根用共享内核的 `packageRootOf`（从本文件的 `import.meta.url` 向上找最近的 package.json）：
 * 源码树里是仓库根的 package.json，构建产物里是 `packages/dsh-harness/package.json`，
 * 两边都拿到同一个真值；读不到就退 '0.0.0'（不抛，插件照常起来）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { packageRootOf } from '@dsh-harness/kernel'

function readVersion(): string {
  try {
    const root = packageRootOf(import.meta.url)
    const parsed: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    const version = (parsed as { version?: unknown } | null)?.version
    return typeof version === 'string' && version !== '' ? version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export const VERSION: string = readVersion()
