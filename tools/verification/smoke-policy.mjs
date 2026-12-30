#!/usr/bin/env node
// 本地候选与 CI 共用的浏览器冒烟纯判定：import 无副作用，仅直接执行时提供 CLI。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export function isExplicitPureDocsPath(p) {
  if (typeof p !== 'string') return false
  const s = p.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  return /^docs\/[^\0]+\.(?:md|mdx)$/.test(s)
}

/** 仅非空且全部为 docs/**.md(x) 时返回 false；skill/契约设计/build/宿主客户端/测试工具/空输入一律 true。 */
export function requiresBrowserSmoke(paths) {
  return !Array.isArray(paths) || paths.length === 0 || !paths.every(isExplicitPureDocsPath)
}

if (process.argv[1]) {
  let direct = false
  try { direct = import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href } catch {}
  if (direct) {
    const args = process.argv.slice(2)
    let paths = args
    if (args.length === 1 && args[0] === '--stdin') {
      const chunks = []
      for await (const c of process.stdin) chunks.push(c)
      const text = Buffer.concat(chunks).toString('utf8')
      paths = (text.includes('\0') ? text.split('\0') : text.split(/\r?\n/)).filter((s) => s.trim() !== '')
    } else if (args.length === 0) {
      process.stderr.write('用法：node tools/verification/smoke-policy.mjs <path...> | --stdin（需冒烟 exit 0，纯文档 exit 1）\n')
      process.exit(2)
    }
    process.exit(requiresBrowserSmoke(paths) ? 0 : 1)
  }
}
