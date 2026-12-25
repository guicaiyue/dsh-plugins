/**
 * memory 模块的宿主自检（登记进根行 `harness` 服务的 `memory` 贡献者）。
 *
 * 三条真实检查，全部只读：
 *   ① `bundled-source` —— Horon 运行时源码能解析到（内置 `horon-src` / 配置的 `root` / `~/horon`）；
 *   ② `local-runtime`  —— 本地运行时可用：uv 管理的 venv 就绪（或配置的 Python 存在）；
 *   ③ `local-db`       —— `<dataDir>/horon.db` 存在且可读（16 字节探针）。
 *
 * 自检**永不抛错**：每条检查各自 try/catch，失败给中文可读原因。detail 只放短标签
 * （`~/.horon`、目录名、`horon.db`），不塞环境变量值或长绝对路径——匿名诊断不返回 detail，
 * 但 owner 工具会看到，所以宁可短。
 *
 * 「这次不适用」用 `skipItem`（源码都缺时运行时 / 数据库两项没意义，不算失败）。
 */
import { accessSync, closeSync, constants, existsSync, openSync, readSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  failItem,
  okItem,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckItem,
} from '@dsh-harness/kernel'
import { localSettings, managedReady } from './local-files.ts'
import { bundledSourceAvailable } from './local.ts'
import { serviceSettings } from './outbound.ts'
import { dbFileFor, resolveDataDir } from './paths.ts'
import type { LocalSettings } from './local-types.ts'
import type { HostCtx, MemoryConfig, OutboundServiceId } from './types.ts'

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** 短标签：家目录缩成 `~`，太长只留末级名（`~/.horon`、`horon.db`）。 */
function shortPath(file: string): string {
  const home = os.homedir()
  let label = file
  if (home && (file === home || file.startsWith(home + path.sep))) label = `~${file.slice(home.length)}`
  if (label.length > 48) label = `…${path.sep}${path.basename(file)}`
  return label
}

/** 一句话原因（不塞整条命令 / 长路径）。 */
function brief(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const first = raw.split('\n')[0] ?? raw
  return first.length > 80 ? `${first.slice(0, 77)}…` : first
}

/** fs 错误 → 短中文原因（不把绝对路径带进 detail）。 */
function fsReason(error: unknown): string {
  const code = (error as { code?: unknown } | null | undefined)?.code
  if (typeof code !== 'string') return brief(error)
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return '权限不足（EACCES）'
    case 'EISDIR':
      return '同名路径是目录（EISDIR）'
    case 'ENOENT':
      return '文件不存在（ENOENT）'
    case 'EMFILE':
    case 'ENFILE':
      return '打开文件过多（EMFILE）'
    case 'EIO':
      return '磁盘读取错误（EIO）'
    default:
      return `读取失败（${code}）`
  }
}

function safeItem(name: string, run: () => SelfCheckItem): SelfCheckItem {
  try {
    return run()
  } catch (error) {
    return failItem(name, `检查出错：${brief(error)}`)
  }
}

function looksLikePath(value: string): boolean {
  return path.isAbsolute(value) || value.includes('/') || value.includes('\\')
}

/** ① Horon 源码可解析（内置 `horon-src` / 配置 `root` / `~/horon`）。 */
function sourceItem(s: LocalSettings): SelfCheckItem {
  if (s.sourceAvailable) {
    const label = s.sourceBundled ? '内置 horon-src' : shortPath(s.sourceDir)
    return okItem('bundled-source', `Horon 源码可解析（${label}，frontend/cli.py 在）`)
  }
  const bundled = bundledSourceAvailable()
  return failItem(
    'bundled-source',
    `找不到 Horon 源码：缺 frontend/cli.py（期望 ${shortPath(s.sourceDir)}；内置 horon-src ${
      bundled ? '存在但不可用' : '缺失'
    }）；请安装带 horon-src 的发布包，或把 root 指向 Horon 仓库`,
  )
}

/** ② 本地运行时 / venv 状态。 */
function runtimeItem(s: LocalSettings): SelfCheckItem {
  if (!s.sourceAvailable) return skipItem('local-runtime', 'Horon 源码缺失，运行时检查不适用')
  if (!s.managed) {
    if (looksLikePath(s.python) && !existsSync(s.python))
      return failItem('local-runtime', `配置的 Python 不存在：${shortPath(s.python)}`)
    return okItem('local-runtime', `使用配置的 Python：${path.basename(s.python)}（未探测版本）`)
  }
  if (managedReady(s)) return okItem('local-runtime', `uv 管理的 venv 就绪（${shortPath(s.venvDir)}）`)
  const venvPython = path.relative(s.venvDir, s.venvPython) || 'python'
  const missing = existsSync(s.venvPython) ? '锁文件哈希不匹配（依赖可能没装全）' : `缺 ${venvPython}`
  return failItem(
    'local-runtime',
    `venv 未就绪（${shortPath(s.venvDir)}）：${missing}；修复后可在设置页点「准备运行时」重试`,
  )
}

/** ③ `<dataDir>/horon.db` 存在且可读。 */
function databaseItem(s: LocalSettings, config: MemoryConfig | undefined): SelfCheckItem {
  if (!s.sourceAvailable) return skipItem('local-db', 'Horon 源码缺失，数据库检查不适用')
  // 数据目录与数据库文件：`paths.ts` 的同一套推导；`config.dbFile` 显式指定时以它为准（`s.dbFile`）。
  const file = text(config?.dbFile) !== undefined ? s.dbFile : dbFileFor(resolveDataDir(config))
  const label = shortPath(file)
  if (!existsSync(file))
    return failItem('local-db', `数据库还没建（${label} 不存在）；首次调用 horon 工具时会创建`)
  try {
    accessSync(file, constants.R_OK)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, Buffer.alloc(16), 0, 16, 0)
    } finally {
      closeSync(fd)
    }
    const bytes = statSync(file).size
    return okItem('local-db', `数据库可读（${label}，${bytes} 字节）`)
  } catch (error) {
    return failItem('local-db', `数据库不可读：${fsReason(error)}`)
  }
}

/** ④⑤⑥ 三个模型服务的外发模式：默认 off 是正常态；remote 没 key（且不是本地回环端点）才是问题。 */
function serviceItem(config: MemoryConfig | undefined, id: OutboundServiceId): SelfCheckItem {
  const e = serviceSettings(config, undefined, id)
  const name = `${id}-mode`
  const what = id === 'embedding' ? '向量' : id === 'namer' ? '起名' : 'Jev 语义判定'
  if (e.mode === 'off') {
    return okItem(name, e.explicit ? `已关闭（${what}不外发）` : `已关闭（默认：${what}不外发）`)
  }
  if (!e.configured) {
    const env = id === 'embedding' ? 'HORON_EMBEDDING_API_KEY' : id === 'namer' ? 'HORON_NAMER_API_KEY' : 'HORON_JEV_API_KEY'
    const effect =
      id === 'embedding'
        ? '本地读写照常，向量不会写入，钩子失败会记 degraded'
        : id === 'namer'
          ? '维护页的 suggest_name / audit --concept 会失败并可见'
          : '带 Jev 题的传感器会退化按正则激活并提示失败'
    return failItem(
      name,
      `remote 已开启但没拿到 key（${env}）；${effect}。本地回环服务（如 http://127.0.0.1:PORT）可把 baseUrl 指过去，key 可空`,
    )
  }
  return okItem(name, `已开启（显式 remote，${e.baseUrl || '默认地址'}）`)
}

export interface MemorySelfCheckOptions {
  /** 行的配置（`MemoryConfig`）：数据目录 / 源码目录 / Python 都从它推导。 */
  readonly config?: MemoryConfig | undefined
  /** 覆盖 settings 推导（测试注入临时目录或模拟源码缺失）。默认 `localSettings`。 */
  readonly settings?: ((config?: MemoryConfig | undefined) => LocalSettings) | undefined
}

/** 造一个 `memory` 自检贡献者（测试可注入 settings 以隔离目录）。 */
export function createMemorySelfCheck(options: MemorySelfCheckOptions = {}): SelfCheckContributor {
  const config = options.config
  const resolve = options.settings ?? localSettings
  return {
    id: 'memory',
    name: 'Memory',
    check: () => {
      let s: LocalSettings
      try {
        s = resolve(config)
      } catch (error) {
        const reason = `配置无法解析：${brief(error)}`
        return selfCheckOf([
          failItem('bundled-source', reason),
          failItem('local-runtime', reason),
          failItem('local-db', reason),
          failItem('embedding-mode', reason),
          failItem('namer-mode', reason),
          failItem('jev-mode', reason),
        ])
      }
      return selfCheckOf([
        safeItem('bundled-source', () => sourceItem(s)),
        safeItem('local-runtime', () => runtimeItem(s)),
        safeItem('local-db', () => databaseItem(s, config)),
        safeItem('embedding-mode', () => serviceItem(config, 'embedding')),
        safeItem('namer-mode', () => serviceItem(config, 'namer')),
        safeItem('jev-mode', () => serviceItem(config, 'jev')),
      ])
    },
  }
}

/**
 * 模块行用的自检贡献者（`id: 'memory'`、`name: 'Memory'`）。
 * `ctx` 目前不参与判定（自检只读文件系统），保留参数是为了接线处按 `memorySelfCheck(ctx, config)` 调用。
 */
export function memorySelfCheck(
  _ctx?: HostCtx | undefined,
  config?: MemoryConfig | undefined,
): SelfCheckContributor {
  return createMemorySelfCheck({ config })
}
