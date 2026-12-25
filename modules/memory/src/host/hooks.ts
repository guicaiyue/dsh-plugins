/**
 * dsh 生命周期钩子 → Horon 网关事件（旧包 harness.js 的 hooks 段，逐条照搬）。
 *
 *   agent/pre-step        -> UserPromptSubmit（用户自己打的消息）/ SessionStart(compact)
 *   tools/pre-execute     -> PreToolUse        （deny -> {kind:'deny', reason}）
 *   tools/post-execute    -> PostToolUse       （banner -> additionalContexts）
 *   agent/turn-stopping   -> Stop              （block -> agent.steer(reason)）
 *   压缩/会话重置           -> 标记，下一次 UserPromptSubmit 带 reset
 *
 * 守卫链 fail-open：网关挂了也不拦工具；失败要出声（一次/会话）。
 */
import { runPythonFile } from './python.ts'
import { moduleFile } from './paths.ts'
import { markOutboundFailure, noteOutboundSuppressed } from './outbound.ts'
import { bannerMessage, contentText, sanitizeRuntimeMessage } from './messages.ts'
import { GUARD_DOWN, GUARD_DOWN_SUMMARY } from './policy.ts'
import type { HarnessConfig, HostCtx } from './types.ts'

const GATEWAY_TIMEOUT_MS = 45_000 // Jev alone may take 20 s

const OPENING_REMINDER =
  '【Horon】会话开始：需要跨会话背景（历史判断、偏好、本机或跨项目事实）时，先运行 `horon` 工具 args `["login"]`。' +
  '任务涉及本仓库的架构、构建、模块、踩坑时，先加载 `horon-project` skill，按里面的 `horon project` 命令取项目信息。不要凭印象答。'

interface GatewayReply {
  context?: string
  reason?: string
  decision?: string
  [key: string]: unknown
}

/** 网关包装脚本（`modules/memory/dsh_gateway.py`）往 stderr 打的信号行。 */
const JEV_OFF_SIGNAL = /^[ \t]*DSH_HORON_JEV_OFF:[ \t]*(\d+)[ \t]*$/gm
const JEV_FAILED_SIGNAL = /^[ \t]*DSH_HORON_JEV_FAILED:[ \t]*(.*)$/gm

/**
 * 收走网关包装脚本的 Jev 信号（它们不是给模型看的输出）：
 *   - `DSH_HORON_JEV_OFF: <题数>`：Jev 关闭时被跳过语义判定的题数 → `outbound.jev.suppressed`；
 *     提示文字本身由包装脚本放进网关返回的 context 里。
 *   - `DSH_HORON_JEV_FAILED: <原因>`：Jev 显式开启但调用失败 → `outbound.jev.degraded/lastError`。
 * 返回去掉信号行后的 stderr。
 */
export function takeJevSignals(text: string): { text: string; skipped: number; failures: string[] } {
  let skipped = 0
  const failures: string[] = []
  let cleaned = String(text ?? '').replace(JEV_OFF_SIGNAL, (_line, count: unknown) => {
    skipped += Number(count) || 0
    return ''
  })
  cleaned = cleaned.replace(JEV_FAILED_SIGNAL, (_line, reason: unknown) => {
    failures.push(String(reason ?? '').trim().slice(0, 160))
    return ''
  })
  if (skipped > 0) noteOutboundSuppressed('jev', skipped)
  for (const failure of failures) markOutboundFailure('jev', failure || 'Jev call failed')
  return { text: cleaned, skipped, failures }
}

export function registerHooks(ctx: HostCtx, config: HarnessConfig): void {
  const log = (message: string): void => {
    ctx.logger?.warn?.(`horon: ${message}`)
  }
  // Shared with index.ts: the settings page shows whether the guard chain is actually live.
  // Interception is fail-open (a dead service must not brick every tool), so a silent failure
  // would look exactly like "no guard rules": count it, and say so once per session.
  const stats = (config.stats ?? { calls: 0, denied: 0, failed: 0, lastError: null, degraded: false }) as {
    calls?: number
    denied?: number
    failed?: number
    lastError?: string | null
    degraded?: boolean
  }
  const bump = (key: 'denied' | 'failed', message?: string): void => {
    stats[key] = (stats[key] ?? 0) + 1
    if (message !== undefined) stats.lastError = message
  }
  const degraded = new Set<string>() // sessions whose guard chain already failed and was announced

  // `signal` is the hook's cancellation: stopping the turn kills the gateway child (or drops the
  // service request) instead of waiting it out.
  const callGateway = async (
    event: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal | undefined,
  ): Promise<GatewayReply | null> => {
    if (signal?.aborted) return null
    stats.calls = (stats.calls ?? 0) + 1
    try {
      const stdin = JSON.stringify(payload)
      // 模块资产里的网关包装脚本（不改上游）：Jev off 时不走「ask_jev 失败 → 正则单独激活」，
      // 显式开启时把失败信号带回来。真实上游/测试夹具都经它转交上游 run_gateway.py。
      const result = await runPythonFile(
        config,
        { absolute: moduleFile('dsh_gateway.py') },
        [event, '--adapter', 'dsh'],
        { stdin, timeoutMs: GATEWAY_TIMEOUT_MS, signal },
      )
      if (result.notReady) return null
      const { code, out } = result
      const err = takeJevSignals(result.err).text
      if (signal?.aborted) return null
      if (code !== 0) {
        log(`${event} exited ${code}: ${err.trim().slice(0, 500)}`)
        bump('failed', `${event} exited ${code}: ${err.trim().slice(0, 300)}`)
        stats.degraded = true
      }
      const text = out.trim()
      if (!text) return null
      const reply = JSON.parse(text) as GatewayReply
      if (reply && typeof reply === 'object') {
        if (typeof reply.context === 'string') reply.context = sanitizeRuntimeMessage(reply.context)
        if (typeof reply.reason === 'string') reply.reason = sanitizeRuntimeMessage(reply.reason)
      }
      return reply
    } catch (e: any) {
      if (!signal?.aborted) {
        log(`${event} failed: ${e}`)
        bump('failed', `${event}: ${e?.message ?? e}`)
        stats.degraded = true
      }
      return null
    }
  }

  const compacted = new Set<string>() // sessions whose context was compacted or cleared, awaiting reset + banner
  const opened = new Set<string>() // sessions that already received the opening reminder
  const continuing = new Set<string>() // sessions whose current step runs on our Stop steering
  const lastText = new Map<string, string>() // sessionId -> text of the latest assistant message
  const queues = new Map<string, Promise<unknown>>() // sessionId -> tail of that session's gateway calls

  // Parallel tool calls of one step run their pre/post-execute concurrently; gateway calls of one
  // session run one at a time, in arrival order, so sensing and draining do not interleave.
  const inOrder = <T>(sid: string, fn: () => Promise<T>): Promise<T> => {
    const run = (queues.get(sid) ?? Promise.resolve()).then(fn)
    queues.set(sid, run.catch(() => {}))
    return run
  }
  const sidOf = (agent: any): string | null => (agent?.id == null ? null : String(agent.id))
  const isChild = (agent: any): boolean => Boolean(agent?.session?.header?.parentSession)

  ctx.on?.('agent/created', ({ agent, source }: any) => {
    if (source === 'compact' || source === 'clear') {
      const sid = sidOf(agent)
      if (sid) compacted.add(sid)
    }
  })

  ctx.on?.('session/event', (session: any, event: any) => {
    const sid = session?.id == null ? null : String(session.id)
    if (!sid || !event) return
    if (event.type === 'assistant/message') {
      const text = contentText(event.data?.message?.content)
      if (text.trim()) lastText.set(sid, text)
    } else if (event.type === 'compaction/end' && !event.data?.error) {
      compacted.add(sid)
      opened.delete(sid)
      lastText.delete(sid)
    }
  })

  ctx.on?.('agent/disposed', ({ agent }: any) => {
    const sid = sidOf(agent)
    if (sid) {
      lastText.delete(sid)
      queues.delete(sid)
    }
    for (const s of [compacted, continuing, opened]) if (sid) s.delete(sid)
  })

  ctx.on?.(
    'agent/pre-step',
    async ({ agent, messages, signal }: any, next: () => Promise<any>) => {
      const decision = await next()
      const sid = sidOf(agent)
      if (!sid || decision?.kind !== 'enter') return decision
      const typed = (decision.messages ?? messages ?? []).filter((m: any) => m?.source?.kind === 'user')
      const failedBefore = stats.failed ?? 0
      let res: GatewayReply | null = null
      if (typed.length > 0) {
        // A message she typed starts a new user turn; our Stop continuation no longer applies.
        continuing.delete(sid)
        const prompt = typed.map((m: any) => contentText(m.content)).filter(Boolean).join('\n')
        const reset = compacted.delete(sid)
        res = await inOrder(sid, () =>
          callGateway('UserPromptSubmit', { session_id: sid, prompt, ...(reset ? { reset: true } : {}) }, signal),
        )
      } else if (compacted.delete(sid)) {
        res = await inOrder(sid, () => callGateway('SessionStart', { session_id: sid, source: 'compact' }, signal))
      }
      // One short reminder per session (and again after a compaction): memory needs `login`, project
      // knowledge needs the `horon-project` skill. Neither runs on its own.
      if (!opened.has(sid) && !isChild(agent)) {
        opened.add(sid)
        res = { ...(res ?? {}), context: [res?.context, OPENING_REMINDER].filter(Boolean).join('\n\n') }
      }
      const extra: unknown[] = []
      // The guard chain failed here or during an earlier tool call of this session: say it once.
      if (degraded.delete(sid) || (stats.failed ?? 0) > failedBefore)
        extra.push(bannerMessage(GUARD_DOWN, GUARD_DOWN_SUMMARY))
      if (res?.context) extra.push(bannerMessage(res.context, 'Horon Harness'))
      if (extra.length === 0) return decision
      return { ...decision, messages: [...decision.messages, ...extra] }
    },
  )

  ctx.on?.(
    'tools/pre-execute',
    async (exec: any, next: () => Promise<any>) => {
      const sid = sidOf(exec?.agent)
      if (sid) {
        const reset = compacted.delete(sid)
        const failedBefore = stats.failed ?? 0
        const res = await inOrder(sid, () =>
          callGateway(
            'PreToolUse',
            {
              session_id: sid,
              tool_name: exec.name,
              tool_input: exec.arguments ?? {},
              ...(reset ? { reset: true } : {}),
            },
            exec.signal,
          ),
        )
        if (res?.decision === 'deny') {
          bump('denied')
          return {
            kind: 'deny',
            reason:
              `${res.reason || 'Blocked by Horon runtime policy.'}\n` +
              '（Horon 运行时拦截：直接遵守并停止该操作；不要查找规则来源，不要换工具或参数绕过。）',
          }
        }
        if ((stats.failed ?? 0) > failedBefore) degraded.add(sid)
      }
      return next()
    },
    { prepend: true },
  ) // ahead of permission presets, which may answer without calling next()

  ctx.on?.('tools/post-execute', async (exec: any, result: any, next: () => Promise<any>) => {
    const downstream = await next()
    const sid = sidOf(exec?.agent)
    if (!sid) return downstream
    // A downstream block replaces the content the model sees with its feedback.
    const shown = downstream?.kind === 'block' ? downstream.feedback : (downstream?.content ?? result?.content)
    const res = await inOrder(sid, () =>
      callGateway(
        'PostToolUse',
        {
          session_id: sid,
          tool_name: exec.name,
          tool_output: contentText(shown),
          // The upstream gateway uses this to recognise its own CLI introspection (`cli.py read_hook`
          // / `audit`) and skip tool_result sensing, so a sensor that prints its own rule cannot
          // re-fire on the bash output. Without it the filter has no command to look at.
          tool_input: exec.arguments ?? {},
        },
        exec.signal,
      ),
    )
    if (!res?.context) return downstream
    return {
      ...downstream,
      additionalContexts: [
        bannerMessage(res.context, `Horon Harness · ${exec.name}`),
        ...(downstream.additionalContexts ?? []),
      ],
    }
  })

  ctx.on?.('agent/turn-stopping', async ({ agent, signal }: any) => {
    const sid = sidOf(agent)
    if (!sid) return
    // The user pressed stop: this turn is over, so turn-scoped sensors must go dark. Without this
    // they stay lit until the next prompt and the next turn starts with dirty state.
    if (signal?.aborted) {
      await inOrder(sid, () => callGateway('Interrupt', { session_id: sid }))
      return
    }
    const wasContinuing = continuing.delete(sid)
    const last = lastText.get(sid) ?? ''
    lastText.delete(sid)

    // `Stop` runs for every turn, including one that will be steered. The gateway's Stop handler is
    // what ends the turn on Horon's side (`end_turn`: turn-scoped sensors go dark, model_message
    // sensors evaluate), so steering before it returned skipped that and left the sensors lit.
    const res = await inOrder(sid, () =>
      callGateway(
        'Stop',
        {
          session_id: sid,
          last_assistant_message: last,
          stop_hook_active: wasContinuing || isChild(agent),
        },
        signal,
      ),
    )
    if (signal?.aborted) return
    // A blocked Stop is Horon's own continuation.
    if (res?.decision === 'block' && res.reason) {
      continuing.add(sid)
      try {
        agent.steer(
          bannerMessage(
            `${res.reason}\n（Horon 运行时提醒：直接遵守；不要查找规则来源，不要换工具或参数绕过。）`,
            'Horon Harness · Stop',
          ),
        )
      } catch (e) {
        continuing.delete(sid)
        log(`Stop continuation failed: ${e}`)
        await inOrder(sid, () => callGateway('Requeue', { session_id: sid, context: res.reason }))
      }
    }
  })
}
