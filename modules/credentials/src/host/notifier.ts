/**
 * 凭证事件扇出（`credentials/reference-updated` / `credentials/record-updated`）。
 *
 * DSH 的 `CredentialProvider.notifyUpdated/notifyRecordUpdated` 用的是
 * `this.ctx.events.dispatch('emit', args)` 且不带 thisArg/filter。门面不是 Cordis `Service`
 * 子类（避免把 cordis 打进模块产物），所以在这里复刻同一套「监听者失败被收容、INVARIANT 重抛」
 * 的语义：行为与 DSH 基类一致，换后端也不改变事件契约。
 */
import type { CredentialKey, CredentialRef, LoggerLike } from './types.ts'

/** Cordis `ctx.events` 里 notifier 用到的那一个方法（不算把 cordis 类型引进模块）。 */
interface EventBusLike {
  dispatch(kind: string, args: readonly unknown[]): Iterable<(subject: string) => unknown>
}

/** notifier 需要的 ctx 能力面：只有 `events`（门面的其它能力不在这里）。 */
interface NotifierCtxLike {
  readonly events?: EventBusLike | undefined
}

export interface CredentialNotifier {
  notifyUpdated(ref: CredentialRef): void
  notifyRecordUpdated(key: CredentialKey): void
}

/** 建一个把两个事件扇出到 `ctx.events` 的 notifier。 */
export function createCredentialNotifier(ctx: NotifierCtxLike, logger: LoggerLike = {}): CredentialNotifier {
  function warnListenerFailure(event: string, subject: string, error: unknown): void {
    try {
      logger.warn?.(`credentials: a ${event} listener for "${subject}" failed`)
      logger.warn?.(String(error instanceof Error ? error.message : error))
    } catch {
      // 日志缺失绝不能改写已提交操作的结果。
    }
  }

  function fanOut(event: string, subject: string): void {
    let invariantFailure: unknown
    const args = [event, subject]
    const bus = ctx.events
    if (bus === undefined) throw new Error('credentials: ctx.events is unavailable (Cordis context expected)')
    for (const listener of bus.dispatch('emit', args)) {
      try {
        const returned = listener(subject)
        if (returned != null && typeof (returned as { then?: unknown }).then === 'function') {
          Promise.resolve(returned).then(undefined, (error: unknown) => warnListenerFailure(event, subject, error))
        }
      } catch (error: unknown) {
        if ((error as { code?: unknown } | null)?.code === 'INVARIANT') {
          invariantFailure ??= error
          continue
        }
        warnListenerFailure(event, subject, error)
      }
    }
    if (invariantFailure !== undefined) throw invariantFailure
  }

  return {
    notifyUpdated(ref: CredentialRef): void {
      fanOut('credentials/reference-updated', String(ref))
    },
    notifyRecordUpdated(key: CredentialKey): void {
      fanOut('credentials/record-updated', String(key))
    },
  }
}
