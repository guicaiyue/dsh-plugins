// GitNexus 适配层：CLI 可用且当前工作树已索引时给符号/流程/影响面；否则一律优雅降级。
//
// 约定：任何失败都返回 { available: false, reason }，**绝不抛错**——三条命令都要求
// 「GitNexus 查不到写 null，别报错」。调用方把 null 写进结果里即可。
import { spawnSync } from 'node:child_process'
import { ROOT } from './repo.mjs'

const TIMEOUT_MS = 30_000
const ansiPattern = /\u001b\[[0-9;]*m/g

let cachedStatus = null

/** 当前工作树的 GitNexus 状态（进程内缓存一次）。 */
export function gitnexusStatus() {
  if (cachedStatus) return cachedStatus
  const result = spawnSync('gitnexus', ['status'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
  })
  if (result.error) {
    cachedStatus = { available: false, reason: result.error.code === 'ENOENT' ? 'not-installed' : 'spawn-failed' }
    return cachedStatus
  }
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  // 注意：未索引 / 不在 git 仓库里时 `gitnexus status` 退出码仍是 0，只能看文本。
  // 非 git 目录（例如从 tar 拷出来的副本）会打印「当前目录不是 git 仓库。」，不认这句会被误判成「已索引」。
  if (/当前目录不是 git 仓库|不是 git 仓库|not a git repository/i.test(output)) {
    cachedStatus = { available: false, reason: 'not-a-git-repo' }
    return cachedStatus
  }
  if (/尚未索引|尚未建立索引|not indexed/i.test(output)) {
    cachedStatus = { available: false, reason: 'not-indexed' }
    return cachedStatus
  }
  if (result.status !== 0) {
    cachedStatus = { available: false, reason: `status-exit-${result.status}` }
    return cachedStatus
  }
  cachedStatus = { available: true, reason: null }
  return cachedStatus
}

function extractJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

/**
 * 调 gitnexus 子命令并解析它输出的 JSON（CLI 会先打一行 banner，再打 JSON）。
 * @returns {{ ok: true, value: unknown } | { ok: false, error: string }}
 */
export function gitnexusJson(args) {
  const result = spawnSync('gitnexus', args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) return { ok: false, error: result.error.message }
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.replace(ansiPattern, '')
  const parsed = extractJson(output)
  if (parsed === null) {
    const snippet = output.replace(/\s+/g, ' ').trim().slice(0, 300)
    return { ok: false, error: snippet || `gitnexus ${args.join(' ')} 退出码 ${result.status}` }
  }
  return { ok: true, value: parsed }
}

/** 从源码里猜导出名（GitNexus 的符号查询要按名字；拿不到索引时也能用） */
export function exportedSymbolNames(content, limit = 5) {
  const names = []
  const add = (name) => {
    if (!name) return
    if (names.includes(name)) return
    if (names.length < limit) names.push(name)
  }
  for (const match of content.matchAll(
    /(?:^|\n)\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    add(match[1])
  }
  for (const match of content.matchAll(/(?:^|\n)\s*export\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.split(/\s+as\s+/)[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name)
    }
  }
  for (const match of content.matchAll(/(?:^|\n)\s*export\s+(?:type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
    add(match[1])
  }
  for (const match of content.matchAll(/(?:^|\n)\s*module\.exports\s*=\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.split(':')[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name)
    }
  }
  return names
}

/**
 * 文件级上下文：导出符号的 360 视图 + 相关执行流。不可用时返回 null。
 * @returns {{ symbols: { symbol: string, data: unknown }[], processes: unknown[] } | null}
 */
export function gitnexusFileContext(relativePath, content) {
  if (!gitnexusStatus().available) return null
  const symbols = []
  for (const symbol of exportedSymbolNames(content, 2)) {
    const result = gitnexusJson(['context', symbol, '--file', relativePath, '--limit', '5'])
    if (result.ok) symbols.push({ symbol, data: result.value })
  }
  let processes = []
  const query = gitnexusJson(['query', relativePath, '--limit', '3'])
  if (query.ok) {
    const value = query.value
    processes = Array.isArray(value?.processes) ? value.processes : []
  }
  if (symbols.length === 0 && processes.length === 0) return null
  return { symbols, processes }
}

/**
 * 符号影响面（upstream = 依赖它的项）。不可用时返回 null。
 * @returns {{ target: string, data: unknown } | null}
 */
export function gitnexusImpact(target, options = {}) {
  if (!gitnexusStatus().available) return null
  const args = ['impact', target, '--direction', options.direction ?? 'upstream', '--summary-only', '--limit', String(options.limit ?? 20)]
  if (options.file) args.push('--file', options.file)
  const result = gitnexusJson(args)
  if (!result.ok) return null
  const value = result.value
  // 没找到 / 有歧义都算「查到了但没结论」，照样写进结果（status 字段交给调用方判断）
  return { target, status: value?.status ?? (value?.error ? 'not-found' : 'ok'), data: value }
}
