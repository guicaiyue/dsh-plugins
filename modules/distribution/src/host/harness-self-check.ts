/**
 * Distribution 宿主自检：受管清单只有本包 + GitHub API 主机名。
 *
 * 两条都从模块实际用的那份配置出发（`config.ts` 的 `normalizeConfig`，与
 * `createUpdater` 调的是同一个函数）：
 *   1. `managed` 只能有一条、且必须是 `{ dir: 'dsh-harness', name: 'dsh-harness',
 *      pack: 'dsh-harness' }` —— 本模块只做自更新；旧 profile 的兄弟插件条目会被
 *      `normalizeManaged` 忽略并 warn，归一化结果的形状在这里再验一次。
 *   2. `apiBase` 只报告主机名（`new URL(apiBase).host`），**不写完整 URL、不写
 *      token / Authorization**。配置里没有 `apiBase` 时用的是 `config.ts` 的
 *      `DEFAULT_API_BASE`（`https://api.github.com`，与 updater 拼 Release 地址时用的
 *      是同一个常量），detail 里如实写「默认基址」。
 *
 * 永不抛错：配置读取 / URL 解析失败都折成 `failItem` + 中文可读原因。
 */
import {
  failItem,
  okItem,
  selfCheckOf,
  type SelfCheckContributor,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@dsh-harness/kernel'
import { SELF_ENTRY, normalizeConfig, type UpdaterConfig } from './config.ts'

/** 贡献者 id（与模块清单 `module.json` 的 `id` 一致）。 */
export const SELF_CHECK_ID = 'distribution'

/** 诊断里显示的模块名（`module.json` 的 `name`）。 */
export const SELF_CHECK_NAME = 'Distribution'

/** 条目名：受管清单只有本包。 */
export const MANAGED_ITEM = 'managed'

/** 条目名：GitHub API 主机名（只报主机，不含 token）。 */
export const API_BASE_ITEM = 'api-base'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 受管条目的短描述（`dir/name/pack`），只用于失败说明。 */
function describeManaged(entry: unknown): string {
  if (entry === null || typeof entry !== 'object') return String(entry)
  const record = entry as Record<string, unknown>
  return [record.dir, record.name, record.pack]
    .map((value) => (typeof value === 'string' && value !== '' ? value : '?'))
    .join('/')
}

/**
 * 「受管清单 = 本包一条」的判定（纯函数，测试可以直接喂坏清单）。
 *
 * 归一化后的 `managed` 正常只有 `SELF_ENTRY` 一条；不是数组 / 条数不对 /
 * 三字段被改成别的包 → `failItem` 并说明差在哪。
 */
export function managedSelfCheckItem(managed: unknown): SelfCheckItem {
  if (!Array.isArray(managed)) {
    return failItem(MANAGED_ITEM, `受管清单不是数组，无法确认只更新 ${SELF_ENTRY.name}`)
  }
  const entries = managed as readonly unknown[]
  if (entries.length !== 1) {
    const listed = entries.length === 0 ? '无' : entries.slice(0, 4).map(describeManaged).join('、')
    return failItem(
      MANAGED_ITEM,
      `受管清单应只有 ${SELF_ENTRY.name} 一条，实际 ${String(entries.length)} 条（${listed}）`,
    )
  }
  const only = entries[0]
  const record = only !== null && typeof only === 'object' ? (only as Record<string, unknown>) : {}
  const dir = textOf(record.dir)
  const name = textOf(record.name)
  const pack = textOf(record.pack)
  if (dir === SELF_ENTRY.dir && name === SELF_ENTRY.name && pack === SELF_ENTRY.pack) {
    return okItem(
      MANAGED_ITEM,
      `受管条目只有 ${SELF_ENTRY.name}（dir/name/pack 都是 ${SELF_ENTRY.name}）`,
    )
  }
  return failItem(
    MANAGED_ITEM,
    `受管条目不符：期望 ${SELF_ENTRY.dir}/${SELF_ENTRY.name}/${SELF_ENTRY.pack}，实际 ${dir || '?'}/${name || '?'}/${pack || '?'}`,
  )
}

/**
 * 「GitHub API 基址」的判定（纯函数）：只取主机名，detail 里不出现完整 URL / 查询串 / token。
 *
 * `fromDefault` 为真表示配置里没有可用的 `apiBase`、用的是 `config.ts` 的默认基址。
 */
export function apiBaseSelfCheckItem(
  apiBase: unknown,
  options: { readonly fromDefault?: boolean } = {},
): SelfCheckItem {
  const raw = textOf(apiBase)
  if (raw === '') {
    return failItem(API_BASE_ITEM, 'GitHub API 基址为空：配置没给 apiBase，默认基址也没生效')
  }
  let host = ''
  try {
    host = new URL(raw).host
  } catch {
    return failItem(API_BASE_ITEM, 'GitHub API 基址不是合法 URL，读不到主机名')
  }
  if (host === '') {
    return failItem(API_BASE_ITEM, 'GitHub API 基址里没有主机名')
  }
  const source = options.fromDefault === true ? '默认基址' : '配置的 apiBase'
  return okItem(API_BASE_ITEM, `GitHub API 主机：${host}（${source}；只显示主机名）`)
}

/** 配置里显式给的 apiBase（与 `normalizeConfig` 的有效性规则一致）；没有 / 无效 → null。 */
function configuredApiBase(rawConfig: unknown): string | null {
  const raw =
    rawConfig !== null && typeof rawConfig === 'object'
      ? (rawConfig as { apiBase?: unknown }).apiBase
      : undefined
  if (typeof raw !== 'string' || raw.trim() === '') return null
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

/**
 * Distribution 的自检贡献者（id `distribution` / name `Distribution`）。
 *
 * 传 `apply` 收到的原始行配置（与 `createUpdater` 同一份），这样查的就是 updater
 * 真正会用的受管清单与 API 基址。
 */
export function distributionSelfCheck(rawConfig?: unknown): SelfCheckContributor {
  return {
    id: SELF_CHECK_ID,
    name: SELF_CHECK_NAME,
    check: (): SelfCheckResult => {
      try {
        const config: UpdaterConfig = normalizeConfig(rawConfig)
        const fromDefault = configuredApiBase(rawConfig) === null
        return selfCheckOf([
          managedSelfCheckItem(config.managed),
          apiBaseSelfCheckItem(config.apiBase, { fromDefault }),
        ])
      } catch (error) {
        return selfCheckOf([failItem('self-check', `配置解析失败：${messageOf(error)}`)])
      }
    },
  }
}
