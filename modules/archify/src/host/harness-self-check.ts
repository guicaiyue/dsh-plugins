/**
 * Archify 宿主自检：数据目录可写 + 项目台账可读。
 *
 * 登记进根行 kernel（`registerHarnessSelfCheck`），诊断入口
 * `GET /api/harness/diagnostics` 与 `harness_diagnostics` 工具会汇总这两条。
 *
 * 两条都只读：
 *   1. 可写性用「写一个探针文件后在同一次 try/finally 里删掉」验证；
 *   2. 台账走 kernel 的 `readJsonFile`（与 `store.ts` 的 `load()` 同一条解析路径），
 *      **不**调用 `ProjectStore.load()` —— 它在坏文件时会改名备份，自检不该动用户数据。
 *
 * 永不抛错：fs / 解析失败都折成 `failItem` + 中文可读原因。detail 里只用短标签
 * （目录基名 / 文件名），不写绝对路径、不写环境变量值。
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  JsonFileError,
  failItem,
  okItem,
  readJsonFile,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@dsh-harness/kernel'
import { ledgerPath, type ResolvedConfig } from './config.ts'

/** 贡献者 id（与模块清单 `module.json` 的 `id` 一致）。 */
export const SELF_CHECK_ID = 'archify'

/** 诊断里显示的模块名（`module.json` 的 `name`）。 */
export const SELF_CHECK_NAME = 'Archify'

/** 条目名：数据目录可写。 */
export const DATA_DIR_ITEM = 'data-dir'

/** 条目名：项目台账（`projects.json`）可读。 */
export const LEDGER_ITEM = 'project-ledger'

/** 探针文件名前缀（测试用它断言探针被清干净）。 */
export const PROBE_PREFIX = '.harness-self-check-'

/** 配置里的数据目录；空 / 非字符串一律当「没有」（不编造路径）。 */
function directoryOf(config: ResolvedConfig | undefined): string | null {
  const raw = config?.dataDir
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
}

/** 路径短标签：只写目录基名，不写绝对路径（detail 不暴露用户目录结构）。 */
function labelOf(dir: string): string {
  const base = path.basename(dir)
  return base === '' || base === '.' || base === path.sep ? '数据目录' : base
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 失败原因里出现的绝对路径换成短标签。 */
function scrub(text: string, dir: string): string {
  if (dir === '') return text
  return text.split(dir).join(labelOf(dir))
}

/** 数据目录可写：mkdir → 写探针 → 立刻删（同一 try/finally）。 */
function checkDataDir(config: ResolvedConfig): SelfCheckItem {
  const dir = directoryOf(config)
  if (dir === null) {
    return skipItem(DATA_DIR_ITEM, 'skipped：配置里没有可用的数据目录，无法探测可写性')
  }
  let probe: string | null = null
  try {
    mkdirSync(dir, { recursive: true })
    probe = path.join(dir, `${PROBE_PREFIX}${randomBytes(4).toString('hex')}.probe`)
    writeFileSync(probe, 'archify harness self-check probe\n', { encoding: 'utf8', mode: 0o600 })
    return okItem(DATA_DIR_ITEM, `数据目录可写（${labelOf(dir)}）`)
  } catch (error) {
    return failItem(
      DATA_DIR_ITEM,
      `数据目录不可写：${scrub(messageOf(error), dir)}（${labelOf(dir)}）`,
    )
  } finally {
    if (probe !== null) {
      try {
        unlinkSync(probe)
      } catch {
        // 探针可能根本没写出来；清理失败不改变「不可写」这个结论。
      }
    }
  }
}

/** 项目台账可读：不存在 = 尚未创建（正常首跑）；存在但读不了 / 坏 JSON = 失败。 */
async function checkLedger(config: ResolvedConfig): Promise<SelfCheckItem> {
  const dir = directoryOf(config)
  if (dir === null) {
    return skipItem(LEDGER_ITEM, 'skipped：配置里没有可用的数据目录，读不到项目清单')
  }
  const file = ledgerPath(config)
  const name = path.basename(file)
  try {
    await readJsonFile<unknown>(file)
    return okItem(LEDGER_ITEM, `项目清单可读（${name}）`)
  } catch (error) {
    if (error instanceof JsonFileError && error.code === 'not-found') {
      return okItem(LEDGER_ITEM, `项目清单尚未创建（${name}）`)
    }
    return failItem(LEDGER_ITEM, `项目清单不可读：${scrub(messageOf(error), dir)}（${name}）`)
  }
}

/**
 * Archify 的自检贡献者（id `archify` / name `Archify`）。
 *
 * 用 `apply` 里已解析好的配置，所以查的是模块真正会读写的那个数据目录
 * （`$DSH_HOME/dsh-archify-projects/`，或配置里显式给的 `dataDir`）。
 */
export function archifySelfCheck(config: ResolvedConfig): SelfCheckContributor {
  return {
    id: SELF_CHECK_ID,
    name: SELF_CHECK_NAME,
    check: async (): Promise<SelfCheckResult> => {
      try {
        return selfCheckOf([checkDataDir(config), await checkLedger(config)])
      } catch (error) {
        return selfCheckOf([failItem('self-check', `自检本身出错：${messageOf(error)}`)])
      }
    },
  }
}
