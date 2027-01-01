#!/usr/bin/env node
// 检查 tarball 是否包含全部 Horon 关键运行时与手册文件。
//
// 这是 CI「Verify Horon assets are packed」与本地 `release:preflight` 的**同一份实现**，
// 避免 CI yaml 里另写 shell 循环造成口径漂移。
// （旧 yaml 用 `printf "$LIST" | grep -qx`，在 `set -o pipefail` 下 grep -q 命中即退出、
//   printf 吃 SIGPIPE 导致误报缺文件；这里在 Node 内存里用 Set 查，彻底没有管道问题。）
//
// 用法：node tools/release/check-horon-assets.mjs [tarball 路径]
//   省略路径时默认取 build/release/dsh-harness-<packages/dsh-harness/package.json version>.tgz
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HORON_REQUIRED_ASSETS } from '../harness-manifest/assets.mjs'
import { missingRequiredAssets, tarballEntries } from './lib/tarball.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 返回 `{ ok, missing, checked, total }`；文件不存在抛错。 */
export function checkHoronTarball(tgzPath) {
  if (!fs.existsSync(tgzPath)) {
    throw new Error(`找不到 tarball ${tgzPath}`)
  }
  const entries = tarballEntries(tgzPath)
  const missing = missingRequiredAssets(entries, HORON_REQUIRED_ASSETS)
  return { ok: missing.length === 0, missing, checked: HORON_REQUIRED_ASSETS.length, total: entries.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2]
  const version = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'packages/dsh-harness/package.json'), 'utf8'),
  ).version
  const tgzPath = path.resolve(
    arg ?? path.join(ROOT, 'build', 'release', `dsh-harness-${version}.tgz`),
  )
  try {
    const result = checkHoronTarball(tgzPath)
    if (!result.ok) {
      for (const entry of result.missing) {
        console.error(`::error::tarball 缺 ${entry}`)
      }
      console.error(`check-horon-assets failed: 缺 ${String(result.missing.length)} 个关键文件（先跑 assemble-horon.mjs 再 release:pack）`)
      process.exit(1)
    }
    console.log(
      `check-horon-assets ok: ${path.relative(ROOT, tgzPath) || tgzPath}（${String(result.checked)}/${String(result.checked)} 个 Horon 关键文件在包内，总条目 ${String(result.total)}）`,
    )
  } catch (error) {
    console.error(`check-horon-assets failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
