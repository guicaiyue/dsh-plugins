/**
 * 从 DSH 宿主的安装位置解析包。Preset 策略与压缩预算都要按宿主实际装的包版本选写法，
 * 共用这一处，避免各自拼解析起点。
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'
import { serviceOf, type HostCtx } from './types.ts'

const VERSION = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i

/** 解析起点：Profile 的安装锚点优先，其次启动脚本，最后本文件。 */
export function hostRequire(ctx: HostCtx): NodeJS.Require {
  const profile = serviceOf<{ installAnchor?: string }>(ctx, 'profileContext')
  const anchor = profile?.installAnchor
  if (typeof anchor === 'string' && (isAbsolute(anchor) || anchor.startsWith('file:'))) return createRequire(anchor)
  if (process.argv[1] && isAbsolute(process.argv[1])) return createRequire(process.argv[1])
  return createRequire(import.meta.url)
}

/** 宿主安装里某个包的版本；包不存在、读不了或版本不合规时返回 undefined。 */
export function hostPackageVersion(ctx: HostCtx, name: string, require: NodeJS.Require = hostRequire(ctx)): string | undefined {
  try {
    const version: unknown = JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version
    return typeof version === 'string' && VERSION.test(version) ? version : undefined
  } catch {
    return undefined
  }
}
