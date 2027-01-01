// tarball 只读检查工具：供 release:pack、Horon 资产检查、preflight、ship:host 共用。
import crypto from 'node:crypto'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { HORON_REQUIRED_ASSETS } from '../../harness-manifest/assets.mjs'

/** 从给定条目清单里找出缺失的 Horon 关键文件（纯函数）。 */
export function missingRequiredAssets(entries, required = HORON_REQUIRED_ASSETS) {
  const present = new Set(entries)
  return required
    .map((rel) => `package/lib/modules/memory/assets/${rel}`)
    .filter((entry) => !present.has(entry))
}

/** `tar -tzf` 列出非目录条目。 */
export function tarballEntries(tgzPath) {
  const result = spawnSync('tar', ['-tzf', tgzPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`tar -tzf 失败：${(result.stderr || '').trim()}`)
  }
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.endsWith('/'))
}

/** 读取 tarball 内 `package/package.json`。 */
export function readTarballManifest(tgzPath) {
  const result = spawnSync('tar', ['-xOzf', tgzPath, 'package/package.json'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`tarball 缺 package/package.json：${(result.stderr || '').trim()}`)
  }
  return JSON.parse(result.stdout)
}

/** 计算 sha256（hex，与 SHA256SUMS.txt 一致）与 sha512 SRI integrity（pnpm lockfile 格式）。 */
export function fileHashes(filePath) {
  const data = fs.readFileSync(filePath)
  return {
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
    integrity: `sha512-${crypto.createHash('sha512').update(data).digest('base64')}`,
  }
}
