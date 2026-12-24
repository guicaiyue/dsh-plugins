/**
 * 宿主自检（登记进根行 `harness` 服务的 `registerSelfCheck`，诊断入口 / `harness_diagnostics` 读它）。
 *
 * 两条检查：
 *   1. `state-file`：数据目录 `$DSH_HOME/context-domains/` 可写（写一个临时探针文件后**立刻删掉**），
 *      并确认 `state.json` 可读可解析（尚未创建算 ok，detail 明说；存在但读不了/坏 JSON 是失败）；
 *   2. `catalog`：用模块真实的 catalog 读取面（`catalog.ts` 的 `readSkillCatalog`）读一次 skill 目录；
 *      skills 服务缺失 → skipped（这次不适用），读取抛错 → 失败 + 原因。
 *
 * 约束：
 * - 自检**永不抛错**：每条各自 try/catch，失败给中文可读原因；
 * - 只读（唯一的写是临时探针文件，同一次 try 的 finally 里删除；目录不存在时允许 `mkdir -p`），
 *   **不改**真实 `state.json` 的内容，也不创建它；
 * - detail 用短标签（`context-domains/state.json`），不输出绝对路径、不输出 state 内容。
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  failItem,
  okItem,
  selfCheckOf,
  skipItem,
  type SelfCheckContributor,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@dsh-harness/kernel'
import { readSkillCatalog } from './catalog.ts'
import { dataDir, stateFile } from './paths.ts'
import type { HostCtx } from './types.ts'

/** 贡献者 id（与 `module.json` 的模块 id 一致）。 */
export const CONTEXT_DOMAINS_SELF_CHECK_ID = 'context-domains'
/** 贡献者显示名（与 `module.json` 的 `name` 一致）。 */
export const CONTEXT_DOMAINS_SELF_CHECK_NAME = 'ContextDomains'
/** detail 里用的短标签（不写绝对路径）。 */
export const STATE_FILE_LABEL = 'context-domains/state.json'

type EnvLike = Readonly<Record<string, string | undefined>>

export interface ContextDomainsSelfCheckOptions {
  /** 环境变量来源；默认 `process.env`（测试注入临时 `DSH_HOME`）。 */
  readonly env?: EnvLike | undefined
  /** 探针文件后缀的随机源（测试可注入固定值；默认 `crypto.randomBytes`）。 */
  readonly randomSuffix?: (() => string) | undefined
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCodeOf(error: unknown): string {
  if (error !== null && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code
  }
  return reasonOf(error)
}

function defaultRandomSuffix(): string {
  return randomBytes(6).toString('hex')
}

/**
 * state 文件检查：数据目录可写（临时探针）+ `state.json` 可读可解析。
 * 探针写在同一个 try 里、finally 删除，任何分支都不留残留。
 */
export function checkStateFile(env: EnvLike, randomSuffix: () => string): SelfCheckItem {
  const name = 'state-file'
  let dir: string
  let file: string
  try {
    dir = dataDir(env)
    file = stateFile(env)
  } catch (error) {
    return failItem(name, `解析数据目录失败：${reasonOf(error)}`)
  }

  let createdDir = false
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      createdDir = true
    } catch (error) {
      return failItem(name, `数据目录不可创建：${errorCodeOf(error)}`)
    }
  }

  const probe = path.join(dir, `state.json.probe-${randomSuffix()}`)
  let writeError: unknown
  try {
    fs.writeFileSync(probe, '{}', { encoding: 'utf8', mode: 0o600 })
  } catch (error) {
    writeError = error
  } finally {
    try {
      fs.rmSync(probe, { force: true })
    } catch {
      // 探针清理失败不改变结论（下一次探针名不同，不会盖住真实文件）。
    }
  }
  if (writeError !== undefined) {
    return failItem(name, `数据目录不可写：${errorCodeOf(writeError)}`)
  }

  if (!fs.existsSync(file)) {
    const note = createdDir ? '（本次自检创建了数据目录）' : ''
    return okItem(name, `数据目录可写；${STATE_FILE_LABEL} 尚未创建${note}`)
  }

  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return failItem(name, `${STATE_FILE_LABEL} 存在但不可读：${errorCodeOf(error)}`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return failItem(name, `${STATE_FILE_LABEL} 存在但不是合法 JSON：${reasonOf(error)}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return failItem(name, `${STATE_FILE_LABEL} 存在但不是 JSON 对象`)
  }
  return okItem(name, `${STATE_FILE_LABEL} 可读写（临时探针已清理）`)
}

/** catalog 检查：用模块真实的 `readSkillCatalog` 读一次目录。 */
async function checkCatalog(ctx: HostCtx): Promise<SelfCheckItem> {
  const name = 'catalog'
  try {
    const result = await readSkillCatalog(ctx, {})
    if (result.available !== true) {
      return skipItem(name, 'skipped：skills 服务不可见，catalog 这次读不到')
    }
    const scopes =
      result.presetCount > 0 ? `全局 + ${String(result.presetCount)} 个预设作用域` : '仅全局层'
    const partial = result.complete === true ? '' : '；部分 provider 未读完（降级）'
    return okItem(name, `catalog 可读：${String(result.skills.length)} 个 skill（${scopes}）${partial}`)
  } catch (error) {
    return failItem(name, `catalog 读取失败：${reasonOf(error)}`)
  }
}

function runContextDomainsSelfCheck(
  ctx: HostCtx | undefined,
  options: ContextDomainsSelfCheckOptions,
): Promise<SelfCheckResult> {
  const env = options.env ?? process.env
  const randomSuffix = options.randomSuffix ?? defaultRandomSuffix
  return (async (): Promise<SelfCheckResult> => {
    try {
      let stateItem: SelfCheckItem
      try {
        stateItem = checkStateFile(env, randomSuffix)
      } catch (error) {
        stateItem = failItem('state-file', `检查 state 文件时出错：${reasonOf(error)}`)
      }
      const catalogItem = await checkCatalog(ctx ?? {})
      return selfCheckOf([stateItem, catalogItem])
    } catch (error) {
      return selfCheckOf([failItem('self-check', `环境调控自检异常：${reasonOf(error)}`)])
    }
  })()
}

/**
 * 建环境调控模块的宿主自检贡献者：
 * `registerHarnessSelfCheck(ctx, contextDomainsSelfCheck(ctx, { env }))`。
 *
 * @param ctx 模块行的 ctx（真实 Cordis 或测试桩）
 * @param options 环境变量来源（默认 `process.env`）
 */
export function contextDomainsSelfCheck(
  ctx: HostCtx | undefined,
  options: ContextDomainsSelfCheckOptions = {},
): SelfCheckContributor {
  return {
    id: CONTEXT_DOMAINS_SELF_CHECK_ID,
    name: CONTEXT_DOMAINS_SELF_CHECK_NAME,
    check: (): Promise<SelfCheckResult> => runContextDomainsSelfCheck(ctx, options),
  }
}
