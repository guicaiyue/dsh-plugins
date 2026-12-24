/** 本地运行时准备：复制内置源码、uv + Python 3.12、依赖同步、tag 插件播种（旧包 local.js 的中段）。 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { proxied } from './paths.ts'
import {
  copySource,
  ensureEnvFile,
  hasCli,
  IS_WIN,
  lockHash,
  managedReady,
  sha256,
} from './local-files.ts'
import { runLocalCli } from './local-exec.ts'
import { init, setStep } from './local-state.ts'
import { seedTagPlugins } from './seed.ts'
import type { LocalSettings } from './local-types.ts'

const UV_VERSION = '0.13.8'
const PYTHON_VERSION = '3.12'
const STALE_LOCK_MS = 30 * 60_000

/** 内置 Horon 源码的候选（发布包里的 `horon-src/` 只有在组装后才存在）。 */
export const BUNDLED_SOURCE_CLI = 'frontend/cli.py'
export { hasCli }

function uvName(): string {
  return IS_WIN ? 'uv.exe' : 'uv'
}

function uvAsset(): string {
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : null
  const target = ({
    win32: arch && `${arch}-pc-windows-msvc`,
    linux: arch && `${arch}-unknown-linux-gnu`,
    darwin: arch && `${arch}-apple-darwin`,
  } as Record<string, string | null | undefined>)[process.platform]
  if (!target)
    throw new Error(
      `no uv build for ${process.platform}/${process.arch}; set \`python\` (or HORON_PYTHON) instead`,
    )
  return `uv-${target}.${IS_WIN ? 'zip' : 'tar.gz'}`
}

/** 显式指定的 uv（`HORON_UV=/path/to/uv`）：给本机已有 uv、或离线复用同一个 uv 的场景用。 */
function explicitUv(): string | undefined {
  const given = process.env.HORON_UV?.trim()
  if (!given) return undefined
  const abs = path.resolve(given.replace(/^~(?=$|[\\/])/, process.env.HOME ?? ''))
  return existsSync(abs) ? abs : undefined
}

function findUv(s: LocalSettings): string | undefined {
  // 显式入口优先（默认行为不变：没有 HORON_UV 时还是「运行时 bin → PATH → 下载 pinned 版本」）。
  const explicit = explicitUv()
  if (explicit !== undefined) return explicit
  const own = path.join(s.runtimeDir, 'bin', uvName())
  if (existsSync(own)) return own
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, uvName())
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {}
  }
  return undefined
}

function runTool(
  cmd: string,
  args: readonly string[],
  { env, cwd, log }: { env?: Record<string, string> | undefined; cwd?: string | undefined; log?: ((message: string) => void) | undefined } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, shell: false, windowsHide: true })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', (error) => reject(new Error(`${cmd}: ${error.message}`)))
    child.on('close', (code) => {
      const out = Buffer.concat(chunks).toString('utf8').trim()
      if (log && out) log(out.split('\n').slice(-3).join('\n'))
      if (code === 0) resolve(out)
      else reject(new Error(`${path.basename(cmd)} ${args.slice(0, 2).join(' ')} exited with code ${code}\n${out.slice(-1500)}`))
    })
  })
}

function findFile(dir: string, name: string, depth: number): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory() && depth > 0) {
      const hit = findFile(full, name, depth - 1)
      if (hit) return hit
    }
  }
  return undefined
}

async function downloadUv(s: LocalSettings, log: (message: string) => void): Promise<string> {
  const asset = uvAsset()
  const direct = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset}`
  const tmp = path.join(s.runtimeDir, 'tmp')
  await fs.rm(tmp, { recursive: true, force: true })
  await fs.mkdir(tmp, { recursive: true })
  log(`downloading uv ${UV_VERSION}`)
  const fetchOk = async (url: string): Promise<Response> => {
    const candidates = s.proxy ? [proxied(url, s.proxy), url] : [url]
    let lastError: unknown
    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate, { redirect: 'follow' })
        if (res.ok) return res
        lastError = new Error(`HTTP ${res.status}`)
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error(`request failed: ${url}`)
  }
  const res = await fetchOk(direct).catch((error: unknown) => {
    throw new Error(`downloading ${direct} failed: ${error instanceof Error ? error.message : String(error)}`)
  })
  const archive = path.join(tmp, asset)
  await fs.writeFile(archive, Buffer.from(await res.arrayBuffer()))
  let sumRes: Response
  try {
    sumRes = await fetchOk(`${direct}.sha256`)
  } catch (error) {
    await fs.rm(tmp, { recursive: true, force: true })
    throw new Error(`uv checksum failed: cannot fetch ${direct}.sha256 (${error instanceof Error ? error.message : String(error)})`)
  }
  const expected = ((await sumRes.text()).trim().split(/\s+/)[0] ?? '').toLowerCase()
  const actual = sha256(await fs.readFile(archive))
  if (actual !== expected) {
    await fs.rm(tmp, { recursive: true, force: true })
    throw new Error(`uv checksum mismatch for ${asset}\nexpected ${expected}\nactual   ${actual}`)
  }
  const out = path.join(tmp, 'x')
  await fs.mkdir(out, { recursive: true })
  const tar = IS_WIN ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  await runTool(tar, ['-xf', archive, '-C', out], { log })
  const found = findFile(out, uvName(), 2)
  if (!found) throw new Error(`${uvName()} not found in ${asset}`)
  const bin = path.join(s.runtimeDir, 'bin')
  await fs.mkdir(bin, { recursive: true })
  const dest = path.join(bin, uvName())
  await fs.rm(dest, { force: true })
  await fs.rename(found, dest)
  try {
    await fs.chmod(dest, 0o755)
  } catch {}
  await fs.rm(tmp, { recursive: true, force: true })
  return dest
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error: any) {
    return error?.code === 'EPERM'
  }
}

async function acquireLock(s: LocalSettings, log: (message: string) => void): Promise<() => Promise<void>> {
  const file = path.join(s.runtimeDir, 'init.lock')
  await fs.mkdir(s.runtimeDir, { recursive: true })
  for (;;) {
    try {
      const fh = await fs.open(file, 'wx')
      await fh.writeFile(String(process.pid))
      await fh.close()
      return () => fs.rm(file, { force: true })
    } catch (error: any) {
      if (error?.code !== 'EEXIST' && error?.code !== 'EPERM' && error?.code !== 'EBUSY') throw error
    }
    try {
      const holder = Number.parseInt(await fs.readFile(file, 'utf8'), 10)
      const age = Date.now() - statSync(file).mtimeMs
      if (age > STALE_LOCK_MS || (Number.isInteger(holder) && !pidAlive(holder))) {
        await fs.rm(file, { force: true })
        continue
      }
    } catch {}
    setStep(init.step || 2, '等待另一个 dsh 进程完成 Horon 运行时初始化', log)
    await sleep(2000)
  }
}

async function prepareManagedPython(s: LocalSettings, log: (message: string) => void): Promise<void> {
  if (managedReady(s)) return
  const release = await acquireLock(s, log)
  try {
    if (managedReady(s)) return
    // 缓存目录默认落在数据目录里；显式给了 UV_CACHE_DIR（例如本机已有的 uv 缓存）就复用它，
    // 这样第二次准备同一份 lock 不用重新下载 wheel。
    const uvEnv: Record<string, string> = {
      UV_CACHE_DIR: process.env.UV_CACHE_DIR?.trim() || path.join(s.runtimeDir, 'uv-cache'),
      UV_NO_CONFIG: '1',
    }
    // Reuse uv's own managed-Python directory (~/.local/share/uv/python by default) when 3.12 is
    // already installed there; forcing a fresh download under the data directory would repeat a
    // 30 MB fetch for every dataDir and fails on hosts where GitHub is unreachable.
    if (process.env.UV_PYTHON_INSTALL_DIR) uvEnv.UV_PYTHON_INSTALL_DIR = process.env.UV_PYTHON_INSTALL_DIR
    if (s.proxy) {
      // uv replaces this base with the gh-proxy prefix, so the Python download takes the same
      // path as the uv download instead of hitting GitHub directly.
      uvEnv.UV_PYTHON_INSTALL_MIRROR = proxied(
        'https://github.com/astral-sh/python-build-standalone/releases/download',
        s.proxy,
      )
    }
    let uv = findUv(s)
    if (!uv) {
      setStep(1, `准备 uv ${UV_VERSION}`, log)
      uv = await downloadUv(s, log)
    }
    if (!existsSync(s.venvPython)) {
      setStep(2, `下载 Python ${PYTHON_VERSION} 并创建环境`, log)
      const venvArgs = ['venv', s.venvDir, '--python', PYTHON_VERSION, '--managed-python', '--clear']
      try {
        await runTool(uv, venvArgs, { env: uvEnv, log })
      } catch (error) {
        if (!uvEnv.UV_PYTHON_INSTALL_MIRROR) throw error
        log('Python download through the mirror failed; retrying directly')
        delete uvEnv.UV_PYTHON_INSTALL_MIRROR
        await runTool(uv, venvArgs, { env: uvEnv, log })
      }
    }
    setStep(3, '安装 Horon Python 依赖', log)
    await runTool(uv, ['pip', 'sync', s.lockPath, '--python', s.venvPython], { env: uvEnv, log })
    await fs.writeFile(path.join(s.venvDir, '.horon-lock-hash'), lockHash(s), 'utf8')
  } finally {
    await release()
  }
}

async function syncTagPlugins(s: LocalSettings, log: (message: string) => void): Promise<void> {
  const target = path.join(s.srcDir, 'backend', 'tag_plugins')
  let names: string[]
  try {
    names = await fs.readdir(s.tagPluginsDir)
  } catch {
    return
  }
  const files = names.filter((name) => name.endsWith('.py'))
  if (files.length === 0) return
  await fs.mkdir(target, { recursive: true })
  for (const name of files) {
    await fs.copyFile(path.join(s.tagPluginsDir, name), path.join(target, name)).catch(() => {})
  }
  log(`tag plugins: mirrored ${files.length} file(s)`)
}

/** 一次进程内的完整准备（复制源码 → Python 环境 → .env → tag 插件 → 镜像）。 */
export async function prepareLocalRuntime(
  s: LocalSettings,
  models: Readonly<Record<string, unknown>> | undefined,
  log: (message: string) => void,
): Promise<void> {
  await copySource(s, log)
  if (s.managed) await prepareManagedPython(s, log)
  setStep(3, '同步 Horon 环境', log)
  await ensureEnvFile(s, log)
  const seeded = await seedTagPlugins({
    tagPluginsDir: s.tagPluginsDir,
    runCli: (args) => runLocalCli(s, models, args, { timeoutMs: 30_000 }),
  })
  for (const note of seeded.copied) log(`tag plugin installed: ${note}`)
  for (const note of seeded.registered) log(`tag registered: ${note}`)
  if (seeded.failed.length) log(`tag plugin: ${seeded.failed.join('; ')}`)
  await syncTagPlugins(s, log)
}
