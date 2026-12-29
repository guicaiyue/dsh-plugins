/**
 * 压缩预算 → compaction-basic 的 modelPolicy 换算（纯函数，无副作用）。
 *
 * 两套公式（都只看 resolveCompactSpec 算出的 thresholdTokens）：
 * - legacy（0.3.0-rc.1、0.3.0-rc.4）：
 *     threshold = floor(min(window * thresholdRatio, (window - reservedOutput) - headroomTokens))
 *     retainTokens 一直生效（没有开关）。
 * - modern（0.4.0-rc.1 起）：
 *     threshold = floor(min(window * thresholdRatio, window - headroomTokens))  // 不再扣 reservedOutput
 *     并且 threshold 必须给摘要留出输出空间：fittedOutputCap(maxTokens, window, threshold) >= minSummaryTokens，
 *     否则 resolveCompactSpec 抛 TargetPressureConfigError（自动压缩被跳过）；
 *     retainTokens 只在 retainTail: true 时生效。
 *
 * 两套都写 thresholdRatio = 1，把 headroomTokens 反解成「窗口 - 目标阈值」：
 * legacy 用 (window - reservedOutput) - 目标阈值，modern 用 window - 目标阈值。
 * 目标阈值 = min(预算, 该套公式允许的最大值)：legacy 最大是 window - reservedOutput（headroom 不能为负），
 * modern 最大是 window - 摘要最小输出空间（见 maxThresholdTokens）。
 */

/** 压缩后保留的原文尾巴占阈值的比例（太小等于每轮全 summarize，太大压不动）。 */
export const RETAIN_SHARE = 0.25

/** modern 显式写进 policy 的摘要输出上限：与 compaction-basic 0.4 的默认值一致（DEFAULT_SUMMARY_TOKENS）。 */
const SUMMARY_MAX_TOKENS = 65_536
/** modern 显式写进 policy 的最小摘要输出：与 compaction-basic 0.4 的默认值一致（DEFAULT_MIN_SUMMARY_TOKENS）。 */
const SUMMARY_MIN_TOKENS = 16_384
/** output-cap.ts 的估算余量：min(32768, room / 4)。 */
const SUMMARY_MARGIN_TOKENS = 32_768
const SUMMARY_MARGIN_SHARE = 4
/** minSummaryTokens 不超过它时余量按房间的 1/4 算，否则按固定 32768（与 output-cap.ts 的 inputBudget 同界）。 */
const SUMMARY_RATIO_LIMIT = SUMMARY_MARGIN_TOKENS * (SUMMARY_MARGIN_SHARE - 1)

export type CompactionScheme = 'legacy' | 'modern'

/** 写进 engine.config.modelPolicies 的一条精确覆盖；只带该套公式认识的键。 */
export interface CompactionPolicy {
  readonly provider: string
  readonly model: string
  readonly thresholdRatio: number
  readonly headroomTokens: number
  readonly retainTokens: number
  readonly retainTail?: boolean
  readonly maxTokens?: number
  readonly minSummaryTokens?: number
}

export interface CompactionPolicyInput {
  readonly provider: string
  readonly model: string
  readonly window: number
  readonly reserved: number
  readonly budget: number
  readonly scheme: CompactionScheme
}

export type CompactionPlan =
  | {
      readonly ok: true
      readonly policy: CompactionPolicy
      /** 引擎按该套公式实际算出的 thresholdTokens（读数与它一致）。 */
      readonly thresholdTokens: number
      readonly retainTokens: number
      /** 该套公式允许的最大阈值；预算超过它就会被钳住。 */
      readonly maxThresholdTokens: number
      readonly clamped: boolean
    }
  | { readonly ok: false; readonly reason: string }

/** compaction-basic 0.4 的 fittedOutputCap：摘要请求最多能给多少输出 token。 */
function fittedOutputCap(maxTokens: number, window: number, inputTokens: number): number {
  const room = window - inputTokens
  return Math.min(maxTokens, Math.floor(room - Math.min(SUMMARY_MARGIN_TOKENS, room / SUMMARY_MARGIN_SHARE)))
}

/** 摘要输出空间检查要求的最小房间：fittedOutputCap 仍能达到 minSummaryTokens 的最小整数 room。 */
function requiredSummaryRoom(minSummaryTokens: number): number {
  return minSummaryTokens <= SUMMARY_RATIO_LIMIT
    ? Math.ceil(minSummaryTokens * SUMMARY_MARGIN_SHARE / (SUMMARY_MARGIN_SHARE - 1))
    : minSummaryTokens + SUMMARY_MARGIN_TOKENS
}

/** 保留尾巴：约 25% 阈值，至少 1（阈值只有 1 时只能留 0）；原生会校验 retainTokens < thresholdTokens。 */
function retainFor(threshold: number): number {
  return Math.max(0, Math.min(threshold - 1, Math.max(1, Math.floor(threshold * RETAIN_SHARE))))
}

/**
 * 该套公式允许的最大阈值；窗口小到给不出正的压力预算时返回 0（这时不注入 policy）。
 * legacy 的瓶颈是「窗口 - 输出预留」，modern 的瓶颈是摘要最小输出空间（reservedOutput 不参与阈值）。
 */
export function maxThresholdTokens(scheme: CompactionScheme, window: number, reserved: number): number {
  if (!Number.isFinite(window) || !Number.isFinite(reserved)) return 0
  if (scheme === 'legacy') {
    const messageBudget = window - reserved
    return messageBudget > 0 ? Math.floor(messageBudget) : 0
  }
  const max = window - requiredSummaryRoom(SUMMARY_MIN_TOKENS)
  return max > 0 ? Math.floor(max) : 0
}

/**
 * 把用户预算翻译成一条 modelPolicy，并给出引擎实际会算出的阈值。
 * 返回 ok: false 表示该模型在对应公式下给不出合法阈值（不注入 policy，由调用方如实降级）。
 */
export function planCompactionPolicy(input: CompactionPolicyInput): CompactionPlan {
  const { provider, model, scheme } = input
  if (provider === '' || model === '') return { ok: false, reason: '缺少 provider/model' }
  const window = Math.floor(input.window)
  const reserved = Math.max(0, Math.floor(input.reserved))
  if (!Number.isFinite(window) || window <= 0) {
    return { ok: false, reason: `窗口 ${String(input.window)} 不是正整数` }
  }
  const max = maxThresholdTokens(scheme, window, reserved)
  if (max < 1) {
    return {
      ok: false,
      reason: scheme === 'legacy'
        ? `窗口 ${window} 不大于输出预留 ${reserved}，没有压力预算`
        : `窗口 ${window} 太小，留不出摘要最小输出空间 ${requiredSummaryRoom(SUMMARY_MIN_TOKENS)}`,
    }
  }
  const wanted = Number.isFinite(input.budget) ? Math.floor(input.budget) : max
  const threshold = Math.min(Math.max(1, wanted), max)
  const retain = retainFor(threshold)
  const base = { provider, model, thresholdRatio: 1, retainTokens: retain }
  const policy: CompactionPolicy = scheme === 'legacy'
    ? { ...base, headroomTokens: window - reserved - threshold }
    : {
        ...base,
        headroomTokens: window - threshold,
        retainTail: true,
        maxTokens: SUMMARY_MAX_TOKENS,
        minSummaryTokens: SUMMARY_MIN_TOKENS,
      }
  // 自检：modern 的摘要输出空间检查必须过（房间边界有浮点，这里按原生公式再算一遍）。
  if (scheme === 'modern' && fittedOutputCap(SUMMARY_MAX_TOKENS, window, threshold) < SUMMARY_MIN_TOKENS) {
    return { ok: false, reason: `窗口 ${window} 留不出摘要最小输出空间 ${SUMMARY_MIN_TOKENS}` }
  }
  return {
    ok: true,
    policy,
    thresholdTokens: threshold,
    retainTokens: retain,
    maxThresholdTokens: max,
    clamped: wanted > max,
  }
}

/**
 * 从引擎装载时解析过的 config 形状判断是哪一套公式；认不出返回 undefined。
 * 0.4 的 resolveConfig 产物多了 retainTail / minSummaryTokens；0.3 只有 compactionRetries。
 */
export function detectCompactionScheme(config: unknown): CompactionScheme | undefined {
  if (config === null || typeof config !== 'object') return undefined
  const bag = config as Record<string, unknown>
  if ('retainTail' in bag || 'minSummaryTokens' in bag) return 'modern'
  if ('compactionRetries' in bag) return 'legacy'
  return undefined
}

/** 新公式从 0.4.0-alpha.1 开始；版本串解析不了返回 undefined。 */
export function schemeForVersion(version: string | undefined): CompactionScheme | undefined {
  if (typeof version !== 'string') return undefined
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (match === null) return undefined
  const major = Number(match[1])
  const minor = Number(match[2])
  return major > 0 || minor >= 4 ? 'modern' : 'legacy'
}

/**
 * 形状和包版本都认不出时按 modern：0.4 起是后续版本的方向，且 modern 的钳制多留了摘要输出空间；
 * 真正旧版的 resolved config 一定带 compactionRetries，形状探测不会漏到这一步。
 */
export const DEFAULT_SCHEME: CompactionScheme = 'modern'
