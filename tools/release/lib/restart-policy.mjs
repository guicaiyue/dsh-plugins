import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// 与 tsdown.client.config.mjs 的入口、CLIENT_CHUNK_FILE 和 sourcemap 对齐。
// 不能忽略整个 dist/，也不能忽略 lib/ 下的 sourcemap、README 或其他宿主资产。
const CLIENT = /^dist\/client(?:\.[A-Za-z0-9][A-Za-z0-9._-]*)?\.js(?:\.map)?$/
const ignored = (name) => name === 'README.md' || CLIENT.test(name)

// GNU tar 的 -O 只写 stdout，-vv 把同一遍扫描的逐项长度、路径写到 stderr。
// 不落盘、不拿归档里的路径去打开文件，也不为上千项资产逐次解压。非预期格式一律降级重启。
function readPackage(tgzPath) {
  const { status, stdout, stderr } = spawnSync('tar', [
    '--force-local', '--numeric-owner', '--quoting-style=escape', '--ignore-zeros', '-xOvvzf', tgzPath,
  ], {
    env: { PATH: process.env.PATH, LC_ALL: 'C.UTF-8' },
    maxBuffer: 128 * 1024 * 1024,
    timeout: 30_000,
  })
  if (status !== 0) throw new Error('tarball 读取失败')
  const files = new Map()
  let offset = 0
  const listing = new TextDecoder('utf-8', { fatal: true }).decode(stderr)
  for (const line of listing.replace(/\n$/, '').split('\n')) {
    const match = /^([-d])\S{9}\s+\d+\/\d+\s+(\d+) \d{4}-\d\d-\d\d \d\d:\d\d package\/([^\\]*)$/.exec(line)
    if (!match) throw new Error('tarball 条目类型、路径或格式异常')
    const [, type, size, name] = match
    const parts = name.split('/')
    if (type === 'd' && (size !== '0' || parts.pop() !== '')) throw new Error('tarball 目录异常')
    if (parts.some((part) => !part || part === '.' || part === '..') || files.has(name)) {
      throw new Error('tarball 路径异常或重复')
    }
    if (type === 'd') continue
    const end = offset + Number(size)
    files.set(name, stdout.subarray(offset, end))
    offset = end
  }
  if (offset !== stdout.length) throw new Error('tarball 文件长度不符')
  return files
}

function manifestConfig(bytes) {
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (manifest.name !== 'dsh-harness' || typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('package.json 包名或版本异常')
  }
  delete manifest.version
  return manifest
}

/** 安装前比较真实已装包和待装包。只在可以证明宿主不变时跳过重启。 */
export function restartPolicy(installedDir, tgzPath) {
  try {
    const files = readPackage(tgzPath)
    for (const name of ['package.json', 'lib/index.js', 'cordis.patch.yml', 'dist/client.js']) {
      if (!files.get(name)?.length) return { restart: true, reason: `新包缺少有效的 ${name}` }
    }
    const config = manifestConfig(files.get('package.json'))
    for (const target of Object.values(config.exports ?? {})) {
      if (typeof target !== 'string' || !target.startsWith('./') || !files.get(target.slice(2))?.length) {
        return { restart: true, reason: `新包缺少 package.json 导出文件 ${target}` }
      }
    }

    // pnpm 的包根通常是软链；只允许跟随这一层，包内的链接或特殊文件都视为不确定。
    const root = fs.realpathSync(installedDir)
    let clientChanged = false
    for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue
      const fullPath = path.join(entry.parentPath, entry.name)
      const name = path.relative(root, fullPath)
      if (!entry.isFile()) return { restart: true, reason: `已装包存在非常规文件 ${name}` }
      const next = files.get(name)
      if (ignored(name)) {
        if (CLIENT.test(name) && (!next || !fs.readFileSync(fullPath).equals(next))) clientChanged = true
        files.delete(name)
        continue
      }
      if (!next) return { restart: true, reason: `新包移除了 ${name}` }
      const prev = fs.readFileSync(fullPath)
      const same = name === 'package.json'
        ? JSON.stringify(manifestConfig(prev)) === JSON.stringify(config)
        : prev.equals(next)
      if (!same) {
        return { restart: true, reason: `宿主文件或配置变化：${name}` }
      }
      files.delete(name)
    }
    for (const name of files.keys()) {
      if (!ignored(name)) return { restart: true, reason: `已装包缺少 ${name} 或新包新增该文件` }
      if (CLIENT.test(name)) clientChanged = true
    }
    if (!fs.existsSync(path.join(root, 'dist/client.js'))) return { restart: true, reason: '无法确定原浏览器入口' }
    return { restart: false, clientChanged, reason: clientChanged ? '仅浏览器产物变化，宿主内容一致' : '宿主和浏览器产物均未改变' }
  } catch (error) {
    return { restart: true, reason: `无法确认宿主内容一致：${error.message}` }
  }
}
